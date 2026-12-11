"""Scheda calciatore e «Ricalcola turno» (1.6): il voto di ogni partita segue la formula del turno.

Rosario (1/12/2026): dopo un ricalcolo con `beta-v0.2` punti e classifica cambiavano, ma voto e
fantavoto nella scheda calciatore restavano quelli di `beta-v0.1`. Ora la scheda legge, per ogni
partita, la formula del turno di QUELLA lega che la contiene (`formula_versions_for_fixtures`).
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_teams.test_athlete_card import _register_and_login
from tests.integration.fantasy_turns.test_round_formula_recalc import (
    V1,
    V2,
    _calculated_round,
    _fixture,
    _operator,
)

from auth.models.user import User
from authorization.context import LeagueAccess
from database.enums import (
    FantasyRole,
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueMemberRole,
)
from database.session import create_session_factory
from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.round_formula import formula_versions_for_fixtures
from fantasy_teams.athlete_card import _season_stats, get_athlete_card
from fantasy_turns.homologation_service import apply_round_correction
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from fantasy_turns.round_formula_recalc_service import recalc_rounds_formula
from leagues.models.competition import Competition
from leagues.models.league import League
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import Fixture, PlayerMatchStat
from sports_data.listone.models import RoleAssignment
from sports_data.roster.models import Athlete, SquadMembership
from sports_data.season_stats.current_season import materialize_current_season

# Centrocampista del West Ham della partita vera: con la variante C il voto scende da 7,5 a 6,0 e
# il fantavoto da 10,0 a 8,5 (due numeri diversi, così il test si accorge di una formula sbagliata).
ATHLETE_PROVIDER_ID = 1646


@pytest.fixture()
def db_session(db_url: str, migrated_engine: object) -> Iterator[Session]:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture
def competition_ids(db_session: Session) -> list[str]:
    rows = db_session.scalars(select(Competition).order_by(Competition.name.asc())).all()
    assert len(rows) >= 3
    return [str(row.id) for row in rows[:3]]


# -- partita vera, tutta la catena (calcolo, ricalcolo, scheda) ---------------------------------


def _card_athlete(session: Session) -> Athlete:
    """Il calciatore della partita vera, con una rosa del club nella stagione 2026 (la scheda ne
    ha bisogno per sapere in quale campionato cercare le partite) e lo storico della stagione
    materializzato come fa il job notturno (formula predefinita)."""
    fixture = _fixture(session)
    athlete = session.scalars(
        select(Athlete).where(Athlete.provider_id == ATHLETE_PROVIDER_ID)
    ).one()
    stat = session.scalars(
        select(PlayerMatchStat).where(
            PlayerMatchStat.fixture_id == fixture.id, PlayerMatchStat.athlete_id == athlete.id
        )
    ).one()
    # La partita vera è del 2023: la si porta nel campionato 2026 (quello delle leghe dei test),
    # perché la scheda e lo storico guardano la stagione della lega.
    if fixture.sport_season.year != 2026:
        fixture.sport_season_id = session.scalars(
            select(SportSeason.id).where(
                SportSeason.competition_id == fixture.sport_season.competition_id,
                SportSeason.year == 2026,
            )
        ).one()
        session.commit()
        session.refresh(fixture)
    if session.scalar(select(SquadMembership.id).where(SquadMembership.athlete_id == athlete.id)):
        pass
    else:
        session.add(
            SquadMembership(
                athlete_id=athlete.id,
                club_id=stat.club_id,
                sport_season_id=fixture.sport_season_id,
                shirt_number=8,
                provider_position_raw="Midfielder",
                is_active=True,
                source="squads",
            )
        )
    session.commit()
    materialize_current_season(session, season_year=2026)
    session.commit()
    return athlete


def _card(session: Session, league_id: UUID, athlete_id: UUID) -> dict:
    session.expire_all()
    league = session.get(League, league_id)
    assert league is not None
    user = session.get(User, _operator(session))
    assert user is not None
    access = LeagueAccess(league=league, user=user, membership_role=LeagueMemberRole.OWNER)
    return get_athlete_card(session, access, athlete_id).model_dump(mode="json", by_alias=True)


def _db_vote(
    session: Session, athlete_id: UUID, fixture_id: UUID, version: str
) -> tuple[float, float]:
    """Voto e fantavoto più alti fra le righe di una formula (come la scheda)."""
    rows = session.scalars(
        select(PlayerMatchRating).where(
            PlayerMatchRating.athlete_id == athlete_id,
            PlayerMatchRating.fixture_id == fixture_id,
            PlayerMatchRating.formula_version == version,
        )
    ).all()
    assert rows, f"nessun voto {version}"
    return max(r.display for r in rows), max(r.fantasy_score for r in rows)


def _current_career(card: dict) -> dict:
    rows = [row for row in card["career"] if row["isCurrent"]]
    assert len(rows) == 1
    return rows[0]


def test_card_follows_the_round_formula_and_goes_back_exactly(db_session: Session) -> None:
    """Lega con turno omologato → ricalcolo `beta-v0.2`: la scheda mostra voto, fantavoto, medie
    e riga della stagione in corso con i voti della nuova formula; tornando a `beta-v0.1` torna
    ESATTAMENTE quella di prima. Un'altra lega non ricalcolata resta com'era."""
    round_a = _calculated_round(db_session)
    round_b = _calculated_round(db_session)
    athlete = _card_athlete(db_session)
    fixture = _fixture(db_session)
    actor = _operator(db_session)
    v1 = _db_vote(db_session, athlete.id, fixture.id, V1)

    before_a = _card(db_session, round_a.league_id, athlete.id)
    before_b = _card(db_session, round_b.league_id, athlete.id)
    stats = before_a["seasonStats"]
    assert stats["matches"] == 1
    assert (stats["averageRating"], stats["fantasyAverage"]) == v1
    assert stats["matchRatings"] == [
        {
            "fixtureId": str(fixture.id),
            "kickoffAt": fixture.kickoff_at.isoformat(),
            "rating": v1[0],
            "fantasyScore": v1[1],
            "formulaVersion": V1,
        }
    ]
    assert _current_career(before_a)["averageRating"] == v1[0]
    assert before_a == before_b | {"assignment": before_a["assignment"]}

    # --- Ricalcolo della lega A con la variante C.
    result = recalc_rounds_formula(
        db_session,
        round_ids=[round_a.id],
        formula_version=V2,
        actor_id=actor,
        reason="Misura della differenza fra formule",
    )
    assert result.rounds_recalculated == 1 and result.rounds_failed == 0
    v2 = _db_vote(db_session, athlete.id, fixture.id, V2)
    assert v2[0] != v1[0] and v2[1] != v1[1]

    after_a = _card(db_session, round_a.league_id, athlete.id)
    stats = after_a["seasonStats"]
    assert (stats["averageRating"], stats["fantasyAverage"]) == v2
    assert [m["formulaVersion"] for m in stats["matchRatings"]] == [V2]
    assert (stats["matchRatings"][0]["rating"], stats["matchRatings"][0]["fantasyScore"]) == v2
    # Gol, assist, partite: invariati. La riga della stagione in corso dello storico dice lo
    # stesso numero (l'app mostra quella al posto di `seasonStats`), con lo stesso numero di voti.
    assert stats["matches"] == before_a["seasonStats"]["matches"]
    assert stats["goals"] == before_a["seasonStats"]["goals"]
    career = _current_career(after_a)
    assert (career["averageRating"], career["fantasyAverage"], career["votes"]) == (*v2, 1)
    assert career["appearances"] == _current_career(before_a)["appearances"]
    # Il resto della scheda non cambia: valore di mercato, media della stagione, anagrafica.
    for key in ("marketValue", "seasonAverage", "canonicalName", "clubName", "live"):
        assert after_a[key] == before_a[key]

    # --- L'altra lega, non ricalcolata, è invariata (identica al decimale, anche nel dettaglio).
    assert _card(db_session, round_b.league_id, athlete.id) == before_b
    # --- Senza lega nel contesto: formula predefinita, anche se la lega A è su beta-v0.2.
    session_stats, _live = _season_stats(db_session, athlete.id, fixture.sport_season_id, None)
    assert session_stats is not None
    assert (session_stats.average_rating, session_stats.fantasy_average) == v1
    assert [m.formula_version for m in session_stats.match_ratings] == [DEFAULT_FORMULA_VERSION]

    # --- Ritorno a beta-v0.1: la scheda è esattamente quella di prima.
    back = recalc_rounds_formula(
        db_session,
        round_ids=[round_a.id],
        formula_version=V1,
        actor_id=actor,
        reason="Si torna alla formula attuale",
    )
    assert back.rounds_recalculated == 1 and back.rounds_failed == 0
    assert _card(db_session, round_a.league_id, athlete.id) == before_a
    # I voti beta-v0.2 restano salvati: si può rifare il passo avanti.
    assert _db_vote(db_session, athlete.id, fixture.id, V2) == v2


def test_card_of_a_reopened_round_reads_the_default_formula(db_session: Session) -> None:
    """Turno riaperto (correzione): non è più omologato, vale la formula predefinita anche se i
    voti `beta-v0.2` sono ancora salvati; richiuso con `beta-v0.2` torna la nuova formula."""
    fantasy_round = _calculated_round(db_session)
    athlete = _card_athlete(db_session)
    fixture = _fixture(db_session)
    actor = _operator(db_session)
    v1 = _db_vote(db_session, athlete.id, fixture.id, V1)
    recalc_rounds_formula(
        db_session,
        round_ids=[fantasy_round.id],
        formula_version=V2,
        actor_id=actor,
        reason="Prova",
    )
    v2 = _db_vote(db_session, athlete.id, fixture.id, V2)
    assert (
        _card(db_session, fantasy_round.league_id, athlete.id)["seasonStats"]["averageRating"]
        == v2[0]
    )

    apply_round_correction(
        db_session, round_id=fantasy_round.id, actor_id=actor, reason="Correzione", notify=False
    )
    db_session.commit()
    db_session.expire_all()
    reopened = db_session.get(FantasyRound, fantasy_round.id)
    assert reopened is not None
    assert reopened.homologation_status == FantasyRoundHomologationStatus.PROVISIONAL
    stats = _card(db_session, fantasy_round.league_id, athlete.id)["seasonStats"]
    assert (stats["averageRating"], stats["fantasyAverage"]) == v1
    assert [m["formulaVersion"] for m in stats["matchRatings"]] == [V1]


# -- dati costruiti a mano: regole di scelta del voto, via HTTP --------------------------------


def _round(
    session: Session,
    league_id: UUID,
    number: int,
    fixture: Fixture,
    *,
    formula: str | None,
    excluded: bool = False,
) -> FantasyRound:
    """Un turno della lega con una partita, omologato con `formula` (provvisorio se `None`)."""
    now = datetime.now(UTC)
    homologated = formula is not None
    fantasy_round = FantasyRound(
        league_id=league_id,
        number=number,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=now - timedelta(days=10),
        window_end_at=now - timedelta(days=9),
        status=FantasyTurnStatus.LOCKED,
        generated_at=now,
        homologation_status=(
            FantasyRoundHomologationStatus.HOMOLOGATED
            if homologated
            else FantasyRoundHomologationStatus.PROVISIONAL
        ),
        homologated_at=now if homologated else None,
        homologation_formula_version=formula,
    )
    session.add(fantasy_round)
    session.flush()
    session.add(
        FantasyRoundFixture(
            round_id=fantasy_round.id,
            league_id=league_id,
            fixture_id=fixture.id,
            excluded_at=now if excluded else None,
        )
    )
    return fantasy_round


def test_card_picks_the_formula_of_each_match_from_the_league_round(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _user_id = _register_and_login(client, "card.formula@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    league_id = UUID(
        client.post(
            "/leagues",
            headers=headers,
            json={
                "name": "Lega Formule",
                "seasonYear": 2026,
                "competitionIds": competition_ids,
                # I turni non omologati leggono la formula della lega:
                # qui la classica (`beta-v0.1`).
                "ratingVariantCode": "formula_attuale",
            },
        ).json()["id"]
    )
    other_league_id = UUID(
        client.post(
            "/leagues",
            headers=headers,
            json={
                "name": "Altra Lega",
                "seasonYear": 2026,
                "competitionIds": competition_ids,
                # I turni non omologati leggono la formula della lega:
                # qui la classica (`beta-v0.1`).
                "ratingVariantCode": "formula_attuale",
            },
        ).json()["id"]
    )

    home = Club(provider_id=890461, name="Casa Formule")
    away = Club(provider_id=890462, name="Ospite Formule")
    db_session.add_all([home, away])
    db_session.flush()
    competition_id = UUID(competition_ids[0])
    season = db_session.scalars(
        select(SportSeason).where(
            SportSeason.competition_id == competition_id, SportSeason.year == 2026
        )
    ).first()
    if season is None:
        season = SportSeason(competition_id=competition_id, year=2026, is_current=True)
        db_session.add(season)
        db_session.flush()
    athlete = Athlete(provider_id=890463, canonical_name="Prova Formule")
    db_session.add(athlete)
    db_session.flush()
    db_session.add(
        SquadMembership(
            athlete_id=athlete.id,
            club_id=home.id,
            sport_season_id=season.id,
            shirt_number=9,
            provider_position_raw="Attacker",
            is_active=True,
            source="squads",
        )
    )

    def rating(
        fixture: Fixture,
        display: float | None,
        fantasy_score: float | None,
        formula: str,
        *,
        league: UUID | None = None,
    ) -> None:
        db_session.add(
            PlayerMatchRating(
                fixture_id=fixture.id,
                league_id=league,
                athlete_id=athlete.id,
                athlete_provider_id=athlete.provider_id,
                formula_version=formula,
                role=FantasyRole.A,
                minutes=90,
                eligible=display is not None,
                eligibility_reason="minutes_threshold" if display is not None else "no_minutes",
                base=6.0,
                raw_before_clamp=display or 6.0,
                raw=display or 6.0,
                display=display,
                stats_hash=f"f{fixture.provider_id}{formula}{league}",
                fantasy_score=fantasy_score,
            )
        )

    def match(number: int, *, status: str = "FT") -> Fixture:
        fixture = Fixture(
            provider_id=8904700 + number,
            sport_season_id=season.id,
            home_club_id=home.id,
            away_club_id=away.id,
            kickoff_at=datetime.now(UTC) - timedelta(days=number),
            status_short=status,
            home_goals=1,
            away_goals=0,
        )
        db_session.add(fixture)
        db_session.flush()
        db_session.add(
            PlayerMatchStat(
                fixture_id=fixture.id,
                athlete_id=athlete.id,
                athlete_provider_id=athlete.provider_id,
                club_id=home.id,
                minutes=90,
                is_substitute=False,
                provider_rating="7.0",
                stats_json={"goals": {"total": 0, "assists": 0}},
                stats_hash=f"m{number}",
            )
        )
        return fixture

    # Partita 1: turno omologato con beta-v0.2. Fra le righe v0.2 vale la regola di sempre: il più
    # alto fra lega, altre leghe e globale (6,5 / 7,5); le righe v0.1 (7,0 e 8,0) non contano.
    first = match(1)
    rating(first, 7.0, 9.0, V1)
    rating(first, 8.0, 9.5, V1, league=other_league_id)
    rating(first, 6.0, 7.0, V2, league=league_id)
    rating(first, 6.5, 7.5, V2, league=other_league_id)
    _round(db_session, league_id, 101, first, formula=V2)
    # Partita 2: turno omologato con beta-v0.2 ma NESSUNA riga v0.2: ripiega sulla predefinita
    # (6,0 / 7,0), così il voto non sparisce; la formula dichiarata è quella usata davvero.
    second = match(2)
    rating(second, 6.0, 7.0, V1, league=league_id)
    _round(db_session, league_id, 102, second, formula=V2)
    # Partita 3: in nessun turno della lega: predefinita (7,5 / 8,0), le righe v0.2 non contano.
    third = match(3)
    rating(third, 7.5, 8.0, V1)
    rating(third, 3.0, 3.0, V2, league=league_id)
    # Partita 4: turno provvisorio (riaperto): predefinita (5,0 / 5,5).
    fourth = match(4)
    rating(fourth, 5.0, 5.5, V1, league=league_id)
    rating(fourth, 9.0, 9.0, V2, league=league_id)
    _round(db_session, league_id, 104, fourth, formula=None)
    # Partita 5: collegamento al turno escluso (partita tolta dal turno): predefinita (6,0 / 6,5).
    fifth = match(5)
    rating(fifth, 6.0, 6.5, V1, league=league_id)
    rating(fifth, 9.0, 9.0, V2, league=league_id)
    _round(db_session, league_id, 105, fifth, formula=V2, excluded=True)
    # Partita 6: in corso. Il voto LIVE resta quello della formula predefinita della lega (4,0),
    # anche se esiste un fantavoto v0.2 (9,9); non entra nelle medie.
    live = match(6, status="2H")
    rating(live, None, 4.0, V1, league=league_id)
    rating(live, None, 9.9, V2, league=league_id)
    # Una terza lega sceglie un'altra cosa: la partita 1 sta in un suo turno omologato con v0.1.
    _round(db_session, other_league_id, 201, first, formula=V1)
    db_session.commit()
    materialize_current_season(db_session, season_year=2026)
    db_session.commit()

    assert formula_versions_for_fixtures(
        db_session, league_id, [f.id for f in (first, second, third, fourth, fifth, live)]
    ) == {
        first.id: V2,
        second.id: V2,
        third.id: V1,
        fourth.id: V1,
        fifth.id: V1,
        live.id: V1,
    }
    assert formula_versions_for_fixtures(db_session, None, [first.id]) == {first.id: V1}
    assert formula_versions_for_fixtures(db_session, league_id, []) == {}

    card = client.get(f"/leagues/{league_id}/calciatori/{athlete.id}", headers=headers)
    assert card.status_code == 200
    body = card.json()
    stats = body["seasonStats"]
    assert stats["matches"] == 5
    by_fixture = {m["fixtureId"]: m for m in stats["matchRatings"]}
    assert len(by_fixture) == 5 and str(live.id) not in by_fixture
    assert {
        number: (
            by_fixture[str(fixture.id)]["rating"],
            by_fixture[str(fixture.id)]["fantasyScore"],
            by_fixture[str(fixture.id)]["formulaVersion"],
        )
        for number, fixture in enumerate((first, second, third, fourth, fifth), start=1)
    } == {
        1: (6.5, 7.5, V2),
        2: (6.0, 7.0, V1),
        3: (7.5, 8.0, V1),
        4: (5.0, 5.5, V1),
        5: (6.0, 6.5, V1),
    }
    # Media voto e fantamedia: gli stessi cinque voti per partita.
    assert stats["averageRating"] == pytest.approx((6.5 + 6.0 + 7.5 + 5.0 + 6.0) / 5, abs=0.005)
    assert stats["fantasyAverage"] == pytest.approx((7.5 + 7.0 + 8.0 + 5.5 + 6.5) / 5, abs=0.005)
    # La partita in corso: voto live predefinito.
    assert body["live"] == {"score": pytest.approx(4.0), "isFantasy": True}
    # Riga della stagione in corso dello storico: stessi numeri della scheda.
    career = [row for row in body["career"] if row["isCurrent"]]
    assert len(career) == 1
    assert career[0]["averageRating"] == pytest.approx(stats["averageRating"], abs=0.005)
    assert career[0]["fantasyAverage"] == pytest.approx(stats["fantasyAverage"], abs=0.005)
    assert career[0]["votes"] == 5

    # L'altra lega, dove la partita 1 sta in un turno v0.1 e le altre non stanno in nessun turno:
    # tutto predefinito, cioè il più alto fra le righe v0.1 (8,0 / 9,5 per la partita 1).
    other = client.get(f"/leagues/{other_league_id}/calciatori/{athlete.id}", headers=headers)
    assert other.status_code == 200
    other_stats = other.json()["seasonStats"]
    assert {m["formulaVersion"] for m in other_stats["matchRatings"]} == {V1}
    assert {m["fixtureId"]: m["rating"] for m in other_stats["matchRatings"]}[
        str(first.id)
    ] == pytest.approx(8.0)

    # Senza lega nel contesto: tutto predefinito (la formula dichiarata è sempre valorizzata).
    plain, _live = _season_stats(db_session, athlete.id, season.id, None)
    assert plain is not None
    assert {m.formula_version for m in plain.match_ratings} == {V1}
    assert plain.matches == 5


def test_card_matchups_follow_the_requested_round(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """«Contro chi gioca» (1.7): con `?roundId=` la scheda dà le partite del turno per il club del
    giocatore; senza turno niente; turno senza partite del club = lista vuota."""
    token, _user_id = _register_and_login(client, "card.matchups@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    league_id = UUID(
        client.post(
            "/leagues",
            headers=headers,
            json={"name": "Lega Matchups", "seasonYear": 2026, "competitionIds": competition_ids},
        ).json()["id"]
    )
    competition_id = UUID(competition_ids[0])
    season = db_session.scalars(
        select(SportSeason).where(
            SportSeason.competition_id == competition_id, SportSeason.year == 2026
        )
    ).first()
    if season is None:
        season = SportSeason(competition_id=competition_id, year=2026, is_current=True)
        db_session.add(season)
        db_session.flush()
    mine = Club(provider_id=880601, name="Roma")
    rival = Club(provider_id=880602, name="Lazio")
    third = Club(provider_id=880603, name="Genoa")
    db_session.add_all([mine, rival, third])
    db_session.flush()
    athlete = Athlete(provider_id=880604, canonical_name="Giocatore Prova")
    db_session.add(athlete)
    db_session.flush()
    db_session.add(
        SquadMembership(
            athlete_id=athlete.id,
            club_id=mine.id,
            sport_season_id=season.id,
            shirt_number=9,
            provider_position_raw="Attacker",
            is_active=True,
            source="squads",
        )
    )
    now = datetime.now(UTC)
    derby = Fixture(
        provider_id=880611,
        sport_season_id=season.id,
        home_club_id=rival.id,
        away_club_id=mine.id,
        kickoff_at=now - timedelta(hours=1),
        status_short="2H",
        status_elapsed=70,
        home_goals=1,
        away_goals=2,
    )
    other = Fixture(
        provider_id=880612,
        sport_season_id=season.id,
        home_club_id=third.id,
        away_club_id=rival.id,
        kickoff_at=now + timedelta(days=1),
        status_short="NS",
    )
    db_session.add_all([derby, other])
    db_session.flush()
    with_match = _round(db_session, league_id, 1, derby, formula=None)
    without_match = _round(db_session, league_id, 2, other, formula=None)
    db_session.commit()

    url = f"/leagues/{league_id}/calciatori/{athlete.id}"
    plain = client.get(url, headers=headers).json()
    assert plain["matchups"] is None

    body = client.get(url, params={"roundId": str(with_match.id)}, headers=headers).json()
    assert len(body["matchups"]) == 1
    row = body["matchups"][0]
    assert row["opponentName"] == "Lazio" and row["homeAway"] == "away"
    assert (row["status"], row["ownGoals"], row["opponentGoals"], row["minute"]) == (
        "live",
        2,
        1,
        70,
    )

    rest = client.get(url, params={"roundId": str(without_match.id)}, headers=headers).json()
    assert rest["matchups"] == []

    foreign = client.get(url, params={"roundId": str(uuid4())}, headers=headers).json()
    assert foreign["matchups"] is None


# -- «Media voto» della scheda e del listone/mercato: stesso numero in ogni lega (QA 5→6/12) ------


def _market_average(session: Session, league_id: UUID, athlete_id: UUID) -> float | None:
    from market.valuation_service import load_market_info

    session.expire_all()
    info = load_market_info(session, league_id=league_id, athlete_ids=[athlete_id])[athlete_id]
    return info.season_average.value if info.season_average is not None else None


def test_card_and_market_average_agree_in_variant_c_and_classic_leagues(
    db_session: Session,
) -> None:
    """Lega con «Voti severi» (turno non omologato, formula della lega) e lega «classici»: la
    «Media voto» della scheda e quella del listone/mercato (`seasonAverage`) coincidono, in
    entrambe. Prima il listone restava sempre sulla formula predefinita (7,50 contro 7,58)."""
    from market.valuation_service import refresh_market_values

    round_c = _calculated_round(db_session)
    round_classic = _calculated_round(db_session)
    athlete = _card_athlete(db_session)
    fixture = _fixture(db_session)
    actor = _operator(db_session)
    v1 = _db_vote(db_session, athlete.id, fixture.id, V1)
    # I voti della variante C esistono (ricalcolo), poi la lega C riapre il turno: non omologato,
    # vale la formula della lega.
    recalc_rounds_formula(
        db_session, round_ids=[round_c.id], formula_version=V2, actor_id=actor, reason="Prova"
    )
    v2 = _db_vote(db_session, athlete.id, fixture.id, V2)
    assert v2[0] != v1[0]
    apply_round_correction(
        db_session, round_id=round_c.id, actor_id=actor, reason="Correzione", notify=False
    )
    league_c = db_session.get(League, round_c.league_id)
    league_classic = db_session.get(League, round_classic.league_id)
    assert league_c is not None and league_classic is not None
    league_c.rating_variant_code = "variante_c"
    league_classic.rating_variant_code = "formula_attuale"
    if (
        db_session.scalar(
            select(RoleAssignment.id).where(
                RoleAssignment.athlete_id == athlete.id, RoleAssignment.season_year == 2026
            )
        )
        is None
    ):
        db_session.add(
            RoleAssignment(
                athlete_id=athlete.id,
                season_year=2026,
                role=FantasyRole.C,
                mapping_version="v1.0.0",
                provider_position_raw="Midfielder",
            )
        )
    db_session.commit()
    refresh_market_values(db_session, season_year=2026, force=True)
    db_session.commit()

    card_c = _card(db_session, league_c.id, athlete.id)
    card_classic = _card(db_session, league_classic.id, athlete.id)
    assert card_c["seasonStats"]["averageRating"] == v2[0]
    assert card_classic["seasonStats"]["averageRating"] == v1[0]
    assert _market_average(db_session, league_c.id, athlete.id) == v2[0]
    assert _market_average(db_session, league_classic.id, athlete.id) == v1[0]
    # La scheda mostra la stessa media anche nel suo `seasonAverage` (stessa funzione del listone).
    assert card_c["seasonAverage"]["value"] == v2[0]
    assert card_classic["seasonAverage"]["value"] == v1[0]


# -- Valore di mercato: segue la formula della lega ----------------------------------------------


def _seed_market_rows(session: Session, athlete: Athlete) -> None:
    """Righe del Valore con la media predefinita: il nostro (7,5 su 1 partita) davanti a due altri
    del suo ruolo (6,8 e 7,0 su 10 partite). Con la variante C (6,0) passa dietro."""
    from market.valuation_models import AthleteMarketValue

    session.query(AthleteMarketValue).filter(AthleteMarketValue.season_year == 2026).delete()
    others = session.scalars(select(Athlete).where(Athlete.id != athlete.id).limit(2)).all()
    assert len(others) == 2
    for who, average, votes in ((athlete, 7.5, 1), (others[0], 6.8, 10), (others[1], 7.0, 10)):
        empty = {"average": None, "appearances": 0}
        session.add(
            AthleteMarketValue(
                athlete_id=who.id,
                athlete_provider_id=who.provider_id,
                season_year=2026,
                role=FantasyRole.C,
                value_index=0.5,
                reference_value=100.0,
                season_average=average,
                season_average_year=2026,
                season_average_is_current=True,
                current_votes=votes,
                components_json={
                    "seasons": {
                        "current": {"average": average, "appearances": votes},
                        "previous": empty,
                        "twoSeasonsAgo": empty,
                    }
                },
            )
        )
    session.commit()


def test_market_value_follows_the_league_formula(db_session: Session) -> None:
    """Lega su beta-v0.2: Valore e media derivano dagli stessi voti; l'altra lega non cambia."""
    from market.valuation_service import load_market_info

    round_a = _calculated_round(db_session)
    round_b = _calculated_round(db_session)
    athlete = _card_athlete(db_session)
    _seed_market_rows(db_session, athlete)

    def info(league_id: UUID):
        db_session.expire_all()
        return load_market_info(db_session, league_id=league_id, athlete_ids=[athlete.id])[
            athlete.id
        ]

    before_a, before_b = info(round_a.league_id), info(round_b.league_id)
    assert before_a == before_b
    recalc_rounds_formula(
        db_session,
        round_ids=[round_a.id],
        formula_version=V2,
        actor_id=_operator(db_session),
        reason="Misura della differenza fra formule",
    )
    after_a = info(round_a.league_id)
    assert after_a.season_average is not None and before_a.season_average is not None
    assert after_a.season_average.value < before_a.season_average.value
    assert after_a.market_value < before_a.market_value
    assert info(round_b.league_id) == before_b


