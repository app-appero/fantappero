"""Scarica le formazioni probabili delle partite vicine e le appende come snapshot."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from observability.logging import get_logger
from sports_data.fixtures.models import Fixture
from sports_data.predicted.models import (
    PredictedLineupPlayer,
    PredictedLineupSnapshot,
)
from sports_data.predicted.names import normalize_person
from sports_data.predicted.oracle_client import SoccerOracleClient, SoccerOracleError
from sports_data.predicted.oracle_parse import (
    OracleFixtureLineup,
    OraclePlayer,
    OracleTeam,
    parse_lookup_response,
    parse_oracle_lineups_response,
)
from sports_data.predicted.sportapi_client import SportApiClient
from sports_data.predicted.sportapi_sync import (
    SOURCE as SPORTAPI_SOURCE,
)
from sports_data.predicted.sportapi_sync import (
    fixtures_covered_by_sportapi,
    sync_sportapi_lineups,
)
from sports_data.predicted.validate import (
    RELIABILITY_PARTIAL,
    RELIABILITY_REJECTED,
    RELIABILITY_UNVERIFIED,
    RELIABILITY_VALIDATED,
    blocks_selection,
)
from sports_data.roster.models import Athlete, SquadMembership

logger = get_logger(__name__)
_ORACLE_LINEUPS_BATCH_SIZE = 50

UPCOMING_STATUSES = ("NS", "TBD", "PST", "SUSP")
_MISSING_KEY = (
    "Nessuna fonte di formazioni probabili attiva (manca la chiave SportAPI7): "
    "le formazioni probabili non sono state aggiornate."
)
_NOT_COVERED = "Alcune partite non hanno formazioni dalla fonte attiva: restano le stime."


@dataclass
class PredictedSyncSummary:
    fixtures_considered: int = 0
    matches_linked: int = 0
    snapshots_saved: int = 0
    skipped_recent: int = 0
    skipped_unmatched: int = 0
    rejected: int = 0
    warnings: int = 0
    requests_made: int = 0
    message: str | None = None
    # Diagnosi senza segreti: perché una partita non ha snapshot (SportAPI7 / Oracle).
    diag: dict[str, int] = field(default_factory=dict)

    def bump(self, key: str, amount: int = 1) -> None:
        self.diag[key] = self.diag.get(key, 0) + amount


def sync_predicted_lineups(
    session: Session,
    *,
    now: datetime | None = None,
    horizon: timedelta = timedelta(days=4),
    max_lineup_calls: int = 40,
    force: bool = False,
    league_id: UUID | None = None,
    min_age: timedelta = timedelta(hours=20),
    oracle: SoccerOracleClient | None = None,
    oracle_min_confidence: float = 0.6,
    oracle_max_lookup_calls: int = 30,
    sportapi: SportApiClient | None = None,
    sportapi_max_calls: int = 30,
    sportapi_tournament_map: dict[int, int] | None = None,
) -> PredictedSyncSummary:
    """Aggiorna le partite non iniziate della finestra.

    Ordine delle fonti: SportAPI7 (se ``sportapi`` è configurato; controlli solo ai punti
    prima del calcio d'inizio) → Soccer-Oracle → (a lettura) stima dall'ultima partita.
    FotMob è stato tolto il 10/12. Le partite con uno snapshot SportAPI7 con titolari
    recente non si chiedono a Soccer-Oracle; se SportAPI7 dà errore, 429 o manca la chiave,
    resta Soccer-Oracle. Senza né ``sportapi`` né ``oracle`` non si chiama nulla.
    """
    summary = PredictedSyncSummary()
    if oracle is None and sportapi is None:
        summary.message = _MISSING_KEY
        return summary
    moment = now or datetime.now(UTC)
    fixtures = _candidate_fixtures(session, now=moment, horizon=horizon, league_id=league_id)
    summary.fixtures_considered = len(fixtures)
    sportapi_covered: set[UUID] = set()
    if sportapi is not None:
        try:
            sync_sportapi_lineups(
                session,
                sportapi,
                fixtures,
                summary,
                now=moment,
                tournament_map=sportapi_tournament_map or {},
                max_calls=sportapi_max_calls,
                force=force,
            )
        except Exception:
            logger.warning("sportapi_sync_failed_falling_back", exc_info=True)
        # SportAPI7 è la fonte preferita: una sua formazione recente (o ufficiale) con titolari
        # copre la partita, e Soccer-Oracle non si chiama.
        sportapi_covered = fixtures_covered_by_sportapi(
            session,
            [fixture.id for fixture in fixtures],
            since=moment - max(min_age, timedelta(hours=26)),
        )
    pending: list[Fixture] = []
    for fixture in fixtures:
        if fixture.id in sportapi_covered:
            summary.skipped_recent += 1
            summary.bump("covered_by_sportapi")
            continue
        if not force and _has_recent_snapshot(session, fixture.id, moment - min_age):
            summary.skipped_recent += 1
            continue
        pending.append(fixture)
    pending = pending[: max(0, max_lineup_calls)]

    remaining = pending
    if oracle is not None:
        try:
            _sync_via_oracle(
                session,
                oracle,
                pending,
                summary,
                moment,
                oracle_min_confidence,
                oracle_max_lookup_calls,
            )
            # Oracle risponde ma può non avere la formazione di alcune partite (o nessuna):
            # quelle senza snapshot restano scoperte (stima a lettura).
            covered = {
                row
                for row in session.scalars(
                    select(PredictedLineupSnapshot.fixture_id).where(
                        PredictedLineupSnapshot.fixture_id.in_([f.id for f in pending]),
                        PredictedLineupSnapshot.fetched_at >= moment - timedelta(minutes=5),
                    )
                ).all()
            }
            remaining = [fixture for fixture in pending if fixture.id not in covered]
        except SoccerOracleError:
            logger.warning("soccer_oracle_sync_unavailable", exc_info=True)
            remaining = pending

    if remaining:
        summary.message = _NOT_COVERED
    logger.info(
        "predicted_lineups_synced",
        extra={
            "fixtures_considered": summary.fixtures_considered,
            "snapshots_saved": summary.snapshots_saved,
            "requests_made": summary.requests_made,
            "rejected": summary.rejected,
            "skipped_unmatched": summary.skipped_unmatched,
        },
    )
    if summary.diag:
        logger.info("predicted_lineups_diag %s", sorted(summary.diag.items()), extra=summary.diag)
    return summary


def snapshot_min_age(
    now: datetime,
    *,
    min_age_hours: int,
    daily_refresh_hour_utc: int | None,
) -> timedelta:
    """Età sotto la quale uno snapshot è ancora buono e la partita si salta.

    Il job gira ogni ora. Con l'ora del mattino (default 07:00 UTC, dopo
    l'aggiornamento di Soccer-Oracle delle 06:30) uno snapshot vale fino al
    mattino successivo: il primo giro dopo quell'ora riscarica tutte le partite,
    gli altri solo quelle ancora senza snapshot da allora. Così ogni partita costa
    circa una chiamata al giorno, e un beat riavviato dopo le 07:00 recupera al
    giro successivo invece di saltare la giornata. Senza ora: età fissa.
    """
    if daily_refresh_hour_utc is None:
        return timedelta(hours=min_age_hours)
    moment = now.astimezone(UTC)
    anchor = moment.replace(hour=daily_refresh_hour_utc, minute=0, second=0, microsecond=0)
    if anchor > moment:
        anchor -= timedelta(days=1)
    return moment - anchor


class _LookupBudget:
    """Tetto alle chiamate extra ``/players/lookup`` per giro di sync — non
    vogliamo una lookup per ogni giocatore non abbinato, potrebbero essere
    centinaia tra tutte le leghe."""

    def __init__(self, remaining: int) -> None:
        self.remaining = remaining

    def take(self) -> bool:
        if self.remaining <= 0:
            return False
        self.remaining -= 1
        return True


def _sync_via_oracle(
    session: Session,
    oracle: SoccerOracleClient,
    fixtures: list[Fixture],
    summary: PredictedSyncSummary,
    now: datetime,
    min_confidence: float,
    max_lookup_calls: int,
) -> None:
    """Interamente o niente: se una chiamata fallisce, il giro non salva snapshot Oracle."""
    if not fixtures:
        return
    by_provider_id = {fixture.provider_id: fixture for fixture in fixtures}
    provider_ids = list(by_provider_id)
    pending_links: list[dict[str, object]] = []
    lookup_budget = _LookupBudget(max_lookup_calls)
    for start in range(0, len(provider_ids), _ORACLE_LINEUPS_BATCH_SIZE):
        batch = provider_ids[start : start + _ORACLE_LINEUPS_BATCH_SIZE]
        payload = oracle.lineups(batch, prefer="predicted")
        parsed = parse_oracle_lineups_response(payload)
        summary.bump("oracle_requested", len(batch))
        summary.bump("oracle_returned", len(parsed))
        for provider_id in batch:
            fixture = by_provider_id[provider_id]
            _store_oracle_snapshot(
                session,
                fixture,
                parsed.get(provider_id),
                summary,
                now,
                min_confidence,
                pending_links,
                oracle,
                lookup_budget,
            )
    if pending_links:
        try:
            oracle.links_bulk(pending_links)
        except SoccerOracleError:
            logger.warning("soccer_oracle_links_bulk_failed", exc_info=True)


def _candidate_fixtures(
    session: Session,
    *,
    now: datetime,
    horizon: timedelta,
    league_id: UUID | None,
) -> list[Fixture]:
    window_start = now - timedelta(hours=6)
    window_end = now + horizon
    stmt = (
        select(Fixture)
        .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == Fixture.id)
        .join(FantasyRound, FantasyRound.id == FantasyRoundFixture.round_id)
        .where(
            FantasyRoundFixture.excluded_at.is_(None),
            Fixture.status_short.in_(UPCOMING_STATUSES),
            or_(Fixture.kickoff_at.is_(None), Fixture.kickoff_at >= window_start),
            or_(Fixture.kickoff_at.is_(None), Fixture.kickoff_at <= window_end),
        )
        .options(
            selectinload(Fixture.home_club),
            selectinload(Fixture.away_club),
        )
        .distinct()
        .order_by(Fixture.kickoff_at.asc().nulls_last())
    )
    if league_id is not None:
        stmt = stmt.where(FantasyRound.league_id == league_id)
    return list(session.scalars(stmt).all())


def _has_recent_snapshot(session: Session, fixture_id: UUID, cutoff: datetime) -> bool:
    fetched_at = session.scalar(
        select(PredictedLineupSnapshot.fetched_at)
        .where(
            PredictedLineupSnapshot.fixture_id == fixture_id,
            # SportAPI7 «solo assenti» (rejected): non è una formazione, le altre fonti restano.
            or_(
                PredictedLineupSnapshot.source.is_(None),
                PredictedLineupSnapshot.source != SPORTAPI_SOURCE,
                PredictedLineupSnapshot.reliability != RELIABILITY_REJECTED,
            ),
        )
        .order_by(PredictedLineupSnapshot.fetched_at.desc())
        .limit(1)
    )
    return fetched_at is not None and fetched_at >= cutoff


def _notify_new_injuries(
    session: Session, snapshot: PredictedLineupSnapshot, now: datetime
) -> None:
    """«Infortunio» a chi ha in rosa un calciatore che nello snapshot risulta infortunato e prima
    non lo era (29/11). Solo dati già scaricati: nessuna chiamata nuova al fornitore. Mai
    bloccante: un errore qui non fa fallire il salvataggio delle formazioni."""
    try:
        from notifications.match_events import notify_predicted_injuries

        notify_predicted_injuries(session, snapshot=snapshot, now=now)
    except Exception:
        logger.warning("predicted_injury_notification_failed", exc_info=True)


@dataclass(frozen=True)
class _OracleSquadMember:
    """Rosa interna con maglia e data di nascita, per il riscontro dei giocatori
    che Soccer-Oracle segnala come ``mapped=false``."""

    athlete_id: UUID
    provider_id: int
    last_name: str
    shirt_number: int | None
    birth_date: date | None


def _oracle_squad(session: Session, club_id: UUID, season_id: UUID) -> list[_OracleSquadMember]:
    rows = session.scalars(
        select(SquadMembership)
        .where(
            SquadMembership.club_id == club_id,
            SquadMembership.sport_season_id == season_id,
            SquadMembership.is_active.is_(True),
        )
        .options(selectinload(SquadMembership.athlete))
    ).all()
    return [
        _OracleSquadMember(
            athlete_id=row.athlete_id,
            provider_id=row.athlete.provider_id,
            last_name=_oracle_last_name(row.athlete),
            shirt_number=row.shirt_number,
            birth_date=row.athlete.birth_date,
        )
        for row in rows
        if row.athlete is not None
    ]


def _oracle_last_name(athlete: Athlete) -> str:
    explicit = normalize_person(athlete.last_name)
    if explicit:
        return explicit
    parts = normalize_person(athlete.canonical_name).split()
    return parts[-1] if parts else ""


def _confident_shirt_match(
    name: str,
    shirt_number: int | None,
    squad: list[_OracleSquadMember],
) -> _OracleSquadMember | None:
    """Maglia + cognome, univoco: l'unico indizio forte che possiamo mandare
    indietro a Soccer-Oracle per un giocatore che loro segnano come non abbinato."""
    if shirt_number is None:
        return None
    tokens = normalize_person(name).split()
    if not tokens:
        return None
    target_last = tokens[-1]
    candidates = [
        member
        for member in squad
        if member.shirt_number == shirt_number and member.last_name == target_last
    ]
    if len(candidates) == 1:
        return candidates[0]
    return None


def _team_for_club(teams: tuple[OracleTeam, ...], club_provider_id: int) -> OracleTeam | None:
    for team in teams:
        if team.team_api_id == club_provider_id:
            return team
    return None


def _count_oracle_mapped(team: OracleTeam | None, min_confidence: float) -> tuple[int, int]:
    if team is None:
        return 0, 0
    total = len(team.starters)
    mapped = sum(
        1 for player in team.starters if player.mapped and player.confidence >= min_confidence
    )
    return mapped, total


def _store_oracle_snapshot(
    session: Session,
    fixture: Fixture,
    lineup: OracleFixtureLineup | None,
    summary: PredictedSyncSummary,
    now: datetime,
    min_confidence: float,
    pending_links: list[dict[str, object]],
    oracle: SoccerOracleClient,
    lookup_budget: _LookupBudget,
) -> None:
    if lineup is None:
        summary.bump("oracle_fixture_absent")
        return
    if lineup.lineup_type is None:
        summary.bump("oracle_lineup_type_none")
        return
    if not lineup.teams:
        summary.bump("oracle_teams_empty")
        return
    home_team = _team_for_club(lineup.teams, fixture.home_club.provider_id)
    away_team = _team_for_club(lineup.teams, fixture.away_club.provider_id)
    if home_team is None and away_team is None:
        summary.bump("oracle_team_not_recognized")
        return

    home_mapped, home_total = _count_oracle_mapped(home_team, min_confidence)
    away_mapped, away_total = _count_oracle_mapped(away_team, min_confidence)
    total_starters = home_total + away_total
    total_mapped = home_mapped + away_mapped
    warnings: list[str] = []
    if lineup.unmapped_starters:
        warnings.append(f"oracle_unmapped_starters:{lineup.unmapped_starters}")
    if total_starters == 0:
        reliability_code = RELIABILITY_REJECTED
    elif total_mapped == total_starters:
        reliability_code = RELIABILITY_VALIDATED
    elif total_mapped > 0:
        reliability_code = RELIABILITY_PARTIAL
    else:
        reliability_code = RELIABILITY_UNVERIFIED

    snapshot = PredictedLineupSnapshot(
        fixture_id=fixture.id,
        fotmob_match_id=None,
        lineup_type="confirmed" if lineup.lineup_type == "official" else "predicted",
        source=f"soccer_oracle:{lineup.source or 'unknown'}",
        reliability=reliability_code,
        warning_codes=warnings,
        home_formation=None if home_team is None else home_team.formation,
        away_formation=None if away_team is None else away_team.formation,
        home_coach=None,
        away_coach=None,
        fetched_at=now,
    )
    session.add(snapshot)
    session.flush()

    home_squad = _oracle_squad(session, fixture.home_club_id, fixture.sport_season_id)
    away_squad = _oracle_squad(session, fixture.away_club_id, fixture.sport_season_id)
    _add_oracle_team(
        session,
        snapshot,
        home_team,
        side="home",
        club_id=fixture.home_club_id,
        squad=home_squad,
        kickoff_at=fixture.kickoff_at,
        min_confidence=min_confidence,
        pending_links=pending_links,
        oracle=oracle,
        lookup_budget=lookup_budget,
    )
    _add_oracle_team(
        session,
        snapshot,
        away_team,
        side="away",
        club_id=fixture.away_club_id,
        squad=away_squad,
        kickoff_at=fixture.kickoff_at,
        min_confidence=min_confidence,
        pending_links=pending_links,
        oracle=oracle,
        lookup_budget=lookup_budget,
    )
    _notify_new_injuries(session, snapshot, now)
    summary.snapshots_saved += 1
    summary.warnings += len(warnings)
    if reliability_code == RELIABILITY_REJECTED:
        summary.rejected += 1


def _add_oracle_team(
    session: Session,
    snapshot: PredictedLineupSnapshot,
    team: OracleTeam | None,
    *,
    side: str,
    club_id: UUID,
    squad: list[_OracleSquadMember],
    kickoff_at: datetime | None,
    min_confidence: float,
    pending_links: list[dict[str, object]],
    oracle: SoccerOracleClient,
    lookup_budget: _LookupBudget,
) -> None:
    if team is None:
        return
    order = 0
    for is_starter, is_unavailable, players in (
        (True, False, team.starters),
        (False, False, team.bench),
        (False, True, team.unavailable),
    ):
        for player in players:
            order += 1
            _add_oracle_player(
                session,
                snapshot,
                player,
                side=side,
                club_id=club_id,
                squad=squad,
                kickoff_at=kickoff_at,
                is_starter=is_starter,
                is_unavailable=is_unavailable,
                min_confidence=min_confidence,
                sort_order=order,
                pending_links=pending_links,
                oracle=oracle,
                lookup_budget=lookup_budget,
            )


def _resolve_via_oracle_lookup(
    session: Session, oracle: SoccerOracleClient, fotmob_id: int
) -> UUID | None:
    """Ultimo tentativo per ID esatto, quando né Soccer-Oracle né il nostro
    riscontro interno hanno abbinato il giocatore. Niente ambiguità di nome:
    o lo trova per ID o niente."""
    try:
        payload = oracle.lookup(provider="fotmob", provider_id=fotmob_id)
    except SoccerOracleError:
        logger.warning("soccer_oracle_lookup_failed", exc_info=True)
        return None
    result = parse_lookup_response(payload)
    if result.status != "found" or result.api_sports_id is None:
        return None
    athlete = session.scalar(select(Athlete).where(Athlete.provider_id == result.api_sports_id))
    return None if athlete is None else athlete.id


def _add_oracle_player(
    session: Session,
    snapshot: PredictedLineupSnapshot,
    player: OraclePlayer,
    *,
    side: str,
    club_id: UUID,
    squad: list[_OracleSquadMember],
    kickoff_at: datetime | None,
    is_starter: bool,
    is_unavailable: bool,
    min_confidence: float,
    sort_order: int,
    pending_links: list[dict[str, object]],
    oracle: SoccerOracleClient,
    lookup_budget: _LookupBudget,
) -> None:
    athlete_id: UUID | None = None
    if player.mapped and player.confidence >= min_confidence and player.api_sports_id is not None:
        athlete = session.scalar(select(Athlete).where(Athlete.provider_id == player.api_sports_id))
        if athlete is not None:
            athlete_id = athlete.id
    if athlete_id is None:
        own_match = _confident_shirt_match(player.name, player.shirt_number, squad)
        if own_match is not None:
            athlete_id = own_match.athlete_id
            if player.fotmob_id is not None:
                pending_links.append(
                    {
                        "api_sports_id": own_match.provider_id,
                        "fotmob_id": player.fotmob_id,
                        "name": player.name,
                        "birth_date": (
                            own_match.birth_date.isoformat()
                            if own_match.birth_date is not None
                            else None
                        ),
                    }
                )
        elif player.fotmob_id is not None and lookup_budget.take():
            athlete_id = _resolve_via_oracle_lookup(session, oracle, player.fotmob_id)

    expected = player.absence_expected_return_at
    kickoff = kickoff_at
    if (
        expected is not None
        and kickoff is not None
        and (expected.tzinfo is None or kickoff.tzinfo is None)
    ):
        expected = None
    session.add(
        PredictedLineupPlayer(
            snapshot_id=snapshot.id,
            club_id=club_id,
            athlete_id=athlete_id,
            side=side,
            display_name=player.name[:160],
            shirt_number=player.shirt_number,
            fotmob_player_id=player.fotmob_id,
            is_starter=is_starter,
            is_unavailable=is_unavailable,
            unavailability_type=None if not is_unavailable else player.absence_type,
            unavailability_label=(
                None
                if not is_unavailable or player.absence_label is None
                else player.absence_label[:160]
            ),
            blocks_selection=blocks_selection(
                mapped=athlete_id is not None,
                unavailability_type=player.absence_type,
                uncertain=player.absence_uncertain,
                expected_return_at=expected,
                kickoff_at=kickoff,
            )
            if is_unavailable
            else False,
            grid=None,
            sort_order=sort_order,
        )
    )
