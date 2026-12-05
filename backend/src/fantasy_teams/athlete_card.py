"""Scheda calciatore: dati già sincronizzati dal provider e rosa della lega corrente."""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from auth.exceptions import ValidationAuthError
from authorization.context import LeagueAccess
from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.round_formula import formula_versions_for_fixtures
from fantasy_teams.athlete_matchups import round_matchups
from fantasy_teams.models import FantasyRosterSlot
from fantasy_teams.schemas import (
    AthleteCardAssignmentResponse,
    AthleteCardLiveResponse,
    AthleteCardMatchRatingResponse,
    AthleteCardResponse,
    AthleteCardSeasonResponse,
    AthleteCardSeasonStatsResponse,
    AthleteCardTransferResponse,
)
from fantasy_turns.readiness import FINISHED_FIXTURE_STATUSES, LIVE_FIXTURE_STATUSES
from market import valuation
from market.valuation_schemas import AthleteCareerRowResponse
from market.valuation_service import build_career, load_market_info
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import Fixture, PlayerMatchStat
from sports_data.listone.generate import (
    _pick_membership_per_athlete,
    latest_transfer_destinations,
)
from sports_data.listone.models import LeagueRoleOverride, RoleAssignment
from sports_data.roster.models import Athlete, SquadMembership, Transfer
from sports_data.season_stats.seasons import SOURCE_FANTAPPERO


def get_athlete_card(
    session: Session,
    league_access: LeagueAccess,
    athlete_id: UUID,
    round_id: UUID | None = None,
) -> AthleteCardResponse:
    athlete = session.get(Athlete, athlete_id)
    if athlete is None:
        raise ValidationAuthError("Calciatore non trovato.", code="athlete_not_found")

    memberships = list(
        session.scalars(
            select(SquadMembership)
            .where(SquadMembership.athlete_id == athlete.id)
            .options(
                selectinload(SquadMembership.club),
                selectinload(SquadMembership.sport_season),
            )
        ).all()
    )
    memberships.sort(
        key=lambda row: (
            row.sport_season.year if row.sport_season is not None else 0,
            row.is_active,
        ),
        reverse=True,
    )

    transfers = session.scalars(
        select(Transfer)
        .where(Transfer.athlete_id == athlete.id)
        .options(
            selectinload(Transfer.from_club),
            selectinload(Transfer.to_club),
        )
        .order_by(Transfer.transfer_date.desc(), Transfer.id.desc())
    ).all()

    season_year = league_access.league.season_year
    role_row = session.scalar(
        select(RoleAssignment).where(
            RoleAssignment.athlete_id == athlete.id,
            RoleAssignment.season_year == season_year,
        )
    )
    if role_row is None:
        role_row = session.scalar(
            select(RoleAssignment)
            .where(RoleAssignment.athlete_id == athlete.id)
            .order_by(RoleAssignment.season_year.desc())
        )

    override = session.scalar(
        select(LeagueRoleOverride).where(
            LeagueRoleOverride.league_id == league_access.league.id,
            LeagueRoleOverride.athlete_id == athlete.id,
            LeagueRoleOverride.superseded_at.is_(None),
        )
    )

    slot = session.scalar(
        select(FantasyRosterSlot)
        .where(
            FantasyRosterSlot.league_id == league_access.league.id,
            FantasyRosterSlot.athlete_id == athlete.id,
        )
        .options(selectinload(FantasyRosterSlot.fantasy_team))
    )

    current = _current_membership(session, athlete.id, memberships, season_year)
    official_role = role_row.role.value if role_row is not None else None
    effective_role = override.role.value if override is not None else official_role
    position_raw = (
        role_row.provider_position_raw
        if role_row is not None and role_row.provider_position_raw
        else (current.provider_position_raw if current is not None else None)
    )

    season_stats, live = _season_stats(
        session,
        athlete.id,
        current.sport_season_id if current is not None else None,
        league_access.league.id,
    )
    market = load_market_info(
        session,
        league_id=league_access.league.id,
        athlete_ids=[athlete.id],
        league=league_access.league,
    ).get(athlete.id)
    career = _career_with_league_formulas(
        session,
        athlete.id,
        build_career(
            session,
            athlete_provider_id=athlete.provider_id,
            current_season_year=season_year,
        ),
        league_access.league.id,
        season_year,
    )

    matchups = (
        round_matchups(
            session,
            league_id=league_access.league.id,
            round_id=round_id,
            season_year=season_year,
            athlete_id=athlete.id,
        )
        if round_id is not None
        else None
    )

    return AthleteCardResponse(
        athleteId=str(athlete.id),
        providerId=athlete.provider_id,
        canonicalName=athlete.canonical_name,
        firstName=athlete.first_name,
        lastName=athlete.last_name,
        nationality=athlete.nationality,
        birthDate=athlete.birth_date.isoformat() if athlete.birth_date else None,
        age=athlete.age,
        height=athlete.height,
        weight=athlete.weight,
        injured=athlete.injured,
        photoUrl=athlete.photo_url,
        clubName=_club_name(current.club) if current is not None else None,
        shirtNumber=current.shirt_number if current is not None else None,
        role=official_role,
        effectiveRole=effective_role,
        providerPositionRaw=position_raw,
        assignment=(
            AthleteCardAssignmentResponse(
                fantasyTeamId=str(slot.fantasy_team_id),
                teamName=slot.fantasy_team.name,
                slotIndex=slot.slot_index,
                purchaseCredits=slot.purchase_credits,
            )
            if slot is not None and slot.fantasy_team is not None
            else None
        ),
        seasons=[
            AthleteCardSeasonResponse(
                clubName=_club_name(row.club),
                seasonYear=row.sport_season.year if row.sport_season is not None else 0,
                shirtNumber=row.shirt_number,
                positionRaw=row.provider_position_raw,
                isActive=row.is_active,
            )
            for row in memberships
        ],
        seasonStats=season_stats,
        live=live,
        matchups=matchups,
        marketValue=market.market_value if market is not None else None,
        seasonAverage=market.season_average if market is not None else None,
        career=career,
        transfers=[
            AthleteCardTransferResponse(
                transferDate=row.transfer_date.isoformat(),
                fromClubName=_club_name(row.from_club) if row.from_club is not None else None,
                toClubName=_club_name(row.to_club) if row.to_club is not None else None,
                transferType=row.transfer_type,
            )
            for row in transfers
        ],
    )


