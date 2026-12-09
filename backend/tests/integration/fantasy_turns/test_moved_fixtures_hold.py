"""Partite spostate fuori dal turno: rilevamento e «tenuta» (2/12/2026).

Il caso «Turno 21»: due partite agganciate al turno di febbraio che il fornitore ha spostato a
oggi. Il blocco del turno non deve cadere oggi, il turno non deve aprirsi né avvisare.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_turns.moved_fixtures_support import (
    World,
    build_world,
    link_of,
    reload_round,
)

from config.settings.loader import get_api_settings
from database.enums import (
    FantasyModule,
    FantasyRoundFixtureReason,
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueAuditAction,
    NotificationCategory,
)
from database.session import create_session_factory
from fantasy_lineups.models import LineupSubmission
from fantasy_turns.models import FantasyRound, MovedFixtureCase
from fantasy_turns.service import FantasyTurnService
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from notifications.league_events import notify_turn_opened, notify_turns_locking_soon
from notifications.models import Notification
from notifications.reminder_service import LineupReminderService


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


def _case(db_session: Session, world: World) -> MovedFixtureCase | None:
    db_session.expire_all()
    return db_session.get(MovedFixtureCase, world.round_id)


def _count(db_session: Session, world: World, action: LeagueAuditAction) -> int:
    db_session.expire_all()
    return int(
        db_session.scalar(
            select(func.count(LeagueAuditEvent.id)).where(
                LeagueAuditEvent.league_id == world.league_id,
                LeagueAuditEvent.action == action,
            )
        )
        or 0
    )


def _notes(db_session: Session, user_id: UUID, template_key: str) -> list[Notification]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Notification).where(
                Notification.user_id == user_id, Notification.template_key == template_key
            )
        ).all()
    )


def test_moved_fixtures_leave_the_turn_and_the_cutoff_follows_the_inside_ones(
    client: TestClient, db_session: Session
) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)

    changed = _reconcile(db_session, world)

    assert changed is True
    for fixture_id in world.moved_fixture_ids:
        link = link_of(db_session, world, fixture_id)
        assert link.excluded_at is not None
        assert link.moved_out_at is not None
        assert link.included_reason == FantasyRoundFixtureReason.MOVED_OUT
    for fixture_id in world.inside_fixture_ids:
        link = link_of(db_session, world, fixture_id)
        assert link.excluded_at is None
        assert link.moved_out_at is None
    fantasy_round = reload_round(db_session, world)
    # Il blocco è la prima partita DENTRO la finestra, non quella spostata a oggi.
    assert fantasy_round.cutoff_at == world.first_inside_kickoff
    assert fantasy_round.status == FantasyTurnStatus.SCHEDULED
    case = _case(db_session, world)
    assert case is not None
    assert case.status == "pending"
    assert case.policy is None
    assert case.auto_applied is False
    assert case.league_id == world.league_id
    # Scadenza: primo calcio d'inizio spostato meno il margine di blocco (15 minuti).
    assert case.deadline_at == world.moved_kickoff - timedelta(minutes=15)
    assert _count(db_session, world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED) == 1


def test_detection_is_idempotent(client: TestClient, db_session: Session) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)
    _reconcile(db_session, world)

    changed_again = _reconcile(db_session, world)

    assert changed_again is False
    assert _count(db_session, world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED) == 1
    assert len(_notes(db_session, world.owner_id, "lega.partite_spostate")) == 1
    assert (
        db_session.scalar(
            select(func.count(MovedFixtureCase.round_id)).where(
                MovedFixtureCase.league_id == world.league_id
            )
        )
        == 1
    )


def test_a_fixture_inside_the_window_is_untouched(client: TestClient, db_session: Session) -> None:
    world = build_world(
        client, db_session, status=FantasyTurnStatus.SCHEDULED, cutoff_from_moved=False
    )
    # Nessuna partita spostata: azzero le due «spostate» riportandole dentro la finestra.
    from sports_data.fixtures.models import Fixture

    for index, fixture_id in enumerate(world.moved_fixture_ids):
        fixture = db_session.get(Fixture, fixture_id)
        assert fixture is not None
        fixture.kickoff_at = world.window_start + timedelta(hours=20 + index)
    db_session.commit()

    _reconcile(db_session, world)

    assert _case(db_session, world) is None
    assert _count(db_session, world, LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED) == 0
    for fixture_id in (*world.inside_fixture_ids, *world.moved_fixture_ids):
        assert link_of(db_session, world, fixture_id).excluded_at is None


def test_a_fixture_moved_after_the_link_is_detected_later(
    client: TestClient, db_session: Session
) -> None:
    """Il rilevamento vale anche per una partita spostata DOPO l'aggancio (caso di produzione)."""
    world = build_world(
        client, db_session, status=FantasyTurnStatus.SCHEDULED, cutoff_from_moved=False
    )
    from sports_data.fixtures.models import Fixture

    # All'inizio le due partite sono dentro la finestra.
    original = {}
    for index, fixture_id in enumerate(world.moved_fixture_ids):
        fixture = db_session.get(Fixture, fixture_id)
        assert fixture is not None
        original[fixture_id] = fixture.kickoff_at
        fixture.kickoff_at = world.window_start + timedelta(hours=20 + index)
    db_session.commit()
    _reconcile(db_session, world)
    assert _case(db_session, world) is None

    # Poi il fornitore le sposta a oggi.
    for fixture_id, kickoff in original.items():
        fixture = db_session.get(Fixture, fixture_id)
        assert fixture is not None
        fixture.kickoff_at = kickoff
    db_session.commit()

    _reconcile(db_session, world)
    case = _case(db_session, world)
    assert case is not None and case.status == "pending"


