"""«Salta il turno» per le partite spostate (3/12/2026, decisione di Rosario).

L'admin della lega sceglie ``skip_turn``: il turno **non si gioca**. Succede solo questo:

- il turno diventa ``skipped``, lo stato che ha già un turno sotto soglia, con il motivo
  ``SKIP_REASON`` visibile in Turni e Formazione («Turno saltato» con il «?»);
- **non scala niente**: nessuna giornata del Calendario fantallenatori si sposta, la numerazione
  dei turni non cambia, il calendario non si tocca e la stagione va avanti. La giornata ospitata
  dal turno saltato semplicemente non si gioca: nessuno scontro, nessun risultato, nessun punto
  per nessuno (un turno ``skipped`` non si apre, non si calcola e non entra nelle classifiche);
- le formazioni già salvate restano dove sono ma non contano mai;
- l'avviso «Turno aperto» già partito si ritira; ai membri arriva «Turno N saltato»;
- se la giornata saltata era l'ultima ancora da omologare, la stagione si chiude (una giornata di
  un turno saltato non tiene aperta la stagione: ``leagues.season_conclude``).

Il turno saltato resta saltato: ``FantasyTurnService`` non lo riporta in programma quando la
soglia partite torna a posto (vedi ``is_admin_skipped``).

Si può saltare solo un turno **non ancora iniziato**: da un turno in corso o omologato uscirebbero
formazioni e risultati veri. Quel caso è l'unico in cui ``skip_turn`` non è disponibile.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
)
from fantasy_turns.models import FantasyRound, FantasyRoundFixture, MovedFixtureCase
from fantasy_turns.rules import ensure_utc
from notifications.league_events import notify_turn_skipped_by_admin
from observability.logging import get_logger
from observability.metrics import get_metrics

logger = get_logger(__name__)

POLICY = "skip_turn"

#: Motivo mostrato dall'interfaccia sul turno saltato («Turno saltato» con il «?»).
SKIP_REASON = "Partite spostate: turno saltato dall'admin"

REASON_TURN_STARTED = "Il turno è già iniziato: non si può più saltare."
REASON_ALREADY_SKIPPED = "Il turno è già saltato."
REASON_ALREADY_DECIDED = "La scelta è già stata fatta e non si può cambiare."

_MODIFIABLE_STATUSES = (FantasyTurnStatus.SCHEDULED, FantasyTurnStatus.OPEN)


def is_admin_skipped(session: Session, round_id: UUID) -> bool:
    """Il turno è saltato per scelta dell'admin («Partite spostate»): non torna in programma."""
    return bool(
        session.scalar(
            select(
                exists().where(
                    MovedFixtureCase.round_id == round_id,
                    MovedFixtureCase.policy == POLICY,
                )
            )
        )
    )


def skip_blocker(session: Session, fantasy_round: FantasyRound, *, now: datetime) -> str | None:
    """Perché il turno non si può più saltare (``None`` se si può). **Non scrive nulla.**

    Si salta solo un turno **non ancora iniziato**: in programma o aperto, non omologato, con il
    blocco non ancora trascorso e nessuna partita già bloccata.
    """
    if fantasy_round.status == FantasyTurnStatus.SKIPPED:
        return REASON_ALREADY_SKIPPED
    if fantasy_round.status not in _MODIFIABLE_STATUSES:
        return REASON_TURN_STARTED
    if fantasy_round.homologation_status != FantasyRoundHomologationStatus.PROVISIONAL:
        return REASON_TURN_STARTED
    cutoff = fantasy_round.cutoff_at
    if cutoff is not None and ensure_utc(now) >= ensure_utc(cutoff):
        return REASON_TURN_STARTED
    latched = session.scalar(
        select(
            exists().where(
                FantasyRoundFixture.round_id == fantasy_round.id,
                FantasyRoundFixture.excluded_at.is_(None),
                FantasyRoundFixture.lock_latched_at.is_not(None),
            )
        )
    )
    return REASON_TURN_STARTED if latched else None


@dataclass(frozen=True)
class SkipOutcome:
    """Cosa ha fatto ``apply_skip`` (per il registro di controllo)."""

    withdrawn_notifications: int

    def audit_details(self) -> dict[str, object]:
        return {
            "skipReason": SKIP_REASON,
            "withdrawnNotifications": self.withdrawn_notifications,
        }


def apply_skip(
    session: Session, fantasy_round: FantasyRound, *, actor_id: UUID | None = None
) -> SkipOutcome:
    """Applica «Salta il turno» nella transazione di chi chiama (nessun commit).

    Chi chiama ha già bloccato la riga del turno e verificato ``skip_blocker``.
    """
    # Il turno diventa «saltato», con lo stesso meccanismo del turno sotto soglia. Le formazioni
    # salvate restano dove sono: un turno saltato non si calcola mai. Il calendario non si tocca.
    fantasy_round.status = FantasyTurnStatus.SKIPPED
    fantasy_round.skip_reason = SKIP_REASON
    fantasy_round.cutoff_at = None
    fantasy_round.closes_at = None
    session.flush()

    # Gli avvisi di apertura di un turno che non si gioca più si ritirano (il turno saltato non
    # ne manda di nuovi: apertura e promemoria guardano solo i turni aperti).
    from fantasy_turns.service import FantasyTurnService

    withdrawn = FantasyTurnService(session)._withdraw_open_notifications(fantasy_round.id)

    notify_turn_skipped_by_admin(
        session,
        league_id=fantasy_round.league_id,
        round_id=fantasy_round.id,
        number=fantasy_round.number,
    )
    # La giornata ospitata dal turno saltato non si gioca e non tiene aperta la stagione: se era
    # l'ultima ancora da omologare, la stagione si chiude (come dopo ogni omologazione).
    from leagues.season_conclude import try_conclude_league_if_season_complete

    try_conclude_league_if_season_complete(session, fantasy_round.league_id, actor_id=actor_id)
    get_metrics().incr("fantasy_turn_skipped_by_admin_total")
    logger.info(
        "fantasy_turn_skipped_by_admin",
        extra={
            "league_id": str(fantasy_round.league_id),
            "round_id": str(fantasy_round.id),
            "round_number": fantasy_round.number,
        },
    )
    return SkipOutcome(withdrawn_notifications=withdrawn)


__all__ = [
    "POLICY",
    "REASON_ALREADY_DECIDED",
    "REASON_ALREADY_SKIPPED",
    "REASON_TURN_STARTED",
    "SKIP_REASON",
    "SkipOutcome",
    "apply_skip",
    "is_admin_skipped",
    "skip_blocker",
]