def _current_membership(
    session: Session,
    athlete_id: UUID,
    memberships: list[SquadMembership],
    season_year: int,
) -> SquadMembership | None:
    """La membership della scheda (club, numero, statistiche): la stessa scelta del listone.

    QA notte 24-25/11: con più membership attive (prestito, rientro, cessione) la scheda
    prendeva la prima in ordine casuale e mostrava un altro club (Aitor Fernández «Villarreal»
    nella scheda, «Osasuna» nel listone). Come ``pick_active_memberships``: fra le attive della
    stagione della lega vince il club d'arrivo dell'ultimo trasferimento, poi la rosa del
    fornitore, poi una posizione con ruolo, a parità la più recente. Senza attive in quella
    stagione si guarda l'ultima stagione con membership attive, come prima.
    """
    active = [row for row in memberships if row.is_active]
    if not active:
        return memberships[0] if memberships else None
    candidates = [
        row
        for row in active
        if row.sport_season is not None and row.sport_season.year == season_year
    ]
    if not candidates:
        latest_year = max(row.sport_season.year if row.sport_season else 0 for row in active)
        candidates = [
            row
            for row in active
            if (row.sport_season.year if row.sport_season else 0) == latest_year
        ]
    candidates.sort(key=lambda row: row.updated_at, reverse=True)
    current_clubs = (
        latest_transfer_destinations(session, [athlete_id]) if len(candidates) > 1 else {}
    )
    return _pick_membership_per_athlete(candidates, current_clubs)[athlete_id]


def _int(value: object) -> int:
    try:
        return int(value)  # type: ignore[call-overload]
    except (TypeError, ValueError):
        return 0


def _rating(value: str | None) -> float | None:
    try:
        return float(value) if value else None
    except ValueError:
        return None


@dataclass(frozen=True)
class _MatchVote:
    """Voto e fantavoto di una partita, con la formula da cui vengono."""

    display: float | None
    fantasy: float | None
    formula_version: str


def _athlete_rating_rows(
    session: Session, athlete_id: UUID, fixture_ids: list[UUID]
) -> list[PlayerMatchRating]:
    return list(
        session.scalars(
            select(PlayerMatchRating).where(
                PlayerMatchRating.athlete_id == athlete_id,
                PlayerMatchRating.fixture_id.in_(fixture_ids),
            )
        ).all()
    )


