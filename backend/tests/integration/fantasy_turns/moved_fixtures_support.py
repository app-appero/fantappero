"""Scenario condiviso dei test «partite spostate» (2/12/2026): il caso «Turno 21» in piccolo.

Una lega con un admin e un membro; un turno di febbraio (finestra fra 60 e 64 giorni da ora)
con ``inside`` partite dentro le date del turno e due partite agganciate che il fornitore ha
spostato a poche ore da ora, fuori finestra: il blocco calcolato dalla prima partita agganciata
cadrebbe oggi, come in produzione.
"""

from __future__ import annotations

import itertools
import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from database.enums import FantasyTurnKind, FantasyTurnStatus, LeagueMemberRole
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from leagues.models.competition import Competition
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from mail.capture import get_captured_emails
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import Fixture

_COUNTER = itertools.count(7_000_000, 100)
_EMAILS = itertools.count(1)


def register_and_login(client: TestClient, prefix: str) -> tuple[str, UUID]:
    email = f"{prefix}.{next(_EMAILS)}@example.com"
    client.post(
        "/auth/register",
        json={"email": email, "password": "Password123!", "displayName": prefix.title()},
    )
    match = re.search(r"token=([A-Za-z0-9_-]+)", get_captured_emails()[-1].message.text_body)
    assert match
    client.post("/auth/verify-email", json={"token": match.group(1)})
    login = client.post("/auth/login", json={"email": email, "password": "Password123!"})
    assert login.status_code == 200
    return login.json()["accessToken"], UUID(login.json()["user"]["id"])


def competition_ids(db_session: Session) -> list[str]:
    rows = db_session.scalars(select(Competition).order_by(Competition.name.asc())).all()
    assert len(rows) >= 3
    return [str(row.id) for row in rows[:3]]


def create_league(client: TestClient, db_session: Session, token: str, name: str) -> UUID:
    """Una lega in più per lo stesso admin (senza altre registrazioni: i login hanno un limite)."""
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": name, "seasonYear": 2026, "competitionIds": competition_ids(db_session)},
    )
    assert created.status_code == 201
    return UUID(created.json()["id"])


@dataclass
class World:
    league_id: UUID
    owner_id: UUID
    owner_token: str
    member_id: UUID
    member_token: str
    round_id: UUID
    window_start: datetime
    window_end: datetime
    inside_fixture_ids: list[UUID]
    moved_fixture_ids: list[UUID]
    moved_club_ids: list[UUID]
    inside_club_ids: list[UUID]
    moved_kickoff: datetime
    first_inside_kickoff: datetime
    extra: dict[str, object] = field(default_factory=dict)

    @property
    def owner_headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.owner_token}"}

    @property
    def member_headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.member_token}"}


def _season(db_session: Session, competition_id: UUID) -> SportSeason:
    season = db_session.scalars(
        select(SportSeason).where(
            SportSeason.competition_id == competition_id, SportSeason.year == 2026
        )
    ).first()
    if season is None:
        season = SportSeason(competition_id=competition_id, year=2026, is_current=True)
        db_session.add(season)
        db_session.flush()
    return season


def build_world(
    client: TestClient,
    db_session: Session,
    *,
    status: FantasyTurnStatus = FantasyTurnStatus.OPEN,
    inside: int = 12,
    moved_in_hours: float = 8.0,
    moved_status: str = "NS",
    min_fixtures: int = 10,
    cutoff_from_moved: bool = True,
    now: datetime | None = None,
) -> World:
    """Costruisce la lega e il turno. Il blocco memorizzato è quello sbagliato (spostata)."""
    moment = now or datetime.now(UTC)
    ids = competition_ids(db_session)
    owner_token, owner_id = register_and_login(client, "admin")
    member_token, member_id = register_and_login(client, "member")
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"name": "Lega Spostate", "seasonYear": 2026, "competitionIds": ids},
    )
    assert created.status_code == 201
    league_id = UUID(created.json()["id"])
    db_session.add(
        LeagueMembership(league_id=league_id, user_id=member_id, role=LeagueMemberRole.MEMBER)
    )
    rules = db_session.scalars(select(LeagueRules).where(LeagueRules.league_id == league_id)).one()
    rules.min_fixtures_per_round = min_fixtures
    rules.lineup_lock_margin_minutes = 15
    db_session.commit()

    base = next(_COUNTER)
    clubs: list[Club] = []
    for index in range((inside + 2) * 2):
        club = Club(provider_id=base + index, name=f"Club {base + index}")
        db_session.add(club)
        clubs.append(club)
    db_session.flush()

    window_start = (moment + timedelta(days=60)).replace(hour=0, minute=0, second=0, microsecond=0)
    window_end = window_start + timedelta(days=4)
    moved_kickoff = moment + timedelta(hours=moved_in_hours)
    first_inside = window_start + timedelta(hours=14)

    fixtures: list[Fixture] = []
    for index in range(inside + 2):
        is_moved = index >= inside
        fixture = Fixture(
            provider_id=base + 10_000 + index,
            sport_season_id=_season(db_session, UUID(ids[index % len(ids)])).id,
            home_club_id=clubs[index * 2].id,
            away_club_id=clubs[index * 2 + 1].id,
            kickoff_at=(
                moved_kickoff + timedelta(minutes=150 * (index - inside))
                if is_moved
                else first_inside + timedelta(minutes=30 * index)
            ),
            status_short=moved_status if is_moved else "NS",
        )
        db_session.add(fixture)
        fixtures.append(fixture)
    db_session.flush()

    cutoff = moved_kickoff if cutoff_from_moved else first_inside
    fantasy_round = FantasyRound(
        league_id=league_id,
        number=1,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=window_start,
        window_end_at=window_end,
        cutoff_at=cutoff,
        status=status,
        generated_at=moment,
        opens_at=moment if status == FantasyTurnStatus.OPEN else None,
    )
    db_session.add(fantasy_round)
    db_session.flush()
    for fixture in fixtures:
        db_session.add(
            FantasyRoundFixture(
                round_id=fantasy_round.id,
                league_id=league_id,
                fixture_id=fixture.id,
                observed_kickoff_at=fixture.kickoff_at,
            )
        )
    db_session.commit()
    return World(
        league_id=league_id,
        owner_id=owner_id,
        owner_token=owner_token,
        member_id=member_id,
        member_token=member_token,
        round_id=fantasy_round.id,
        window_start=window_start,
        window_end=window_end,
        inside_fixture_ids=[fixture.id for fixture in fixtures[:inside]],
        moved_fixture_ids=[fixture.id for fixture in fixtures[inside:]],
        moved_club_ids=[club.id for club in clubs[inside * 2 :]],
        inside_club_ids=[club.id for club in clubs[: inside * 2]],
        moved_kickoff=moved_kickoff,
        first_inside_kickoff=first_inside,
    )


def link_of(db_session: Session, world: World, fixture_id: UUID) -> FantasyRoundFixture:
    db_session.expire_all()
    return db_session.scalars(
        select(FantasyRoundFixture).where(
            FantasyRoundFixture.round_id == world.round_id,
            FantasyRoundFixture.fixture_id == fixture_id,
        )
    ).one()


def reload_round(db_session: Session, world: World) -> FantasyRound:
    db_session.expire_all()
    return db_session.get(FantasyRound, world.round_id)  # type: ignore[return-value]
