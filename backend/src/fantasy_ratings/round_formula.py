"""Quale formula dei voti vale per UN turno: un solo posto (1.6, «Ricalcola turno»).

Tutti i punti che mostrano o sommano i voti di un turno passano da qui: somma dei punti degli
scontri (`leagues.scoring_service`), punteggi del turno (`fantasy_ratings.round_scores`),
sostituzioni (`fantasy_lineups.substitution_service`), omologazione
(`fantasy_turns.homologation_service`) e la scheda calciatore (`fantasy_teams.athlete_card`: il voto
di ogni partita segue la formula del turno di quella lega che la contiene, vedi
`formula_versions_for_fixtures`).
La «Media voto» della stagione in corso nel listone, nel mercato e nelle valutazioni passa da
`fantasy_ratings.league_votes.league_season_averages` (stessa regola, stessi voti della scheda).
Restano sulla formula predefinita le letture globali, senza lega: storico della carriera, valori di
mercato (il Valore), statistiche della stagione e formazioni IA.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from database.enums import FantasyRoundHomologationStatus
from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_ratings.variant_catalog import league_formula_version
from fantasy_turns.models import FantasyRound, FantasyRoundFixture


def formula_version_for_round(session: Session, fantasy_round: FantasyRound) -> str:
    """La formula dei voti di un turno.

    - turno omologato: la formula con cui è stato omologato (`homologation_formula_version`),
      anche se nel frattempo la lega ha cambiato variante;
    - altrimenti (provvisorio, in corso, da giocare): la formula della variante scelta dalla lega
      (`leagues.rating_variant_code` → `rating_variants.formula_version`). È ciò che rende
      «solo dalle successive» un cambio di variante: i turni già conclusi restano com'erano.
    """
    if (
        fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
        and fantasy_round.homologation_formula_version
    ):
        return fantasy_round.homologation_formula_version
    return league_formula_version(session, fantasy_round.league_id)


def formula_versions_for_fixtures(
    session: Session,
    league_id: UUID | None,
    fixture_ids: Iterable[UUID],
) -> dict[UUID, str]:
    """La formula con cui leggere il voto di OGNI partita, per una lega (scheda calciatore).

    Per ogni partita si cerca il turno della lega che la contiene (collegamento attivo, non
    escluso) e si usa `formula_version_for_round` su quel turno. Senza lega, o per una partita che
    non sta in nessun turno della lega, vale la formula predefinita: come un turno non omologato.
    Il risultato ha sempre una voce per ogni partita chiesta. Una sola lettura, qualunque sia il
    numero di partite.
    """
    ids = list(dict.fromkeys(fixture_ids))
    versions = dict.fromkeys(ids, DEFAULT_FORMULA_VERSION)
    if league_id is None or not ids:
        return versions
    rows = session.execute(
        select(FantasyRoundFixture.fixture_id, FantasyRound)
        .join(FantasyRound, FantasyRound.id == FantasyRoundFixture.round_id)
        .where(
            FantasyRound.league_id == league_id,
            FantasyRoundFixture.fixture_id.in_(ids),
            FantasyRoundFixture.excluded_at.is_(None),
        )
    ).all()
    league_version = league_formula_version(session, league_id)
    for fixture_id, fantasy_round in rows:
        if (
            fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
            and fantasy_round.homologation_formula_version
        ):
            versions[fixture_id] = fantasy_round.homologation_formula_version
        else:
            versions[fixture_id] = league_version
    return versions