def test_already_excluded_fixtures_do_not_open_a_case(
    client: TestClient, db_session: Session
) -> None:
    world = build_world(
        client, db_session, status=FantasyTurnStatus.SCHEDULED, cutoff_from_moved=False
    )
    for fixture_id in world.moved_fixture_ids:
        link = link_of(db_session, world, fixture_id)
        link.excluded_at = datetime.now(UTC)
        link.included_reason = FantasyRoundFixtureReason.WINDOW
        db_session.commit()

    _reconcile(db_session, world)

    assert _case(db_session, world) is None


def test_the_round_does_not_open_for_the_moved_fixtures(
    client: TestClient, db_session: Session
) -> None:
    """Il giro orario «Sincronizza turni» non apre il turno di febbraio."""
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)
    service = FantasyTurnService(db_session)
    now = datetime.now(UTC)

    reconciled = service._reconcile_existing_rounds(world.league_id, now=now, actor_id=None)
    opened = service._auto_open_due_rounds(world.league_id, now=now, actor_id=None)
    db_session.commit()

    assert reconciled == 1
    assert opened == 0
    fantasy_round = reload_round(db_session, world)
    assert fantasy_round.status == FantasyTurnStatus.SCHEDULED
    assert fantasy_round.opens_at is None
    assert _notes(db_session, world.member_id, "turni.aperto") == []
    assert _notes(db_session, world.owner_id, "turni.aperto") == []


def test_without_the_hold_the_round_would_have_opened(
    client: TestClient, db_session: Session
) -> None:
    """Controprova: senza il rilevamento il blocco di oggi aprirebbe il turno (il bug di prima)."""
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)
    service = FantasyTurnService(db_session)
    now = datetime.now(UTC)
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    horizon = timedelta(days=get_api_settings().fantasy_turns_horizon_days)
    assert fantasy_round.cutoff_at is not None
    assert fantasy_round.cutoff_at - now <= horizon
    assert service._try_auto_open(fantasy_round, now=now, actor_id=None) is False


def test_an_open_round_without_lineups_goes_back_to_scheduled(
    client: TestClient, db_session: Session
) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.OPEN)
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    # Gli avvisi partiti per il blocco sbagliato: «Turno aperto» e promemoria.
    notify_turn_opened(
        db_session,
        league_id=world.league_id,
        round_id=world.round_id,
        number=1,
        cutoff_at=fantasy_round.cutoff_at,
    )
    db_session.commit()
    assert _notes(db_session, world.member_id, "turni.aperto") == []  # già protetto dal guard

    # Il dedup dei vecchi avvisi: simulo quelli partiti prima della correzione.
    for user_id in (world.owner_id, world.member_id):
        db_session.add(
            Notification(
                user_id=user_id,
                category=NotificationCategory.FORMAZIONE,
                template_key="turni.aperto",
                template_version=1,
                dedup_key=f"turn_opened:{world.round_id}:{user_id}",
                title="Turno 1 aperto",
                body="Schiera la formazione.",
            )
        )
    db_session.commit()

    _reconcile(db_session, world)

    fantasy_round = reload_round(db_session, world)
    assert fantasy_round.status == FantasyTurnStatus.SCHEDULED
    assert fantasy_round.opens_at is None
    assert fantasy_round.cutoff_at == world.first_inside_kickoff
    # Gli avvisi sbagliati si ritirano: il dedup non deve impedire quello giusto, più avanti.
    assert _notes(db_session, world.member_id, "turni.aperto") == []
    assert _notes(db_session, world.owner_id, "turni.aperto") == []


