# ruff: noqa: F811
"""Formazione e partite spostate fuori dal turno (2/12/2026).

Una partita agganciata al turno viene spostata dal fornitore fuori dalle date del turno: i
calciatori dei due club non hanno più una partita nel turno, non si possono schierare e la
risposta di Formazione lo dice con il motivo ``fixture_moved``. Chi era già in formazione resta
(come per ogni calciatore senza partita) e la formazione si può salvare ancora.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from tests.integration.fantasy_lineups.test_lineup_turn_start_autofill import (
    _payload,
    _save,
    _url,
)
from tests.integration.fantasy_lineups.test_trade_overflow_lineup import (  # noqa: F401
    _headers,
    _trade_league,
    competition_ids,
    db_session,
)

from fantasy_lineups.availability import MOVED_FIXTURE_NOTE
from fantasy_turns.models import FantasyRoundFixture, MovedFixtureCase
from notifications.lock_reminder_service import LineupLockReminderService
from notifications.models import Notification
from sports_data.fixtures.models import Fixture
from sports_data.listone.models import RoleAssignment


def _first_fixture_of_round(db_session: Session, setup: dict) -> Fixture:
    db_session.expire_all()
    fixture = db_session.scalars(
        select(Fixture)
        .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == Fixture.id)
        .where(FantasyRoundFixture.round_id == UUID(setup["round_id"]))
        .order_by(Fixture.provider_id.asc())
    ).first()
    assert fixture is not None
    return fixture


def _move_fixture_out(db_session: Session, setup: dict) -> tuple[Fixture, set[UUID]]:
    """Il fornitore sposta la prima partita a fra 3 ore: fuori dalle date del turno."""
    fixture = _first_fixture_of_round(db_session, setup)
    clubs = {fixture.home_club_id, fixture.away_club_id}
    fixture.kickoff_at = datetime.now(UTC) + timedelta(hours=3)
    db_session.commit()
    athletes = set(
        db_session.scalars(
            select(RoleAssignment.athlete_id).where(RoleAssignment.club_id.in_(clubs))
        ).all()
    )
    return fixture, athletes


def _get(client: TestClient, setup: dict, team: str = "a") -> dict:
    response = client.get(_url(setup), headers=_headers(setup[f"token_{team}"]))
    assert response.status_code == 200, response.json()
    return response.json()


def test_players_of_the_moved_clubs_are_unavailable_with_the_reason(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl1", id_offset=8_100_000)
    _, moved_athletes = _move_fixture_out(db_session, setup)

    context = _get(client, setup)

    roster = {item["athleteId"]: item for item in context["roster"]}
    mine_moved = {str(a) for a in moved_athletes} & roster.keys()
    assert mine_moved  # la rosa ha giocatori di quei club
    for athlete_id in mine_moved:
        player = roster[athlete_id]
        assert player["selectionBlocked"] is True
        assert player["probableHint"] == "unavailable"
        assert player["probableNote"] == MOVED_FIXTURE_NOTE
        assert player["locked"] is False
    others = roster.keys() - mine_moved
    assert others
    for athlete_id in others:
        assert roster[athlete_id]["selectionBlocked"] is False
    assert set(context["unavailableReasons"]) == mine_moved
    assert set(context["unavailableReasons"].values()) == {"fixture_moved"}
    assert set(context["unavailableAthleteIds"]) == mine_moved
    # Il caso è in attesa e il blocco del turno non cade oggi.
    case = db_session.get(MovedFixtureCase, UUID(setup["round_id"]))
    assert case is not None and case.status == "pending"
    assert context["status"] == "open"
    assert datetime.fromisoformat(context["cutoffAt"]) > datetime.now(UTC) + timedelta(days=1)


def test_a_normal_turn_has_no_unavailable_reasons(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl2", id_offset=8_200_000)

    context = _get(client, setup)

    assert context["unavailableReasons"] == {}
    assert context["unavailableAthleteIds"] == []


def test_a_moved_player_cannot_enter_the_starters(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl3", id_offset=8_300_000)
    _, moved_athletes = _move_fixture_out(db_session, setup)
    payload = _payload(setup)
    role_of = setup["role_of"]
    starters = list(payload["starterAthleteIds"])
    bench = list(payload["benchAthleteIds"])
    # Scambio di posto fra un panchinaro spostato e un titolare dello stesso ruolo che gioca.
    swap = next(
        (bench_index, starter_index)
        for bench_index, bench_id in enumerate(bench)
        if UUID(bench_id) in moved_athletes
        for starter_index, starter_id in enumerate(starters)
        if UUID(starter_id) not in moved_athletes
        and role_of[UUID(starter_id)] == role_of[UUID(bench_id)]
    )
    bench_index, starter_index = swap
    starters[starter_index], bench[bench_index] = bench[bench_index], starters[starter_index]

    response = client.put(
        _url(setup),
        headers=_headers(setup["token_a"]),
        json={**payload, "starterAthleteIds": starters, "benchAthleteIds": bench},
    )

    assert response.status_code == 400
    assert response.json()["code"] == "player_unavailable"
    assert "spostata fuori da questo turno" in response.json()["message"]


def test_a_lineup_saved_before_the_move_keeps_its_players_and_can_be_saved_again(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl4", id_offset=8_400_000)
    payload = _payload(setup)
    _save(client, setup, payload)
    _, moved_athletes = _move_fixture_out(db_session, setup)
    starters = {UUID(item) for item in payload["starterAthleteIds"]}
    assert starters & moved_athletes  # il caso vero: titolari che non hanno più la partita

    context = _get(client, setup)

    saved_starters = {item["athleteId"] for item in context["lineup"]["starters"]}
    assert saved_starters == {str(item) for item in starters}
    assert saved_starters & set(context["unavailableReasons"])
    # Salvare di nuovo la stessa formazione resta possibile: nessun titolare nuovo.
    _save(client, setup, payload)


def test_the_decision_does_not_change_who_can_be_fielded(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """«Escludi quei giocatori» (anche a scadenza): gli stessi calciatori restano non inseribili."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl5", id_offset=8_500_000)
    _, moved_athletes = _move_fixture_out(db_session, setup)
    before = _get(client, setup)

    response = client.post(
        f"/leagues/{setup['league_id']}/partite-spostate/{setup['round_id']}/decisione",
        headers=_headers(setup["token_a"]),
        json={"policy": "exclude_players"},
    )
    assert response.status_code == 200, response.json()
    after = _get(client, setup)

    assert after["unavailableReasons"] == before["unavailableReasons"]
    assert set(after["unavailableReasons"]) <= {str(item) for item in moved_athletes}
    assert after["unavailableReasons"]


def test_no_lock_notice_for_a_fixture_moved_out_of_the_turn(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """«Blocco formazione in arrivo» non parte per una partita spostata fuori dal turno."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl6", id_offset=8_600_000)
    fixture = _first_fixture_of_round(db_session, setup)
    # La partita spostata comincia fra 20 minuti: il suo blocco (15 minuti prima) sarebbe imminente.
    fixture.kickoff_at = datetime.now(UTC) + timedelta(minutes=20)
    db_session.commit()
    _get(client, setup)  # la lettura di Formazione riconcilia il turno e tiene fuori la partita

    LineupLockReminderService(db_session).send_due_reminders(
        now=datetime.now(UTC), window_minutes=120
    )
    notes = db_session.scalars(
        select(Notification).where(
            Notification.dedup_key.startswith(f"lineup_lock_reminder:{setup['round_id']}")
        )
    ).all()

    assert notes == []
