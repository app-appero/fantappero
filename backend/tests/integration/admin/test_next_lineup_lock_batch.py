"""«Prossimo blocco formazioni» del Riepilogo: letture in blocco, stesso risultato di prima.

`GET /admin/overview` era lento (QA notturna del 2/12, 1,7-2,2 s sul sito di prova): il calcolo
del prossimo blocco faceva da 3 a 5 query per ogni turno in corso e 2 per ogni lega attiva, tutte
in fila. Ora rose, margini, partite dei turni e club dei calciatori si leggono in blocco.

Il test confronta la funzione attuale con quella di prima (qui sotto, copiata com'era) su dati di
prova con tutti i casi che contano, a istanti diversi, e controlla che le query non crescano con
il numero di leghe.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from itertools import count
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, event
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url

from admin.overview_watch import (
    _IN_PROGRESS,
    _LOCK_LOOKBACK,
    next_lineup_lock,
)
from admin.schemas import AdminNextLineupLockResponse
from auth.models.user import User
from database.enums import (
    FantasyRole,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueMemberRole,
    LeagueState,
    PlatformRole,
)
from database.session import create_session_factory
from fantasy_lineups.kickoffs import athlete_kickoffs
from fantasy_lineups.rules import DEFAULT_LINEUP_LOCK_MARGIN_MINUTES, next_unlocked_kickoff
from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import Fixture
from sports_data.listone.models import RoleAssignment
from sports_data.roster.models import Athlete, SquadMembership

_BASE = 7_100_000
#: Ogni prova ha i suoi identificativi del fornitore: i dati di una non toccano quelli di un'altra.
_WORLDS = count()


@pytest.fixture
def db_session(db_url: str, migrated_engine: object) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.rollback()
        session.close()
        engine.dispose()


def _next_lineup_lock_before(
    session: Session, *, now: datetime
) -> AdminNextLineupLockResponse | None:
    """Il calcolo di prima del 2/12, copiato com'era: una lettura per lega e per turno."""
    from sqlalchemy import select as sa_select

    rounds = session.execute(
        sa_select(FantasyRound, League)
        .join(League, League.id == FantasyRound.league_id)
        .where(
            League.state == LeagueState.ACTIVE,
            FantasyRound.status.in_(_IN_PROGRESS),
            FantasyRound.window_end_at >= now - _LOCK_LOOKBACK,
        )
        .order_by(FantasyRound.window_start_at.asc())
    ).all()
    best: tuple[datetime, League, FantasyRound] | None = None
    margins: dict[UUID, int] = {}
    rosters: dict[UUID, list[UUID]] = {}
    for fantasy_round, league in rounds:
        if league.id not in rosters:
            rosters[league.id] = list(
                session.scalars(
                    sa_select(FantasyRosterSlot.athlete_id)
                    .join(FantasyTeam, FantasyTeam.id == FantasyRosterSlot.fantasy_team_id)
                    .where(
                        FantasyTeam.league_id == league.id,
                        FantasyRosterSlot.athlete_id.is_not(None),
                    )
                    .distinct()
                ).all()
            )
        athlete_ids = rosters[league.id]
        if not athlete_ids:
            continue
        if league.id not in margins:
            margin = session.scalar(
                sa_select(LeagueRules.lineup_lock_margin_minutes).where(
                    LeagueRules.league_id == league.id
                )
            )
            margins[league.id] = (
                margin if margin is not None else DEFAULT_LINEUP_LOCK_MARGIN_MINUTES
            )
        margin_minutes = margins[league.id]
        kickoffs = athlete_kickoffs(
            session,
            round_id=fantasy_round.id,
            season_year=league.season_year,
            athlete_ids=athlete_ids,
        )
        kickoff = next_unlocked_kickoff(
            ((ref.kickoff_at, ref.status_short, ref.lock_latched) for ref in kickoffs.values()),
            now=now,
            margin_minutes=margin_minutes,
        )
        if kickoff is None:
            continue
        lock_at = kickoff - timedelta(minutes=margin_minutes)
        if best is None or lock_at < best[0]:
            best = (lock_at, league, fantasy_round)
    if best is None:
        return None
    lock_at, league, fantasy_round = best
    return AdminNextLineupLockResponse(
        lockAt=lock_at,
        leagueId=str(league.id),
        leagueName=league.name,
        roundNumber=fantasy_round.number,
    )


