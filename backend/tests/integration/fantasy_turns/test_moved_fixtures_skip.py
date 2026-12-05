"""«Salta il turno» per le partite spostate (decisione di Rosario, 3/12/2026).

Il turno diventa «saltato» (lo stato che ha già un turno sotto soglia, con il motivo) e basta:
**non scala niente**. Nessuna giornata del calendario si sposta, la numerazione dei turni non
cambia, il calendario resta com'è. La giornata ospitata dal turno saltato non si gioca: nessuno
scontro, nessun risultato, nessun punto per nessuno. Qui si verifica anche tutto ciò che un turno
saltato non deve fare (avvisi, formazione automatica, voti da calcolare, «Ricalcola turno»).
"""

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

from auth.exceptions import ValidationAuthError
from database.enums import (
    FantasyModule,
    FantasyRoundFixtureReason,
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
    LeagueAuditAction,
    LeagueMemberRole,
    LeagueState,
    NotificationCategory,
)
from database.session import create_session_factory
from fantasy_lineups.models import EffectiveLineup, LineupSubmission
from fantasy_lineups.turn_start import settle_started_turns
from fantasy_teams.models import FantasyTeam
from fantasy_turns.live_pipeline import process_live_fantasy_rounds, select_live_rounds
from fantasy_turns.models import FantasyRound, MovedFixtureCase
from fantasy_turns.moved_fixtures_skip import (
    REASON_ALREADY_SKIPPED,
    REASON_TURN_STARTED,
    SKIP_REASON,
    skip_blocker,
)
from fantasy_turns.round_calculation_service import calculate_league_round
from fantasy_turns.round_formula_recalc_service import BLOCKED_SKIPPED, block_reason
from fantasy_turns.service import FantasyTurnService
from leagues.calendar_service import LeagueCalendarService
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_calendar import (
    LeagueCalendar,
    LeagueCalendarRoundWindow,
    LeagueCalendarSlot,
)
from leagues.models.league_membership import LeagueMembership
from leagues.scoring_service import compute_round_results
from leagues.season_conclude import try_conclude_league_if_season_complete
from notifications.league_events import notify_turns_locking_soon
from notifications.lock_reminder_service import LineupLockReminderService
from notifications.models import Notification
from notifications.reminder_service import LineupReminderService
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


def _rounds_state(db_session: Session, cw: CalendarWorld) -> dict[int, tuple]:
    """Numero, finestra, tipo, stato e blocco di ogni turno della lega."""
    state: dict[int, tuple] = {}
    for number in cw.rounds:
        row = _round(db_session, cw, number)
        state[number] = (
            row.number,
            row.window_start_at,
            row.window_end_at,
            row.kind,
            row.status,
            row.cutoff_at,
        )
    return state


# --- disponibilità ---------------------------------------------------------------------------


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

    assert skip_blocker(db_session, fantasy_round, now=datetime.now(UTC)) is None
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


def test_the_list_has_only_skip_turn_and_exclude_players(
    client: TestClient, db_session: Session
) -> None:
    """«Schiera subito» non si usa: l'elenco non lo contiene più."""
    cw = _detect(client, db_session)

    listed = client.get(_url(cw.world), headers=cw.world.owner_headers).json()["cases"][0]

    assert [item["policy"] for item in listed["options"]] == ["skip_turn", "exclude_players"]
    options = {item["policy"]: item for item in listed["options"]}
    assert options["skip_turn"]["available"] is True
    assert options["exclude_players"]["available"] is True
    assert "play_now" not in options
    assert "Disponibile a breve" not in str(listed)


def test_play_now_is_not_a_choice_any_more(client: TestClient, db_session: Session) -> None:
    cw = _detect(client, db_session)

    response = _decide(client, cw.world, "play_now")

    assert response.status_code == 409
    assert response.json()["code"] == "moved_fixtures_policy_unavailable"
    assert "breve" not in response.json()["message"]
    assert _case(db_session, cw.world).status == "pending"
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    # Il caso resta in attesa: le altre due scelte funzionano.
    assert _decide(client, cw.world, "skip_turn").status_code == 200


