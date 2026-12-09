"""Snapshot delle formazioni probabili letti dall'operatore (sola lettura, QA 8/12).

Serve a confrontare il probabile con l'ufficiale a partita già iniziata e a sapere quando è stato
salvato lo snapshot. Sessione finta (``MagicMock``), come ``test_predicted_lineups_diagnosis.py``.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock
from uuid import UUID, uuid4

from admin.turni_router import list_predicted_lineup_snapshots
from sports_data.predicted.models import PredictedLineupPlayer, PredictedLineupSnapshot
from sports_data.predicted.read import snapshots_for_round

KICKOFF = datetime(2026, 12, 7, 19, 45, tzinfo=UTC)


def _session(fixtures: list[object], snapshots: list[object]) -> MagicMock:
    session = MagicMock()
    first, second = MagicMock(), MagicMock()
    first.all.return_value = fixtures
    second.all.return_value = snapshots
    session.scalars.side_effect = [first, second]
    return session


def _fixture(kickoff: datetime | None = KICKOFF) -> MagicMock:
    fixture = MagicMock()
    fixture.id = uuid4()
    fixture.kickoff_at = kickoff
    fixture.status_short = "FT"
    fixture.home_club = MagicMock()
    fixture.home_club.name = "Fiorentina"
    fixture.away_club = MagicMock()
    fixture.away_club.name = "Cagliari"
    return fixture


def _snapshot(
    fixture_id: UUID, fetched_at: datetime, *, source: str = "sportapi7"
) -> PredictedLineupSnapshot:
    snapshot = PredictedLineupSnapshot(
        id=uuid4(),
        fixture_id=fixture_id,
        lineup_type="predicted",
        source=source,
        reliability="validated",
        warning_codes=["sportapi_absences_only"],
        home_formation="4-3-3",
        away_formation="4-3-2-1",
        fetched_at=fetched_at,
    )
    snapshot.players = [
        PredictedLineupPlayer(
            side="away",
            display_name="Panchinaro",
            is_starter=False,
            is_unavailable=False,
            blocks_selection=False,
            sort_order=1,
            athlete_id=None,
        ),
        PredictedLineupPlayer(
            side="away",
            display_name="Titolare",
            is_starter=True,
            is_unavailable=False,
            blocks_selection=False,
            sort_order=0,
            athlete_id=uuid4(),
        ),
        PredictedLineupPlayer(
            side="home",
            display_name="Assente",
            is_starter=False,
            is_unavailable=True,
            unavailability_type="injury",
            unavailability_label="Muscle Injury",
            blocks_selection=True,
            sort_order=0,
            athlete_id=uuid4(),
        ),
    ]
    return snapshot


def test_a_round_without_fixtures_reads_nothing_else() -> None:
    session = MagicMock()
    session.scalars.return_value.all.return_value = []

    assert snapshots_for_round(session, uuid4()) == []
    assert session.scalars.call_count == 1


def test_keeps_only_the_newest_snapshots_of_each_fixture() -> None:
    fixture = _fixture()
    newest = _snapshot(fixture.id, KICKOFF - timedelta(minutes=30))
    older = _snapshot(fixture.id, KICKOFF - timedelta(hours=3))
    oldest = _snapshot(fixture.id, KICKOFF - timedelta(hours=9))
    session = _session([fixture], [newest, older, oldest])

    [(read_fixture, snapshots)] = snapshots_for_round(session, uuid4(), per_fixture=2)

    assert read_fixture is fixture
    assert snapshots == [newest, older]


def test_the_operator_route_tells_when_the_snapshot_was_saved_and_who_is_unmapped() -> None:
    fixture = _fixture()
    session = _session([fixture], [_snapshot(fixture.id, KICKOFF - timedelta(minutes=30))])

    result = list_predicted_lineup_snapshots(
        roundId=uuid4(), perFixture=3, _operator=MagicMock(), session=session
    )

    assert len(result) == 1
    row = result[0]
    assert (row.home_club_name, row.away_club_name, row.status_short) == (
        "Fiorentina",
        "Cagliari",
        "FT",
    )
    [snapshot] = row.snapshots
    assert snapshot.source == "sportapi7"
    assert snapshot.minutes_before_kickoff == 30
    assert snapshot.warning_codes == ["sportapi_absences_only"]
    assert (snapshot.home_formation, snapshot.away_formation) == ("4-3-3", "4-3-2-1")
    # Per squadra (in ordine alfabetico del lato), prima i titolari, poi gli altri.
    assert [(p.side, p.name, p.mapped) for p in snapshot.players] == [
        ("away", "Titolare", True),
        ("away", "Panchinaro", False),
        ("home", "Assente", True),
    ]
    absent = next(p for p in snapshot.players if p.name == "Assente")
    assert absent.is_unavailable and absent.unavailability_label == "Muscle Injury"
    unmapped = [p.name for p in snapshot.players if not p.mapped]
    assert unmapped == ["Panchinaro"]


def test_a_fixture_without_kickoff_has_no_minutes() -> None:
    fixture = _fixture(kickoff=None)
    session = _session([fixture], [_snapshot(fixture.id, KICKOFF)])

    result = list_predicted_lineup_snapshots(
        roundId=uuid4(), perFixture=1, _operator=MagicMock(), session=session
    )

    assert result[0].snapshots[0].minutes_before_kickoff is None
