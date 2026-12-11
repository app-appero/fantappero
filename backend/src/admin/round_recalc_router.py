"""«Ricalcola turno» con una formula a scelta, nel pannello operatore (1.6).

Percorsi del patto `packages/contracts/src/roundRecalc.ts` (permesso `global:operate`, prefisso
`/admin`). I percorsi statici (`/turni/ricalcolo/turni`, `/turni/ricalcolo/registro`) sono
dichiarati PRIMA di `/turni/ricalcolo/{job_id}`, altrimenti «turni» e «registro» verrebbero letti
come un job.

Il ricalcolo gira in un lavoro Celery con avanzamento (come «Ricalcola storico»); un solo
ricalcolo alla volta (blocco Redis ``SET NX`` con scadenza). La logica sta in
`fantasy_turns.round_formula_recalc_service`.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from admin.round_recalc_schemas import (
    RatingFormulaInfoResponse,
    RatingFormulaListResponse,
    RecalcRoundListResponse,
    RecalcRoundRowResponse,
    RoundRecalcJobResponse,
    RoundRecalcLogEntryResponse,
    RoundRecalcLogResponse,
    RoundRecalcProgressResponse,
    RoundRecalcRequest,
    RoundRecalcResultResponse,
)
from auth.dependencies import get_db_session
from auth.models.user import User
from authorization.dependencies import require_permissions
from database.enums import Permission
from fantasy_ratings.config import known_formula_versions, list_formulas
from fantasy_ratings.variant_catalog import league_formula_version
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
from fantasy_turns.round_formula_recalc_service import (
    count_label,
    list_recalc_log,
    list_recalc_rounds,
)
from observability.logging import get_logger

router = APIRouter(prefix="/admin", tags=["admin"])
logger = get_logger(__name__)


@router.get("/formule", response_model=RatingFormulaListResponse)
def list_rating_formulas(
    _operator: User = Depends(require_permissions(Permission.GLOBAL_OPERATE)),
) -> RatingFormulaListResponse:
    """Le formule dei voti disponibili (nessuna si cancella), dalla più vecchia."""
    return RatingFormulaListResponse(
        formulas=[RatingFormulaInfoResponse.model_validate(item) for item in list_formulas()]
    )


@router.get("/turni/ricalcolo/turni", response_model=RecalcRoundListResponse)
def list_rounds_to_recalc(
    league_id: UUID | None = Query(default=None, alias="leagueId"),
    _operator: User = Depends(require_permissions(Permission.GLOBAL_OPERATE)),
    session: Session = Depends(get_db_session, scope="function"),
) -> RecalcRoundListResponse:
    """I turni tra cui scegliere, dal più recente.

    Con `leagueId` una riga per turno di quella lega. Senza, i turni delle leghe attive raggruppati
    per finestra reale di partite (primo e ultimo calcio d'inizio): una riga è lo stesso turno
    reale con i `roundIds` di tutte le leghe, e `formulaVersion` è `"mixed"` se differiscono.

    `leagueFormulaVersion` è la formula che la lega usa per i turni nuovi (la sua variante, non
    la predefinita globale `isDefault`): la finestra la segna «in uso per i turni nuovi». Senza
    `leagueId` è `null`.
    """
    rows = list_recalc_rounds(session, league_id=league_id)
    return RecalcRoundListResponse(
        leagueFormulaVersion=(
            league_formula_version(session, league_id) if league_id is not None else None
        ),
        rounds=[
            RecalcRoundRowResponse(
                key=row.key,
                roundIds=[str(item) for item in row.round_ids],
                leagueIds=[str(item) for item in row.league_ids],
                leaguesCount=row.leagues_count,
                roundNumber=row.round_number,
                label=row.label,
                windowStart=row.window_start,
                windowEnd=row.window_end,
                status=row.status,
                canRecalc=row.can_recalc,
                blockedReason=row.blocked_reason,
                formulaVersion=row.formula_version,
                calculatedAt=row.calculated_at,
            )
            for row in rows
        ],
    )


@router.get("/turni/ricalcolo/registro", response_model=RoundRecalcLogResponse)
def get_recalc_log(
    league_id: UUID | None = Query(default=None, alias="leagueId"),
    limit: int = Query(default=50, ge=1, le=200),
    _operator: User = Depends(require_permissions(Permission.GLOBAL_OPERATE)),
    session: Session = Depends(get_db_session, scope="function"),
) -> RoundRecalcLogResponse:
    """Gli ultimi ricalcoli (di una lega o di tutte), dal più recente."""
    return RoundRecalcLogResponse(
        entries=[
            RoundRecalcLogEntryResponse(
                id=str(row.id),
                at=row.at,
                roundId=str(row.round_id) if row.round_id is not None else None,
                actorName=row.actor_name,
                leagueId=str(row.league_id),
                leagueName=row.league_name,
                roundNumber=row.round_number,
                fromVersion=row.from_version,
                toVersion=row.to_version,
                reason=row.reason,
                status=row.status,
                message=row.message,
            )
            for row in list_recalc_log(session, league_id=league_id, limit=limit)
        ]
    )


@router.post("/turni/ricalcolo", response_model=RoundRecalcJobResponse)
def start_round_recalc(
    body: RoundRecalcRequest,
    operator: User = Depends(require_permissions(Permission.GLOBAL_OPERATE)),
    session: Session = Depends(get_db_session, scope="function"),
) -> RoundRecalcJobResponse | JSONResponse:
    """Ricalcola i turni scelti con la formula scelta (lavoro in coda, come «Ricalcola storico»).

    422 se il motivo è vuoto o fatto di soli spazi (`recalc_reason_required`), se la formula non
    esiste o un turno non esiste (l'elenco vuoto è già 422 dalla validazione); 409 se un altro
    ricalcolo è in corso. I turni con partite non finite non si ricalcolano: finiscono in `errors`
    del risultato (e nel registro come falliti).

    I voti già salvati della formula scelta si riusano (il ritorno a una formula precedente riporta
    gli stessi punti di prima): `refresh_ratings` del servizio NON è esposto da questo percorso.
    """
    if not body.reason.strip():
        return JSONResponse(
            status_code=422,
            content={
                "message": "Indica il motivo del ricalcolo.",
                "code": "recalc_reason_required",
            },
        )
    if body.formula_version not in known_formula_versions():
        return JSONResponse(
            status_code=422,
            content={
                "message": "Formula sconosciuta: scegli una delle formule dell'elenco.",
                "code": "unknown_formula",
            },
        )
    round_ids = list(dict.fromkeys(body.round_ids))
    found = set(
        session.scalars(select(FantasyRound.id).where(FantasyRound.id.in_(round_ids))).all()
    )
    if found != set(round_ids):
        return JSONResponse(
            status_code=422,
            content={"message": "Turno non trovato.", "code": "round_not_found"},
        )

    job_id = new_job_id()
    try:
        acquired = acquire_lock(job_id)
    except RecalcUnavailableError:
        return JSONResponse(
            status_code=503,
            content={
                "message": (
                    "Non riesco a controllare se un ricalcolo è già in corso "
                    "(Redis non risponde). Riprova tra poco."
                ),
                "code": "round_recalc_lock_unavailable",
            },
        )
    if not acquired:
        return JSONResponse(
            status_code=409,
            content={
                "message": "Un ricalcolo dei turni è già in corso: aspetta che finisca.",
                "code": "round_recalc_already_running",
            },
        )

    save_progress(
        RoundFormulaRecalcProgress(
            job_id=job_id,
            status="queued",
            percent=0,
            stage="queued",
            message="Ricalcolo turno in coda…",
        )
    )
    from fantasy_turns.tasks import recalc_rounds_formula_task

    try:
        recalc_rounds_formula_task.delay(
            job_id=job_id,
            actor_id=str(operator.id),
            round_ids=[str(item) for item in round_ids],
            formula_version=body.formula_version,
            reason=body.reason,
        )
    except Exception:  # noqa: BLE001 — il broker non risponde: si libera il blocco
        logger.exception(f"round_formula_recalc_dispatch_failed job_id={job_id}")
        release_lock(job_id)
        return JSONResponse(
            status_code=502,
            content={
                "message": "Non riesco a mettere in coda il ricalcolo. Riprova tra poco.",
                "code": "round_recalc_dispatch_failed",
            },
        )
    logger.info(
        f"round_formula_recalc_started job_id={job_id} actor_id={operator.id} "
        f"formula={body.formula_version} rounds={len(round_ids)}"
    )
    return RoundRecalcJobResponse(
        jobId=job_id,
        status="queued",
        message=f"Ricalcolo avviato per {count_label(len(round_ids), 'turno', 'turni')}.",
    )


@router.get("/turni/ricalcolo/{job_id}", response_model=RoundRecalcProgressResponse)
def get_round_recalc_progress(
    job_id: str,
    _operator: User = Depends(require_permissions(Permission.GLOBAL_OPERATE)),
) -> RoundRecalcProgressResponse | JSONResponse:
    progress = load_progress(job_id)
    if progress is None:
        return JSONResponse(
            status_code=404,
            content={
                "message": "Ricalcolo non trovato (o scaduto).",
                "code": "round_recalc_job_not_found",
            },
        )
    result = None
    if progress.result is not None:
        result = RoundRecalcResultResponse.model_validate(progress.result)
    return RoundRecalcProgressResponse(
        jobId=progress.job_id,
        status=progress.status,
        percent=progress.percent,
        stage=progress.stage,
        message=progress.message,
        errorCode=progress.error_code,
        result=result,
    )