# -- Valore uguale in scheda e listone; il listone legge solo le colonne dei voti (QA 7/12) --


def _seed_market_rows_from_votes(session: Session, fixture_id: UUID) -> list[UUID]:
    """Righe del Valore (stagione 2026, ruolo C) per ogni calciatore con un voto beta-v0.1 nella
    partita, con quel voto come media della stagione in corso (1 partita), più due calciatori senza
    voti nella partita su 10 partite. Torna gli id dei calciatori con voto."""
    from market.valuation_models import AthleteMarketValue

    session.query(AthleteMarketValue).filter(AthleteMarketValue.season_year == 2026).delete()
    rated: dict[UUID, float] = {}
    for athlete_id, display in session.execute(
        select(PlayerMatchRating.athlete_id, PlayerMatchRating.display).where(
            PlayerMatchRating.fixture_id == fixture_id,
            PlayerMatchRating.formula_version == V1,
            PlayerMatchRating.athlete_id.is_not(None),
            PlayerMatchRating.display.is_not(None),
        )
    ):
        rated[athlete_id] = max(display, rated.get(athlete_id, 0.0))
    others = session.scalars(select(Athlete).where(Athlete.id.not_in(list(rated))).limit(2)).all()
    assert len(rated) >= 4 and len(others) == 2
    entries = [(athlete_id, average, 1) for athlete_id, average in rated.items()]
    entries += [(others[0].id, 6.8, 10), (others[1].id, 7.0, 10)]
    providers = dict(
        session.execute(
            select(Athlete.id, Athlete.provider_id).where(
                Athlete.id.in_([athlete_id for athlete_id, _a, _v in entries])
            )
        ).all()
    )
    empty = {"average": None, "appearances": 0}
    for athlete_id, average, votes in entries:
        session.add(
            AthleteMarketValue(
                athlete_id=athlete_id,
                athlete_provider_id=providers[athlete_id],
                season_year=2026,
                role=FantasyRole.C,
                value_index=0.5,
                reference_value=100.0,
                season_average=average,
                season_average_year=2026,
                season_average_is_current=True,
                current_votes=votes,
                components_json={
                    "seasons": {
                        "current": {"average": average, "appearances": votes},
                        "previous": empty,
                        "twoSeasonsAgo": empty,
                    }
                },
            )
        )
    session.commit()
    return list(rated)