@pytest.mark.parametrize(
    "kwargs",
    [
        {"spare": 0},  # nessuna finestra libera in fondo alla stagione
        {"anchored": False},  # calendario «storico», per numero
        {"with_calendar": False},  # lega senza calendario
        {"spare": 0, "after": 0},  # il turno è l'ultimo della stagione
    ],
    ids=["no-window-at-the-end", "historic-calendar", "no-calendar", "last-turn"],
)
def test_the_choice_is_available_whenever_the_case_is_pending(
    client: TestClient, db_session: Session, kwargs: dict
) -> None:
    cw = _detect(client, db_session, **kwargs)
    before = calendar_snapshot(db_session, cw.calendar_id) if cw.calendar_id is not None else None
    assert _skip_option(client, cw.world) == {
        "policy": "skip_turn",
        "available": True,
        "unavailableReason": None,
    }

    response = _decide(client, cw.world, "skip_turn")

    assert response.status_code == 200, response.json()
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SKIPPED
    if cw.calendar_id is not None:
        assert calendar_snapshot(db_session, cw.calendar_id) == before


def test_a_calendar_in_any_state_does_not_make_the_choice_unavailable(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    # Una giornata successiva ha già un risultato calcolato, un'altra non ha la sua finestra e un
    # altro turno mappato è già saltato: prima «Salta il turno» non era disponibile, ora non conta.
    db_session.execute(
        update(LeagueCalendarSlot)
        .where(
            LeagueCalendarSlot.calendar_id == cw.calendar_id,
            LeagueCalendarSlot.round_number == cw.turn_number + 1,
        )
        .values(result_computed_at=datetime.now(UTC))
    )
    db_session.execute(
        delete(LeagueCalendarRoundWindow).where(
            LeagueCalendarRoundWindow.calendar_id == cw.calendar_id,
            LeagueCalendarRoundWindow.round_number == cw.turn_number + 2,
        )
    )
    later = _round(db_session, cw, cw.turn_number + 3)
    later.status = FantasyTurnStatus.SKIPPED
    later.skip_reason = "Soglia non raggiunta: 3 partite eleggibili su 10 richieste."
    db_session.commit()
    before = calendar_snapshot(db_session, cw.calendar_id)

    assert _skip_option(client, cw.world)["available"] is True
    response = _decide(client, cw.world, "skip_turn")

    assert response.status_code == 200, response.json()
    assert calendar_snapshot(db_session, cw.calendar_id) == before


# --- la scelta: il turno diventa «saltato» e non scala niente --------------------------------


def test_skip_turn_makes_the_turn_skipped_and_moves_nothing(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)
    rounds_before = _rounds_state(db_session, cw)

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
    # La numerazione dei turni non cambia e nessun altro turno è toccato (numero, finestra, tipo,
    # stato e blocco: tutto uguale, salvo il turno saltato).
    rounds_after = _rounds_state(db_session, cw)
    for number, state in rounds_before.items():
        if number == cw.turn_number:
            assert rounds_after[number][:4] == state[:4]
        else:
            assert rounds_after[number] == state
    # Il calendario resta com'è, riga per riga: nessuna giornata si sposta, nessuna sparisce,
    # nessun risultato cambia, nemmeno l'impronta delle finestre e l'ora dell'ultimo
    # aggiornamento. Gli scontri hanno gli stessi id.
    assert calendar_snapshot(db_session, cw.calendar_id) == before
    slot_ids_after = {
        slot.round_number: slot.id
        for slot in db_session.scalars(
            select(LeagueCalendarSlot).where(
                LeagueCalendarSlot.calendar_id == cw.calendar_id,
                LeagueCalendarSlot.is_bye.is_(False),
            )
        ).all()
    }
    assert slot_ids_after == cw.slot_ids


def test_a_second_skipped_turn_does_not_move_anything_either(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session, after=3, spare=2)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)
    assert _decide(client, cw.world, "skip_turn").status_code == 200
    # Un altro turno, più avanti, viene saltato allo stesso modo (qui direttamente sul servizio).
    from fantasy_turns.moved_fixtures_skip import apply_skip

    later = _round(db_session, cw, cw.turn_number + 2)
    assert skip_blocker(db_session, later, now=datetime.now(UTC)) is None
    apply_skip(db_session, later)
    db_session.commit()

    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SKIPPED
    assert _round(db_session, cw, cw.turn_number + 2).status == FantasyTurnStatus.SKIPPED
    assert calendar_snapshot(db_session, cw.calendar_id) == before
    # I numeri dei turni sono gli stessi di prima.
    assert {number: _round(db_session, cw, number).number for number in cw.rounds} == {
        number: number for number in cw.rounds
    }


