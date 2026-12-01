"""Regole delle varianti «più severe» del voto (A, B, C): logica pura, un solo posto.

Nate nella simulazione del 1/12/2026 (`simulation.py`), servono anche al motore dei voti per la
formula `beta-v0.2` (la «variante C», `stricter_formula.py`): così simulazione e motore non possono
divergere. Nessun accesso al database né alla configurazione: le funzioni ricevono ruolo,
statistiche, minuti, gol della squadra e i perni della precisione dei passaggi.

Varianti (ognuna aggiunge alla precedente):

- ``a`` — passaggi: la precisione dei passaggi non regala più +0,8/+0,9 a chi passa bene, ma si
  confronta con un perno (la mediana osservata per ruolo, o un valore fisso di configurazione)
  e conta solo con abbastanza passaggi.
- ``b`` — risultato: ±0,25 con 1 gol di scarto, ±0,5 con 2 o più, per chi gioca almeno 30 minuti;
  in più −0,25 a portiere e difensori se la squadra ha subito 3 o più gol.
- ``c`` — malus di gioco e tetto: dribbling subiti, duelli persi, rigore causato, e le statistiche
  positive sommate non superano +2,0.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from fantasy_ratings.formula import _dig, _numeric, _pass_accuracy

# --- Variante A: passaggi -------------------------------------------------------------
ACCURACY_COMPONENT_ID = "pass_accuracy"
ACCURACY_REPLACEMENT_ID = "pass_accuracy_vs_median"
ACCURACY_ROLES = ("D", "C")
ACCURACY_MIN_PASSES = 20
ACCURACY_COEFF = 2.0
ACCURACY_MAX_ABS = 0.5
#: Perno di ripiego: se mancano dati per calcolare la mediana (simulazione) o il ruolo non ha un
#: perno in configurazione. È anche il perno fisso di `beta-v0.2`.
ACCURACY_FALLBACK_PIVOT = 0.82

# --- Variante B: risultato ------------------------------------------------------------
RESULT_COMPONENT_ID = "team_result"
RESULT_MIN_MINUTES = 30
RESULT_ONE_GOAL = 0.25
RESULT_TWO_GOALS = 0.5
CONCEDED_MANY_THRESHOLD = 3
CONCEDED_MANY_PENALTY = -0.25
CONCEDED_MANY_ROLES = ("P", "D")

# --- Variante C: malus di gioco e tetto -----------------------------------------------
DRIBBLED_PAST_COEFF = -0.06
DRIBBLED_PAST_MAX = 0.5
DRIBBLED_PAST_ROLES = ("D", "C")
DUELS_LOST_COEFF = -0.03
DUELS_LOST_MAX = 0.6
DUELS_LOST_ROLES = ("D", "C", "A")
PENALTY_COMMITTED_COEFF = -0.5
PENALTY_COMMITTED_MAX = 1.0
POSITIVE_STATS_CAP = 2.0

VARIANT_STEPS = ("a", "b", "c")


def clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def stat(stats: dict[str, Any], path: str) -> float:
    return _numeric(_dig(stats, path))


def pass_accuracy_ratio(stats: dict[str, Any]) -> float | None:
    """Precisione dei passaggi 0–1, o `None` senza passaggi."""
    total = stat(stats, "passes.total")
    if total <= 0:
        return None
    return _pass_accuracy(stats, "passes.accuracy", "passes.total")


def accuracy_replacement(stats: dict[str, Any], role: str, pivots: Mapping[str, float]) -> float:
    """Contributo della precisione dei passaggi rispetto al perno (0 con pochi passaggi)."""
    value = pass_accuracy_ratio(stats)
    if value is None or stat(stats, "passes.total") < ACCURACY_MIN_PASSES:
        return 0.0
    pivot = pivots.get(role, ACCURACY_FALLBACK_PIVOT)
    return clamp(ACCURACY_COEFF * (value - pivot), -ACCURACY_MAX_ABS, ACCURACY_MAX_ABS)


def penalty_committed(stats: dict[str, Any]) -> float:
    """Rigori causati (il fornitore scrive anche «commited» con un errore di battitura)."""
    return stat(stats, "penalty.committed") or stat(stats, "penalty.commited")


def duels_lost(stats: dict[str, Any]) -> float:
    return max(0.0, stat(stats, "duels.total") - stat(stats, "duels.won"))


def team_result_modifier_for(
    minutes: int | None, goals_for: int | None, goals_against: int | None
) -> float:
    """Modifica del risultato (variante B): 0 se manca il risultato o ha giocato poco."""
    if goals_for is None or goals_against is None:
        return 0.0
    if (minutes or 0) < RESULT_MIN_MINUTES:
        return 0.0
    diff = goals_for - goals_against
    if diff == 0:
        return 0.0
    magnitude = RESULT_ONE_GOAL if abs(diff) == 1 else RESULT_TWO_GOALS
    return magnitude if diff > 0 else -magnitude


def team_result_total(
    role: str | None,
    minutes: int | None,
    goals_for: int | None,
    goals_against: int | None,
) -> float:
    """Risultato della squadra più il malus di portiere e difensori con 3+ gol subiti."""
    result = team_result_modifier_for(minutes, goals_for, goals_against)
    if (
        role in CONCEDED_MANY_ROLES
        and goals_against is not None
        and goals_against >= CONCEDED_MANY_THRESHOLD
        and (minutes or 0) >= RESULT_MIN_MINUTES
    ):
        result += CONCEDED_MANY_PENALTY
    return result


def variant_parts(
    variant: str,
    *,
    role: str,
    components: Mapping[str, float],
    stats: dict[str, Any],
    minutes: int | None,
    goals_for: int | None,
    goals_against: int | None,
    pivots: Mapping[str, float],
) -> list[tuple[str, float]]:
    """Contributi (id, valore) della variante `a`, `b` o `c` sopra quelli di `beta-v0.1`.

    `components` sono i contributi di oggi (id → valore, nell'ordine in cui sono stati calcolati).
    Il voto non arrotondato è `6 + somma dei valori`. Non tocca `components`.
    """
    if variant not in VARIANT_STEPS:
        raise ValueError(f"variante sconosciuta: {variant}")
    parts = dict(components)

    # A: la precisione dei passaggi di oggi viene sostituita da quella rispetto al perno.
    if role in ACCURACY_ROLES and ACCURACY_COMPONENT_ID in parts:
        parts.pop(ACCURACY_COMPONENT_ID)
        parts[ACCURACY_REPLACEMENT_ID] = accuracy_replacement(stats, role, pivots)

    # C: malus di gioco in più.
    if variant == "c":
        if role in DRIBBLED_PAST_ROLES:
            parts["dribbled_past"] = clamp(
                DRIBBLED_PAST_COEFF * stat(stats, "dribbles.past"),
                -DRIBBLED_PAST_MAX,
                0.0,
            )
        if role in DUELS_LOST_ROLES:
            parts["duels_lost"] = clamp(DUELS_LOST_COEFF * duels_lost(stats), -DUELS_LOST_MAX, 0.0)
        committed = penalty_committed(stats)
        if committed > 0:
            parts["penalty_committed"] = clamp(
                PENALTY_COMMITTED_COEFF * committed, -PENALTY_COMMITTED_MAX, 0.0
            )
        # Tetto alle statistiche positive sommate.
        positive = sum(value for value in parts.values() if value > 0)
        if positive > POSITIVE_STATS_CAP:
            scale = POSITIVE_STATS_CAP / positive
            for key, value in list(parts.items()):
                if value > 0:
                    parts[key] = value * scale

    out = list(parts.items())

    # B: risultato della squadra (anche in C).
    if variant in ("b", "c"):
        result = team_result_total(role, minutes, goals_for, goals_against)
        if result:
            out.append((RESULT_COMPONENT_ID, result))
    return out
