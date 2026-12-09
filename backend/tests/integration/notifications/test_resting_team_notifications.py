"""Chi riposa nel turno non riceve «Turno aperto» né «Scadenza formazione» (Rosario, 29/11).

Nelle leghe con un numero dispari di squadre ogni turno una squadra riposa (riposo del
calendario H2H, nessuno scontro da giocare e nessuna formazione da preparare). «Blocco
formazione in arrivo» escludeva già chi riposa (decisione del 21/11); la stessa esclusione vale
ora per le altre due notifiche di formazione. L'esclusione è per lega e per turno: chi riposa in
una lega e gioca in un'altra riceve l'avviso nell'altra.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from database.enums import FantasyTurnKind, FantasyTurnStatus, LeagueMemberRole
from fantasy_teams.models import FantasyTeam
from fantasy_turns.models import FantasyRound
from leagues.models.competition import Competition
from leagues.models.league_calendar import LeagueCalendar, LeagueCalendarSlot
from leagues.models.league_membership import LeagueMembership
from mail.capture import get_captured_emails
from notifications.league_events import notify_turn_opened, notify_turns_locking_soon
from notifications.models import Notification
from notifications.reminder_service import LineupReminderService

TURN_OPENED = "turni.aperto"
DEADLINE = "formazione.scadenza_turno"


def _register_and_login(client: TestClient, email: str) -> tuple[str, UUID]:
    client.post(
        "/auth/register",
        json={"email": email, "password": "Password123!", "displayName": email.split("@")[0]},
    )
    match = re.search(r"token=([A-Za-z0-9_-]+)", get_captured_emails()[-1].message.text_body)
    assert match
    client.post("/auth/verify-email", json={"token": match.group(1)})
    login = client.post("/auth/login", json={"email": email, "password": "Password123!"})
    assert login.status_code == 200
    return login.json()["accessToken"], UUID(login.json()["user"]["id"])


@pytest.fixture
def competition_ids(db_session: Session) -> list[str]:
    rows = db_session.scalars(select(Competition).order_by(Competition.name.asc())).all()
    assert len(rows) >= 3
    return [str(row.id) for row in rows[:3]]


def _create_league(client: TestClient, token: str, competition_ids: list[str], name: str) -> str:
    response = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": name, "seasonYear": 2026, "competitionIds": competition_ids},
    )
    assert response.status_code == 201
    return response.json()["id"]


def _create_round(db_session: Session, league_id: str, *, hours: float = 20) -> FantasyRound:
    """Turno 1 aperto, con il primo calcio d'inizio fra ``hours`` ore."""
    now = datetime.now(UTC)
    cutoff = now + timedelta(hours=hours)
    fantasy_round = FantasyRound(
        league_id=UUID(league_id),
        number=1,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=cutoff - timedelta(days=1),
        window_end_at=cutoff + timedelta(days=3),
        cutoff_at=cutoff,
        status=FantasyTurnStatus.OPEN,
        generated_at=now,
        opens_at=now,
    )
    db_session.add(fantasy_round)
    db_session.commit()
    db_session.refresh(fantasy_round)
    return fantasy_round


def _membership_ids(db_session: Session, league_id: str) -> list[UUID]:
    return list(
        db_session.scalars(
            select(LeagueMembership.id)
            .where(LeagueMembership.league_id == UUID(league_id))
            .order_by(LeagueMembership.created_at.asc())
        ).all()
    )


def _rest(db_session: Session, league_id: str, *, round_number: int, membership_id: UUID) -> None:
    """Calendario H2H in cui ``membership_id`` riposa nella giornata ``round_number``."""
    calendar = LeagueCalendar(
        league_id=UUID(league_id),
        algorithm_version="test",
        participant_fingerprint="test",
        participant_count=4,
        round_count=3,
        matchup_count=0,
        bye_count=1,
        generated_at=datetime.now(UTC),
    )
    db_session.add(calendar)
    db_session.flush()
    db_session.add(
        LeagueCalendarSlot(
            calendar_id=calendar.id,
            round_number=round_number,
            slot_index=0,
            is_bye=True,
            home_membership_id=membership_id,
        )
    )
    db_session.commit()


def _notes(db_session: Session, user_id: UUID, template_key: str) -> list[Notification]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Notification).where(
                Notification.user_id == user_id, Notification.template_key == template_key
            )
        ).all()
    )


def _open(db_session: Session, league_id: str, fantasy_round: FantasyRound) -> None:
    notify_turn_opened(
        db_session,
        league_id=UUID(league_id),
        round_id=fantasy_round.id,
        number=fantasy_round.number,
        cutoff_at=fantasy_round.cutoff_at,
    )
    db_session.commit()


def _remind(db_session: Session) -> None:
    LineupReminderService(db_session).send_due_reminders(now=datetime.now(UTC), window_hours=24)
    db_session.commit()


# -- «Turno aperto» ----------------------------------------------------------------------------