def test_the_calendar_still_works_after_the_skip(client: TestClient, db_session: Session) -> None:
    """Il calendario resta leggibile: il turno saltato si vede, le altre giornate non cambiano."""
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    league_url = f"/leagues/{cw.world.league_id}/calendario/h2h"
    before = client.get(league_url, headers=cw.world.owner_headers)
    assert before.status_code == 200, before.json()

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    after = client.get(league_url, headers=cw.world.owner_headers)
    assert after.status_code == 200, after.json()
    rounds_before = {item["roundNumber"]: item for item in before.json()["rounds"]}
    rounds_after = {item["roundNumber"]: item for item in after.json()["rounds"]}
    # Stesse giornate, stessi scontri, gli stessi risultati.
    assert rounds_after.keys() == rounds_before.keys()
    assert after.json()["roundCount"] == before.json()["roundCount"]
    for number, item in rounds_after.items():
        if number == cw.turn_number:
            continue
        assert item == rounds_before[number]
    # La giornata del turno saltato c'è, è «saltata» e nessuno ha un risultato.
    skipped = rounds_after[cw.turn_number]
    assert skipped["europeanTurnStatus"] == "skipped"
    assert skipped["fantasyRoundId"] == str(cw.world.round_id)
    assert [item["slotId"] for item in skipped["matchups"]] == [
        item["slotId"] for item in rounds_before[cw.turn_number]["matchups"]
    ]
    assert all(item["result"] is None and item["live"] is False for item in skipped["matchups"])


def test_refreshing_the_calendar_after_the_skip_still_moves_nothing(
    client: TestClient, db_session: Session
) -> None:
    """«Aggiorna calendario» (riallinea e completa) non fa scalare le altre giornate."""
    # Senza finestre nuove in fondo: «completa» aggiungerebbe giornate per quelle, qui non c'entra.
    cw = _detect(client, db_session, spare=0)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)
    assert _decide(client, cw.world, "skip_turn").status_code == 200
    league = db_session.get(League, cw.world.league_id)
    assert league is not None
    service = LeagueCalendarService(db_session)

    service.realign_round_numbers(league)
    service.extend_to_european_turns(league)
    db_session.commit()

    after = calendar_snapshot(db_session, cw.calendar_id)

    # Le altre giornate sono identiche, scontro per scontro; quella del turno saltato, se c'è
    # ancora, non ha risultati. (Un turno saltato non è più una finestra valida: se la sua
    # giornata non ha risultati l'aggiornamento la toglie, senza spostare nessun'altra.)
    def others(snapshot: dict) -> list:
        return [row for row in snapshot["slots"] if row[0] != cw.turn_number]

    assert others(after) == others(before)
    assert [row for row in after["windows"] if row[0] != cw.turn_number] == [
        row for row in before["windows"] if row[0] != cw.turn_number
    ]
    assert all(row[9] is None for row in after["slots"] if row[0] == cw.turn_number)
    assert {number: _round(db_session, cw, number).number for number in cw.rounds} == {
        number: number for number in cw.rounds
    }


def test_the_giornata_of_a_skipped_turn_is_never_played(
    client: TestClient, db_session: Session
) -> None:
    """Nessuna sfida, nessun risultato, nessun punto per nessuno."""
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    assert _decide(client, cw.world, "skip_turn").status_code == 200
    skipped = _round(db_session, cw, cw.turn_number)

    # Il calcolo manuale e quello dei risultati rifiutano il turno saltato.
    with pytest.raises(ValidationAuthError) as raised:
        calculate_league_round(
            db_session,
            round_id=skipped.id,
            league_id=cw.world.league_id,
            actor_id=cw.world.owner_id,
            automatic=False,
        )
    assert raised.value.code == "turn_skipped"
    db_session.rollback()
    with pytest.raises(ValidationAuthError) as raised:
        compute_round_results(db_session, round_id=skipped.id)
    assert raised.value.code == "turn_skipped"
    db_session.rollback()

    slots = db_session.scalars(
        select(LeagueCalendarSlot).where(
            LeagueCalendarSlot.calendar_id == cw.calendar_id,
            LeagueCalendarSlot.round_number == cw.turn_number,
        )
    ).all()
    assert slots
    for slot in slots:
        assert slot.result_computed_at is None
        assert slot.home_score is None
        assert slot.away_score is None
        assert slot.outcome is None
        assert slot.result_final is False
    # Nessuna formazione automatica a «0 punti» per il turno saltato.
    assert (
        db_session.scalar(
            select(func.count(LineupSubmission.id)).where(LineupSubmission.round_id == skipped.id)
        )
        == 0
    )
    assert (
        db_session.scalar(
            select(func.count(EffectiveLineup.id)).where(EffectiveLineup.round_id == skipped.id)
        )
        == 0
    )


def test_the_choice_is_not_offered_for_recalculation(
    client: TestClient, db_session: Session
) -> None:
    """«Ricalcola turno» non propone il turno saltato."""
    cw = _detect(client, db_session)
    assert _decide(client, cw.world, "skip_turn").status_code == 200

    reason = block_reason(db_session, _round(db_session, cw, cw.turn_number))

    assert reason == BLOCKED_SKIPPED


