"""«Salta il turno» per le partite spostate: decisione, calendario che scala, avvisi, a secco."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_turns.moved_fixtures_skip_support import (
    CalendarWorld,
    build_calendar_world,
    calendar_snapshot,
)
from tests.integration.fantasy_turns.moved_fixtures_support import World, link_of

from database.enums import (
    FantasyModule,
    FantasyRoundFixtureReason,
    FantasyTurnStatus,
    LeagueAuditAction,
    LeagueMemberRole,
    NotificationCategory,
)
from database.session import create_session_factory
from fantasy_lineups.models import LineupSubmission
from fantasy_turns.live_pipeline import process_live_fantasy_rounds, select_live_rounds
from fantasy_turns.models import FantasyRound, MovedFixtureCase
from fantasy_turns.moved_fixtures_skip import (
    REASON_ALREADY_SKIPPED,
    REASON_CALENDAR_LOCKED,
    REASON_NOT_ENOUGH_WINDOWS,
    REASON_TURN_STARTED,
    SKIP_REASON,
    apply_skip,
    plan_skip,
)
from fantasy_turns.service import FantasyTurnService
from leagues.calendar_planning import plan_calendar
from leagues.calendar_service import LeagueCalendarService
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_calendar import (
    LeagueCalendar,
    LeagueCalendarRoundWindow,
    LeagueCalendarSlot,
)
from leagues.models.league_membership import LeagueMembership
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


def _url(world: World, suffix: str = "") -> str:
    return f"/leagues/{world.league_id}/partite-spostate{suffix}"


def _decide(client: TestClient, world: World, policy: str, *, member: bool = False):
    return client.post(
        _url(world, f"/{world.round_id}/decisione"),
        headers=world.member_headers if member else world.owner_headers,
        json={"policy": policy},
    )


def _skip_option(client: TestClient, world: World) -> dict:
    listed = client.get(_url(world), headers=world.owner_headers)
    assert listed.status_code == 200, listed.json()
    options = {item["policy"]: item for item in listed.json()["cases"][0]["options"]}
    return options["skip_turn"]


def _notes(db_session: Session, user_id: UUID, template_key: str) -> list[Notification]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Notification)
            .where(Notification.user_id == user_id, Notification.template_key == template_key)
            .order_by(Notification.created_at.asc())
        ).all()
    )


def _case(db_session: Session, world: World) -> MovedFixtureCase:
    db_session.expire_all()
    case = db_session.get(MovedFixtureCase, world.round_id)
    assert case is not None
    return case


def _round(db_session: Session, cw: CalendarWorld, number: int) -> FantasyRound:
    db_session.expire_all()
    fantasy_round = db_session.get(FantasyRound, cw.rounds[number])
    assert fantasy_round is not None
    return fantasy_round


def _audits(db_session: Session, world: World, action: LeagueAuditAction) -> list[LeagueAuditEvent]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(LeagueAuditEvent)
            .where(LeagueAuditEvent.league_id == world.league_id, LeagueAuditEvent.action == action)
            .order_by(LeagueAuditEvent.created_at.asc())
        ).all()
    )


def _detect(client: TestClient, db_session: Session, **kwargs) -> CalendarWorld:
    cw = build_calendar_world(client, db_session, **kwargs)
    _reconcile(db_session, cw.world)
    return cw


def _promote_member_to_admin(db_session: Session, world: World) -> None:
    db_session.execute(
        update(LeagueMembership)
        .where(
            LeagueMembership.league_id == world.league_id,
            LeagueMembership.user_id == world.member_id,
        )
        .values(role=LeagueMemberRole.OWNER)
    )
    db_session.commit()


def _windows_by_number(snapshot: dict) -> dict[int, tuple]:
    return {row[0]: row[3:] for row in snapshot["windows"]}


# --- simulazione a secco e disponibilità -----------------------------------------------------


def test_the_availability_check_writes_nothing(client: TestClient, db_session: Session) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)
    audits_before = db_session.scalar(
        select(func.count(LeagueAuditEvent.id)).where(
            LeagueAuditEvent.league_id == cw.world.league_id
        )
    )
    fantasy_round = _round(db_session, cw, cw.turn_number)
    round_state = (fantasy_round.status, fantasy_round.skip_reason, fantasy_round.updated_at)

    plan = plan_skip(db_session, fantasy_round, now=datetime.now(UTC))

    assert plan.available is True
    assert plan.reason is None
    assert [(move.from_number, move.to_number) for move in plan.moves] == [(3, 4), (4, 5), (5, 6)]
    # Nessuna scrittura: nemmeno in memoria (nessun oggetto nuovo, modificato o cancellato).
    assert not db_session.new
    assert not db_session.dirty
    assert not db_session.deleted
    # E nemmeno quando a chiederlo è l'elenco dell'admin (GET).
    option = _skip_option(client, cw.world)
    assert option == {"policy": "skip_turn", "available": True, "unavailableReason": None}
    fantasy_round = _round(db_session, cw, cw.turn_number)
    assert (
        fantasy_round.status,
        fantasy_round.skip_reason,
        fantasy_round.updated_at,
    ) == round_state
    assert calendar_snapshot(db_session, cw.calendar_id) == before
    audits_after = db_session.scalar(
        select(func.count(LeagueAuditEvent.id)).where(
            LeagueAuditEvent.league_id == cw.world.league_id
        )
    )
    assert audits_after == audits_before
    # Le altre due scelte non cambiano: «Escludi» sì, «Schiera subito» ancora no.
    listed = client.get(_url(cw.world), headers=cw.world.owner_headers).json()["cases"][0]
    options = {item["policy"]: item for item in listed["options"]}
    assert options["exclude_players"]["available"] is True
    assert options["play_now"]["available"] is False


def test_no_room_at_the_end_of_the_season_makes_the_choice_unavailable(
    client: TestClient, db_session: Session
) -> None:
    # Il calendario copre tutte le finestre fino a fine stagione (1:1): l'ultima giornata, spostata
    # di una, non troverebbe una finestra.
    cw = _detect(client, db_session, spare=0)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)

    option = _skip_option(client, cw.world)

    assert option["available"] is False
    assert option["unavailableReason"] == REASON_NOT_ENOUGH_WINDOWS
    assert (
        option["unavailableReason"]
        == "Non ci sono abbastanza finestre giocabili fino a fine stagione."
    )
    response = _decide(client, cw.world, "skip_turn")
    assert response.status_code == 409
    assert response.json()["code"] == "moved_fixtures_policy_unavailable"
    assert response.json()["message"] == REASON_NOT_ENOUGH_WINDOWS
    # Non è cambiato niente: il turno resta com'era, il calendario e il caso pure.
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert calendar_snapshot(db_session, cw.calendar_id) == before
    assert _case(db_session, cw.world).status == "pending"
    assert _decide(client, cw.world, "exclude_players").status_code == 200


def test_a_historic_calendar_by_number_is_not_editable(
    client: TestClient, db_session: Session
) -> None:
    # Calendario «storico»: nessuna mappa giornata → finestra, la giornata N è il turno N.
    cw = _detect(client, db_session, anchored=False)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)

    option = _skip_option(client, cw.world)

    assert option["available"] is False
    assert option["unavailableReason"] == "Calendario non modificabile per questa lega."
    response = _decide(client, cw.world, "skip_turn")
    assert response.status_code == 409
    assert response.json()["message"] == REASON_CALENDAR_LOCKED
    assert response.json()["code"] == "moved_fixtures_policy_unavailable"
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert calendar_snapshot(db_session, cw.calendar_id) == before


def test_a_played_round_in_the_chain_makes_the_calendar_not_editable(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    # Una giornata successiva ha già un risultato calcolato: nulla di giocato deve cambiare.
    db_session.execute(
        update(LeagueCalendarSlot)
        .where(
            LeagueCalendarSlot.calendar_id == cw.calendar_id,
            LeagueCalendarSlot.round_number == cw.turn_number + 1,
        )
        .values(result_computed_at=datetime.now(UTC))
    )
    db_session.commit()

    option = _skip_option(client, cw.world)

    assert option["available"] is False
    assert option["unavailableReason"] == REASON_CALENDAR_LOCKED


def test_a_gap_in_the_windows_makes_the_calendar_not_editable(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    # Il turno dopo quello spostato è giocabile ma non ha la sua giornata (calendario non in pari):
    # le finestre delle giornate non sono consecutive e non si può garantire nulla.
    db_session.execute(
        delete(LeagueCalendarRoundWindow).where(
            LeagueCalendarRoundWindow.calendar_id == cw.calendar_id,
            LeagueCalendarRoundWindow.round_number == cw.turn_number + 1,
        )
    )
    db_session.execute(
        delete(LeagueCalendarSlot).where(
            LeagueCalendarSlot.calendar_id == cw.calendar_id,
            LeagueCalendarSlot.round_number == cw.turn_number + 1,
        )
    )
    db_session.commit()

    option = _skip_option(client, cw.world)

    assert option["available"] is False
    assert option["unavailableReason"] == REASON_CALENDAR_LOCKED


def test_a_mapped_turn_already_skipped_makes_the_calendar_not_editable(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    later = _round(db_session, cw, cw.turn_number + 1)
    later.status = FantasyTurnStatus.SKIPPED
    later.skip_reason = "Soglia non raggiunta: 3 partite eleggibili su 10 richieste."
    db_session.commit()

    option = _skip_option(client, cw.world)

    assert option["available"] is False
    assert option["unavailableReason"] == REASON_CALENDAR_LOCKED


def test_without_a_calendar_the_turn_can_be_skipped_with_nothing_to_move(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session, with_calendar=False)
    assert _skip_option(client, cw.world)["available"] is True

    response = _decide(client, cw.world, "skip_turn")

    assert response.status_code == 200, response.json()
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SKIPPED
    # Il testo dice solo che il turno non si gioca: nessuna giornata scala.
    notice = _notes(db_session, cw.world.member_id, "turni.saltato_admin")
    assert len(notice) == 1
    assert notice[0].title == f"Turno {cw.turn_number} saltato"


# --- la scelta -------------------------------------------------------------------------------


def test_skip_turn_makes_the_turn_skipped_and_shifts_only_the_unplayed_rounds(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)
    before_windows = _windows_by_number(before)
    old_slots = {slot_id: number for number, slot_id in cw.slot_ids.items()}
    played_before = [row for row in before["slots"] if row[0] <= 2]
    rounds_before = {
        number: (row.number, row.window_start_at, row.window_end_at, row.kind)
        for number in cw.rounds
        for row in [_round(db_session, cw, number)]
    }

    response = _decide(client, cw.world, "skip_turn")

    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["status"] == "decided"
    assert body["policy"] == "skip_turn"
    assert body["autoApplied"] is False
    assert body["decidedByName"] == "Admin"

    # Il turno è «saltato» con il motivo, come per la soglia: l'interfaccia mostra «Turno saltato».
    fantasy_round = _round(db_session, cw, cw.turn_number)
    assert fantasy_round.status == FantasyTurnStatus.SKIPPED
    assert fantasy_round.skip_reason == "Partite spostate: turno saltato dall'admin"
    assert fantasy_round.skip_reason == SKIP_REASON
    assert fantasy_round.cutoff_at is None
    # I turni mantengono numero e finestra (scalano solo le giornate del calendario).
    for number, (n, start, end, kind) in rounds_before.items():
        row = _round(db_session, cw, number)
        assert (row.number, row.window_start_at, row.window_end_at, row.kind) == (
            n,
            start,
            end,
            kind,
        )

    after = calendar_snapshot(db_session, cw.calendar_id)
    # Giornate giocate: identiche, riga per riga (risultati compresi).
    assert [row for row in after["slots"] if row[0] <= 2] == played_before
    for number in (1, 2):
        assert _windows_by_number(after)[number] == before_windows[number]
    # Giornate da giocare: la giornata del turno saltato passa alla finestra seguente, a catena.
    after_slot_numbers = {row[2]: row[0] for row in after["slots"]}
    assert {old_slots[slot_id]: number for slot_id, number in after_slot_numbers.items()} == {
        1: 1,
        2: 2,
        3: 4,
        4: 5,
        5: 6,
    }
    after_windows = _windows_by_number(after)
    for old, new in ((3, 4), (4, 5), (5, 6)):
        host = _round(db_session, cw, new)
        assert after_windows[new][0] == host.window_start_at
        assert after_windows[new][1] == host.window_end_at
        assert after_windows[new][2] == host.kind.value
    # Il turno saltato non ospita più nessuna giornata.
    assert 3 not in after_windows
    assert after["round_count"] == before["round_count"]
    assert after["matchup_count"] == before["matchup_count"]
    # Le giornate spostate tengono la loro posizione nel ciclo (stessa rotazione degli scontri).
    before_cycles = {row[0]: row[1:3] for row in before["windows"]}
    after_cycles = {row[0]: row[1:3] for row in after["windows"]}
    assert [after_cycles[number] for number in (4, 5, 6)] == [before_cycles[n] for n in (3, 4, 5)]


def _assert_calendar_is_what_generate_would_produce(db_session: Session, cw: CalendarWorld) -> dict:
    """Il calendario è quello che «Genera calendario» darebbe oggi, ed è già a regime."""
    assert cw.calendar_id is not None
    db_session.expire_all()
    league = db_session.get(League, cw.world.league_id)
    assert league is not None
    service = LeagueCalendarService(db_session)
    # 1. «Genera calendario» oggi, dalle finestre giocabili (il turno saltato non c'è più), dà
    # esattamente lo stesso abbinamento giornata → finestra e gli stessi scontri.
    plan = plan_calendar(cw.membership_ids, service.build_windows(league))
    number_by_window = {
        (row.window_start_at, row.window_end_at): row.number
        for row in service._european_rounds(league)
    }
    expected_windows = {
        number_by_window[(planned.window_start_at, planned.window_end_at)]: (
            planned.window_start_at,
            planned.window_end_at,
        )
        for planned in plan.rounds
    }
    snapshot = calendar_snapshot(db_session, cw.calendar_id)
    assert {row[0]: (row[3], row[4]) for row in snapshot["windows"]} == expected_windows
    local_to_absolute = {
        planned.round_number: number_by_window[(planned.window_start_at, planned.window_end_at)]
        for planned in plan.rounds
    }
    expected_matchups = {
        (local_to_absolute[slot.round_number], slot.home_membership_id, slot.away_membership_id)
        for slot in plan.slots
    }
    assert {(row[0], row[3], row[4]) for row in snapshot["slots"]} == expected_matchups
    # 2. Il calendario non risulta «non aggiornato».
    assert service.is_stale(cw.world.league_id) is False
    # 3. Riallineare i numeri e aggiungere le giornate mancanti («Aggiorna calendario») non cambia
    # niente: lo stato è già a regime.
    assert service.realign_round_numbers(league) == 0
    assert service.extend_to_european_turns(league) == 0
    db_session.commit()
    after = calendar_snapshot(db_session, cw.calendar_id)
    assert after["windows"] == snapshot["windows"]
    assert after["slots"] == snapshot["slots"]
    return after


def test_after_the_skip_the_calendar_is_what_generate_would_produce(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert _decide(client, cw.world, "skip_turn").status_code == 200

    _assert_calendar_is_what_generate_would_produce(db_session, cw)


def test_a_second_skipped_turn_scales_the_calendar_again(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session, after=3, spare=2)
    assert cw.calendar_id is not None
    assert _decide(client, cw.world, "skip_turn").status_code == 200
    # Un altro turno, più avanti, viene saltato allo stesso modo (qui direttamente sul servizio).
    later = _round(db_session, cw, cw.turn_number + 2)
    plan = plan_skip(db_session, later, now=datetime.now(UTC))
    assert plan.available is True
    assert [(move.from_number, move.to_number) for move in plan.moves] == [(5, 6), (6, 7), (7, 8)]
    apply_skip(db_session, later, plan, now=datetime.now(UTC))
    db_session.commit()

    _assert_calendar_is_what_generate_would_produce(db_session, cw)
    # Ora non c'è più nessuna finestra libera in fondo: un terzo salto non è disponibile.
    last = _round(db_session, cw, cw.turn_number + 5)
    assert plan_skip(db_session, last, now=datetime.now(UTC)).available is False


def test_an_error_in_the_middle_leaves_everything_as_it_was(
    client: TestClient, db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)

    def _boom(*_args: object, **_kwargs: object) -> None:
        raise RuntimeError("avviso non inviato")

    monkeypatch.setattr("fantasy_turns.moved_fixtures_skip.notify_turn_skipped_by_admin", _boom)
    with pytest.raises(RuntimeError):
        _decide(client, cw.world, "skip_turn")

    # Una sola transazione: turno, calendario, scelta e registro di controllo restano com'erano.
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert _round(db_session, cw, cw.turn_number).skip_reason is None
    assert calendar_snapshot(db_session, cw.calendar_id) == before
    assert _case(db_session, cw.world).status == "pending"
    assert (
        _audits(db_session, cw.world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED) == []
    )


def test_nothing_else_is_modified_by_the_skip(client: TestClient, db_session: Session) -> None:
    cw = _detect(client, db_session)
    team_lineup_before = db_session.scalar(select(func.count(LineupSubmission.id)))
    fixtures_before = {
        fixture.id: (
            fixture.kickoff_at,
            fixture.status_short,
            fixture.home_goals,
            fixture.away_goals,
        )
        for fixture in db_session.scalars(select(Fixture)).all()
    }

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    db_session.expire_all()
    assert db_session.scalar(select(func.count(LineupSubmission.id))) == team_lineup_before
    for fixture in db_session.scalars(select(Fixture)).all():
        assert (
            fixture.kickoff_at,
            fixture.status_short,
            fixture.home_goals,
            fixture.away_goals,
        ) == fixtures_before[fixture.id]
    # Le partite spostate restano escluse dal turno (come erano).
    for fixture_id in cw.world.moved_fixture_ids:
        link = link_of(db_session, cw.world, fixture_id)
        assert link.excluded_at is not None
        assert link.included_reason == FantasyRoundFixtureReason.MOVED_OUT
    # Registro di controllo: una sola scelta, con le giornate spostate.
    decided = _audits(db_session, cw.world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED)
    assert len(decided) == 1
    details = decided[0].details
    assert details["policy"] == "skip_turn"
    assert details["autoApplied"] is False
    assert details["calendarShifted"] is True
    assert [(item["fromRound"], item["toRound"]) for item in details["shiftedRounds"]] == [
        (3, 4),
        (4, 5),
        (5, 6),
    ]
    assert decided[0].actor_id == cw.world.owner_id


def test_the_decision_is_idempotent_and_final(client: TestClient, db_session: Session) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    assert _decide(client, cw.world, "skip_turn").status_code == 200
    snapshot = calendar_snapshot(db_session, cw.calendar_id)

    again = _decide(client, cw.world, "skip_turn")
    other = _decide(client, cw.world, "exclude_players")
    third = _decide(client, cw.world, "play_now")

    for response in (again, other, third):
        assert response.status_code == 409
        assert response.json()["code"] == "moved_fixtures_already_decided"
        assert response.json()["message"] == "La scelta è già stata fatta e non si può cambiare."
    # Il calendario non si sposta una seconda volta, e le notifiche non si ripetono.
    assert calendar_snapshot(db_session, cw.calendar_id) == snapshot
    assert len(_notes(db_session, cw.world.member_id, "turni.saltato_admin")) == 1
    assert (
        len(_audits(db_session, cw.world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED))
        == 1
    )
    # E il turno non torna in programma da solo, nemmeno con le partite che bastano (soglia ok).
    service = FantasyTurnService(db_session)
    league = db_session.get(League, cw.world.league_id)
    assert league is not None
    service._reevaluate_future_rounds_threshold(
        league, now=datetime.now(UTC), actor_id=None, auto_open=True
    )
    db_session.commit()
    fantasy_round = _round(db_session, cw, cw.turn_number)
    assert fantasy_round.status == FantasyTurnStatus.SKIPPED
    assert fantasy_round.skip_reason == SKIP_REASON
    assert (
        plan_skip(db_session, fantasy_round, now=datetime.now(UTC)).reason == REASON_ALREADY_SKIPPED
    )


def test_a_simple_member_cannot_skip_the_turn(client: TestClient, db_session: Session) -> None:
    cw = _detect(client, db_session)

    assert _decide(client, cw.world, "skip_turn", member=True).status_code == 403

    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert _case(db_session, cw.world).status == "pending"


def test_an_open_turn_without_lineups_goes_to_skipped(
    client: TestClient, db_session: Session
) -> None:
    cw = build_calendar_world(client, db_session, status=FantasyTurnStatus.OPEN)
    _reconcile(db_session, cw.world)
    # Il blocco giusto è lontano: nessuno ha formazioni, il turno è tornato «in programma» per la
    # tenuta delle partite spostate; lo riapriamo a mano come nel caso «aperto».
    fantasy_round = _round(db_session, cw, cw.turn_number)
    fantasy_round.status = FantasyTurnStatus.OPEN
    fantasy_round.opens_at = datetime.now(UTC)
    db_session.add(
        Notification(
            user_id=cw.world.member_id,
            category=NotificationCategory.FORMAZIONE,
            template_key="turni.aperto",
            template_version=1,
            dedup_key=f"turn_opened:{cw.world.round_id}:{cw.world.member_id}",
            title="Turno aperto",
            body="Schiera la formazione.",
        )
    )
    db_session.commit()

    response = _decide(client, cw.world, "skip_turn")

    assert response.status_code == 200, response.json()
    fantasy_round = _round(db_session, cw, cw.turn_number)
    assert fantasy_round.status == FantasyTurnStatus.SKIPPED
    # L'avviso «Turno aperto» di un turno che non si gioca si ritira: resta solo «Turno saltato».
    assert _notes(db_session, cw.world.member_id, "turni.aperto") == []
    assert len(_notes(db_session, cw.world.member_id, "turni.saltato_admin")) == 1


def test_saved_lineups_stay_but_a_skipped_turn_is_never_calculated(
    client: TestClient, db_session: Session
) -> None:
    from fantasy_teams.models import FantasyTeam

    cw = build_calendar_world(client, db_session, status=FantasyTurnStatus.OPEN)
    _reconcile(db_session, cw.world)
    fantasy_round = _round(db_session, cw, cw.turn_number)
    fantasy_round.status = FantasyTurnStatus.OPEN
    fantasy_round.opens_at = datetime.now(UTC)
    team = db_session.scalars(
        select(FantasyTeam).where(FantasyTeam.league_id == cw.world.league_id)
    ).first()
    assert team is not None
    submission = LineupSubmission(
        league_id=cw.world.league_id,
        round_id=cw.world.round_id,
        fantasy_team_id=team.id,
        submitted_by_user_id=cw.world.owner_id,
        module=FantasyModule.M433,
        revision=1,
        submitted_at=datetime.now(UTC),
    )
    db_session.add(submission)
    db_session.commit()
    submission_id = submission.id

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    db_session.expire_all()
    # La formazione salvata resta com'è.
    kept = db_session.get(LineupSubmission, submission_id)
    assert kept is not None
    assert kept.revision == 1
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SKIPPED
    # E il calcolo dei risultati ignora il turno saltato, anche con una partita già iniziata.
    inside = db_session.get(Fixture, cw.world.inside_fixture_ids[0])
    assert inside is not None
    inside.status_short = "2H"
    db_session.commit()
    assert select_live_rounds(db_session) == []
    result = process_live_fantasy_rounds(db_session)
    assert result.rounds_considered == 0
    assert result.rounds_processed == 0


def test_the_skip_is_accepted_after_the_automatic_exclusion_once(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    _promote_member_to_admin(db_session, cw.world)
    # Il sistema ha già escluso i giocatori perché nessuno ha scelto in tempo.
    case = _case(db_session, cw.world)
    _reconcile(db_session, cw.world, now=case.deadline_at + timedelta(minutes=1))
    case = _case(db_session, cw.world)
    assert (case.status, case.policy, case.auto_applied) == ("decided", "exclude_players", True)
    # Le opzioni dicono che «Salta il turno» si può ancora scegliere.
    assert _skip_option(client, cw.world)["available"] is True

    response = _decide(client, cw.world, "skip_turn")

    assert response.status_code == 200, response.json()
    body = response.json()
    assert body["policy"] == "skip_turn"
    assert body["autoApplied"] is False
    assert body["decidedByName"] == "Admin"
    case = _case(db_session, cw.world)
    assert (case.policy, case.auto_applied, case.decided_by_user_id) == (
        "skip_turn",
        False,
        cw.world.owner_id,
    )
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SKIPPED
    # Il registro di controllo ha la scelta automatica e poi quella dell'admin (che la sostituisce).
    decided = _audits(db_session, cw.world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED)
    assert [item.details["policy"] for item in decided] == ["exclude_players", "skip_turn"]
    assert decided[1].details["replacesAutomatic"] is True
    # Gli altri admin ricevono «deciso dal sistema» e poi anche «scelta fatta» (dedup distinto).
    other_admin = _notes(db_session, cw.world.member_id, "lega.partite_spostate_deciso")
    assert [note.title for note in other_admin] == [
        "Partite spostate: deciso dal sistema",
        "Partite spostate: scelta fatta",
    ]
    # Una sola volta: la seconda scelta è 409, qualunque essa sia.
    for policy in ("skip_turn", "exclude_players"):
        again = _decide(client, cw.world, policy)
        assert again.status_code == 409
        assert again.json()["code"] == "moved_fixtures_already_decided"


def test_after_the_automatic_exclusion_only_skip_turn_can_still_be_chosen(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    case = _case(db_session, cw.world)
    _reconcile(db_session, cw.world, now=case.deadline_at + timedelta(minutes=1))

    same = _decide(client, cw.world, "exclude_players")
    play = _decide(client, cw.world, "play_now")

    for response in (same, play):
        assert response.status_code == 409
        assert response.json()["code"] == "moved_fixtures_already_decided"
    assert _case(db_session, cw.world).policy == "exclude_players"


def test_once_the_turn_has_started_the_automatic_choice_is_final(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    case = _case(db_session, cw.world)
    _reconcile(db_session, cw.world, now=case.deadline_at + timedelta(minutes=1))
    # Il turno è iniziato: il blocco è trascorso.
    fantasy_round = _round(db_session, cw, cw.turn_number)
    fantasy_round.cutoff_at = datetime.now(UTC) - timedelta(minutes=5)
    db_session.commit()

    option = _skip_option(client, cw.world)
    response = _decide(client, cw.world, "skip_turn")

    assert option["available"] is False
    assert option["unavailableReason"] == "La scelta è già stata fatta e non si può cambiare."
    assert response.status_code == 409
    assert response.json()["code"] == "moved_fixtures_already_decided"
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert _case(db_session, cw.world).policy == "exclude_players"


def test_a_started_turn_cannot_be_skipped_while_the_case_is_pending(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    fantasy_round = _round(db_session, cw, cw.turn_number)
    fantasy_round.cutoff_at = datetime.now(UTC) - timedelta(minutes=5)
    db_session.commit()

    option = _skip_option(client, cw.world)
    response = _decide(client, cw.world, "skip_turn")

    assert option["available"] is False
    assert option["unavailableReason"] == REASON_TURN_STARTED
    assert response.status_code == 409
    assert response.json()["code"] == "moved_fixtures_policy_unavailable"
    assert response.json()["message"] == REASON_TURN_STARTED


# --- avvisi ----------------------------------------------------------------------------------


def test_members_get_one_notice_and_the_other_admin_the_choice_made(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    _promote_member_to_admin(db_session, cw.world)

    assert _decide(client, cw.world, "skip_turn").status_code == 200
    assert _decide(client, cw.world, "skip_turn").status_code == 409

    owner = _notes(db_session, cw.world.owner_id, "turni.saltato_admin")
    member = _notes(db_session, cw.world.member_id, "turni.saltato_admin")
    assert len(owner) == 1
    assert len(member) == 1
    notice = member[0]
    assert notice.title == f"Turno {cw.turn_number} saltato: le giornate successive scalano di una"
    assert "saltare il turno" in notice.body
    assert notice.deep_link == f"/turni?lega={cw.world.league_id}"
    # L'altro admin riceve anche «scelta fatta»; chi ha scelto no.
    other_admin = _notes(db_session, cw.world.member_id, "lega.partite_spostate_deciso")
    assert [note.title for note in other_admin] == ["Partite spostate: scelta fatta"]
    assert "Salta il turno" in other_admin[0].body
    assert _notes(db_session, cw.world.owner_id, "lega.partite_spostate_deciso") == []
    # Nessun avviso «Turno aperto» per un turno saltato, nemmeno dal giro orario.
    from notifications.league_events import notify_turns_locking_soon

    assert notify_turns_locking_soon(db_session) == 0
    assert _notes(db_session, cw.world.member_id, "turni.aperto") == []


# --- regressione sul percorso normale --------------------------------------------------------


def test_exclude_players_still_leaves_the_calendar_and_the_turn_alone(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)

    response = _decide(client, cw.world, "exclude_players")

    assert response.status_code == 200
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert calendar_snapshot(db_session, cw.calendar_id) == before
    assert _notes(db_session, cw.world.member_id, "turni.saltato_admin") == []
    # Dopo la scelta dell'admin «Salta il turno» non è più disponibile.
    option = _skip_option(client, cw.world)
    assert option["available"] is False
    assert option["unavailableReason"] == "La scelta è già stata fatta e non si può cambiare."


def test_a_second_league_is_not_touched(client: TestClient, db_session: Session) -> None:
    cw = _detect(client, db_session)
    other = build_calendar_world(client, db_session)
    assert cw.calendar_id is not None and other.calendar_id is not None
    other_before = calendar_snapshot(db_session, other.calendar_id)

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    assert calendar_snapshot(db_session, other.calendar_id) == other_before
    assert _round(db_session, other, other.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert db_session.scalar(select(func.count(LeagueCalendar.id))) >= 2