def test_turn_opened_is_not_sent_to_a_team_resting_in_the_turn(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, user_id = _register_and_login(client, "rest-open-skip@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Riposo Aperto")
    fantasy_round = _create_round(db_session, league_id)
    (membership_id,) = _membership_ids(db_session, league_id)
    _rest(db_session, league_id, round_number=fantasy_round.number, membership_id=membership_id)

    _open(db_session, league_id, fantasy_round)

    assert _notes(db_session, user_id, TURN_OPENED) == []


def test_turn_opened_still_reaches_a_team_resting_in_another_turn(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, user_id = _register_and_login(client, "rest-open-later@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Riposo Dopo")
    fantasy_round = _create_round(db_session, league_id)
    (membership_id,) = _membership_ids(db_session, league_id)
    _rest(db_session, league_id, round_number=fantasy_round.number + 1, membership_id=membership_id)

    _open(db_session, league_id, fantasy_round)

    (note,) = _notes(db_session, user_id, TURN_OPENED)
    assert note.title == "Giornata 1 (turno europeo 1) aperta"


def test_turn_opened_reaches_everyone_in_a_league_without_a_calendar(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, user_id = _register_and_login(client, "rest-open-nocal@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Senza Calendario")
    fantasy_round = _create_round(db_session, league_id)

    _open(db_session, league_id, fantasy_round)

    assert len(_notes(db_session, user_id, TURN_OPENED)) == 1


def test_turn_opened_skips_only_the_resting_member_of_the_league(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    owner_token, owner_id = _register_and_login(client, "rest-open-owner@example.com")
    _, member_id = _register_and_login(client, "rest-open-member@example.com")
    league_id = _create_league(client, owner_token, competition_ids, "Lega Due Squadre")
    db_session.add(
        LeagueMembership(league_id=UUID(league_id), user_id=member_id, role=LeagueMemberRole.MEMBER)
    )
    db_session.commit()
    fantasy_round = _create_round(db_session, league_id)
    owner_membership = db_session.scalars(
        select(LeagueMembership.id).where(
            LeagueMembership.league_id == UUID(league_id), LeagueMembership.user_id == owner_id
        )
    ).one()
    _rest(db_session, league_id, round_number=fantasy_round.number, membership_id=owner_membership)

    _open(db_session, league_id, fantasy_round)

    assert _notes(db_session, owner_id, TURN_OPENED) == []
    assert len(_notes(db_session, member_id, TURN_OPENED)) == 1


def test_turn_opened_reaches_the_other_league_of_a_user_resting_in_one(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """Due leghe, stesso utente: riposa nella prima (nessun avviso per quella), gioca nella
    seconda (avviso, con il codice anti-duplicato di quel turno)."""
    token, user_id = _register_and_login(client, "rest-open-two@example.com")
    resting_league = _create_league(client, token, competition_ids, "Lega Dove Riposo")
    playing_league = _create_league(client, token, competition_ids, "Lega Dove Gioco")
    resting_round = _create_round(db_session, resting_league)
    playing_round = _create_round(db_session, playing_league)
    (membership_id,) = _membership_ids(db_session, resting_league)
    _rest(db_session, resting_league, round_number=1, membership_id=membership_id)

    _open(db_session, resting_league, resting_round)
    _open(db_session, playing_league, playing_round)

    (note,) = _notes(db_session, user_id, TURN_OPENED)
    assert note.dedup_key == f"turn_opened:{playing_round.id}:{user_id}"
    assert note.deep_link is not None and playing_league in note.deep_link


def test_hourly_batch_of_turn_opened_skips_a_team_resting_in_the_turn(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, user_id = _register_and_login(client, "rest-open-batch@example.com")
    resting_league = _create_league(client, token, competition_ids, "Lega Batch Riposo")
    playing_league = _create_league(client, token, competition_ids, "Lega Batch Gioco")
    _create_round(db_session, resting_league)
    playing_round = _create_round(db_session, playing_league)
    (membership_id,) = _membership_ids(db_session, resting_league)
    _rest(db_session, resting_league, round_number=1, membership_id=membership_id)

    notify_turns_locking_soon(db_session)
    db_session.commit()

    (note,) = _notes(db_session, user_id, TURN_OPENED)
    assert note.dedup_key == f"turn_opened:{playing_round.id}:{user_id}"


# -- «Scadenza formazione in arrivo» -----------------------------------------------------------


def test_deadline_reminder_is_not_sent_to_a_team_resting_in_the_turn(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, user_id = _register_and_login(client, "rest-deadline-skip@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Scadenza Riposo")
    fantasy_round = _create_round(db_session, league_id, hours=2)
    (membership_id,) = _membership_ids(db_session, league_id)
    _rest(db_session, league_id, round_number=fantasy_round.number, membership_id=membership_id)

    _remind(db_session)

    assert _notes(db_session, user_id, DEADLINE) == []


def test_deadline_reminder_still_reaches_a_team_resting_in_another_turn(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, user_id = _register_and_login(client, "rest-deadline-later@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Scadenza Dopo")
    fantasy_round = _create_round(db_session, league_id, hours=2)
    (membership_id,) = _membership_ids(db_session, league_id)
    _rest(db_session, league_id, round_number=fantasy_round.number + 1, membership_id=membership_id)

    _remind(db_session)

    assert len(_notes(db_session, user_id, DEADLINE)) == 1


def test_deadline_reminder_reaches_the_other_league_of_a_user_resting_in_one(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    token, user_id = _register_and_login(client, "rest-deadline-two@example.com")
    resting_league = _create_league(client, token, competition_ids, "Lega Scadenza Dove Riposo")
    playing_league = _create_league(client, token, competition_ids, "Lega Scadenza Dove Gioco")
    _create_round(db_session, resting_league, hours=2)
    playing_round = _create_round(db_session, playing_league, hours=2)
    (membership_id,) = _membership_ids(db_session, resting_league)
    _rest(db_session, resting_league, round_number=1, membership_id=membership_id)

    _remind(db_session)

    (note,) = _notes(db_session, user_id, DEADLINE)
    playing_team = db_session.scalars(
        select(FantasyTeam).where(FantasyTeam.league_id == UUID(playing_league))
    ).one()
    assert note.dedup_key == f"lineup_reminder:{playing_round.id}:{playing_team.id}"
    assert note.deep_link is not None and playing_league in note.deep_link