class _World:
    """Dati di prova: club, stagioni, calciatori e leghe, tutti con nomi riconoscibili."""

    def __init__(self, session: Session, now: datetime) -> None:
        self.session = session
        self.now = now
        self.league_ids: list[UUID] = []
        self.base = _BASE + next(_WORLDS) * 10_000
        competition = Competition(provider_id=self.base, name="Prova Blocco", country="IT")
        session.add(competition)
        session.flush()
        self.season = {
            year: SportSeason(competition_id=competition.id, year=year, is_current=year == 2026)
            for year in (2025, 2026)
        }
        session.add_all(self.season.values())
        self.clubs = [
            Club(provider_id=self.base + 10 + i, name=f"Club Blocco {i}") for i in range(7)
        ]
        session.add_all(self.clubs)
        self.athletes = [
            Athlete(provider_id=self.base + 100 + i, canonical_name=f"Atleta Blocco {i}")
            for i in range(8)
        ]
        session.add_all(self.athletes)
        session.flush()
        self._fixture_counter = 0

    def assign(self, athlete: int, year: int, club: int | None) -> None:
        self.session.add(
            RoleAssignment(
                athlete_id=self.athletes[athlete].id,
                season_year=year,
                role=FantasyRole.C,
                mapping_version="prova",
                club_id=self.clubs[club].id if club is not None else None,
            )
        )

    def squad(self, athlete: int, year: int, club: int, *, active: bool = True) -> None:
        self.session.add(
            SquadMembership(
                athlete_id=self.athletes[athlete].id,
                club_id=self.clubs[club].id,
                sport_season_id=self.season[year].id,
                is_active=active,
            )
        )

    def league(
        self,
        name: str,
        *,
        year: int = 2026,
        state: LeagueState = LeagueState.ACTIVE,
        margin: int | None = None,
        roster: list[int],
    ) -> League:
        league = League(name=name, season_year=year, state=state)
        self.session.add(league)
        self.session.flush()
        self.league_ids.append(league.id)
        if margin is not None:
            self.session.add(LeagueRules(league_id=league.id, lineup_lock_margin_minutes=margin))
        owner = User(
            email=f"blocco-{uuid4()}@example.com",
            password_hash="x",
            platform_role=PlatformRole.USER,
            email_verified_at=self.now,
        )
        self.session.add(owner)
        self.session.flush()
        membership = LeagueMembership(
            league_id=league.id, user_id=owner.id, role=LeagueMemberRole.OWNER
        )
        self.session.add(membership)
        self.session.flush()
        team = FantasyTeam(league_id=league.id, membership_id=membership.id, name=f"{name} FC")
        self.session.add(team)
        self.session.flush()
        for index, athlete in enumerate(roster):
            self.session.add(
                FantasyRosterSlot(
                    fantasy_team_id=team.id,
                    league_id=league.id,
                    slot_index=index,
                    athlete_id=self.athletes[athlete].id,
                )
            )
        return league

    def round(
        self,
        league: League,
        number: int,
        status: FantasyTurnStatus,
        *,
        ends_in: timedelta,
        fixtures: list[tuple[int, int, timedelta | None, str]],
        excluded: list[tuple[int, int, timedelta | None, str]] | None = None,
        latched: bool = False,
    ) -> FantasyRound:
        fantasy_round = FantasyRound(
            league_id=league.id,
            number=number,
            kind=FantasyTurnKind.WEEKEND,
            window_start_at=self.now + ends_in - timedelta(days=3),
            window_end_at=self.now + ends_in,
            status=status,
            generated_at=self.now,
        )
        self.session.add(fantasy_round)
        self.session.flush()
        for is_excluded, rows in ((False, fixtures), (True, excluded or [])):
            for home, away, offset, status_short in rows:
                self._fixture_counter += 1
                fixture = Fixture(
                    provider_id=self.base + 1000 + self._fixture_counter,
                    sport_season_id=self.season[league.season_year].id,
                    home_club_id=self.clubs[home].id,
                    away_club_id=self.clubs[away].id,
                    kickoff_at=self.now + offset if offset is not None else None,
                    status_short=status_short,
                )
                self.session.add(fixture)
                self.session.flush()
                self.session.add(
                    FantasyRoundFixture(
                        round_id=fantasy_round.id,
                        league_id=league.id,
                        fixture_id=fixture.id,
                        observed_kickoff_at=fixture.kickoff_at,
                        excluded_at=self.now if is_excluded else None,
                        lock_latched_at=self.now if latched else None,
                    )
                )
        return fantasy_round

    def build(self) -> None:
        hour = timedelta(hours=1)
        open_, locked = FantasyTurnStatus.OPEN, FantasyTurnStatus.LOCKED
        # Atleti 0-7: 0 e 1 con club dal listone; 2 solo dalla rosa del club; 3 con club vuoto
        # nel listone e nessuna rosa; 4 con la sola rosa chiusa; 5 e 6 con club; 7 nessun dato.
        self.assign(0, 2026, 0)
        self.assign(1, 2026, 1)
        self.squad(2, 2026, 2)
        self.assign(3, 2026, None)
        self.assign(4, 2026, None)
        self.squad(4, 2026, 3, active=False)
        self.assign(5, 2026, 5)
        self.assign(6, 2026, 6)
        # Stesso calciatore, altra stagione, altro club (lega del 2025).
        self.assign(0, 2025, 4)
        self.assign(1, 2025, 5)

        # A: due turni in corso, margine 30, una partita esclusa che non deve contare.
        lega_a = self.league("Lega Blocco A", margin=30, roster=[0, 1, 2, 3, 4])
        self.round(
            lega_a,
            5,
            open_,
            ends_in=timedelta(days=2),
            fixtures=[(0, 4, 3 * hour, "NS"), (2, 3, 5 * hour, "NS")],
            excluded=[(1, 6, 1 * hour, "NS")],
        )
        self.round(lega_a, 4, locked, ends_in=timedelta(days=1), fixtures=[(1, 6, 8 * hour, "NS")])
        # B: stessa stagione e stessi calciatori di A, altro margine.
        lega_b = self.league("Lega Blocco B", margin=10, roster=[0, 5, 6])
        self.round(
            lega_b,
            7,
            open_,
            ends_in=timedelta(days=2),
            fixtures=[(0, 6, 4 * hour, "NS"), (5, 3, 9 * hour, "NS")],
        )
        # C: stagione 2025 (club diversi), senza regole scritte (margine predefinito), una partita
        # già finita (bloccata) e una ancora da giocare.
        lega_c = self.league("Lega Blocco C", year=2025, roster=[0, 1])
        self.round(
            lega_c,
            3,
            locked,
            ends_in=timedelta(hours=20),
            fixtures=[(4, 3, 90 * timedelta(minutes=1), "NS"), (5, 6, -3 * hour, "FT")],
        )
        # D: rosa vuota, E: bozza, F: turno chiuso da giorni: non contano.
        lega_d = self.league("Lega Blocco D", roster=[])
        self.round(
            lega_d,
            1,
            open_,
            ends_in=timedelta(days=2),
            fixtures=[(0, 1, 30 * timedelta(minutes=1), "NS")],
        )
        lega_e = self.league("Lega Blocco E", state=LeagueState.DRAFT, roster=[0, 1])
        self.round(
            lega_e,
            1,
            open_,
            ends_in=timedelta(days=2),
            fixtures=[(0, 1, 20 * timedelta(minutes=1), "NS")],
        )
        lega_f = self.league("Lega Blocco F", roster=[0, 1])
        self.round(
            lega_f,
            9,
            locked,
            ends_in=-timedelta(days=5),
            fixtures=[(0, 1, 10 * timedelta(minutes=1), "NS")],
        )
        # G: una partita senza orario non è candidata; H: blocco già agganciato, nessun candidato.
        lega_g = self.league("Lega Blocco G", margin=0, roster=[0, 2, 5])
        self.round(
            lega_g,
            2,
            open_,
            ends_in=timedelta(days=2),
            fixtures=[(0, 5, None, "NS"), (2, 6, 6 * hour, "NS")],
        )
        lega_h = self.league("Lega Blocco H", margin=15, roster=[1, 6])
        self.round(
            lega_h,
            2,
            open_,
            ends_in=timedelta(days=2),
            fixtures=[(1, 6, 2 * hour, "NS")],
            latched=True,
        )
        self.session.commit()

    def cleanup(self) -> None:
        self.session.rollback()
        self.session.execute(delete(League).where(League.id.in_(self.league_ids)))
        self.session.commit()


