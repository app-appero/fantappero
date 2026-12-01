"""Motore `beta-v0.2` (variante C) su una partita vera, accanto ai voti di `beta-v0.1`."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from fantasy_ratings import simulation as sim
from fantasy_ratings.config import formula_config_for_version
from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.service import compute_fixture_ratings
from fantasy_ratings.simulation_service import load_rows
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
PIVOTS = {"D": 0.82, "C": 0.82}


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
    return session.execute(select(Fixture).where(Fixture.provider_id == 1035055)).scalar_one()


def _rows(session: Session, version: str) -> dict[int, PlayerMatchRating]:
    return {
        row.athlete_provider_id: row
        for row in session.scalars(
            select(PlayerMatchRating).where(
                PlayerMatchRating.formula_version == version,
                PlayerMatchRating.league_id.is_(None),
            )
        ).all()
    }


def test_v02_ratings_are_stored_next_to_v01_without_touching_them(session: Session) -> None:
    fixture = _seed_match(session)
    compute_fixture_ratings(session, fixture_id=fixture.id)
    session.commit()
    before = {
        row.id: (row.display, row.raw, row.fantasy_score, row.formula_json, row.updated_at)
        for row in session.scalars(select(PlayerMatchRating)).all()
    }
    assert {row.formula_version for row in session.scalars(select(PlayerMatchRating))} == {
        "beta-v0.1"
    }

    result = compute_fixture_ratings(
        session, fixture_id=fixture.id, config=formula_config_for_version("beta-v0.2")
    )
    session.commit()
    assert result.formula_version == "beta-v0.2"
    assert result.counters.created == len(before)

    v1_rows = _rows(session, "beta-v0.1")
    v2_rows = _rows(session, "beta-v0.2")
    assert set(v1_rows) == set(v2_rows) and len(v2_rows) == len(before)
    # I voti di beta-v0.1 sono rimasti come erano (anche updated_at e snapshot).
    for row in v1_rows.values():
        assert before[row.id] == (
            row.display,
            row.raw,
            row.fantasy_score,
            row.formula_json,
            row.updated_at,
        )
    assert all("stricter_rules" not in row.formula_json for row in v1_rows.values())
    assert all(row.formula_json["stricter_rules"]["variant"] == "c" for row in v2_rows.values())
    # Più severa: la media dei voti non sale.
    v1_display = [r.display for r in v1_rows.values() if r.display is not None]
    v2_display = [r.display for r in v2_rows.values() if r.display is not None]
    assert sum(v2_display) / len(v2_display) < sum(v1_display) / len(v1_display)

    # Idempotente: rifarlo non cambia nulla.
    again = compute_fixture_ratings(
        session, fixture_id=fixture.id, config=formula_config_for_version("beta-v0.2")
    )
    assert again.counters.created == 0 and again.counters.updated == 0
    assert again.counters.unchanged == len(before)


def test_v02_votes_equal_the_simulation_of_variant_c_on_a_real_match(session: Session) -> None:
    """Test «d'oro» sui dati veri: stesso voto della simulazione, con gli stessi perni fissi."""
    fixture = _seed_match(session)
    compute_fixture_ratings(session, fixture_id=fixture.id)
    compute_fixture_ratings(
        session, fixture_id=fixture.id, config=formula_config_for_version("beta-v0.2")
    )
    session.commit()

    provider_by_v1_id = {
        str(row.id): row.athlete_provider_id for row in _rows(session, "beta-v0.1").values()
    }
    v2_rows = _rows(session, "beta-v0.2")
    sim_rows = load_rows(session)
    assert sim_rows
    checked = 0
    seen_roles: set[str | None] = set()
    for sim_row in sim_rows:
        simulated = sim.simulate(sim_row, "c", PIVOTS)
        stored = v2_rows[provider_by_v1_id[sim_row.row_id]]
        assert stored.display == simulated.display, sim_row.athlete_name
        if simulated.display is not None:
            assert stored.fantasy_score == pytest.approx(simulated.fantasy, abs=1e-6)
            assert [(c["id"], round(c["contribution"], 3)) for c in stored.components_json] == list(
                simulated.parts
            )
        seen_roles.add(sim_row.role)
        checked += 1
    assert checked == len(sim_rows) == len(v2_rows)
    assert {"P", "D", "C", "A"} <= seen_roles
