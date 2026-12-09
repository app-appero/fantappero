"""«Contro chi gioca»: la partita vista dal club del calciatore (pura, senza database)."""

from __future__ import annotations

from types import SimpleNamespace
from uuid import uuid4

from fantasy_teams.athlete_matchups import matchup_for_club, matchups_for_club

HOME = uuid4()
AWAY = uuid4()
OTHER = uuid4()


def _fixture(status: str, *, elapsed: int | None = None, goals=(None, None), home=HOME, away=AWAY):
    return SimpleNamespace(
        id=uuid4(),
        home_club_id=home,
        away_club_id=away,
        home_club=SimpleNamespace(name="Inter"),
        away_club=SimpleNamespace(name="Napoli"),
        status_short=status,
        status_elapsed=elapsed,
        home_goals=goals[0],
        away_goals=goals[1],
    )


def test_home_scheduled_has_no_score() -> None:
    row = matchup_for_club(HOME, _fixture("NS"))
    assert row is not None
    assert (row.home_away, row.opponent_name, row.status) == ("home", "Napoli", "scheduled")
    assert row.own_goals is None and row.opponent_goals is None and row.minute is None


def test_away_live_shows_score_from_own_point_of_view_and_minute() -> None:
    row = matchup_for_club(AWAY, _fixture("2H", elapsed=63, goals=(2, 1)))
    assert row is not None
    assert (row.home_away, row.opponent_name, row.status) == ("away", "Inter", "live")
    assert (row.own_goals, row.opponent_goals, row.minute) == (1, 2, 63)


def test_finished_has_score_and_no_minute() -> None:
    row = matchup_for_club(HOME, _fixture("FT", elapsed=90, goals=(1, 0)))
    assert row is not None
    assert (row.status, row.own_goals, row.opponent_goals, row.minute) == ("finished", 1, 0, None)


def test_postponed_stays_scheduled() -> None:
    row = matchup_for_club(HOME, _fixture("PST"))
    assert row is not None and row.status == "scheduled"


def test_club_not_in_fixture_gives_nothing() -> None:
    assert matchup_for_club(OTHER, _fixture("NS")) is None
    assert matchups_for_club(OTHER, [_fixture("NS")]) == []


def test_two_fixtures_give_two_rows_in_order() -> None:
    first, second = _fixture("FT", goals=(0, 0)), _fixture("NS", home=AWAY, away=HOME)
    rows = matchups_for_club(HOME, [first, second])
    assert [r.home_away for r in rows] == ["home", "away"]
