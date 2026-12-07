"""Voti per partita letti con la formula della LEGA: un solo calcolo per scheda e listone.

- ``pick_match_votes``: un voto per partita, nella formula scelta per quella partita (il più alto
  fra le righe di quella formula; se non c'è nessuna riga si ripiega sulla predefinita).
- ``league_season_averages``: «Media voto» della stagione in corso per una lega, coi voti letti
  con la formula di ogni partita (turno omologato = formula dell'omologazione; altrimenti
  variante della lega). È ciò che mostrano il listone, il mercato e le valutazioni, e coincide con
  la media della scheda calciatore. Per le leghe sulla formula predefinita (e senza turni
  omologati con un'altra formula) non fa nessuna lettura dei voti: vale la media materializzata.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Protocol
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from database.enums import FantasyRoundHomologationStatus
from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.variant_catalog import league_formula_version
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from fantasy_turns.readiness import FINISHED_FIXTURE_STATUSES
from sports_data.catalog.models import SportSeason
from sports_data.fixtures.models import Fixture

SEASON_AVERAGE_DECIMALS = 2


@dataclass(frozen=True)
class MatchVote:
    """Voto e fantavoto di una partita, con la formula da cui vengono."""

    display: float | None
    fantasy: float | None
    formula_version: str


class MatchRatingRow(Protocol):
    """Le sole colonne di un voto che servono a ``pick_match_votes`` (riga ORM o riga leggera)."""

    @property
    def fixture_id(self) -> UUID: ...

    @property
    def formula_version(self) -> str: ...

    @property
    def display(self) -> float | None: ...

    @property
    def fantasy_score(self) -> float | None: ...


@dataclass(frozen=True)
class _VoteRow:
    fixture_id: UUID
    formula_version: str
    display: float | None
    fantasy_score: float | None


def pick_match_votes(
    rating_rows: Iterable[MatchRatingRow],
    formula_by_fixture: dict[UUID, str],
) -> dict[UUID, MatchVote]:
    """Un solo voto per partita, nella formula scelta per quella partita (1.6).

    Il voto e il fantavoto sono i PIÙ ALTI fra tutte le righe di quella formula (lega, altre
    leghe, globale). Se per la formula scelta non esiste nessuna riga, per quella partita si
    ripiega sulla predefinita, così il voto non sparisce.
    """
    by_fixture: dict[UUID, dict[str, list[MatchRatingRow]]] = {}
    for rating_row in rating_rows:
        by_fixture.setdefault(rating_row.fixture_id, {}).setdefault(
            rating_row.formula_version, []
        ).append(rating_row)
    picked: dict[UUID, MatchVote] = {}
    for fixture_id, by_version in by_fixture.items():
        wanted = formula_by_fixture.get(fixture_id, DEFAULT_FORMULA_VERSION)
        version = wanted if by_version.get(wanted) else DEFAULT_FORMULA_VERSION
        rows = by_version.get(version)
        if not rows:
            continue
        displays = [row.display for row in rows if row.display is not None]
        fantasies = [row.fantasy_score for row in rows if row.fantasy_score is not None]
        picked[fixture_id] = MatchVote(
            display=max(displays) if displays else None,
            fantasy=max(fantasies) if fantasies else None,
            formula_version=version,
        )
    return picked


def league_non_default_fixture_formulas(session: Session, league_id: UUID) -> dict[UUID, str]:
    """Le partite dei turni della lega che NON seguono la formula predefinita: id → formula.

    Stessa regola di `round_formula.formula_versions_for_fixtures` (le altre partite valgono la
    predefinita). Due letture al massimo, a prescindere dal numero di calciatori.
    """
    league_version = league_formula_version(session, league_id)
    rows = session.execute(
        select(FantasyRoundFixture.fixture_id, FantasyRound)
        .join(FantasyRound, FantasyRound.id == FantasyRoundFixture.round_id)
        .where(
            FantasyRound.league_id == league_id,
            FantasyRoundFixture.excluded_at.is_(None),
        )
    ).all()
    result: dict[UUID, str] = {}
    for fixture_id, fantasy_round in rows:
        if (
            fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
            and fantasy_round.homologation_formula_version
        ):
            version = fantasy_round.homologation_formula_version
        else:
            version = league_version
        if version == DEFAULT_FORMULA_VERSION:
            result.pop(fixture_id, None)
        else:
            result[fixture_id] = version
    return result


def league_season_averages(
    session: Session,
    *,
    league_id: UUID,
    season_year: int,
    athlete_ids: Iterable[UUID],
) -> dict[UUID, float]:
    """«Media voto» della stagione per la lega (vedi ``league_season_samples``)."""
    return {
        athlete_id: average
        for athlete_id, (average, _votes) in league_season_samples(
            session, league_id=league_id, season_year=season_year, athlete_ids=athlete_ids
        ).items()
    }


def league_season_samples(
    session: Session,
    *,
    league_id: UUID,
    season_year: int,
    athlete_ids: Iterable[UUID] | None,
) -> dict[UUID, tuple[float, int]]:
    """«Media voto» della stagione per la lega e numero di partite con voto, SOLO per i calciatori
    che hanno almeno un voto in una partita con formula diversa dalla predefinita (gli altri restano
    sulla media materializzata, identica). ``athlete_ids=None`` = tutti i calciatori della lega
    (serve al Valore, che confronta ogni calciatore con tutto il ruolo). Letture: al massimo 4 in
    tutto, nessuna per calciatore, e solo le colonne dei voti (mai i campi JSON).
    È l'unica fonte per «Media voto» e per il Valore di mercato in lega."""
    non_default = league_non_default_fixture_formulas(session, league_id)
    if not non_default:
        return {}
    wanted_set: set[UUID] | None = None
    if athlete_ids is not None:
        wanted_set = set(athlete_ids)
        if not wanted_set:
            return {}
    versions = set(non_default.values())
    affected_stmt = (
        select(PlayerMatchRating.athlete_id)
        .where(
            PlayerMatchRating.fixture_id.in_(list(non_default)),
            PlayerMatchRating.formula_version.in_(versions),
            PlayerMatchRating.athlete_id.is_not(None),
        )
        .distinct()
    )
    affected = {a for a in session.scalars(affected_stmt) if wanted_set is None or a in wanted_set}
    if not affected:
        return {}
    # `pick_match_votes` sceglie solo fra la formula della partita e la predefinita, e per ognuna
    # prende il voto più alto: basta il massimo per (calciatore, partita, formula) di quelle.
    rows = session.execute(
        select(
            PlayerMatchRating.athlete_id,
            PlayerMatchRating.fixture_id,
            PlayerMatchRating.formula_version,
            func.max(PlayerMatchRating.display),
            func.max(PlayerMatchRating.fantasy_score),
        )
        .join(Fixture, Fixture.id == PlayerMatchRating.fixture_id)
        .join(SportSeason, SportSeason.id == Fixture.sport_season_id)
        .where(
            PlayerMatchRating.athlete_id.in_(affected),
            PlayerMatchRating.formula_version.in_(versions | {DEFAULT_FORMULA_VERSION}),
            SportSeason.year == season_year,
            Fixture.status_short.in_(sorted(FINISHED_FIXTURE_STATUSES)),
        )
        .group_by(
            PlayerMatchRating.athlete_id,
            PlayerMatchRating.fixture_id,
            PlayerMatchRating.formula_version,
        )
    ).all()
    by_athlete: dict[UUID, list[_VoteRow]] = {}
    for athlete_id, fixture_id, formula_version, display, fantasy in rows:
        by_athlete.setdefault(athlete_id, []).append(
            _VoteRow(
                fixture_id=fixture_id,
                formula_version=formula_version,
                display=display,
                fantasy_score=fantasy,
            )
        )
    result: dict[UUID, tuple[float, int]] = {}
    for athlete_id, athlete_rows in by_athlete.items():
        votes = pick_match_votes(athlete_rows, non_default)
        displays = [vote.display for vote in votes.values() if vote.display is not None]
        if displays:
            result[athlete_id] = (
                round(sum(displays) / len(displays), SEASON_AVERAGE_DECIMALS),
                len(displays),
            )
    return result
