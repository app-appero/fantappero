"""Quale formula dei voti vale per UN turno: un solo posto (1.6, «Ricalcola turno»).

Tutti i punti che mostrano o sommano i voti di un turno passano da qui: somma dei punti degli
scontri (`leagues.scoring_service`), punteggi del turno (`fantasy_ratings.round_scores`),
sostituzioni (`fantasy_lineups.substitution_service`), omologazione
(`fantasy_turns.homologation_service`) e la scheda calciatore (`fantasy_teams.athlete_card`: il voto
di ogni partita segue la formula del turno di quella lega che la contiene, vedi
`formula_versions_for_fixtures`).
Restano sulla formula predefinita le letture globali, senza lega: listone, storico della carriera,
valori di mercato, statistiche della stagione e formazioni IA.
"""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from database.enums import FantasyRoundHomologationStatus
from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_turns.models import FantasyRound, FantasyRoundFixture


def formula_version_for_round(session: Session, fantasy_round: FantasyRound) -> str:
    """La formula dei voti di un turno.

    - turno omologato: la formula con cui è stato omologato (`homologation_formula_version`),
      anche se nel frattempo la formula predefinita è un'altra;
    - altrimenti (provvisorio, in corso, da giocare): la formula predefinita.

    PUNTO DI ESTENSIONE: in futuro una lega potrà scegliere la sua formula (vedi «Ricalcola turno»,
    `docs/api/round_recalc.md`). La scelta della lega si aggiunge qui, dopo il caso del turno
    omologato e prima di ricadere sulla predefinita, senza toccare nessuno dei chiamanti. Per questo
    la funzione riceve la sessione anche se oggi non la usa.
    """
    del session  # oggi non serve: con la formula scelta dalla lega servirà a leggerla.
    if (
        fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
        and fantasy_round.homologation_formula_version
    ):
        return fantasy_round.homologation_formula_version
    return DEFAULT_FORMULA_VERSION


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
    for fixture_id, fantasy_round in rows:
        versions[fixture_id] = formula_version_for_round(session, fantasy_round)
    return versions
