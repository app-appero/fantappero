"""Partite spostate fuori dal turno: scelta, scadenza «pigra», percorsi e avvisi agli admin."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_turns.moved_fixtures_support import (
    World,
    build_world,
    create_league,
    link_of,
    register_and_login,
)

from database.enums import (
    FantasyRoundFixtureReason,
    FantasyTurnStatus,
    LeagueAuditAction,
    LeagueMemberRole,
)
from database.session import create_session_factory
from fantasy_turns.models import FantasyRound, MovedFixtureCase
from fantasy_turns.service import FantasyTurnService
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_membership import LeagueMembership
from notifications.league_context import league_round_number_for
from notifications.models import Notification
from sports_data.fixtures.models import Fixture


@pytest.fixture
def db_session(db_url: str, migrated_engine: object) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _reconcile(db_session: Session, world: World, *, now: datetime | None = None) -> bool:
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    changed = FantasyTurnService(db_session)._reconcile_cutoff(
        fantasy_round, now=now or datetime.now(UTC), actor_id=None, commit=True
    )
    db_session.expire_all()
    return changed


def _case(db_session: Session, world: World) -> MovedFixtureCase:
    db_session.expire_all()
    case = db_session.get(MovedFixtureCase, world.round_id)
    assert case is not None
    return case


def _notes(db_session: Session, user_id: UUID, template_key: str) -> list[Notification]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Notification)
            .where(Notification.user_id == user_id, Notification.template_key == template_key)
            .order_by(Notification.created_at.asc())
        ).all()
    )


def _url(world: World, suffix: str = "") -> str:
    return f"/leagues/{world.league_id}/partite-spostate{suffix}"


def _decide(client: TestClient, world: World, policy: str, *, member: bool = False):
    return client.post(
        _url(world, f"/{world.round_id}/decisione"),
        headers=world.member_headers if member else world.owner_headers,
        json={"policy": policy},
    )


def _detect(client: TestClient, db_session: Session, **kwargs) -> World:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED, **kwargs)
    _reconcile(db_session, world)
    return world


# --- scadenza «pigra» ------------------------------------------------------------------------


def test_after_the_deadline_the_system_applies_exclude_players(
    client: TestClient, db_session: Session
) -> None:
    world = _detect(client, db_session)
    case = _case(db_session, world)
    assert case.status == "pending"

    # Passato il calcio d'inizio spostato meno il margine: basta una riconciliazione del turno
    # (la stessa di una lettura di Formazione o del giro orario), nessun job al minuto.
    _reconcile(db_session, world, now=case.deadline_at + timedelta(minutes=1))

    case = _case(db_session, world)
    assert case.status == "decided"
    assert case.policy == "exclude_players"
    assert case.auto_applied is True
    assert case.decided_by_user_id is None
    assert case.decided_at is not None
    # Le partite restano fuori dal turno, con il motivo.
    for fixture_id in world.moved_fixture_ids:
        link = link_of(db_session, world, fixture_id)
        assert link.excluded_at is not None
        assert link.included_reason == FantasyRoundFixtureReason.MOVED_OUT
    # Un solo avviso «deciso dal sistema» all'admin.
    system = _notes(db_session, world.owner_id, "lega.partite_spostate_deciso")
    assert len(system) == 1
    assert system[0].title == "Partite spostate: deciso dal sistema"


def test_the_automatic_decision_is_idempotent(client: TestClient, db_session: Session) -> None:
    world = _detect(client, db_session)
    after = _case(db_session, world).deadline_at + timedelta(minutes=1)
    _reconcile(db_session, world, now=after)
    decided_at = _case(db_session, world).decided_at

    _reconcile(db_session, world, now=after + timedelta(hours=1))

    case = _case(db_session, world)
    assert case.decided_at == decided_at
    assert len(_notes(db_session, world.owner_id, "lega.partite_spostate_deciso")) == 1
    decided_audits = db_session.scalar(
        select(func.count(LeagueAuditEvent.id)).where(
            LeagueAuditEvent.league_id == world.league_id,
            LeagueAuditEvent.action == LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED,
        )
    )
    assert decided_audits == 1


def test_a_read_of_the_cases_applies_the_expired_deadline(
    client: TestClient, db_session: Session
) -> None:
    world = _detect(client, db_session)
    case = _case(db_session, world)
    case.deadline_at = datetime.now(UTC) - timedelta(minutes=1)
    db_session.commit()

    listed = client.get(_url(world), headers=world.owner_headers)

    assert listed.status_code == 200
    body = listed.json()["cases"][0]
    assert body["status"] == "decided"
    assert body["policy"] == "exclude_players"
    assert body["autoApplied"] is True
    assert body["decidedByName"] is None
    # La scelta dell'admin arriva tardi: il sistema aveva già deciso.
    late = _decide(client, world, "exclude_players")
    assert late.status_code == 409
    assert late.json()["code"] == "moved_fixtures_already_decided"


def test_the_member_status_read_also_applies_the_deadline(
    client: TestClient, db_session: Session
) -> None:
    world = _detect(client, db_session)
    case = _case(db_session, world)
    case.deadline_at = datetime.now(UTC) - timedelta(minutes=1)
    db_session.commit()

    status = client.get(_url(world, "/stato"), headers=world.member_headers)

    assert status.status_code == 200
    assert status.json()["pendingCount"] == 0
    assert status.json()["cases"][0]["status"] == "decided"


def test_a_deadline_already_passed_at_detection_decides_at_once_with_one_notice(
    client: TestClient, db_session: Session
) -> None:
    # La partita spostata comincia fra 10 minuti: meno del margine di blocco (15).
    world = _detect(client, db_session, moved_in_hours=10 / 60)

    case = _case(db_session, world)
    assert case.status == "decided"
    assert case.auto_applied is True
    assert _notes(db_session, world.owner_id, "lega.partite_spostate") == []
    assert len(_notes(db_session, world.owner_id, "lega.partite_spostate_deciso")) == 1


def test_the_deadline_follows_a_fixture_moved_again(
    client: TestClient, db_session: Session
) -> None:
    world = _detect(client, db_session)
    first = _case(db_session, world).deadline_at

    for fixture_id in world.moved_fixture_ids:
        fixture = db_session.get(Fixture, fixture_id)
        assert fixture is not None
        fixture.kickoff_at = fixture.kickoff_at + timedelta(hours=3)
    db_session.commit()
    _reconcile(db_session, world)

    assert _case(db_session, world).deadline_at == first + timedelta(hours=3)


def test_a_fixture_moved_back_inside_the_window_closes_the_pending_case(
    client: TestClient, db_session: Session
) -> None:
    world = _detect(client, db_session)
    for index, fixture_id in enumerate(world.moved_fixture_ids):
        fixture = db_session.get(Fixture, fixture_id)
        assert fixture is not None
        fixture.kickoff_at = world.window_start + timedelta(hours=40 + index)
    db_session.commit()

    _reconcile(db_session, world)

    assert db_session.get(MovedFixtureCase, world.round_id) is None
    for fixture_id in world.moved_fixture_ids:
        link = link_of(db_session, world, fixture_id)
        assert link.excluded_at is None
        assert link.moved_out_at is None
        assert link.included_reason == FantasyRoundFixtureReason.WINDOW


# --- percorsi --------------------------------------------------------------------------------


def test_the_admin_reads_the_case_with_the_two_options(
    client: TestClient, db_session: Session
) -> None:
    world = _detect(client, db_session)

    listed = client.get(_url(world), headers=world.owner_headers)

    assert listed.status_code == 200
    cases = listed.json()["cases"]
    assert len(cases) == 1
    body = cases[0]
    assert body["roundId"] == str(world.round_id)
    assert body["leagueId"] == str(world.league_id)
    assert body["roundNumber"] == 1
    # «Giornata» della lega, con la regola di sempre (`league_round_number_for`).
    assert body["leagueRoundNumber"] == league_round_number_for(
        db_session, world.league_id, body["roundNumber"]
    )
    assert body["status"] == "pending"
    assert body["policy"] is None
    assert body["decidedAt"] is None
    assert body["decidedByName"] is None
    assert body["autoApplied"] is False
    assert datetime.fromisoformat(body["windowStart"]) == world.window_start
    assert datetime.fromisoformat(body["windowEnd"]) == world.window_end
    assert datetime.fromisoformat(body["deadlineAt"]) == world.moved_kickoff - timedelta(minutes=15)
    assert {fixture["fixtureId"] for fixture in body["fixtures"]} == {
        str(item) for item in world.moved_fixture_ids
    }
    first = body["fixtures"][0]
    assert first["homeName"].startswith("Club ")
    assert first["awayName"].startswith("Club ")
    assert datetime.fromisoformat(first["kickoffAt"]) == world.moved_kickoff
    # Le scelte sono due, nell'ordine del patto, entrambe disponibili. «Schiera subito» (play_now)
    # non si usa per ora: l'elenco non lo contiene e nessun testo «Disponibile a breve».
    options = {item["policy"]: item for item in body["options"]}
    assert [item["policy"] for item in body["options"]] == ["skip_turn", "exclude_players"]
    assert options["exclude_players"] == {
        "policy": "exclude_players",
        "available": True,
        "unavailableReason": None,
    }
    assert options["skip_turn"] == {
        "policy": "skip_turn",
        "available": True,
        "unavailableReason": None,
    }
    assert "play_now" not in options
    assert "Disponibile a breve" not in str(body)


def test_a_simple_member_cannot_read_or_decide(client: TestClient, db_session: Session) -> None:
    world = _detect(client, db_session)

    assert client.get(_url(world), headers=world.member_headers).status_code == 403
    assert _decide(client, world, "exclude_players", member=True).status_code == 403
    assert _case(db_session, world).status == "pending"


def test_without_a_session_the_routes_are_closed(client: TestClient, db_session: Session) -> None:
    world = _detect(client, db_session)

    assert client.get(_url(world)).status_code == 401
    assert client.get(_url(world, "/stato")).status_code == 401
    assert (
        client.post(
            _url(world, f"/{world.round_id}/decisione"), json={"policy": "exclude_players"}
        ).status_code
        == 401
    )


def test_a_member_reads_the_light_status(client: TestClient, db_session: Session) -> None:
    world = _detect(client, db_session)

    status = client.get(_url(world, "/stato"), headers=world.member_headers)

    assert status.status_code == 200
    assert status.json() == {
        "pendingCount": 1,
        "cases": [
            {
                "roundId": str(world.round_id),
                "roundNumber": 1,
                "leagueRoundNumber": league_round_number_for(db_session, world.league_id, 1),
                "status": "pending",
                "policy": None,
                "fixturesCount": 2,
            }
        ],
    }
    # Anche l'admin può leggerlo, e una lega senza casi risponde con l'elenco vuoto.
    assert client.get(_url(world, "/stato"), headers=world.owner_headers).status_code == 200
    other = create_league(client, db_session, world.owner_token, "Lega senza partite spostate")
    base = f"/leagues/{other}/partite-spostate"
    empty = client.get(f"{base}/stato", headers=world.owner_headers)
    assert empty.json() == {"pendingCount": 0, "cases": []}
    assert client.get(base, headers=world.owner_headers).json() == {"cases": []}


def test_the_admin_decides_exclude_players(client: TestClient, db_session: Session) -> None:
    world = _detect(client, db_session)

    response = _decide(client, world, "exclude_players")

    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["status"] == "decided"
    assert body["policy"] == "exclude_players"
    assert body["autoApplied"] is False
    assert body["decidedByName"] == "Admin"
    assert body["decidedAt"] is not None
    case = _case(db_session, world)
    assert case.status == "decided"
    assert case.decided_by_user_id == world.owner_id
    assert case.auto_applied is False
    # Resta tutto com'era: partite fuori dal turno, turno in programma e non «saltato».
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    assert fantasy_round.status == FantasyTurnStatus.SCHEDULED
    for fixture_id in world.moved_fixture_ids:
        assert link_of(db_session, world, fixture_id).excluded_at is not None
    # Registro di controllo: rilevamento e decisione.
    actions = set(
        db_session.scalars(
            select(LeagueAuditEvent.action).where(LeagueAuditEvent.league_id == world.league_id)
        ).all()
    )
    assert LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED in actions
    assert LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED in actions
    # Lo stato dei membri ora dice «deciso».
    status = client.get(_url(world, "/stato"), headers=world.member_headers).json()
    assert status["pendingCount"] == 0
    assert status["cases"][0]["status"] == "decided"
    assert status["cases"][0]["policy"] == "exclude_players"


def test_a_decision_already_taken_cannot_be_changed(
    client: TestClient, db_session: Session
) -> None:
    world = _detect(client, db_session)
    assert _decide(client, world, "exclude_players").status_code == 200

    again = _decide(client, world, "exclude_players")
    other = _decide(client, world, "play_now")

    assert again.status_code == 409
    assert again.json()["code"] == "moved_fixtures_already_decided"
    assert again.json()["message"] == "La scelta è già stata fatta e non si può cambiare."
    assert other.status_code == 409
    assert _case(db_session, world).policy == "exclude_players"


@pytest.mark.parametrize("policy", ["play_now"])
def test_a_choice_not_in_use_answers_409(
    client: TestClient, db_session: Session, policy: str
) -> None:
    world = _detect(client, db_session)

    response = _decide(client, world, policy)

    assert response.status_code == 409
    assert response.json()["message"] == "Questa scelta non è disponibile per questo turno."
    assert response.json()["code"] == "moved_fixtures_policy_unavailable"
    # Il caso resta in attesa e si può ancora scegliere.
    assert _case(db_session, world).status == "pending"
    assert _decide(client, world, "exclude_players").status_code == 200


def test_decision_errors(client: TestClient, db_session: Session) -> None:
    world = _detect(client, db_session)

    unknown = client.post(
        _url(world, f"/{uuid4()}/decisione"),
        headers=world.owner_headers,
        json={"policy": "exclude_players"},
    )
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "moved_fixtures_case_not_found"
    invalid = _decide(client, world, "tutto_a_posto")
    assert invalid.status_code == 422
    # L'admin di un'altra lega non decide per questa.
    stranger_token, _ = register_and_login(client, "stranger")
    foreign = client.post(
        _url(world, f"/{world.round_id}/decisione"),
        headers={"Authorization": f"Bearer {stranger_token}"},
        json={"policy": "exclude_players"},
    )
    assert foreign.status_code in (403, 404)
    assert _case(db_session, world).status == "pending"


# --- avvisi agli admin -----------------------------------------------------------------------


def test_the_admins_get_one_notice_per_case_with_the_fixtures_and_the_hours(
    client: TestClient, db_session: Session
) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED, moved_in_hours=8)
    second_token, second_admin = register_and_login(client, "coadmin")
    del second_token
    db_session.add(
        LeagueMembership(
            league_id=world.league_id, user_id=second_admin, role=LeagueMemberRole.OWNER
        )
    )
    db_session.commit()

    _reconcile(db_session, world)
    _reconcile(db_session, world)
    _reconcile(db_session, world)

    for admin_id in (world.owner_id, second_admin):
        notes = _notes(db_session, admin_id, "lega.partite_spostate")
        assert len(notes) == 1
        note = notes[0]
        assert note.title == "Partite spostate: scegli cosa fare"
        assert note.category.value == "formazione"
        assert (
            note.deep_link == f"/lega/amministrazione?vai=partite-spostate&lega={world.league_id}"
        )
        assert note.dedup_key == f"moved_fixtures:{world.round_id}:{admin_id}"
        assert "Giornata 1 (turno europeo 1)" in note.body
        assert "entro 8 ore" in note.body or "entro 7 ore" in note.body
        assert "–" in note.body  # i nomi delle partite: «Casa–Ospite»
        assert note.template_version == 1
    # Il membro semplice non riceve nulla.
    assert _notes(db_session, world.member_id, "lega.partite_spostate") == []
    assert _notes(db_session, world.member_id, "lega.partite_spostate_deciso") == []


def test_an_admin_decision_notifies_the_other_admins_only(
    client: TestClient, db_session: Session
) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)
    _, second_admin = register_and_login(client, "coadmin")
    db_session.add(
        LeagueMembership(
            league_id=world.league_id, user_id=second_admin, role=LeagueMemberRole.OWNER
        )
    )
    db_session.commit()
    _reconcile(db_session, world)

    assert _decide(client, world, "exclude_players").status_code == 200

    assert _notes(db_session, world.owner_id, "lega.partite_spostate_deciso") == []
    notes = _notes(db_session, second_admin, "lega.partite_spostate_deciso")
    assert len(notes) == 1
    assert notes[0].title == "Partite spostate: scelta fatta"
    assert "Admin" in notes[0].body
    assert "Escludi quei giocatori" in notes[0].body
    assert _notes(db_session, world.member_id, "lega.partite_spostate_deciso") == []


def test_the_system_decision_notifies_every_admin(client: TestClient, db_session: Session) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)
    _, second_admin = register_and_login(client, "coadmin")
    db_session.add(
        LeagueMembership(
            league_id=world.league_id, user_id=second_admin, role=LeagueMemberRole.OWNER
        )
    )
    db_session.commit()
    _reconcile(db_session, world)
    _reconcile(db_session, world, now=_case(db_session, world).deadline_at + timedelta(minutes=1))

    for admin_id in (world.owner_id, second_admin):
        notes = _notes(db_session, admin_id, "lega.partite_spostate_deciso")
        assert len(notes) == 1
        assert notes[0].title == "Partite spostate: deciso dal sistema"
        assert "Escludi quei giocatori" in notes[0].body
