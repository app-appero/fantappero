"""Quale formula dei voti vale per UN turno: un solo posto (1.6, «Ricalcola turno»).

Tutti i punti che mostrano o sommano i voti di un turno passano da qui: somma dei punti degli
scontri (`leagues.scoring_service`), punteggi del turno (`fantasy_ratings.round_scores`),
sostituzioni (`fantasy_lineups.substitution_service`) e omologazione
(`fantasy_turns.homologation_service`).
Restano sulla formula predefinita le letture che non riguardano un turno: medie voto delle schede
calciatore, formazioni IA e statistiche della stagione.
"""

from __future__ import annotations

from sqlalchemy.orm import Session

from database.enums import FantasyRoundHomologationStatus
from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_turns.models import FantasyRound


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