def test_an_open_round_with_lineups_stays_open(client: TestClient, db_session: Session) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.OPEN)
    from fantasy_teams.models import FantasyTeam

    team = db_session.scalars(
        select(FantasyTeam).where(FantasyTeam.league_id == world.league_id)
    ).first()
    assert team is not None
    db_session.add(
        LineupSubmission(
            league_id=world.league_id,
            round_id=world.round_id,
            fantasy_team_id=team.id,
            submitted_by_user_id=world.owner_id,
            module=FantasyModule.M433,
            revision=1,
            submitted_at=datetime.now(UTC),
        )
    )
    db_session.commit()

    _reconcile(db_session, world)

    fantasy_round = reload_round(db_session, world)
    # Ha già formazioni: resta aperto; il blocco però non cade più oggi.
    assert fantasy_round.status == FantasyTurnStatus.OPEN
    assert fantasy_round.cutoff_at == world.first_inside_kickoff
    case = _case(db_session, world)
    assert case is not None and case.status == "pending"


def test_a_cutoff_in_the_future_has_no_side_effect_today(
    client: TestClient, db_session: Session
) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)

    _reconcile(db_session, world)

    # Nessun avviso di turno aperto né promemoria, a nessuno.
    for user_id in (world.owner_id, world.member_id):
        assert _notes(db_session, user_id, "turni.aperto") == []
        assert _notes(db_session, user_id, "formazione.scadenza_turno") == []
        assert _notes(db_session, user_id, "formazione.blocco_imminente") == []
    assert notify_turns_locking_soon(db_session) == 0
    assert (
        LineupReminderService(db_session).send_due_reminders(
            now=datetime.now(UTC), window_hours=24
        )["reminders_sent"]
        == 0
    )


def test_notices_ignore_a_cutoff_outside_the_window(
    client: TestClient, db_session: Session
) -> None:
    """Anche se un blocco fuori finestra sopravvivesse, «Turno aperto» e promemoria non partono."""
    world = build_world(client, db_session, status=FantasyTurnStatus.OPEN)
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    cutoff = datetime.now(UTC) + timedelta(hours=8)
    fantasy_round.cutoff_at = cutoff
    db_session.commit()

    notify_turn_opened(
        db_session,
        league_id=world.league_id,
        round_id=world.round_id,
        number=1,
        cutoff_at=cutoff,
    )
    assert notify_turns_locking_soon(db_session) == 1  # il giro lo vede, ma non avvisa
    sent = LineupReminderService(db_session).send_due_reminders(
        now=datetime.now(UTC), window_hours=24
    )

    assert sent["reminders_sent"] == 0
    for user_id in (world.owner_id, world.member_id):
        assert _notes(db_session, user_id, "turni.aperto") == []
        assert _notes(db_session, user_id, "formazione.scadenza_turno") == []


def test_a_turn_with_a_real_cutoff_inside_the_window_still_notifies(
    client: TestClient, db_session: Session
) -> None:
    """Nessuna regressione: un turno normale (blocco dentro le sue date) avvisa come prima."""
    now = datetime.now(UTC)
    world = build_world(
        client,
        db_session,
        status=FantasyTurnStatus.OPEN,
        cutoff_from_moved=False,
        now=now - timedelta(days=60) + timedelta(hours=-6),
    )
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    # Ora la finestra del turno comincia ieri e il blocco è fra 20 ore, dentro la finestra.
    fantasy_round.window_start_at = now - timedelta(days=1)
    fantasy_round.window_end_at = now + timedelta(days=3)
    fantasy_round.cutoff_at = now + timedelta(hours=20)
    db_session.commit()

    notify_turn_opened(
        db_session,
        league_id=world.league_id,
        round_id=world.round_id,
        number=1,
        cutoff_at=fantasy_round.cutoff_at,
        now=now,
    )

    assert len(_notes(db_session, world.member_id, "turni.aperto")) == 1


def test_the_validity_of_the_round_is_not_rechecked(
    client: TestClient, db_session: Session
) -> None:
    """Sotto soglia dopo l'uscita delle due partite: il turno non diventa «saltato»."""
    # 10 partite dentro + 2 spostate = 12; soglia 11: senza le 2 spostate il turno scenderebbe a 10.
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED, inside=10)
    from leagues.models.league_rules import LeagueRules

    rules = db_session.scalars(
        select(LeagueRules).where(LeagueRules.league_id == world.league_id)
    ).one()
    rules.min_fixtures_per_round = 12
    db_session.commit()
    # La sincronizzazione completa rivaluta la soglia dei turni futuri a ogni giro.
    _reconcile(db_session, world)

    service = FantasyTurnService(db_session)
    league = service._lock_league(world.league_id)
    result = service._reevaluate_future_rounds_threshold(
        league, now=datetime.now(UTC), actor_id=world.owner_id, auto_open=False
    )
    db_session.commit()

    assert result.skipped == 0
    fantasy_round = reload_round(db_session, world)
    assert fantasy_round.status == FantasyTurnStatus.SCHEDULED
    assert fantasy_round.skip_reason is None


