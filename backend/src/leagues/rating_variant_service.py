"""Variante del calcolo voti di una lega: scelta, cambio e ricalcolo (5/12/2026).

Le varianti stanno nella tabella `rating_variants` (`fantasy_ratings.variant_catalog`). Qui:

- l'elenco che legge chi crea una lega (solo le varianti attive);
- la validazione della scelta alla creazione;
- il cambio fatto dall'amministratore, con la scelta di cosa ricalcolare:
  - `all`: tutti i turni già finiti si ricalcolano con la nuova formula, con lo stesso meccanismo
    di «Ricalcola turno» (`fantasy_turns.round_formula_recalc_service`, stesso lavoro Celery, stesso
    blocco «un solo ricalcolo alla volta»);
  - `from_next`: nessun ricalcolo; la nuova variante vale dai turni non ancora conclusi, perché la
    formula di un turno omologato resta quella con cui è stato omologato
    (`fantasy_ratings.round_formula.formula_version_for_round`).
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from auth.exceptions import AuthError, ValidationAuthError
from authorization.context import LeagueAccess
from database.enums import LeagueAuditAction
from fantasy_ratings.config import known_formula_versions
from fantasy_ratings.models import RatingVariant
from fantasy_ratings.variant_catalog import (
    DEFAULT_RATING_VARIANT_CODE,
    get_variant,
    list_active_variants,
)
from fantasy_turns.models import FantasyRound
from fantasy_turns.round_formula_recalc_progress import (
    RecalcUnavailableError,
    RoundFormulaRecalcProgress,
    acquire_lock,
    load_progress,
    new_job_id,
    release_lock,
    save_progress,
)
from fantasy_turns.round_formula_recalc_service import count_label, list_recalc_rounds
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.schemas import (
    RatingVariantChangeResponse,
    RatingVariantListResponse,
    RatingVariantRecalcProgressResponse,
    RatingVariantResponse,
    UpdateRatingVariantRequest,
)
from notifications.league_context import league_start_number
from observability.context import get_correlation_id
from observability.logging import get_logger

logger = get_logger(__name__)


class RatingVariantHttpError(AuthError):
    """Errore del cambio variante con il suo stato HTTP (409, 502, 503…)."""

    def __init__(self, message: str, *, code: str, status_code: int) -> None:
        super().__init__(message, code=code)
        self.status_code = status_code


def variant_to_response(variant: RatingVariant) -> RatingVariantResponse:
    return RatingVariantResponse(
        code=variant.code,
        name=variant.name,
        summary=variant.summary,
        description=variant.description,
        details=[str(item) for item in (variant.details or [])],
        sortOrder=variant.sort_order,
    )


def list_variants_response(session: Session) -> RatingVariantListResponse:
    return RatingVariantListResponse(
        variants=[variant_to_response(row) for row in list_active_variants(session)],
        defaultCode=DEFAULT_RATING_VARIANT_CODE,
    )


def resolve_selectable_variant(session: Session, code: str | None) -> RatingVariant:
    """La variante scelta (quella di partenza se `code` manca): deve esistere ed essere attiva."""
    wanted = code or DEFAULT_RATING_VARIANT_CODE
    variant = get_variant(session, wanted)
    if (
        variant is None
        or not variant.is_active
        or variant.formula_version not in (known_formula_versions())
    ):
        raise ValidationAuthError(
            "La variante di calcolo voti scelta non è disponibile: scegline una dell'elenco.",
            code="rating_variant_invalid",
        )
    return variant


def variant_of_league(session: Session, league: League) -> RatingVariant | None:
    return get_variant(session, league.rating_variant_code)


def _rounds_to_recalc(session: Session, league_id: UUID, formula_version: str) -> list[UUID]:
    """I turni finiti della lega che non hanno già la formula di arrivo.

    Sono esclusi i turni finiti prima della creazione della lega: la lega non li ha mai disputati e
    non vanno né ricalcolati né contati (QA 5/12: «11 turni» su una lega nuova).
    """
    candidate_ids = [
        round_id
        for row in list_recalc_rounds(session, league_id=league_id)
        if row.can_recalc and row.formula_version != formula_version
        for round_id in row.round_ids
    ]
    start_number = league_start_number(session, league_id)
    if not candidate_ids or start_number is None:
        return [] if start_number is None else candidate_ids
    played = set(
        session.scalars(
            select(FantasyRound.id).where(
                FantasyRound.id.in_(candidate_ids),
                FantasyRound.number >= start_number,
            )
        ).all()
    )
    return [round_id for round_id in candidate_ids if round_id in played]


def change_rating_variant(
    session: Session,
    league_access: LeagueAccess,
    payload: UpdateRatingVariantRequest,
) -> RatingVariantChangeResponse:
    """Cambia la variante della lega e, con `all`, mette in coda il ricalcolo dei turni finiti."""
    variant = resolve_selectable_variant(session, payload.rating_variant_code)
    league = session.get(League, league_access.league.id, with_for_update=True)
    if league is None:
        raise ValidationAuthError("Lega non trovata.", code="league_not_found")
    previous_code = league.rating_variant_code
    previous = get_variant(session, previous_code)

    round_ids: list[UUID] = []
    if payload.recalc_mode == "all":
        round_ids = _rounds_to_recalc(session, league.id, variant.formula_version)

    # Il blocco «un solo ricalcolo alla volta» si prende PRIMA di cambiare: se un altro ricalcolo
    # è in corso la variante resta quella di prima.
    job_id: str | None = None
    if round_ids:
        job_id = new_job_id()
        try:
            acquired = acquire_lock(job_id)
        except RecalcUnavailableError as exc:
            raise RatingVariantHttpError(
                "Non riesco a controllare se un ricalcolo è già in corso (Redis non risponde). "
                "Riprova tra poco.",
                code="round_recalc_lock_unavailable",
                status_code=503,
            ) from exc
        if not acquired:
            raise RatingVariantHttpError(
                "Un ricalcolo dei turni è già in corso: aspetta che finisca e riprova.",
                code="round_recalc_already_running",
                status_code=409,
            )

    try:
        league.rating_variant_code = variant.code
        session.add(
            LeagueAuditEvent(
                league_id=league.id,
                actor_id=league_access.user.id,
                action=LeagueAuditAction.LEAGUE_RATING_VARIANT_CHANGED,
                correlation_id=get_correlation_id(),
                details={
                    "from": previous_code,
                    "to": variant.code,
                    "recalcMode": payload.recalc_mode,
                    "roundsToRecalc": len(round_ids),
                },
            )
        )
        session.commit()
    except Exception:
        session.rollback()
        if job_id is not None:
            release_lock(job_id)
        raise

    if job_id is not None:
        reason = (
            "Cambio della variante di calcolo voti della lega: "
            f"da «{previous.name if previous else previous_code}» a «{variant.name}»."
        )
        save_progress(
            RoundFormulaRecalcProgress(
                job_id=job_id,
                status="queued",
                percent=0,
                stage="queued",
                message="Ricalcolo turno in coda…",
                league_ids=[str(league.id)],
                rounds_total=len(round_ids),
            )
        )
        from fantasy_turns.tasks import recalc_rounds_formula_task

        try:
            recalc_rounds_formula_task.delay(
                job_id=job_id,
                actor_id=str(league_access.user.id),
                round_ids=[str(item) for item in round_ids],
                formula_version=variant.formula_version,
                reason=reason,
            )
        except Exception as exc:  # noqa: BLE001 — il broker non risponde: si torna com'era
            logger.exception(f"rating_variant_recalc_dispatch_failed job_id={job_id}")
            release_lock(job_id)
            league = session.get(League, league_access.league.id, with_for_update=True)
            if league is not None:
                league.rating_variant_code = previous_code
                session.commit()
            raise RatingVariantHttpError(
                "Non riesco a mettere in coda il ricalcolo: la variante non è stata cambiata. "
                "Riprova tra poco.",
                code="round_recalc_dispatch_failed",
                status_code=502,
            ) from exc

    return RatingVariantChangeResponse(
        ratingVariant=variant_to_response(variant),
        recalcMode=payload.recalc_mode,
        roundsToRecalc=len(round_ids),
        jobId=job_id,
        message=_change_message(variant, payload.recalc_mode, len(round_ids)),
    )


def recalc_progress_response(
    league_id: UUID, job_id: str
) -> RatingVariantRecalcProgressResponse | None:
    """L'avanzamento del ricalcolo, solo se il lavoro riguarda i turni di questa lega.

    `None` se il lavoro non esiste (o è scaduto) o se è di un'altra lega o dell'operatore: chi
    chiama non deve poter capire la differenza (404 in tutti e due i casi).
    """
    progress = load_progress(job_id)
    if progress is None or str(league_id) not in progress.league_ids:
        return None
    failed = 0
    if progress.result is not None:
        failed = int(progress.result.get("rounds_failed") or 0)
    return RatingVariantRecalcProgressResponse(
        jobId=progress.job_id,
        status=progress.status,
        percent=progress.percent,
        message=progress.message,
        roundsDone=progress.rounds_done,
        roundsTotal=progress.rounds_total,
        roundsFailed=failed,
        errorCode=progress.error_code,
    )


def _change_message(variant: RatingVariant, mode: str, rounds: int) -> str:
    if mode == "all":
        if rounds:
            return (
                f"Variante cambiata in «{variant.name}». Ricalcolo avviato per "
                f"{count_label(rounds, 'turno', 'turni')}."
            )
        return (
            f"Variante cambiata in «{variant.name}». Nessun turno finito da ricalcolare: "
            "valgono già i voti di questa variante."
        )
    return (
        f"Variante cambiata in «{variant.name}»: vale dai turni non ancora conclusi, "
        "i turni già finiti restano com'erano."
    )