@pytest.fixture
def world(db_session: Session) -> _World:
    now = datetime.now(UTC).replace(microsecond=0)
    data = _World(db_session, now)
    data.build()
    try:
        yield data
    finally:
        data.cleanup()


def test_the_next_lock_is_the_same_as_before_at_every_moment(world: _World) -> None:
    winners: set[str] = set()
    seen_none = False
    for hours in (0, 1, 2, 3, 4, 5, 7, 8.5, 10, 30):
        moment = world.now + timedelta(hours=hours)
        before = _next_lineup_lock_before(world.session, now=moment)
        after = next_lineup_lock(world.session, now=moment)
        assert after == before, f"diverso a +{hours} ore"
        if after is None:
            seen_none = True
        else:
            winners.add(after.league_name)
    # I dati di prova coprono davvero più leghe e il caso senza blocchi: il confronto non è vuoto.
    assert len(winners) >= 3
    assert seen_none


def test_the_next_lock_ignores_excluded_matches_empty_rosters_and_inactive_leagues(
    world: _World,
) -> None:
    lock = next_lineup_lock(world.session, now=world.now)
    assert lock is not None
    # A blocca fra 2 ore e mezza (club 0 fra 3 ore, margine 30; la partita esclusa del club 1 fra
    # 1 ora non conta), B fra 3 ore e 50, G fra 6 ore. Vince C (stagione 2025: il club 4 gioca fra
    # 90 minuti, margine predefinito di 15). D (rosa vuota), E (bozza) e F (turno chiuso da 5
    # giorni) non contano, nemmeno se hanno una partita più vicina.
    assert lock.league_name == "Lega Blocco C"
    assert lock.round_number == 3
    assert lock.lock_at == world.now + timedelta(minutes=90) - timedelta(
        minutes=DEFAULT_LINEUP_LOCK_MARGIN_MINUTES
    )

    # A 80 minuti C è già bloccata (blocco a 75) e passa alla lega A, col suo turno 5.
    later = next_lineup_lock(world.session, now=world.now + timedelta(minutes=80))
    assert later is not None
    assert (later.league_name, later.round_number) == ("Lega Blocco A", 5)
    assert later.lock_at == world.now + timedelta(hours=3) - timedelta(minutes=30)


def test_the_next_lock_reads_a_constant_number_of_queries(
    world: _World, db_session: Session
) -> None:
    queries = 0

    def count(*_args: object) -> None:
        nonlocal queries
        queries += 1

    engine = db_session.get_bind()
    event.listen(engine, "before_cursor_execute", count)
    try:
        next_lineup_lock(db_session, now=world.now)
        baseline = queries
        # Altre leghe attive con turno in corso: le query non devono crescere.
        extra = [
            world.league(f"Lega Blocco extra {i}", margin=20, roster=[0, 1, 5]) for i in range(6)
        ]
        for index, league in enumerate(extra):
            world.round(
                league,
                20 + index,
                FantasyTurnStatus.OPEN,
                ends_in=timedelta(days=2),
                fixtures=[(0, 6, timedelta(hours=1 + index), "NS")],
            )
        db_session.commit()
        queries = 0
        next_lineup_lock(db_session, now=world.now)
        assert queries == baseline
        # Prima: 3-5 query per turno e 2 per lega, qui una manciata fissa.
        assert queries <= 10
    finally:
        event.remove(engine, "before_cursor_execute", count)