def _pick_match_votes(
    rating_rows: list[PlayerMatchRating],
    formula_by_fixture: dict[UUID, str],
) -> dict[UUID, _MatchVote]:
    """Un solo voto per partita, nella formula scelta per quella partita (1.6).

    La formula di ogni partita è quella del turno della lega che la contiene
    (`formula_versions_for_fixtures`). Regola di sempre, ma ora solo fra le righe di quella
    formula: il voto e il fantavoto sono i PIÙ ALTI fra tutte le righe (lega, altre leghe,
    globale). Se per la formula scelta non esiste nessuna riga, per quella partita si ripiega
    sulla predefinita, così il voto non sparisce.
    """
    by_fixture: dict[UUID, dict[str, list[PlayerMatchRating]]] = {}
    for rating_row in rating_rows:
        by_fixture.setdefault(rating_row.fixture_id, {}).setdefault(
            rating_row.formula_version, []
        ).append(rating_row)
    picked: dict[UUID, _MatchVote] = {}
    for fixture_id, by_version in by_fixture.items():
        wanted = formula_by_fixture.get(fixture_id, DEFAULT_FORMULA_VERSION)
        version = wanted if by_version.get(wanted) else DEFAULT_FORMULA_VERSION
        rows = by_version.get(version)
        if not rows:
            continue
        displays = [row.display for row in rows if row.display is not None]
        fantasies = [row.fantasy_score for row in rows if row.fantasy_score is not None]
        picked[fixture_id] = _MatchVote(
            display=max(displays) if displays else None,
            fantasy=max(fantasies) if fantasies else None,
            formula_version=version,
        )
    return picked


def _season_stats(
    session: Session,
    athlete_id: UUID,
    season_id: UUID | None,
    league_id: UUID | None,
) -> tuple[AthleteCardSeasonStatsResponse | None, AthleteCardLiveResponse | None]:
    """Gol, assist, media voto e voto live dal campionato corrente del calciatore."""
    if season_id is None:
        return None, None
    rows = session.execute(
        select(PlayerMatchStat, Fixture)
        .join(Fixture, Fixture.id == PlayerMatchStat.fixture_id)
        .where(
            PlayerMatchStat.athlete_id == athlete_id,
            Fixture.sport_season_id == season_id,
        )
        .order_by(Fixture.kickoff_at.desc())
    ).all()
    counted = [
        (stat, fixture)
        for stat, fixture in rows
        if (fixture.status_short or "").upper() in FINISHED_FIXTURE_STATUSES | LIVE_FIXTURE_STATUSES
    ]
    if not counted:
        return None, None
    fixture_ids = [fixture.id for _, fixture in counted]
    # Fantavoto e voto di FantApperò per partita, dalla stessa lettura. «Media voto» è la media
    # dei NOSTRI voti (`display`), non di quelli del fornitore: come il listone e la riga della
    # stagione in corso della carriera (3.15, QA del 28/11). Un solo voto per partita: il più alto
    # fra le righe della formula di quella partita (lega, altre leghe, globale), come fanno la
    # carriera (`aggregate_current_season`) e il listone: così la scheda, il listone e la carriera
    # dicono lo stesso numero (QA del 30/11: Mbappé «Media voto» 8,5 nella scheda e 7,88 nel
    # listone). La formula di ogni partita è quella del turno di QUESTA lega che la contiene
    # (1.6, «Ricalcola turno»): dopo un ricalcolo il voto della scheda cambia con quello del
    # turno; senza lega, fuori da un turno della lega o in un turno non omologato è la predefinita.
    # Il voto LIVE (partita in corso) resta quello della lega della scheda o globale, sempre nella
    # formula predefinita: un turno in corso non è omologato.
    formula_by_fixture = formula_versions_for_fixtures(session, league_id, fixture_ids)
    rating_rows = _athlete_rating_rows(session, athlete_id, fixture_ids)
    votes = _pick_match_votes(rating_rows, formula_by_fixture)
    live_fantasy_by_fixture: dict[UUID, float] = {}
    for rating_row in rating_rows:
        if rating_row.formula_version != DEFAULT_FORMULA_VERSION:
            continue
        if (
            rating_row.fantasy_score is not None
            and rating_row.league_id in (league_id, None)
            and rating_row.fantasy_score
            > live_fantasy_by_fixture.get(rating_row.fixture_id, float("-inf"))
        ):
            live_fantasy_by_fixture[rating_row.fixture_id] = rating_row.fantasy_score
    matches = goals = assists = 0
    ratings: list[float] = []
    fantasy_scores: list[float] = []
    match_ratings: list[AthleteCardMatchRatingResponse] = []
    live: AthleteCardLiveResponse | None = None
    for stat, fixture in counted:
        statistics = stat.stats_json if isinstance(stat.stats_json, dict) else {}
        goal_block = statistics.get("goals") if isinstance(statistics.get("goals"), dict) else {}
        status = (fixture.status_short or "").upper()
        if status in LIVE_FIXTURE_STATUSES:
            if live is None and (stat.minutes or 0) > 0:
                fantasy = live_fantasy_by_fixture.get(fixture.id)
                live = AthleteCardLiveResponse(
                    score=fantasy if fantasy is not None else _rating(stat.provider_rating),
                    isFantasy=fantasy is not None,
                )
            continue
        if (stat.minutes or 0) <= 0:
            continue
        matches += 1
        goals += _int(goal_block.get("total"))
        assists += _int(goal_block.get("assists"))
        vote = votes.get(fixture.id)
        rating = vote.display if vote is not None else None
        if rating is not None:
            ratings.append(rating)
        # La «Media fantacalcio» conta solo le partite finite con minuti, come «Media voto» e la
        # carriera: il fantapunteggio provvisorio di una partita in corso resta nel «voto live».
        fantasy = vote.fantasy if vote is not None else None
        if fantasy is not None:
            fantasy_scores.append(fantasy)
        match_ratings.append(
            AthleteCardMatchRatingResponse(
                fixtureId=str(fixture.id),
                kickoffAt=fixture.kickoff_at.isoformat() if fixture.kickoff_at else None,
                rating=rating,
                fantasyScore=fantasy,
                formulaVersion=(
                    vote.formula_version
                    if vote is not None
                    else formula_by_fixture.get(fixture.id, DEFAULT_FORMULA_VERSION)
                ),
            )
        )
    return (
        AthleteCardSeasonStatsResponse(
            matches=matches,
            goals=goals,
            assists=assists,
            averageRating=round(sum(ratings) / len(ratings), 2) if ratings else None,
            fantasyAverage=round(sum(fantasy_scores) / len(fantasy_scores), 2)
            if fantasy_scores
            else None,
            matchRatings=match_ratings,
        ),
        live,
    )


