"""«Contro chi gioca» nella scheda calciatore: le partite di un turno per il club del giocatore."""

from __future__ import annotations

from collections.abc import Iterable
from typing import Protocol
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from fantasy_lineups.kickoffs import club_by_athlete, round_fixture_links
from fantasy_teams.schemas import AthleteCardMatchupResponse
from fantasy_turns.models import FantasyRound
from fantasy_turns.readiness import FINISHED_FIXTURE_STATUSES, LIVE_FIXTURE_STATUSES


class _ClubLike(Protocol):
    name: str | None


class _FixtureLike(Protocol):
    id: UUID
    home_club_id: UUID
    away_club_id: UUID
    home_club: _ClubLike | None
    away_club: _ClubLike | None
    status_short: str | None
    status_elapsed: int | None
    home_goals: int | None
    away_goals: int | None


def matchup_for_club(club_id: UUID, fixture: _FixtureLike) -> AthleteCardMatchupResponse | None:
    """La partita vista dal club; ``None`` se il club non la gioca."""
    if fixture.home_club_id == club_id:
        home, opponent = True, fixture.away_club
        own, other = fixture.home_goals, fixture.away_goals
    elif fixture.away_club_id == club_id:
        home, opponent = False, fixture.home_club
        own, other = fixture.away_goals, fixture.home_goals
    else:
        return None
    status = (fixture.status_short or "").upper()
    state = (
        "finished"
        if status in FINISHED_FIXTURE_STATUSES
        else "live"
        if status in LIVE_FIXTURE_STATUSES
        else "scheduled"
    )
    started = state != "scheduled"
    return AthleteCardMatchupResponse(
        fixtureId=str(fixture.id),
        opponentName=(opponent.name if opponent is not None and opponent.name else "Avversario"),
        homeAway="home" if home else "away",
        status=state,
        ownGoals=(own or 0) if started else None,
        opponentGoals=(other or 0) if started else None,
        minute=fixture.status_elapsed if state == "live" else None,
    )


def matchups_for_club(
    club_id: UUID, fixtures: Iterable[_FixtureLike]
) -> list[AthleteCardMatchupResponse]:
    """Una riga per ogni partita del club, nell'ordine dato."""
    rows = (matchup_for_club(club_id, fixture) for fixture in fixtures)
    return [row for row in rows if row is not None]


def round_matchups(
    session: Session,
    *,
    league_id: UUID,
    round_id: UUID,
    season_year: int,
    athlete_id: UUID,
) -> list[AthleteCardMatchupResponse] | None:
    """Le partite del turno per il club del calciatore; ``None`` se il turno non è della lega o
    il club non è noto (meglio nessuna riga che «Non gioca» sbagliato)."""
    fantasy_round = session.scalar(
        select(FantasyRound).where(FantasyRound.id == round_id, FantasyRound.league_id == league_id)
    )
    if fantasy_round is None:
        return None
    club_id = club_by_athlete(session, season_year=season_year, athlete_ids=[athlete_id]).get(
        athlete_id
    )
    if club_id is None:
        return None
    links = round_fixture_links(session, [round_id]).get(round_id, [])
    fixtures = [link.fixture for link in links if link.fixture is not None]
    fixtures.sort(key=lambda fx: (fx.kickoff_at is None, fx.kickoff_at))
    return matchups_for_club(club_id, fixtures)
