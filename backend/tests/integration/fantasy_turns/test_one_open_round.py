"""Un turno alla volta (decisione di Rosario, 6/12/2026, 1.6).

Se in lega c'è un turno aperto e non omologato, il successivo non si apre: si apre quando il
precedente è omologato, non quando le sue partite sono finite.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_turns.moved_fixtures_support import (
    World,
    build_world,
    create_league,
)

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueAuditAction,
    LeagueState,
    PlatformRole,
)
from database.session import create_session_factory
from fantasy_turns.models import FantasyRound
from fantasy_turns.service import FantasyTurnService
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent


@pytest.fixture
def db_session(db_url: str, migrated_engine: object) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _world(client: TestClient, db_session: Session) -> World:
    """Lega attiva; il turno 1 del mondo (lontano) è saltato: non conta come aperto."""
    world = build_world(client, db_session, status=FantasyTurnStatus.SKIPPED)
    league = db_session.get(League, world.league_id)
    assert league is not None
    league.state = LeagueState.ACTIVE
    db_session.commit()
    return world


def _round(
    db_session: Session,
    league_id: UUID,
    number: int,
    status: FantasyTurnStatus,
    *,
    in_days: float,
    homologated: bool = False,
) -> FantasyRound:
    now = datetime.now(UTC)
    cutoff = now + timedelta(days=in_days)
    fantasy_round = FantasyRound(
        league_id=league_id,
        number=number,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=cutoff - timedelta(hours=12),
        window_end_at=cutoff + timedelta(days=3),
        cutoff_at=cutoff,
        status=status,
        generated_at=now,
        opens_at=now if status == FantasyTurnStatus.OPEN else None,
        homologation_status=(
            FantasyRoundHomologationStatus.HOMOLOGATED
            if homologated
            else FantasyRoundHomologationStatus.PROVISIONAL
        ),
    )
    db_session.add(fantasy_round)
    db_session.commit()
    return fantasy_round


def _status(db_session: Session, fantasy_round: FantasyRound) -> FantasyTurnStatus:
    db_session.expire_all()
    return db_session.get(FantasyRound, fantasy_round.id).status


def _homologate(db_session: Session, fantasy_round: FantasyRound) -> None:
    fantasy_round.homologation_status = FantasyRoundHomologationStatus.HOMOLOGATED
    db_session.commit()


def test_an_open_unhomologated_round_keeps_the_next_one_closed(
    client: TestClient, db_session: Session
) -> None:
    world = _world(client, db_session)
    first = _round(db_session, world.league_id, 2, FantasyTurnStatus.OPEN, in_days=1)
    second = _round(db_session, world.league_id, 3, FantasyTurnStatus.SCHEDULED, in_days=5)
    service = FantasyTurnService(db_session)
    now = datetime.now(UTC)

    # Né il giro orario né l'omologazione di un altro turno aprono il secondo.
    assert service._auto_open_due_rounds(world.league_id, now=now, actor_id=None) == 0
    assert service._try_auto_open(second, now=now, actor_id=None, trigger="homologation") is False
    db_session.commit()
    assert _status(db_session, second) == FantasyTurnStatus.SCHEDULED
    assert _status(db_session, first) == FantasyTurnStatus.OPEN


def test_the_next_round_opens_when_the_previous_is_homologated(
    client: TestClient, db_session: Session
) -> None:
    world = _world(client, db_session)
    first = _round(db_session, world.league_id, 2, FantasyTurnStatus.OPEN, in_days=1)
    second = _round(db_session, world.league_id, 3, FantasyTurnStatus.SCHEDULED, in_days=5)
    service = FantasyTurnService(db_session)

    _homologate(db_session, first)
    assert service.try_open_next_round(league_id=world.league_id, current_number=2) is True
    db_session.commit()

    assert _status(db_session, second) == FantasyTurnStatus.OPEN


def test_finished_matches_are_not_enough_the_round_must_be_homologated(
    client: TestClient, db_session: Session
) -> None:
    """Un turno già bloccato (`locked`, o `open` con blocco passato) tiene chiuso il dopo."""
    world = _world(client, db_session)
    locked = _round(db_session, world.league_id, 2, FantasyTurnStatus.LOCKED, in_days=-2)
    past_open = _round(db_session, world.league_id, 3, FantasyTurnStatus.OPEN, in_days=-1)
    third = _round(db_session, world.league_id, 4, FantasyTurnStatus.SCHEDULED, in_days=3)
    service = FantasyTurnService(db_session)
    now = datetime.now(UTC)

    assert service._auto_open_due_rounds(world.league_id, now=now, actor_id=None) == 0
    _homologate(db_session, locked)
    assert service._auto_open_due_rounds(world.league_id, now=now, actor_id=None) == 0
    _homologate(db_session, past_open)
    assert service._auto_open_due_rounds(world.league_id, now=now, actor_id=None) == 1
    db_session.commit()
    assert _status(db_session, third) == FantasyTurnStatus.OPEN


def test_only_one_of_two_close_rounds_opens_in_the_hourly_pass(
    client: TestClient, db_session: Session
) -> None:
    """Primo turno della lega: nessun altro aperto, si apre; il secondo, anche vicino, aspetta."""
    world = _world(client, db_session)
    first = _round(db_session, world.league_id, 2, FantasyTurnStatus.SCHEDULED, in_days=2)
    second = _round(db_session, world.league_id, 3, FantasyTurnStatus.SCHEDULED, in_days=6)
    service = FantasyTurnService(db_session)

    opened = service._auto_open_due_rounds(world.league_id, now=datetime.now(UTC), actor_id=None)
    db_session.commit()

    assert opened == 1
    assert _status(db_session, first) == FantasyTurnStatus.OPEN
    assert _status(db_session, second) == FantasyTurnStatus.SCHEDULED


def test_a_skipped_round_never_blocks_and_is_stepped_over(
    client: TestClient, db_session: Session
) -> None:
    """«Soglia non raggiunta»: il turno saltato non tiene chiuso quello dopo."""
    world = _world(client, db_session)
    first = _round(db_session, world.league_id, 2, FantasyTurnStatus.OPEN, in_days=1)
    skipped = _round(db_session, world.league_id, 3, FantasyTurnStatus.SKIPPED, in_days=4)
    third = _round(db_session, world.league_id, 4, FantasyTurnStatus.SCHEDULED, in_days=8)
    service = FantasyTurnService(db_session)

    assert (
        service._try_auto_open(third, now=datetime.now(UTC), actor_id=None, trigger="homologation")
        is False
    )
    _homologate(db_session, first)
    # All'omologazione del 2 il «successivo» è il 4: il 3 è saltato.
    assert service.try_open_next_round(league_id=world.league_id, current_number=2) is True
    db_session.commit()
    assert _status(db_session, third) == FantasyTurnStatus.OPEN
    assert _status(db_session, skipped) == FantasyTurnStatus.SKIPPED


def test_a_homologated_round_reopened_by_a_correction_blocks_again(
    client: TestClient, db_session: Session
) -> None:
    """Una correzione riporta il turno non omologato: i turni ancora chiusi aspettano di nuovo.

    Il turno dopo, già aperto, resta aperto.
    """
    world = _world(client, db_session)
    first = _round(
        db_session, world.league_id, 2, FantasyTurnStatus.OPEN, in_days=-3, homologated=True
    )
    second = _round(db_session, world.league_id, 3, FantasyTurnStatus.OPEN, in_days=1)
    third = _round(db_session, world.league_id, 4, FantasyTurnStatus.SCHEDULED, in_days=5)
    service = FantasyTurnService(db_session)
    now = datetime.now(UTC)

    first.homologation_status = FantasyRoundHomologationStatus.PROVISIONAL
    db_session.commit()
    assert service._try_auto_open(third, now=now, actor_id=None) is False
    assert _status(db_session, second) == FantasyTurnStatus.OPEN

    _homologate(db_session, first)
    # Il 3 è ancora aperto e non omologato: il 4 aspetta lui.
    assert service._try_auto_open(third, now=now, actor_id=None) is False
    _homologate(db_session, second)
    assert service._try_auto_open(third, now=now, actor_id=None) is True


def test_an_open_round_of_another_league_does_not_block(
    client: TestClient, db_session: Session
) -> None:
    world = _world(client, db_session)
    other_league = create_league(client, db_session, world.owner_token, "Altra lega")
    other = db_session.get(League, other_league)
    assert other is not None
    other.state = LeagueState.ACTIVE
    db_session.commit()
    _round(db_session, other_league, 2, FantasyTurnStatus.OPEN, in_days=1)
    mine = _round(db_session, world.league_id, 2, FantasyTurnStatus.SCHEDULED, in_days=2)

    assert FantasyTurnService(db_session)._try_auto_open(mine, now=datetime.now(UTC), actor_id=None)


def test_the_operator_can_force_the_opening_and_the_audit_says_so(
    client: TestClient, db_session: Session
) -> None:
    """L'apertura manuale dell'operatore resta l'uscita d'emergenza (turno che non si omologa)."""
    from auth.models.user import User

    world = _world(client, db_session)
    _round(db_session, world.league_id, 2, FantasyTurnStatus.OPEN, in_days=1)
    second = _round(db_session, world.league_id, 3, FantasyTurnStatus.SCHEDULED, in_days=5)
    owner = db_session.get(User, world.owner_id)
    assert owner is not None
    owner.platform_role = PlatformRole.OPERATOR
    db_session.commit()

    response = client.post(
        f"/leagues/{world.league_id}/turni/{second.id}/apri", headers=world.owner_headers
    )

    assert response.status_code == 200, response.text
    assert response.json()["status"] == "open"
    event = db_session.scalars(
        select(LeagueAuditEvent).where(
            LeagueAuditEvent.league_id == world.league_id,
            LeagueAuditEvent.action == LeagueAuditAction.FANTASY_TURN_OPENED,
        )
    ).all()
    forced = [e for e in event if e.details.get("forcedWithOpenRounds")]
    assert len(forced) == 1
    assert forced[0].details["forcedWithOpenRounds"] == [2]
