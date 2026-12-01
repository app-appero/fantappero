"""Carica dal database i voti già calcolati e li passa alla simulazione (solo lettura).

Nessuna scrittura: legge `player_match_ratings` globali (senza lega) della formula di oggi per le
partite finite e prepara le righe di `simulation.build_report`.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session, aliased

from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_ratings.formula import _dig, _numeric
from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.simulation import SimRow, build_report
from fantasy_turns.readiness import FINISHED_FIXTURE_STATUSES
from sports_data.catalog.models import Club
from sports_data.fixtures.models import Fixture, PlayerMatchStat
from sports_data.roster.models import Athlete


def load_rows(session: Session, *, formula_version: str = DEFAULT_FORMULA_VERSION) -> list[SimRow]:
    """Righe della simulazione: una per calciatore-partita finita, con la formula di oggi."""
    home = aliased(Club)
    away = aliased(Club)
    stmt = (
        select(
            PlayerMatchRating.id,
            PlayerMatchRating.athlete_provider_id,
            PlayerMatchRating.role,
            PlayerMatchRating.minutes,
            PlayerMatchRating.eligible,
            PlayerMatchRating.display,
            PlayerMatchRating.bonus_malus_total,
            PlayerMatchRating.components_json,
            PlayerMatchRating.input_json,
            Athlete.canonical_name,
            Fixture.kickoff_at,
            Fixture.home_goals,
            Fixture.away_goals,
            Fixture.home_club_id,
            Fixture.away_club_id,
            PlayerMatchStat.club_id,
            home.name,
            away.name,
        )
        .join(Fixture, Fixture.id == PlayerMatchRating.fixture_id)
        .join(home, home.id == Fixture.home_club_id)
        .join(away, away.id == Fixture.away_club_id)
        .outerjoin(Athlete, Athlete.id == PlayerMatchRating.athlete_id)
        # La squadra del calciatore in quella partita sta nelle sue statistiche (club interno),
        # non nel riepilogo salvato col voto (`team_provider_id` è vuoto).
        .outerjoin(
            PlayerMatchStat,
            (PlayerMatchStat.fixture_id == PlayerMatchRating.fixture_id)
            & (PlayerMatchStat.athlete_provider_id == PlayerMatchRating.athlete_provider_id),
        )
        .where(
            PlayerMatchRating.league_id.is_(None),
            PlayerMatchRating.formula_version == formula_version,
            Fixture.status_short.in_(sorted(FINISHED_FIXTURE_STATUSES)),
        )
    )
    rows: list[SimRow] = []
    for (
        rating_id,
        athlete_provider_id,
        role,
        minutes,
        eligible,
        display,
        bonus_total,
        components,
        input_json,
        athlete_name,
        kickoff,
        home_goals,
        away_goals,
        home_club_id,
        away_club_id,
        player_club_id,
        home_name,
        away_name,
    ) in session.execute(stmt).all():
        snapshot: dict[str, Any] = input_json or {}
        statistics = snapshot.get("statistics") or {}
        if player_club_id is not None and player_club_id == home_club_id:
            team_name, opponent_name = home_name, away_name
            goals_for, goals_against = home_goals, away_goals
        elif player_club_id is not None and player_club_id == away_club_id:
            team_name, opponent_name = away_name, home_name
            goals_for, goals_against = away_goals, home_goals
        else:
            team_name, opponent_name = "", ""
            goals_for, goals_against = None, None
        provider_rating = _numeric(_dig(statistics, "games.rating")) or None
        rows.append(
            SimRow(
                row_id=str(rating_id),
                athlete_name=athlete_name or f"Calciatore {athlete_provider_id}",
                role=role.value if hasattr(role, "value") else role,
                minutes=minutes,
                eligible=bool(eligible),
                display_v1=display,
                bonus_total=float(bonus_total or 0.0),
                components={
                    str(item.get("id")): float(item.get("contribution") or 0.0)
                    for item in (components or [])
                    if isinstance(item, dict)
                },
                statistics=statistics,
                team_name=team_name,
                opponent_name=opponent_name,
                team_goals_for=goals_for,
                team_goals_against=goals_against,
                fixture_label=f"{home_name} {home_goals}-{away_goals} {away_name}"
                if home_goals is not None and away_goals is not None
                else f"{home_name} - {away_name}",
                kickoff=kickoff.date().isoformat() if kickoff else "",
                provider_rating=provider_rating,
            )
        )
    return rows


def build_simulation_report(
    session: Session,
    *,
    query: str | None = None,
    min_matches: int = 3,
    formula_version: str = DEFAULT_FORMULA_VERSION,
) -> dict[str, Any]:
    """Confronto tra la formula di oggi e le tre varianti, su tutte le partite finite."""
    report = build_report(
        load_rows(session, formula_version=formula_version),
        query=query,
        min_matches=min_matches,
    )
    report["formulaVersion"] = formula_version
    return report
