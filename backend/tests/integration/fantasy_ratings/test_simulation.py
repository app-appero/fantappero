"""Simulazione del voto (1/12/2026) sui voti persistiti di una partita vera."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.service import compute_fixture_ratings
from fantasy_ratings.simulation_service import build_simulation_report, load_rows
from sports_data.catalog.sync import TeamsBatch, sync_catalog
from sports_data.fixtures.models import (
    Fixture,
    MatchEvent,
    OfficialLineup,
    OfficialLineupEntry,
    PlayerMatchStat,
)
from sports_data.fixtures.sync import FixtureDetailBatch, sync_fixtures
from sports_data.provider.envelope import parse_envelope
from sports_data.roster.models import Athlete

DATASET = Path(__file__).resolve().parents[2] / "fixtures" / "api_football"


@pytest.fixture(autouse=True)
def clean_tables(session: Session) -> None:
    session.execute(delete(PlayerMatchRating))
    session.execute(delete(OfficialLineupEntry))
    session.execute(delete(OfficialLineup))
    session.execute(delete(PlayerMatchStat))
    session.execute(delete(MatchEvent))
    session.execute(delete(Fixture))
    session.execute(delete(Athlete))
    session.commit()


def _load(rel: str) -> dict:
    return json.loads((DATASET / rel).read_text(encoding="utf-8"))


def _seed_match(session: Session) -> Fixture:
    leagues = parse_envelope(_load("reference/leagues.json"), endpoint="/leagues", http_status=200)
    teams = parse_envelope(_load("reference/teams.json"), endpoint="/teams", http_status=200)
    sync_catalog(
        session,
        leagues_envelope=leagues,
        teams_batches=[TeamsBatch(envelope=teams, competition_provider_id=39, season_year=2026)],
    )
    session.commit()
    match = "matches/39/1035055"
    details = [
        FixtureDetailBatch(
            fixture_provider_id=1035055,
            events_envelope=parse_envelope(
                _load(f"{match}/fixtures_events.json"), endpoint="/fixtures/events", http_status=200
            ),
            lineups_envelope=parse_envelope(
                _load(f"{match}/fixtures_lineups.json"),
                endpoint="/fixtures/lineups",
                http_status=200,
            ),
            players_envelope=parse_envelope(
                _load(f"{match}/fixtures_players.json"),
                endpoint="/fixtures/players",
                http_status=200,
            ),
        ),
    ]
    sync_fixtures(
        session,
        fixtures_envelopes=[
            parse_envelope(_load(f"{match}/fixtures.json"), endpoint="/fixtures", http_status=200)
        ],
        detail_batches=details,
    )
    fixture = session.execute(select(Fixture).where(Fixture.provider_id == 1035055)).scalar_one()
    compute_fixture_ratings(session, fixture_id=fixture.id)
    session.commit()
    return fixture


def test_report_is_built_from_persisted_ratings_without_changing_them(session: Session) -> None:
    fixture = _seed_match(session)
    before = {
        row.id: (row.display, row.fantasy_score, row.formula_version)
        for row in session.execute(select(PlayerMatchRating)).scalars()
    }

    rows = load_rows(session)
    assert len(rows) == len(before)
    assert any(row.eligible for row in rows)
    assert {row.fixture_label for row in rows} == {rows[0].fixture_label}
    assert rows[0].team_goals_for is not None and rows[0].team_goals_against is not None

    report = build_simulation_report(session, query="Areola", min_matches=1)
    assert report["formulaVersion"] == "beta-v0.1"
    assert report["eligible"] == sum(1 for row in rows if row.eligible)
    # La formula di oggi nel report è quella salvata, voto per voto.
    stored_mean = sum(d for d, _, _ in before.values() if d is not None) / sum(
        1 for d, _, _ in before.values() if d is not None
    )
    assert report["variants"]["v1"]["overall"]["mean"] == pytest.approx(stored_mean, abs=1e-3)
    # Una variante più severa non alza la media complessiva.
    assert report["variants"]["c"]["overall"]["mean"] <= report["variants"]["v1"]["overall"]["mean"]
    # La ricerca per nome trova il portiere con le sue 4 versioni del voto.
    areola = report["matches"]
    assert areola and areola[0]["role"] == "P"
    assert set(areola[0]["variants"]) == {"v1", "a", "b", "c"}
    assert (
        areola[0]["variants"]["v1"]["display"] == 6.5
        and areola[0]["variants"]["v1"]["fantasy"] == 8.5
    )

    # Sola lettura: nessun voto è cambiato.
    session.expire_all()
    after = {
        row.id: (row.display, row.fantasy_score, row.formula_version)
        for row in session.execute(select(PlayerMatchRating)).scalars()
    }
    assert after == before
    assert fixture is not None


def test_only_finished_fixtures_are_simulated(session: Session) -> None:
    fixture = _seed_match(session)
    fixture.status_short = "2H"
    session.commit()
    assert load_rows(session) == []
