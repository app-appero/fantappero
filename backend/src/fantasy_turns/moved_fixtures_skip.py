"""«Salta il turno» per le partite spostate (3/12/2026, richiesta di Rosario).

L'admin della lega sceglie ``skip_turn``: il turno **non si gioca** e le giornate del Calendario
fantallenatori ancora da giocare scalano di una finestra («il 21 diventa il 22 di prima»).

Come sono legate giornate e finestre (docs/api/moved_fixtures.md, «Salta il turno»):

- calendari **ancorati** (con ``league_calendar_round_windows``): la giornata ha una finestra
  esplicita e il suo numero è quello del turno che la ospita (``realign_round_numbers``);
- calendari **storici** (senza quella mappa): la giornata N è il turno N, per numero. Un turno
  saltato lascia la sua giornata senza finestra, e qui non si può spostare nulla in sicurezza:
  la scelta non è disponibile.

Questo modulo ha due parti:

- ``plan_skip``: simulazione **a secco** (nessuna scrittura, nemmeno un flush). Dice se l'operazione
  si può fare per quella lega, con il motivo se non si può, e quali giornate si spostano;
- ``apply_skip``: la applica, nella transazione di chi la chiama (la scelta dell'admin): turno
  ``skipped``, giornate ancora da giocare spostate sulla finestra giocabile seguente (a catena),
  avvisi ai membri. Le giornate già giocate, i risultati, le formazioni e la classifica non si
  toccano mai.

Il turno saltato resta saltato: ``FantasyTurnService`` non lo riporta in programma quando la
soglia partite torna a posto (vedi ``is_admin_skipped``).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import exists, or_, select
from sqlalchemy.orm import Session

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
)
from fantasy_turns.models import FantasyRound, FantasyRoundFixture, MovedFixtureCase
from fantasy_turns.rules import ensure_utc, started_before_league_creation
from leagues.models.league import League
from leagues.models.league_calendar import (
    LeagueCalendar,
    LeagueCalendarRoundWindow,
    LeagueCalendarSlot,
)
from notifications.league_events import notify_turn_skipped_by_admin
from observability.logging import get_logger
from observability.metrics import get_metrics

logger = get_logger(__name__)

POLICY = "skip_turn"

#: Motivo mostrato dall'interfaccia sul turno saltato («Turno saltato» con il «?»).
SKIP_REASON = "Partite spostate: turno saltato dall'admin"

REASON_NOT_ENOUGH_WINDOWS = "Non ci sono abbastanza finestre giocabili fino a fine stagione."
REASON_CALENDAR_LOCKED = "Calendario non modificabile per questa lega."
REASON_TURN_STARTED = "Il turno è già iniziato: non si può più saltare."
REASON_ALREADY_SKIPPED = "Il turno è già saltato."
REASON_ALREADY_DECIDED = "La scelta è già stata fatta e non si può cambiare."

#: Numeri di parcheggio durante lo spostamento: ``(calendar_id, round_number)`` è unico.
_PARK_OFFSET = 1_000_000

_MODIFIABLE_STATUSES = (FantasyTurnStatus.SCHEDULED, FantasyTurnStatus.OPEN)


def _key(start_at: datetime, end_at: datetime) -> tuple[datetime, datetime]:
    return ensure_utc(start_at), ensure_utc(end_at)


@dataclass(frozen=True)
class GiornataMove:
    """Una giornata del calendario che passa a un'altra finestra."""

    mapping_id: UUID
    from_number: int
    to_number: int
    to_round_id: UUID
    to_window_start_at: datetime
    to_window_end_at: datetime
    to_kind: str

    def as_audit(self) -> dict[str, object]:
        return {
            "fromRound": self.from_number,
            "toRound": self.to_number,
            "windowStartAt": ensure_utc(self.to_window_start_at).isoformat(),
            "windowEndAt": ensure_utc(self.to_window_end_at).isoformat(),
        }