def _career_with_league_formulas(
    session: Session,
    athlete_id: UUID,
    career: list[AthleteCareerRowResponse],
    league_id: UUID,
    season_year: int,
) -> list[AthleteCareerRowResponse]:
    """Le righe della stagione in corso dello storico, coi voti letti come nel resto della scheda.

    Lo storico (`athlete_season_stats`) è globale e usa la formula predefinita. Dentro la scheda di
    una lega però «Media voto» sta anche nella riga della stagione in corso (l'app la mostra al
    posto di `seasonStats`): se una partita segue un'altra formula (turno ricalcolato) la scheda
    direbbe due numeri diversi. Allora, e solo allora, le tre cifre costruite sui voti
    (`averageRating`, `votes`, `fantasyAverage`) di quelle righe si rifanno con gli stessi voti per
    partita. Il listone e la tabella dello storico non cambiano. Senza partite con un'altra
    formula la risposta resta quella della tabella, identica a prima.
    """
    current = [row for row in career if row.is_current and row.source == SOURCE_FANTAPPERO]
    if not current:
        return career
    stat_rows = session.execute(
        select(PlayerMatchStat.fixture_id, PlayerMatchStat.club_id, SportSeason.competition_id)
        .join(Fixture, Fixture.id == PlayerMatchStat.fixture_id)
        .join(SportSeason, SportSeason.id == Fixture.sport_season_id)
        .where(
            PlayerMatchStat.athlete_id == athlete_id,
            SportSeason.year == season_year,
            Fixture.status_short.in_(sorted(FINISHED_FIXTURE_STATUSES)),
        )
    ).all()
    if not stat_rows:
        return career
    fixture_ids = list(dict.fromkeys(fixture_id for fixture_id, _, _ in stat_rows))
    formula_by_fixture = formula_versions_for_fixtures(session, league_id, fixture_ids)
    if all(version == DEFAULT_FORMULA_VERSION for version in formula_by_fixture.values()):
        return career
    votes = _pick_match_votes(
        _athlete_rating_rows(session, athlete_id, fixture_ids), formula_by_fixture
    )
    groups: dict[tuple[str | None, str | None], list[_MatchVote]] = {}
    for fixture_id, club_id, competition_id in stat_rows:
        vote = votes.get(fixture_id)
        if vote is None or vote.display is None:
            continue
        key = (
            str(club_id) if club_id is not None else None,
            str(competition_id) if competition_id is not None else None,
        )
        groups.setdefault(key, []).append(vote)
    decimals = valuation.SEASON_AVERAGE_DECIMALS
    aligned: list[AthleteCareerRowResponse] = []
    for row in career:
        group = groups.get((row.club_id, row.competition_id)) if row in current else None
        if not group:
            aligned.append(row)
            continue
        displays = [vote.display for vote in group if vote.display is not None]
        fantasies = [vote.fantasy for vote in group if vote.fantasy is not None]
        aligned.append(
            row.model_copy(
                update={
                    "average_rating": round(sum(displays) / len(displays), decimals),
                    "votes": len(group),
                    "fantasy_average": (
                        round(sum(fantasies) / len(fantasies), decimals) if fantasies else None
                    ),
                }
            )
        )
    return aligned


def _club_name(club: Club | None) -> str:
    if club is None or not club.name:
        return "Club sconosciuto"
    return club.name
