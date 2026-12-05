"""Read-only H2H calendar + matchup detail for /turni (matchday:view).

Abbinamento giornata ↔ turno europeo in ``leagues.calendar_round_mapping``:
esplicito per finestra sui calendari ancorati (EP13-P03), per numero
progressivo su quelli generati prima (EP07-05).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from auth.exceptions import ValidationAuthError
from auth.models.user import User
from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
    LeagueCalendarStatus,
    LineupSlotKind,
)
from fantasy_lineups.models import EffectiveLineup, LineupPlayer, LineupSubmission, TacticalMove
from fantasy_lineups.rules import MAX_TACTICAL_MOVES
from fantasy_ratings.round_scores import RoundAthleteScore, compute_round_athlete_scores
from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from fantasy_turns.readiness import LIVE_FIXTURE_STATUSES, evaluate_round_readiness
from fantasy_turns.rules import derive_effective_status
from fantasy_turns.service import FantasyTurnService
from leagues.calendar_round_mapping import round_for_h2h_number, rounds_by_h2h_number
from leagues.models.league import League
from leagues.models.league_calendar import LeagueCalendar, LeagueCalendarSlot
from leagues.models.league_membership import LeagueMembership
from leagues.schemas import (
    H2HCalendarMatchupResponse,
    H2HCalendarResponse,
    H2HCalendarRoundResponse,
    H2HMatchupDetailResponse,
    H2HMatchupScoreResponse,
    H2HPlayerScoreResponse,
    H2HSideLineupResponse,
    LeagueCalendarSummaryResponse,
)
from observability.logging import get_logger
from sports_data.fixtures.models import Fixture, PlayerMatchStat
from sports_data.predicted.read import AthleteProbable, hints_for_fixtures
from sports_data.roster.models import Athlete, SquadMembership

logger = get_logger(__name__)


def get_h2h_calendar(
    session: Session,
    *,
    league_id: UUID,
    include_draft: bool = False,
) -> H2HCalendarResponse | None:
    calendar = _load_h2h_calendar(session, league_id, include_draft=include_draft)
    if calendar is None:
        return None

    teams_by_membership = {
        team.membership_id: team
        for team in session.scalars(
            select(FantasyTeam).where(FantasyTeam.league_id == league_id)
        ).all()
    }
    rounds_by_number = rounds_by_h2h_number(session, league_id=league_id, calendar=calendar)
    # Mosse usate: UNA query per tutti i turni del calendario (non una per turno né per scontro).
    moves_by_round = _moves_by_round(session, rounds_by_number.values())

    rounds_map: dict[int, list[LeagueCalendarSlot]] = defaultdict(list)
    for slot in calendar.slots:
        rounds_map[slot.round_number].append(slot)

    rounds: list[H2HCalendarRoundResponse] = []
    any_live = False

    # Turni europei antecedenti alla creazione della lega (numerazione
    # condivisa): nessuno scontro fantasy possibile, mostrati come
    # segnaposto invece di essere assenti o rinumerati da 1. Un turno
    # semplicemente "Non disputato" per soglia non raggiunta (una pausa del
    # campionato successiva alla creazione) non è un segnaposto: non è mai
    # stato un turno H2H giocabile, quindi non compare affatto.
    if rounds_map:
        first_real_number = min(rounds_map)
        league = session.get(League, league_id)
        turn_service = FantasyTurnService(session)
        placeholder_numbers = (
            turn_service.turn_numbers_before_creation(
                league_id, before_number=first_real_number, created_at=league.created_at
            )
            if league is not None
            else []
        )
        for placeholder_number in placeholder_numbers:
            rounds.append(
                H2HCalendarRoundResponse(
                    roundNumber=placeholder_number,
                    fantasyRoundId=None,
                    homologationStatus=None,
                    europeanTurnStatus=None,
                    beforeLeagueCreation=True,
                    europeanTurnNumber=placeholder_number,
                    matchups=[],
                )
            )

    for round_number in sorted(rounds_map):
        fantasy_round = rounds_by_number.get(round_number)
        live_team_ids: set[UUID] = set()
        european_status = None
        homologation = None
        fantasy_round_id = None
        turn_number = None
        window_end = None
        if fantasy_round is not None:
            fantasy_round_id = str(fantasy_round.id)
            turn_number = fantasy_round.number
            window_end = fantasy_round.window_end_at
            european_status = _effective_turn_status(fantasy_round)
            homologation = fantasy_round.homologation_status.value
            live_team_ids = _live_team_ids_for_round(session, fantasy_round)

        moves_by_team = None if fantasy_round is None else moves_by_round.get(fantasy_round.id)
        matchups: list[H2HCalendarMatchupResponse] = []
        for slot in sorted(rounds_map[round_number], key=lambda row: row.slot_index):
            home = slot.home_membership
            away = slot.away_membership
            home_team = teams_by_membership.get(slot.home_membership_id)
            away_team = (
                teams_by_membership.get(slot.away_membership_id)
                if slot.away_membership_id is not None
                else None
            )
            matchup_live = fantasy_round is not None and (
                (home_team is not None and home_team.id in live_team_ids)
                or (away_team is not None and away_team.id in live_team_ids)
            )
            any_live = any_live or matchup_live
            show_moves = moves_by_team is not None and not slot.is_bye
            matchups.append(
                H2HCalendarMatchupResponse(
                    slotId=str(slot.id),
                    slotIndex=slot.slot_index,
                    isBye=slot.is_bye,
                    homeUserId=str(home.user_id),
                    homeDisplayName=home.user.display_name,
                    homeNickname=(
                        home.user.profile.nickname if home.user.profile is not None else None
                    ),
                    homeTeamName=home_team.name if home_team is not None else None,
                    homeAvatarUrl=home.user.avatar_url,
                    awayUserId=None if away is None else str(away.user_id),
                    awayDisplayName=None if away is None else away.user.display_name,
                    awayNickname=(
                        None
                        if away is None or away.user.profile is None
                        else away.user.profile.nickname
                    ),
                    awayTeamName=away_team.name if away_team is not None else None,
                    awayAvatarUrl=None if away is None else away.user.avatar_url,
                    live=matchup_live,
                    result=_score_payload(slot),
                    homeMovesUsed=(
                        moves_by_team.get(home_team.id, 0)
                        if show_moves and home_team is not None
                        else None
                    ),
                    awayMovesUsed=(
                        moves_by_team.get(away_team.id, 0)
                        if show_moves and away_team is not None
                        else None
                    ),
                    maxMoves=MAX_TACTICAL_MOVES if show_moves else None,
                )
            )
        rounds.append(
            H2HCalendarRoundResponse(
                roundNumber=round_number,
                fantasyRoundId=fantasy_round_id,
                homologationStatus=homologation,
                europeanTurnStatus=european_status,
                europeanTurnNumber=turn_number,
                windowEndAt=window_end,
                matchups=matchups,
            )
        )

    status = calendar.status.value
    summary_message = (
        "Calendario H2H confermato: scontri e risultati fantasy."
        if status == LeagueCalendarStatus.CONFIRMED.value
        else "Anteprima calendario H2H: conferma per renderlo consultabile a tutti."
    )
    return H2HCalendarResponse(
        id=str(calendar.id),
        leagueId=str(calendar.league_id),
        status=status,
        format=calendar.format.value,
        algorithmVersion=calendar.algorithm_version,
        participantCount=calendar.participant_count,
        roundCount=calendar.round_count,
        matchupCount=calendar.matchup_count,
        byeCount=calendar.bye_count,
        generatedAt=calendar.generated_at,
        confirmedAt=calendar.confirmed_at,
        live=any_live,
        rounds=rounds,
        summary=LeagueCalendarSummaryResponse(message=summary_message),
    )


def get_h2h_matchup_detail(
    session: Session,
    *,
    league_id: UUID,
    slot_id: UUID,
) -> H2HMatchupDetailResponse:
    slot = session.execute(
        select(LeagueCalendarSlot)
        .join(LeagueCalendar, LeagueCalendar.id == LeagueCalendarSlot.calendar_id)
        .where(
            LeagueCalendarSlot.id == slot_id,
            LeagueCalendar.league_id == league_id,
            LeagueCalendar.status.in_([LeagueCalendarStatus.CONFIRMED, LeagueCalendarStatus.DRAFT]),
        )
        .options(
            selectinload(LeagueCalendarSlot.home_membership)
            .selectinload(LeagueMembership.user)
            .selectinload(User.profile),
            selectinload(LeagueCalendarSlot.away_membership)
            .selectinload(LeagueMembership.user)
            .selectinload(User.profile),
        )
    ).scalar_one_or_none()
    if slot is None:
        raise ValidationAuthError("Scontro non trovato.", code="matchup_not_found")

    calendar = session.get(LeagueCalendar, slot.calendar_id)
    fantasy_round = (
        None
        if calendar is None
        else round_for_h2h_number(
            session,
            league_id=league_id,
            calendar=calendar,
            round_number=slot.round_number,
        )
    )

    first_round_number = (
        session.scalar(
            select(func.min(LeagueCalendarSlot.round_number)).where(
                LeagueCalendarSlot.calendar_id == slot.calendar_id
            )
        )
        or slot.round_number
    )
    european_status = None
    homologation = None
    fantasy_round_id = None
    live = False
    home_team = _team_for_membership(session, slot.home_membership_id)
    away_team = _team_for_membership(session, slot.away_membership_id)
    if fantasy_round is not None:
        fantasy_round_id = str(fantasy_round.id)
        european_status = _effective_turn_status(fantasy_round)
        homologation = fantasy_round.homologation_status.value
        relevant_team_ids = {team.id for team in (home_team, away_team) if team is not None}
        live = bool(_live_team_ids_for_round(session, fantasy_round) & relevant_team_ids)

    # Un turno saltato non si gioca (per soglia o per scelta dell'admin sulle «Partite spostate»):
    # nessun voto e nessun punto per questa giornata, nemmeno dalle formazioni già salvate.
    played_round = (
        None
        if fantasy_round is not None and fantasy_round.status == FantasyTurnStatus.SKIPPED
        else fantasy_round
    )
    scores_by_athlete: dict[UUID, RoundAthleteScore] = {}
    probable_by_athlete: dict[UUID, AthleteProbable] = {}
    # Stessa regola del conteggio di squadra (scoring_service): i panchinari
    # subentrati entrano solo quando tutte le fixture del turno sono finite.
    substitutions_applied = False
    if played_round is not None:
        substitutions_applied = evaluate_round_readiness(
            session, round_id=played_round.id
        ).all_fixtures_finished
        scores_by_athlete = compute_round_athlete_scores(
            session,
            played_round.id,
            league_id=league_id,
        )
        probable_by_athlete = _probable_hints_for_round(
            session,
            round_id=played_round.id,
            team_ids=[team.id for team in (home_team, away_team) if team is not None],
        )

    home_side = _build_side(
        session,
        membership=slot.home_membership,
        team=home_team,
        fantasy_round=played_round,
        scores_by_athlete=scores_by_athlete,
        probable_by_athlete=probable_by_athlete,
        persisted_total=slot.home_score,
        persisted_goals=slot.home_fantasy_goals,
        substitutions_applied=substitutions_applied,
    )
    away_side = None
    if not slot.is_bye and slot.away_membership is not None:
        away_side = _build_side(
            session,
            membership=slot.away_membership,
            team=away_team,
            fantasy_round=played_round,
            scores_by_athlete=scores_by_athlete,
            probable_by_athlete=probable_by_athlete,
            persisted_total=slot.away_score,
            persisted_goals=slot.away_fantasy_goals,
            substitutions_applied=substitutions_applied,
        )

    moves_by_team = _moves_by_team(session, fantasy_round)
    if moves_by_team is not None and not slot.is_bye:
        if home_team is not None:
            home_side = home_side.model_copy(
                update={
                    "moves_used": moves_by_team.get(home_team.id, 0),
                    "max_moves": MAX_TACTICAL_MOVES,
                }
            )
        if away_side is not None and away_team is not None:
            away_side = away_side.model_copy(
                update={
                    "moves_used": moves_by_team.get(away_team.id, 0),
                    "max_moves": MAX_TACTICAL_MOVES,
                }
            )

    return H2HMatchupDetailResponse(
        slotId=str(slot.id),
        leagueId=str(league_id),
        roundNumber=slot.round_number,
        fantasyRoundId=fantasy_round_id,
        homologationStatus=homologation,
        europeanTurnStatus=european_status,
        leagueRoundNumber=slot.round_number - first_round_number + 1,
        europeanTurnNumber=(
            fantasy_round.number if fantasy_round is not None else slot.round_number
        ),
        live=live,
        isBye=slot.is_bye,
        roundConcluded=substitutions_applied,
        home=home_side,
        away=away_side,
        result=_score_payload(slot),
    )


def _load_h2h_calendar(
    session: Session,
    league_id: UUID,
    *,
    include_draft: bool = False,
) -> LeagueCalendar | None:
    statuses = [LeagueCalendarStatus.CONFIRMED]
    if include_draft:
        statuses.append(LeagueCalendarStatus.DRAFT)
    calendar = session.scalars(
        select(LeagueCalendar)
        .where(
            LeagueCalendar.league_id == league_id,
            LeagueCalendar.status.in_(statuses),
        )
        .options(
            selectinload(LeagueCalendar.slots)
            .selectinload(LeagueCalendarSlot.home_membership)
            .selectinload(LeagueMembership.user)
            .selectinload(User.profile),
            selectinload(LeagueCalendar.slots)
            .selectinload(LeagueCalendarSlot.away_membership)
            .selectinload(LeagueMembership.user)
            .selectinload(User.profile),
            selectinload(LeagueCalendar.round_windows),
        )
    ).first()
    return calendar


def _load_confirmed_calendar(session: Session, league_id: UUID) -> LeagueCalendar | None:
    return _load_h2h_calendar(session, league_id, include_draft=False)


def _score_payload(slot: LeagueCalendarSlot) -> H2HMatchupScoreResponse | None:
    if slot.is_bye or slot.result_computed_at is None:
        return None
    outcome = slot.outcome
    if outcome is not None and outcome not in {"home", "away", "draw"}:
        outcome = None
    return H2HMatchupScoreResponse(
        homeScore=slot.home_score,
        awayScore=slot.away_score,
        homeFantasyGoals=slot.home_fantasy_goals,
        awayFantasyGoals=slot.away_fantasy_goals,
        outcome=outcome,  # type: ignore[arg-type]
        resultFinal=slot.result_final,
        computedAt=slot.result_computed_at,
    )


# Stati del turno per cui lo scontro mostra le mosse: aperto alle formazioni o già chiuso.
# Un turno «programmato» (non ancora aperto) o saltato non ha formazioni: nessun badge.
# Il turno aperto va incluso: il blocco di un calciatore scatta prima dell'orario di chiusura
# del turno (margine di blocco della lega) e da lì le mosse possono già essere registrate.
_MOVES_VISIBLE_STATUSES = frozenset({"open", "locked"})


def _moves_by_round(
    session: Session, rounds: Iterable[FantasyRound | None]
) -> dict[UUID, dict[UUID, int]]:
    """Mosse tattiche usate: turno -> (squadra -> numero), con UNA sola query per tutti i turni.

    Compaiono solo i turni aperti o chiusi (`_MOVES_VISIBLE_STATUSES`): per gli altri (programmato,
    saltato) manca la chiave e i campi dello scontro restano null. In un turno visibile una squadra
    senza formazione salvata (o con formazione automatica mai rielaborata) non ha righe: vale 0.
    Per squadra e turno c'è una sola `LineupSubmission` (vincolo unico) e le sue mosse sono righe di
    `tactical_moves` (al massimo 3, vincolo sulla sequenza).
    """
    visible = {
        row.id
        for row in rounds
        if row is not None and _effective_turn_status(row) in _MOVES_VISIBLE_STATUSES
    }
    if not visible:
        return {}
    result: dict[UUID, dict[UUID, int]] = {round_id: {} for round_id in visible}
    rows = session.execute(
        select(
            LineupSubmission.round_id,
            LineupSubmission.fantasy_team_id,
            func.count(TacticalMove.id),
        )
        .join(TacticalMove, TacticalMove.submission_id == LineupSubmission.id, isouter=True)
        .where(LineupSubmission.round_id.in_(visible))
        .group_by(LineupSubmission.round_id, LineupSubmission.fantasy_team_id)
    ).all()
    for round_id, team_id, count in rows:
        result[round_id][team_id] = int(count)
    return result


def _moves_by_team(session: Session, fantasy_round: FantasyRound | None) -> dict[UUID, int] | None:
    """Mosse usate per squadra in un turno; None se il turno non le mostra (`_moves_by_round`)."""
    if fantasy_round is None:
        return None
    return _moves_by_round(session, [fantasy_round]).get(fantasy_round.id)


def _effective_turn_status(fantasy_round: FantasyRound) -> str:
    return derive_effective_status(
        fantasy_round.status,
        now=datetime.now(UTC),
        cutoff_at=fantasy_round.cutoff_at,
    ).value


def _live_team_ids_for_round(session: Session, fantasy_round: FantasyRound) -> set[UUID]:
    """Squadre fantasy con un titolare coinvolto in una fixture LIVE.

    Il collegamento usa gli identificativi persistenti di atleta, stagione e
    club. Le statistiche normalizzate hanno precedenza; la membership copre
    i primi minuti in cui il provider non ha ancora pubblicato i giocatori.
    """
    if fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED:
        return set()
    if fantasy_round.status == FantasyTurnStatus.SKIPPED:
        # Un turno saltato non si gioca: nessuno scontro «LIVE» per le sue partite.
        return set()

    fixture_rows = list(
        session.execute(
            select(
                Fixture.id,
                Fixture.sport_season_id,
                Fixture.home_club_id,
                Fixture.away_club_id,
            )
            .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == Fixture.id)
            .where(
                FantasyRoundFixture.round_id == fantasy_round.id,
                FantasyRoundFixture.excluded_at.is_(None),
                Fixture.status_short.in_(LIVE_FIXTURE_STATUSES),
            )
        ).all()
    )
    if not fixture_rows:
        return set()

    fixture_ids = [row.id for row in fixture_rows]
    live_athlete_ids = set(
        session.scalars(
            select(PlayerMatchStat.athlete_id).where(
                PlayerMatchStat.fixture_id.in_(fixture_ids),
                PlayerMatchStat.athlete_id.is_not(None),
            )
        ).all()
    )
    season_club_pairs = {(row.sport_season_id, row.home_club_id) for row in fixture_rows} | {
        (row.sport_season_id, row.away_club_id) for row in fixture_rows
    }
    live_athlete_ids.update(
        session.scalars(
            select(SquadMembership.athlete_id).where(
                or_(
                    *(
                        (SquadMembership.sport_season_id == season_id)
                        & (SquadMembership.club_id == club_id)
                        for season_id, club_id in season_club_pairs
                    )
                )
            )
        ).all()
    )
    if not live_athlete_ids:
        return set()

    return set(
        session.scalars(
            select(LineupSubmission.fantasy_team_id)
            .join(LineupPlayer, LineupPlayer.submission_id == LineupSubmission.id)
            .where(
                LineupSubmission.round_id == fantasy_round.id,
                LineupPlayer.slot_kind == LineupSlotKind.STARTER,
                LineupPlayer.athlete_id.in_(live_athlete_ids),
            )
            .distinct()
        ).all()
    )


def _team_for_membership(session: Session, membership_id: UUID | None) -> FantasyTeam | None:
    if membership_id is None:
        return None
    return session.execute(
        select(FantasyTeam).where(FantasyTeam.membership_id == membership_id)
    ).scalar_one_or_none()


def _probable_hints_for_round(
    session: Session,
    *,
    round_id: UUID,
    team_ids: list[UUID],
) -> dict[UUID, AthleteProbable]:
    """Indizi di formazione probabile per i roster coinvolti (EP-turni-h2h-probabili).

    Stessa fonte di `fantasy_lineups.service._probable_hints` (Formazione):
    un errore qui non deve impedire di aprire lo scontro.
    """
    if not team_ids:
        return {}
    try:
        with session.begin_nested():
            fixture_ids = list(
                session.scalars(
                    select(FantasyRoundFixture.fixture_id).where(
                        FantasyRoundFixture.round_id == round_id,
                        FantasyRoundFixture.excluded_at.is_(None),
                    )
                ).all()
            )
            athlete_ids = list(
                session.scalars(
                    select(FantasyRosterSlot.athlete_id).where(
                        FantasyRosterSlot.fantasy_team_id.in_(team_ids),
                        FantasyRosterSlot.athlete_id.is_not(None),
                    )
                ).all()
            )
            return hints_for_fixtures(session, fixture_ids, athlete_ids)
    except Exception:
        logger.warning("h2h_probable_lineup_hints_unavailable", exc_info=True)
        return {}


def _build_side(
    session: Session,
    *,
    membership: LeagueMembership,
    team: FantasyTeam | None,
    fantasy_round: FantasyRound | None,
    scores_by_athlete: dict[UUID, RoundAthleteScore],
    probable_by_athlete: dict[UUID, AthleteProbable],
    persisted_total: float | None,
    persisted_goals: int | None,
    substitutions_applied: bool = False,
) -> H2HSideLineupResponse:
    display_name = membership.user.display_name
    nickname = membership.user.profile.nickname if membership.user.profile is not None else None
    if team is None or fantasy_round is None:
        return H2HSideLineupResponse(
            fantasyTeamId=str(team.id) if team is not None else None,
            teamName=team.name if team is not None else None,
            displayName=display_name,
            nickname=nickname,
            module=None,
            lineupSource="none",
            totalScore=persisted_total,
            fantasyGoals=persisted_goals,
            starters=[],
            bench=[],
        )

    effective = session.execute(
        select(EffectiveLineup).where(
            EffectiveLineup.round_id == fantasy_round.id,
            EffectiveLineup.fantasy_team_id == team.id,
        )
    ).scalar_one_or_none()
    submission = session.execute(
        select(LineupSubmission)
        .where(
            LineupSubmission.round_id == fantasy_round.id,
            LineupSubmission.fantasy_team_id == team.id,
        )
        .options(selectinload(LineupSubmission.players).selectinload(LineupPlayer.athlete))
    ).scalar_one_or_none()

    if effective is not None and submission is not None:
        return _side_from_effective(
            effective=effective,
            submission=submission,
            team=team,
            display_name=display_name,
            nickname=nickname,
            scores_by_athlete=scores_by_athlete,
            probable_by_athlete=probable_by_athlete,
            persisted_total=persisted_total,
            persisted_goals=persisted_goals,
            substitutions_applied=substitutions_applied,
        )

    if submission is not None:
        return _side_from_submission(
            submission=submission,
            team=team,
            display_name=display_name,
            nickname=nickname,
            scores_by_athlete=scores_by_athlete,
            probable_by_athlete=probable_by_athlete,
            persisted_total=persisted_total,
            persisted_goals=persisted_goals,
        )

    return H2HSideLineupResponse(
        fantasyTeamId=str(team.id),
        teamName=team.name,
        displayName=display_name,
        nickname=nickname,
        module=None,
        lineupSource="none",
        totalScore=persisted_total,
        fantasyGoals=persisted_goals,
        starters=[],
        bench=[],
    )


def _side_from_effective(
    *,
    effective: EffectiveLineup,
    submission: LineupSubmission,
    team: FantasyTeam,
    display_name: str,
    nickname: str | None,
    scores_by_athlete: dict[UUID, RoundAthleteScore],
    probable_by_athlete: dict[UUID, AthleteProbable],
    persisted_total: float | None,
    persisted_goals: int | None,
    substitutions_applied: bool = False,
) -> H2HSideLineupResponse:
    # Il titolare originale resta sempre visibile al suo posto, con il SUO
    # punteggio (S.V. finché non ha un voto): il sostituto non prende mai
    # visivamente l'identità né il punteggio del titolare. A sostituzioni
    # applicate (tutte le fixture finite, come in scoring_service) il titolare
    # uscito è marcato «sostituito da» e il panchinaro entrato «entrato per»,
    # così i punti visibili tornano col totale di squadra.
    names = {
        row.athlete_id: _athlete_name(row.athlete, row.athlete_id) for row in submission.players
    }
    replaced_by: dict[UUID, UUID] = {}
    entered_for: dict[UUID, UUID] = {}
    if substitutions_applied:
        for item in effective.substitutions_json or []:
            if not isinstance(item, dict):
                continue
            try:
                out_id = UUID(str(item["outAthleteId"]))
                in_id = UUID(str(item["inAthleteId"]))
            except (KeyError, ValueError):
                continue
            replaced_by[out_id] = in_id
            entered_for[in_id] = out_id

    starters: list[H2HPlayerScoreResponse] = []
    for player in sorted(
        (row for row in submission.players if row.slot_kind == LineupSlotKind.STARTER),
        key=lambda row: row.sort_order,
    ):
        replacement = replaced_by.get(player.athlete_id)
        starters.append(
            _player_score_response(
                athlete_id=player.athlete_id,
                name=names[player.athlete_id],
                photo_url=player.athlete.photo_url if player.athlete is not None else None,
                role=player.role.value,
                snapshot=scores_by_athlete.get(player.athlete_id),
                probable=probable_by_athlete.get(player.athlete_id),
                is_effective_starter=replacement is None,
                is_bench=False,
                replaced_by=replacement,
                entered_for=None,
                names=names,
            )
        )
    bench: list[H2HPlayerScoreResponse] = []
    for player in sorted(
        (row for row in submission.players if row.slot_kind == LineupSlotKind.BENCH),
        key=lambda row: row.sort_order,
    ):
        replaced = entered_for.get(player.athlete_id)
        bench.append(
            _player_score_response(
                athlete_id=player.athlete_id,
                name=names[player.athlete_id],
                photo_url=player.athlete.photo_url if player.athlete is not None else None,
                role=player.role.value,
                snapshot=scores_by_athlete.get(player.athlete_id),
                probable=probable_by_athlete.get(player.athlete_id),
                is_effective_starter=replaced is not None,
                is_bench=True,
                replaced_by=None,
                entered_for=replaced,
                names=names,
            )
        )
    total = persisted_total
    if total is None:
        total = sum(
            row.fantasy_score or 0.0 for row in (*starters, *bench) if row.is_effective_starter
        )
    return H2HSideLineupResponse(
        fantasyTeamId=str(team.id),
        teamName=team.name,
        displayName=display_name,
        nickname=nickname,
        module=effective.module.value,
        lineupSource="effective",
        totalScore=total,
        fantasyGoals=persisted_goals,
        starters=starters,
        bench=bench,
    )


def _side_from_submission(
    *,
    submission: LineupSubmission,
    team: FantasyTeam,
    display_name: str,
    nickname: str | None,
    scores_by_athlete: dict[UUID, RoundAthleteScore],
    probable_by_athlete: dict[UUID, AthleteProbable],
    persisted_total: float | None,
    persisted_goals: int | None,
) -> H2HSideLineupResponse:
    starters: list[H2HPlayerScoreResponse] = []
    bench: list[H2HPlayerScoreResponse] = []
    for player in sorted(
        submission.players,
        key=lambda row: (0 if row.slot_kind == LineupSlotKind.STARTER else 1, row.sort_order),
    ):
        is_starter = player.slot_kind == LineupSlotKind.STARTER
        payload = _player_score_response(
            athlete_id=player.athlete_id,
            name=_athlete_name(player.athlete, player.athlete_id),
            photo_url=player.athlete.photo_url if player.athlete is not None else None,
            role=player.role.value,
            snapshot=scores_by_athlete.get(player.athlete_id),
            probable=probable_by_athlete.get(player.athlete_id),
            is_effective_starter=is_starter,
            is_bench=not is_starter,
        )
        if is_starter:
            starters.append(payload)
        else:
            bench.append(payload)
    total = persisted_total
    if total is None:
        total = sum(score or 0.0 for score in (row.fantasy_score for row in starters))
    return H2HSideLineupResponse(
        fantasyTeamId=str(team.id),
        teamName=team.name,
        displayName=display_name,
        nickname=nickname,
        module=submission.module.value,
        lineupSource="submitted",
        totalScore=total,
        fantasyGoals=persisted_goals,
        starters=starters,
        bench=bench,
    )


def _athlete_name(athlete: Athlete | None, athlete_id: UUID) -> str:
    if athlete is not None and athlete.canonical_name:
        return athlete.canonical_name
    return f"Calciatore {str(athlete_id)[:8]}"


def _player_score_response(
    *,
    athlete_id: UUID,
    name: str,
    photo_url: str | None,
    role: str,
    snapshot: RoundAthleteScore | None,
    probable: AthleteProbable | None,
    is_effective_starter: bool,
    is_bench: bool,
    replaced_by: UUID | None = None,
    entered_for: UUID | None = None,
    names: dict[UUID, str] | None = None,
) -> H2HPlayerScoreResponse:
    score = snapshot or RoundAthleteScore()
    known = names or {}
    return H2HPlayerScoreResponse(
        athleteId=str(athlete_id),
        name=name,
        photoUrl=photo_url,
        role=role,  # type: ignore[arg-type]
        fantasyScore=score.fantasy_score,
        baseScore=score.base_score,
        bonusTotal=score.bonus_total,
        malusTotal=score.malus_total,
        bonusMalus=list(score.bonus_malus),
        realTeamName=score.real_team_name,
        fixtureStatus=score.fixture_status,
        fixtureStatusLabel=score.fixture_status_label,
        scoreFinal=score.score_final,
        kickoffAt=score.kickoff_at,
        substitutedOutMinute=score.substituted_out_minute,
        substitutedInMinute=score.substituted_in_minute,
        isEffectiveStarter=is_effective_starter,
        isBench=is_bench,
        replacedByAthleteId=None if replaced_by is None else str(replaced_by),
        replacedByName=None if replaced_by is None else known.get(replaced_by),
        enteredForAthleteId=None if entered_for is None else str(entered_for),
        enteredForName=None if entered_for is None else known.get(entered_for),
        probableHint=None if probable is None else probable.hint,
        probableNote=None if probable is None else probable.note,
        probableAbsence=None if probable is None else probable.absence,
        probableDoubt=False if probable is None else probable.doubtful,
        selectionBlocked=False if probable is None else probable.blocked,
    )
