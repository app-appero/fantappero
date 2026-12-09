"""Partite spostate fuori dal turno: regole pure di rilevamento (2/12/2026)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from fantasy_turns.moved_fixtures import (
    DEFAULT_POLICY,
    IMPLEMENTED_POLICIES,
    POLICIES,
    is_moved_out_of_window,
)
from fantasy_turns.rules import cutoff_inside_window

# Turno 21 di febbraio: da venerdì 5 a martedì 9 (esclusa).
START = datetime(2027, 2, 4, 23, 0, tzinfo=UTC)
END = datetime(2027, 2, 8, 23, 0, tzinfo=UTC)
MOVED = datetime(2026, 12, 2, 18, 0, tzinfo=UTC)
NOW = datetime(2026, 12, 2, 11, 0, tzinfo=UTC)


def _moved(
    kickoff: datetime | None,
    *,
    status: str | None = "NS",
    latched: datetime | None = None,
) -> bool:
    return is_moved_out_of_window(
        kickoff_at=kickoff,
        status_short=status,
        lock_latched_at=latched,
        window_start_at=START,
        window_end_at=END,
        now=NOW,
    )


def test_a_fixture_inside_the_window_is_not_moved() -> None:
    assert not _moved(START)
    assert not _moved(START + timedelta(days=1))
    assert not _moved(END - timedelta(minutes=1))


def test_a_fixture_outside_the_window_is_moved_on_both_sides() -> None:
    assert _moved(MOVED)
    assert _moved(END)  # l'estremo finale è escluso
    assert _moved(START - timedelta(minutes=1))
    assert _moved(datetime(2027, 3, 1, 20, 0, tzinfo=UTC))


def test_naive_datetimes_are_read_as_utc() -> None:
    assert _moved(MOVED.replace(tzinfo=None))
    assert not _moved((START + timedelta(hours=3)).replace(tzinfo=None))


def test_fixtures_without_a_date_or_already_played_are_never_moved() -> None:
    assert not _moved(None)
    # Rinviate o annullate: le gestisce «Escludi partite non disputate».
    for status in ("PST", "CANC", "ABD", "AWD", "WO"):
        assert not _moved(MOVED, status=status)
    # Già iniziate o concluse: non possono più essere «spostate».
    for status in ("1H", "HT", "2H", "ET", "FT", "AET", "PEN", "LIVE"):
        assert not _moved(MOVED, status=status)
    # Già bloccata.
    assert not _moved(MOVED, latched=MOVED)


def test_a_kickoff_already_in_the_past_is_not_a_moved_fixture() -> None:
    """Il calcio d'inizio passato non è uno «spostamento»: valgono le regole del blocco."""
    assert not _moved(NOW - timedelta(minutes=5))
    assert not _moved(NOW)
    assert _moved(NOW + timedelta(minutes=1))


def test_missing_status_counts_as_not_started() -> None:
    assert _moved(MOVED, status=None)


def test_cutoff_inside_window() -> None:
    assert cutoff_inside_window(None, START, END)
    assert cutoff_inside_window(START, START, END)
    assert cutoff_inside_window(START + timedelta(days=2), START, END)
    assert not cutoff_inside_window(END, START, END)
    # Il caso di produzione: blocco del 2/12 su un turno di febbraio.
    assert not cutoff_inside_window(MOVED, START, END)


def test_policies_follow_the_data_contract() -> None:
    # packages/contracts/src/movedFixtures.ts: stesso ordine e stessa scelta di sicurezza.
    # «Schiera subito» (play_now) non si usa: non si elenca.
    assert POLICIES == ("skip_turn", "exclude_players")
    assert DEFAULT_POLICY == "exclude_players"
    assert DEFAULT_POLICY in IMPLEMENTED_POLICIES