@dataclass(frozen=True)
class SkipPlan:
    """Esito della simulazione a secco di «Salta il turno» per una lega."""

    available: bool
    reason: str | None = None
    #: Giornate da spostare, nell'ordine di numero. Vuoto: il turno si salta senza toccare il
    #: calendario (nessun calendario, o nessuna giornata ospitata da questo turno).
    moves: tuple[GiornataMove, ...] = ()
    calendar_id: UUID | None = None

    @classmethod
    def unavailable(cls, reason: str) -> SkipPlan:
        return cls(available=False, reason=reason)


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
    """Perché il turno non si può più saltare (``None`` se si può).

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


def _host_is_modifiable(host: FantasyRound, *, now: datetime) -> bool:
    """La finestra che ospita una giornata ancora da giocare: nemmeno iniziata."""
    if host.status not in _MODIFIABLE_STATUSES:
        return False
    if host.homologation_status != FantasyRoundHomologationStatus.PROVISIONAL:
        return False
    return host.cutoff_at is None or ensure_utc(now) < ensure_utc(host.cutoff_at)


def plan_skip(session: Session, fantasy_round: FantasyRound, *, now: datetime) -> SkipPlan:
    """Simulazione a secco: si può saltare il turno? Quali giornate scalano? **Non scrive nulla.**

    Regole (calendari ancorati):

    1. le giornate da spostare sono quelle ospitate da questo turno e dai turni successivi; nessuna
       può avere risultati (``result_computed_at``, ``result_final``, esito) e tutte stanno in
       turni non iniziati e non omologati;
    2. quelle finestre devono essere **consecutive** fra i turni giocabili (non saltati, non
       iniziati prima della creazione della lega): nessun buco, nessuna giornata su un turno già
       saltato. Diversamente non si può garantire che nulla di giocato cambi;
    3. ogni giornata passa alla finestra giocabile seguente, a catena; se l'ultima non trova una
       finestra fino a fine stagione l'operazione non si fa.
    """
    blocker = skip_blocker(session, fantasy_round, now=now)
    if blocker is not None:
        return SkipPlan.unavailable(blocker)

    league = session.get(League, fantasy_round.league_id)
    calendar = session.scalar(
        select(LeagueCalendar).where(LeagueCalendar.league_id == fantasy_round.league_id)
    )
    if league is None or calendar is None:
        # Nessun calendario fantallenatori: niente da spostare. Quando verrà generato, partirà
        # dalle sole finestre giocabili (il turno saltato non ne fa parte).
        return SkipPlan(available=True)

    mappings = sorted(calendar.round_windows, key=lambda row: row.round_number)
    if not mappings:
        # Calendario «storico»: giornata N = turno N, per numero. Non si sposta nulla.
        return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)

    keys = [_key(row.window_start_at, row.window_end_at) for row in mappings]
    if any(left[0] >= right[0] for left, right in zip(keys, keys[1:], strict=False)):
        return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)
    own_key = _key(fantasy_round.window_start_at, fantasy_round.window_end_at)
    if own_key not in keys:
        # Questo turno non ospita nessuna giornata: il calendario non cambia.
        return SkipPlan(available=True, calendar_id=calendar.id)

    all_rounds = list(
        session.scalars(
            select(FantasyRound)
            .where(FantasyRound.league_id == fantasy_round.league_id)
            .order_by(FantasyRound.window_start_at.asc(), FantasyRound.window_end_at.asc())
        ).all()
    )
    rounds_by_key = {_key(row.window_start_at, row.window_end_at): row for row in all_rounds}
    playable = [
        row
        for row in all_rounds
        if row.status != FantasyTurnStatus.SKIPPED
        and not started_before_league_creation(row.window_start_at, league.created_at)
    ]
    playable_index = {
        _key(row.window_start_at, row.window_end_at): i for i, row in enumerate(playable)
    }
    first = keys.index(own_key)
    start = playable_index.get(own_key)
    if start is None:
        return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)
    chain = mappings[first:]

    # Le giornate da spostare: finestre consecutive fra i turni giocabili, tutte da giocare.
    for offset in range(len(chain)):
        position = start + offset
        host = rounds_by_key.get(keys[first + offset])
        if (
            host is None
            or position >= len(playable)
            or _key(playable[position].window_start_at, playable[position].window_end_at)
            != keys[first + offset]
            or not _host_is_modifiable(host, now=now)
        ):
            return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)

    # Nessun risultato sulle giornate da spostare, e nessuna giornata senza finestra nel calendario.
    chain_numbers = {row.round_number for row in chain}
    slot_numbers = set(
        session.scalars(
            select(LeagueCalendarSlot.round_number)
            .where(LeagueCalendarSlot.calendar_id == calendar.id)
            .distinct()
        ).all()
    )
    if not slot_numbers <= {row.round_number for row in mappings}:
        return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)
    played = session.scalar(
        select(
            exists().where(
                LeagueCalendarSlot.calendar_id == calendar.id,
                LeagueCalendarSlot.round_number.in_(chain_numbers),
                or_(
                    LeagueCalendarSlot.result_computed_at.is_not(None),
                    LeagueCalendarSlot.result_final.is_(True),
                    LeagueCalendarSlot.outcome.is_not(None),
                ),
            )
        )
    )
    if played:
        return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)

    # A catena: la giornata di ogni finestra passa alla finestra giocabile seguente.
    targets = playable[start + 1 : start + 1 + len(chain)]
    if len(targets) < len(chain):
        return SkipPlan.unavailable(REASON_NOT_ENOUGH_WINDOWS)
    if not _host_is_modifiable(targets[-1], now=now):
        return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)
    kept_numbers = {row.round_number for row in mappings[:first]}
    new_numbers = [row.number for row in targets]
    if len(set(new_numbers)) != len(new_numbers) or kept_numbers & set(new_numbers):
        return SkipPlan.unavailable(REASON_CALENDAR_LOCKED)

    moves = tuple(
        GiornataMove(
            mapping_id=mapping.id,
            from_number=mapping.round_number,
            to_number=target.number,
            to_round_id=target.id,
            to_window_start_at=target.window_start_at,
            to_window_end_at=target.window_end_at,
            to_kind=target.kind.value,
        )
        for mapping, target in zip(chain, targets, strict=True)
    )
    return SkipPlan(available=True, moves=moves, calendar_id=calendar.id)


@dataclass(frozen=True)
class SkipOutcome:
    """Cosa ha fatto ``apply_skip`` (per il registro di controllo)."""

    moves: tuple[GiornataMove, ...]
    withdrawn_notifications: int

    @property
    def calendar_shifted(self) -> bool:
        return bool(self.moves)

    def audit_details(self) -> dict[str, object]:
        return {
            "skipReason": SKIP_REASON,
            "calendarShifted": self.calendar_shifted,
            "shiftedRounds": [move.as_audit() for move in self.moves],
            "withdrawnNotifications": self.withdrawn_notifications,
        }


def apply_skip(
    session: Session,
    fantasy_round: FantasyRound,
    plan: SkipPlan,
    *,
    now: datetime,
) -> SkipOutcome:
    """Applica «Salta il turno» nella transazione di chi chiama (nessun commit).

    ``plan`` è l'esito di ``plan_skip`` appena calcolato sulle stesse righe, già bloccate.
    """
    if not plan.available:
        raise ValueError("apply_skip chiamata con un piano non disponibile")

    # 1. Il turno diventa «saltato», con lo stesso meccanismo del turno sotto soglia. Le
    # formazioni salvate restano dove sono: un turno saltato non si calcola mai.
    fantasy_round.status = FantasyTurnStatus.SKIPPED
    fantasy_round.skip_reason = SKIP_REASON
    fantasy_round.cutoff_at = None
    fantasy_round.closes_at = None
    session.flush()

    # 2. Le giornate ancora da giocare scalano di una finestra.
    if plan.moves and plan.calendar_id is not None:
        _shift_calendar(session, fantasy_round, plan)

    # 3. Gli avvisi di apertura di un turno che non si gioca più si ritirano (il turno
    # saltato non ne manda di nuovi: apertura e promemoria guardano solo i turni aperti).
    from fantasy_turns.service import FantasyTurnService

    withdrawn = FantasyTurnService(session)._withdraw_open_notifications(fantasy_round.id)

    outcome = SkipOutcome(moves=plan.moves, withdrawn_notifications=withdrawn)
    notify_turn_skipped_by_admin(
        session,
        league_id=fantasy_round.league_id,
        round_id=fantasy_round.id,
        number=fantasy_round.number,
        calendar_shifted=outcome.calendar_shifted,
    )
    get_metrics().incr(
        "fantasy_turn_skipped_by_admin_total",
        labels={"calendar": "shifted" if outcome.calendar_shifted else "unchanged"},
    )
    logger.info(
        "fantasy_turn_skipped_by_admin",
        extra={
            "league_id": str(fantasy_round.league_id),
            "round_id": str(fantasy_round.id),
            "round_number": fantasy_round.number,
            "shifted_rounds": len(outcome.moves),
        },
    )
    return outcome


def _shift_calendar(session: Session, fantasy_round: FantasyRound, plan: SkipPlan) -> None:
    """Sposta le giornate sulle finestre seguenti, in una transazione, senza toccare il resto.

    Vincoli unici da rispettare: ``(calendar_id, round_number)`` sugli abbinamenti e sugli scontri,
    ``(calendar_id, window_start_at)`` sulle finestre. Si parcheggiano prima i numeri, poi si
    sposta dall'ultima giornata alla prima: ogni finestra di arrivo è appena stata liberata dalla
    giornata che la occupava (l'ultima arriva su una finestra libera).
    """
    # Import qui: ``leagues.calendar_service`` legge i modelli dei turni.
    from leagues.calendar_planning import windows_fingerprint
    from leagues.calendar_service import LeagueCalendarService

    assert plan.calendar_id is not None
    calendar = session.get(LeagueCalendar, plan.calendar_id)
    assert calendar is not None
    by_id: dict[UUID, LeagueCalendarRoundWindow] = {row.id: row for row in calendar.round_windows}
    remap = {move.from_number: move.to_number for move in plan.moves}
    slots = list(
        session.scalars(
            select(LeagueCalendarSlot).where(
                LeagueCalendarSlot.calendar_id == calendar.id,
                LeagueCalendarSlot.round_number.in_(list(remap)),
            )
        ).all()
    )

    for move in plan.moves:
        by_id[move.mapping_id].round_number = move.from_number + _PARK_OFFSET
    for slot in slots:
        slot.round_number += _PARK_OFFSET
    session.flush()

    for move in reversed(plan.moves):
        mapping = by_id[move.mapping_id]
        mapping.window_start_at = move.to_window_start_at
        mapping.window_end_at = move.to_window_end_at
        mapping.window_kind = move.to_kind
        mapping.round_number = move.to_number
        session.flush()
    for slot in slots:
        slot.round_number = remap[slot.round_number - _PARK_OFFSET]
    session.flush()

    league = session.get(League, fantasy_round.league_id)
    assert league is not None
    # Il turno saltato non è più una finestra valida: l'impronta delle finestre si riallinea,
    # così il calendario non risulta «non aggiornato».
    calendar.windows_fingerprint = windows_fingerprint(
        LeagueCalendarService(session).build_windows(league)
    )
    session.flush()


__all__ = [
    "POLICY",
    "REASON_ALREADY_DECIDED",
    "REASON_ALREADY_SKIPPED",
    "REASON_CALENDAR_LOCKED",
    "REASON_NOT_ENOUGH_WINDOWS",
    "REASON_TURN_STARTED",
    "SKIP_REASON",
    "GiornataMove",
    "SkipOutcome",
    "SkipPlan",
    "apply_skip",
    "is_admin_skipped",
    "plan_skip",
    "skip_blocker",
]
