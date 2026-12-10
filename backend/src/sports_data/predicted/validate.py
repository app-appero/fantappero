"""Codici di affidabilità di una formazione prevista e regola di blocco delle assenze.

Separata dalla validità sportiva: un JSON ben formato con undici nomi può
comunque non corrispondere alla rosa. Nessuna percentuale inventata.
"""

from __future__ import annotations

from datetime import datetime

RELIABILITY_VALIDATED = "validated"
RELIABILITY_PARTIAL = "partially_validated"
RELIABILITY_UNVERIFIED = "unverified"
RELIABILITY_REJECTED = "rejected"

#: Tipi che di per sé indicano un dubbio, non un'assenza certa.
_UNCERTAIN_KINDS = {"doubtful", "questionable", "uncertain"}
USABLE_RELIABILITY = frozenset({RELIABILITY_VALIDATED, RELIABILITY_PARTIAL})


def blocks_selection(
    *,
    mapped: bool,
    unavailability_type: str | None,
    uncertain: bool,
    expected_return_at: datetime | None,
    kickoff_at: datetime | None,
) -> bool:
    """Blocca la scelta in formazione per un'assenza certa e già collegata alla rosa.

    Ogni indisponibilità non «in dubbio» conta (infortunio, squalifica, espulsione, motivi
    personali, impegni con la nazionale…): chi di sicuro non gioca non deve poter entrare tra
    i titolari, altrimenti lo si usa per far entrare apposta un panchinaro già a voto.
    """
    if not mapped or uncertain:
        return False
    kind = (unavailability_type or "").strip().lower()
    if kind in _UNCERTAIN_KINDS:
        return False
    if expected_return_at is not None and kickoff_at is not None:
        if expected_return_at <= kickoff_at:
            return False
    return True