def test_the_round_with_a_case_is_not_pruned(client: TestClient, db_session: Session) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)
    _reconcile(db_session, world)
    service = FantasyTurnService(db_session)
    league = service._lock_league(world.league_id)

    removed = service._prune_invalid_rounds(league)
    db_session.commit()

    assert removed == 0
    assert db_session.get(FantasyRound, world.round_id) is not None


def test_a_round_with_a_case_waits_for_the_earlier_rounds(
    client: TestClient, db_session: Session
) -> None:
    """Nessun turno con numero più alto si apre prima di uno precedente ancora da giocare."""
    world = build_world(
        client, db_session, status=FantasyTurnStatus.SCHEDULED, cutoff_from_moved=False
    )
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    now = datetime.now(UTC)
    # Un turno precedente ancora da giocare, e un blocco legittimo del turno 2 entro l'orizzonte.
    earlier = FantasyRound(
        league_id=world.league_id,
        number=1,
        kind=FantasyTurnKind.MIDWEEK,
        window_start_at=now - timedelta(days=1),
        window_end_at=now + timedelta(days=2),
        cutoff_at=now + timedelta(days=1),
        status=FantasyTurnStatus.OPEN,
        generated_at=now,
        opens_at=now,
    )
    fantasy_round.number = 2
    db_session.flush()
    db_session.add(earlier)
    fantasy_round.window_start_at = now + timedelta(days=3)
    fantasy_round.window_end_at = now + timedelta(days=7)
    fantasy_round.cutoff_at = now + timedelta(days=4)
    db_session.add(
        MovedFixtureCase(
            round_id=fantasy_round.id,
            league_id=world.league_id,
            detected_at=now,
            status="pending",
            deadline_at=now + timedelta(days=1),
        )
    )
    db_session.commit()
    service = FantasyTurnService(db_session)

    assert service._try_auto_open(fantasy_round, now=now, actor_id=None) is False

    # Il turno precedente si omologa: ora tocca a quello con il caso (e nessun altro è in corso).
    earlier.status = FantasyTurnStatus.LOCKED
    earlier.homologation_status = FantasyRoundHomologationStatus.HOMOLOGATED
    db_session.commit()
    assert service._try_auto_open(fantasy_round, now=now, actor_id=None) is True


def test_the_hourly_sync_neither_opens_nor_notifies(
    client: TestClient, db_session: Session
) -> None:
    """Il giro orario completo («Sincronizza turni») rileva, tiene fuori e non apre il turno."""
    world = build_world(client, db_session, status=FantasyTurnStatus.SCHEDULED)
    league = db_session.get(League, world.league_id)
    assert league is not None

    FantasyTurnService(db_session).ensure_upcoming_for_league(league, auto_open=True)
    db_session.commit()

    # Il turno di febbraio: ancora in programma, blocco a febbraio, nessun avviso di apertura.
    # (Il giro può creare e aprire altri turni della lega dalle partite di oggi: non contano qui.)
    fantasy_round = reload_round(db_session, world)
    assert fantasy_round.status == FantasyTurnStatus.SCHEDULED
    assert fantasy_round.opens_at is None
    assert fantasy_round.cutoff_at == world.first_inside_kickoff
    case = _case(db_session, world)
    assert case is not None and case.status == "pending"
    opened_notes = db_session.scalars(
        select(Notification).where(
            Notification.dedup_key.startswith(f"turn_opened:{world.round_id}")
        )
    ).all()
    assert opened_notes == []
    # Un secondo giro non cambia niente e non rimanda l'avviso agli admin.
    FantasyTurnService(db_session).ensure_upcoming_for_league(league, auto_open=True)
    db_session.commit()
    assert len(_notes(db_session, world.owner_id, "lega.partite_spostate")) == 1


def test_the_hourly_sync_puts_an_open_round_back_to_scheduled(
    client: TestClient, db_session: Session
) -> None:
    world = build_world(client, db_session, status=FantasyTurnStatus.OPEN)
    league = db_session.get(League, world.league_id)
    assert league is not None

    FantasyTurnService(db_session).ensure_upcoming_for_league(league, auto_open=True)
    db_session.commit()

    fantasy_round = reload_round(db_session, world)
    assert fantasy_round.status == FantasyTurnStatus.SCHEDULED
    assert fantasy_round.opens_at is None
    assert fantasy_round.cutoff_at == world.first_inside_kickoff
