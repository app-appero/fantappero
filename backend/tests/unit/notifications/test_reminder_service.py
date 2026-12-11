"""Lineup reminder (EP09-02): timezone formatting and timing after «Turno aperto» (QA 11/12)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

from notifications.league_events import TURN_NOTIFY_WINDOW
from notifications.reminder_service import (
    TURN_OPENED_GAP,
    TURN_OPENED_MAX_WAIT,
    LineupReminderService,
    _format_local,
)


def test_format_local_converts_utc_to_requested_timezone() -> None:
    moment = datetime(2026, 1, 15, 18, 30, tzinfo=UTC)
    assert _format_local(moment, "Europe/Rome") == "15/01/2026 19:30"


def test_format_local_falls_back_to_default_timezone_when_unknown() -> None:
    moment = datetime(2026, 1, 15, 18, 30, tzinfo=UTC)
    assert _format_local(moment, "Not/AZone") == _format_local(moment, "Europe/Rome")


def test_format_local_falls_back_to_default_timezone_when_missing() -> None:
    moment = datetime(2026, 1, 15, 18, 30, tzinfo=UTC)
    assert _format_local(moment, None) == _format_local(moment, "Europe/Rome")


# -- «Scadenza formazione in arrivo» dopo «Turno aperto» (QA 10-11/12/2026) -------------------

LOCK = datetime(2026, 12, 11, 19, 45, tzinfo=UTC)
#: Inizio della finestra di «Turno aperto»: 24 ore prima del blocco.
OPENED_WINDOW_START = LOCK - TURN_NOTIFY_WINDOW


class _Session:
    """Sessione finta: `scalar` restituisce l'istante del primo «Turno aperto» del turno."""

    def __init__(self, opened_at: datetime | None) -> None:
        self.opened_at = opened_at
        self.queries = 0

    def scalar(self, _statement: object) -> datetime | None:
        self.queries += 1
        return self.opened_at


def _waits(now: datetime, opened_at: datetime | None) -> tuple[bool, int]:
    session = _Session(opened_at)
    service = LineupReminderService(session)  # type: ignore[arg-type]
    waits = service._waits_for_turn_opened(
        SimpleNamespace(id=uuid4()),  # type: ignore[arg-type]
        lock_at=LOCK,
        now=now,
        user_ids=[uuid4(), uuid4()],
    )
    return waits, session.queries


def test_the_deadline_reminder_waits_until_turn_opened_has_gone_out() -> None:
    """Il caso del 10/12: il promemoria girava 12 minuti prima del giro orario di «Turno aperto»."""
    now = OPENED_WINDOW_START + timedelta(minutes=1)
    assert _waits(now, opened_at=None) == (True, 1)


def test_the_deadline_reminder_comes_a_few_minutes_after_turn_opened() -> None:
    opened_at = OPENED_WINDOW_START + timedelta(minutes=13)
    # Appena partito «Turno aperto»: si aspetta ancora un poco.
    assert _waits(opened_at + timedelta(minutes=1), opened_at)[0] is True
    assert _waits(opened_at + TURN_OPENED_GAP - timedelta(seconds=1), opened_at)[0] is True
    # Qualche minuto dopo: parte.
    assert _waits(opened_at + TURN_OPENED_GAP, opened_at)[0] is False
    assert _waits(opened_at + timedelta(minutes=15), opened_at)[0] is False


def test_the_deadline_reminder_never_waits_past_the_cap_so_it_is_never_lost() -> None:
    """Giro orario fermo: dopo `TURN_OPENED_MAX_WAIT` il promemoria parte senza «Turno aperto»."""
    assert TURN_OPENED_MAX_WAIT < TURN_NOTIFY_WINDOW
    cap = OPENED_WINDOW_START + TURN_OPENED_MAX_WAIT
    assert _waits(cap - timedelta(seconds=1), opened_at=None)[0] is True
    assert _waits(cap, opened_at=None) == (False, 0)
    # Più vicino al blocco non si aspetta mai (e non si legge nemmeno il database).
    for before_lock in (timedelta(hours=12), timedelta(hours=1), timedelta(minutes=1)):
        assert _waits(LOCK - before_lock, opened_at=None) == (False, 0)


def test_a_reminder_configured_earlier_than_turn_opened_does_not_wait_a_day() -> None:
    """Promemoria oltre 24 ore prima: «Turno aperto» non può ancora partire, nessuna attesa."""
    assert _waits(OPENED_WINDOW_START - timedelta(minutes=1), opened_at=None) == (False, 0)
    assert _waits(LOCK - timedelta(hours=48), opened_at=None) == (False, 0)