def test_the_default_turn_skips_the_skipped_one(client: TestClient, db_session: Session) -> None:
    """Il turno predefinito (conto alla rovescia, Turni, Formazione) è il primo da giocare."""
    cw = _detect(client, db_session, played=0)
    assert cw.turn_number == 1
    service = FantasyTurnService(db_session)
    before = service.resolve_reference_round(cw.world.league_id)
    assert before is not None and before.number == 1

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    db_session.expire_all()
    after = service.resolve_reference_round(cw.world.league_id)
    assert after is not None
    assert after.number == 2
    assert after.status != FantasyTurnStatus.SKIPPED


def test_the_standings_and_the_next_giornata_are_not_broken(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    standings_url = f"/leagues/{cw.world.league_id}/classifica"
    before = client.get(standings_url, headers=cw.world.owner_headers)
    assert before.status_code == 200, before.json()

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    after = client.get(standings_url, headers=cw.world.owner_headers)
    assert after.status_code == 200, after.json()
    assert after.json() == before.json()
    # Il calendario resta leggibile e le giornate da giocare dopo quella saltata ci sono ancora.
    calendar = client.get(
        f"/leagues/{cw.world.league_id}/calendario/h2h", headers=cw.world.owner_headers
    )
    numbers = [item["roundNumber"] for item in calendar.json()["rounds"]]
    assert numbers == sorted(numbers)
    assert cw.turn_number + 1 in numbers


def test_a_skipped_giornata_does_not_keep_the_season_open(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session, after=0, spare=0)
    league = db_session.get(League, cw.world.league_id)
    assert league is not None
    league.state = LeagueState.ACTIVE
    for number, round_id in cw.rounds.items():
        if number != cw.turn_number:
            row = db_session.get(FantasyRound, round_id)
            assert row is not None
            row.homologation_status = FantasyRoundHomologationStatus.HOMOLOGATED
    db_session.commit()
    # Finché il turno non è giocato né saltato la stagione resta aperta.
    assert try_conclude_league_if_season_complete(db_session, cw.world.league_id) is False
    db_session.rollback()

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    # L'ultimo turno è saltato: non c'è più niente da giocare e la stagione si chiude.
    db_session.expire_all()
    league = db_session.get(League, cw.world.league_id)
    assert league is not None
    assert league.state == LeagueState.CONCLUDED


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

    # Una sola transazione: turno, scelta e registro di controllo restano com'erano.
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
    # Registro di controllo: una sola scelta, senza giornate spostate.
    decided = _audits(db_session, cw.world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED)
    assert len(decided) == 1
    details = decided[0].details
    assert details["policy"] == "skip_turn"
    assert details["autoApplied"] is False
    assert details["skipReason"] == SKIP_REASON
    assert "calendarShifted" not in details
    assert "shiftedRounds" not in details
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
    # Il calendario non cambia, e le notifiche non si ripetono.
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
    assert skip_blocker(db_session, fantasy_round, now=datetime.now(UTC)) == REASON_ALREADY_SKIPPED


def test_a_simple_member_cannot_skip_the_turn(client: TestClient, db_session: Session) -> None:
    cw = _detect(client, db_session)

    assert _decide(client, cw.world, "skip_turn", member=True).status_code == 403

    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SCHEDULED
    assert _case(db_session, cw.world).status == "pending"


# --- un turno saltato non apre, non avvisa, non calcola --------------------------------------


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
    team_membership_id = team.membership_id

    assert _decide(client, cw.world, "skip_turn").status_code == 200

    db_session.expire_all()
    # La formazione salvata resta com'è.
    kept = db_session.get(LineupSubmission, submission_id)
    assert kept is not None
    assert kept.revision == 1
    assert _round(db_session, cw, cw.turn_number).status == FantasyTurnStatus.SKIPPED
    # E il calcolo dei voti ignora il turno saltato, anche con una partita già iniziata.
    inside = db_session.get(Fixture, cw.world.inside_fixture_ids[0])
    assert inside is not None
    inside.status_short = "2H"
    db_session.commit()
    assert select_live_rounds(db_session) == []
    result = process_live_fantasy_rounds(db_session)
    assert result.rounds_considered == 0
    assert result.rounds_processed == 0
    # La regola di inizio turno (formazione automatica al primo blocco) non lo considera.
    assert settle_started_turns(db_session, now=inside.kickoff_at + timedelta(hours=1)) == []
    db_session.expire_all()
    assert db_session.scalar(select(func.count(LineupSubmission.id))) == 1
    assert (
        db_session.scalar(
            select(func.count(EffectiveLineup.id)).where(
                EffectiveLineup.round_id == cw.world.round_id
            )
        )
        == 0
    )
    # Nello scontro della giornata saltata niente formazioni né punti, nemmeno quella salvata.
    slot = db_session.scalars(
        select(LeagueCalendarSlot).where(
            LeagueCalendarSlot.calendar_id == cw.calendar_id,
            LeagueCalendarSlot.round_number == cw.turn_number,
            LeagueCalendarSlot.is_bye.is_(False),
            (LeagueCalendarSlot.home_membership_id == team_membership_id)
            | (LeagueCalendarSlot.away_membership_id == team_membership_id),
        )
    ).first()
    assert slot is not None
    detail = client.get(
        f"/leagues/{cw.world.league_id}/calendario/scontri/{slot.id}",
        headers=cw.world.owner_headers,
    )
    assert detail.status_code == 200, detail.json()
    body = detail.json()
    assert body["europeanTurnStatus"] == "skipped"
    assert body["live"] is False
    assert body["result"] is None
    for side in (body["home"], body["away"]):
        assert side["lineupSource"] == "none"
        assert side["totalScore"] is None
        assert side["starters"] == []


def test_a_skipped_turn_sends_no_opening_or_deadline_notice(
    client: TestClient, db_session: Session
) -> None:
    """Niente «Turno aperto» né «Scadenza formazione in arrivo», nemmeno dai giri orari."""
    cw = _detect(client, db_session)
    assert _decide(client, cw.world, "skip_turn").status_code == 200
    # Un blocco imminente (come se il turno fosse aperto e a un'ora dal primo calcio d'inizio).
    fantasy_round = _round(db_session, cw, cw.turn_number)
    inside_kickoff = cw.world.first_inside_kickoff
    now = inside_kickoff - timedelta(minutes=30)
    assert fantasy_round.status == FantasyTurnStatus.SKIPPED

    assert notify_turns_locking_soon(db_session, now=now) == 0
    LineupReminderService(db_session).send_due_reminders(now=now, window_hours=24)
    LineupLockReminderService(db_session).send_due_reminders(now=now, window_minutes=120)
    # Il giro orario («Sincronizza turni»): non lo riapre, non lo riporta in programma.
    league = db_session.get(League, cw.world.league_id)
    assert league is not None
    FantasyTurnService(db_session).ensure_upcoming_for_league(league, auto_open=True)
    db_session.commit()

    fantasy_round = _round(db_session, cw, cw.turn_number)
    assert fantasy_round.status == FantasyTurnStatus.SKIPPED
    assert fantasy_round.skip_reason == SKIP_REASON
    assert fantasy_round.opens_at is None
    # Nessun avviso per questo turno (il giro può aprire altri turni della lega, dalle partite di
    # oggi: i loro avvisi non contano qui, e hanno un altro turno nella chiave).
    assert (
        db_session.scalar(
            select(func.count(Notification.id)).where(
                Notification.dedup_key.startswith(f"turn_opened:{cw.world.round_id}")
                | Notification.dedup_key.startswith(f"lineup_reminder:{cw.world.round_id}")
                | Notification.dedup_key.startswith(f"lineup_lock_reminder:{cw.world.round_id}")
            )
        )
        == 0
    )


# --- dopo la scelta automatica ---------------------------------------------------------------


def test_the_skip_is_accepted_after_the_automatic_exclusion_once(
    client: TestClient, db_session: Session
) -> None:
    cw = _detect(client, db_session)
    assert cw.calendar_id is not None
    before = calendar_snapshot(db_session, cw.calendar_id)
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
    assert calendar_snapshot(db_session, cw.calendar_id) == before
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
    """L'unico caso non disponibile: il turno è già iniziato (ci sarebbero voti e formazioni)."""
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
    # Non scala niente: il titolo dice solo che il turno è saltato.
    assert notice.title == f"Giornata {cw.turn_number} (turno europeo {cw.turn_number}) saltata"
    assert "scalano" not in notice.title + notice.body
    assert "saltare il turno" in notice.body
    assert "non conta per nessuno" in notice.body
    assert notice.deep_link == f"/turni?lega={cw.world.league_id}"
    # L'altro admin riceve anche «scelta fatta»; chi ha scelto no.
    other_admin = _notes(db_session, cw.world.member_id, "lega.partite_spostate_deciso")
    assert [note.title for note in other_admin] == ["Partite spostate: scelta fatta"]
    assert "Salta il turno" in other_admin[0].body
    assert _notes(db_session, cw.world.owner_id, "lega.partite_spostate_deciso") == []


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