def test_market_value_does_not_depend_on_how_many_athletes_are_asked(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Lega su beta-v0.2: il Valore di un calciatore chiesto da solo (scheda) è quello che ha dentro
    tutto il listone. Prima la scheda rifaceva con la formula della lega solo la sua media e
    confrontava con il resto del ruolo sulla predefinita (A. Scott 15 nella scheda, 16 nel listone).
    Con una sola partita nei dati di prova la differenza sta nei decimali del valore di riferimento:
    si confronta quello, prima dell'arrotondamento in crediti."""
    import market.valuation_service as valuation_service
    from market.valuation_service import load_market_info

    monkeypatch.setattr(
        valuation_service, "credits_for_budget", lambda reference, _budget: round(reference, 9)
    )

    round_a = _calculated_round(db_session)
    recalc_rounds_formula(
        db_session,
        round_ids=[round_a.id],
        formula_version=V2,
        actor_id=_operator(db_session),
        reason="Valore uguale fra scheda e listone",
    )
    _card_athlete(db_session)  # porta la partita vera (2023) nella stagione 2026 della lega
    rated = _seed_market_rows_from_votes(db_session, _fixture(db_session).id)
    from market.valuation_models import AthleteMarketValue

    everyone = list(db_session.scalars(select(AthleteMarketValue.athlete_id)))
    db_session.expire_all()
    listone = load_market_info(db_session, league_id=round_a.league_id, athlete_ids=everyone)
    for athlete_id in rated:
        db_session.expire_all()
        alone = load_market_info(db_session, league_id=round_a.league_id, athlete_ids=[athlete_id])
        assert alone[athlete_id] == listone[athlete_id], athlete_id


def test_league_votes_read_only_the_vote_columns(db_session: Session) -> None:
    """Il listone di una lega su beta-v0.2 non carica i campi JSON dei voti (prima caricava le righe
    intere di `player_match_ratings` a ogni richiesta: 26-28 s su dev) e non fa una lettura per
    calciatore."""
    from sqlalchemy import event

    from market.valuation_service import load_market_info

    round_a = _calculated_round(db_session)
    recalc_rounds_formula(
        db_session,
        round_ids=[round_a.id],
        formula_version=V2,
        actor_id=_operator(db_session),
        reason="Lettura leggera dei voti",
    )
    _card_athlete(db_session)  # porta la partita vera (2023) nella stagione 2026 della lega
    rated = _seed_market_rows_from_votes(db_session, _fixture(db_session).id)
    db_session.expire_all()
    statements: list[str] = []

    def _capture(_conn, _cursor, statement, _params, _context, _many) -> None:  # noqa: ANN001
        statements.append(statement)

    engine = db_session.get_bind()
    event.listen(engine, "before_cursor_execute", _capture)
    try:
        info = load_market_info(db_session, league_id=round_a.league_id, athlete_ids=rated)
    finally:
        event.remove(engine, "before_cursor_execute", _capture)
    assert set(info) == set(rated)
    heavy = [
        s
        for s in statements
        if any(
            f"player_match_ratings.{column}" in s
            for column in ("input_json", "components_json", "formula_json", "bonus_malus_json")
        )
    ]
    assert heavy == []
    assert len(statements) <= 12
