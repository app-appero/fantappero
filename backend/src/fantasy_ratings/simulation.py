"""Simulazione di una formula del voto più severa (1/12/2026, richiesta di Rosario).

NON cambia nessun voto: rifà, in memoria, il voto di ogni calciatore-partita già calcolato con la
formula `beta-v0.1` usando le statistiche salvate, secondo tre varianti cumulative, e confronta
distribuzioni e casi singoli. Serve a decidere se e come cambiare la formula guardando i numeri.

Varianti (ognuna aggiunge alla precedente):

- ``a`` — passaggi: la precisione dei passaggi non regala più +0,8/+0,9 a chi passa bene, ma si
  confronta con la mediana osservata per ruolo (media = 0) e conta solo con abbastanza passaggi.
- ``b`` — risultato: ±0,25 con 1 gol di scarto, ±0,5 con 2 o più, per chi gioca almeno 30 minuti;
  in più −0,25 a portiere e difensori se la squadra ha subito 3 o più gol.
- ``c`` — malus di gioco e tetto: dribbling subiti, duelli persi, rigore causato, e le statistiche
  positive sommate non superano +2,0.

Il voto mostrato resta arrotondato a mezzo punto come `beta-v0.1`; il fantavoto è voto + bonus e
malus già salvati (gol, assist, ammonizioni…), che non cambiano.

Solo logica pura (nessun accesso al database): il caricamento delle righe sta in
`simulation_service.py`.
"""

from __future__ import annotations

import statistics
import unicodedata
from dataclasses import dataclass, field
from typing import Any

from fantasy_ratings.formula import _dig, _numeric, _pass_accuracy, round_to_step

VARIANTS: tuple[str, ...] = ("v1", "a", "b", "c")
VARIANT_LABEL: dict[str, str] = {
    "v1": "Oggi (beta-v0.1)",
    "a": "A · passaggi rispetto alla media",
    "b": "B · A + risultato della squadra",
    "c": "C · B + malus di gioco e tetto",
}

BASE = 6.0
CLAMP_MIN = 3.0
CLAMP_MAX = 10.0
DISPLAY_STEP = 0.5

# --- Variante A: passaggi -------------------------------------------------------------
ACCURACY_COMPONENT_ID = "pass_accuracy"
ACCURACY_ROLES = ("D", "C")
ACCURACY_MIN_PASSES = 20
ACCURACY_COEFF = 2.0
ACCURACY_MAX_ABS = 0.5
#: Se i dati non bastano per calcolare la mediana, valore di ripiego.
ACCURACY_FALLBACK_PIVOT = 0.82

# --- Variante B: risultato ------------------------------------------------------------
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


@dataclass(frozen=True)
class SimRow:
    """Un calciatore-partita già valutato con la formula di oggi."""

    row_id: str
    athlete_name: str
    role: str | None
    minutes: int | None
    eligible: bool
    #: Voto mostrato di oggi (arrotondato a mezzo punto) e bonus/malus totale già salvati.
    display_v1: float | None
    bonus_total: float
    #: Contributi dei componenti di oggi: id → valore.
    components: dict[str, float]
    statistics: dict[str, Any]
    team_name: str = ""
    opponent_name: str = ""
    team_goals_for: int | None = None
    team_goals_against: int | None = None
    fixture_label: str = ""
    kickoff: str = ""
    provider_rating: float | None = None


@dataclass(frozen=True)
class SimResult:
    variant: str
    display: float | None
    fantasy: float | None
    #: Scomposizione leggibile (etichetta, valore): con la base dà il voto non arrotondato.
    parts: tuple[tuple[str, float], ...] = field(default_factory=tuple)


def _shown(result: SimResult) -> float:
    """Voto mostrato di una riga eleggibile (mai vuoto qui)."""
    assert result.display is not None
    return result.display


def _clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def _stat(stats: dict[str, Any], path: str) -> float:
    return _numeric(_dig(stats, path))


def _accuracy(row: SimRow) -> float | None:
    total = _stat(row.statistics, "passes.total")
    if total <= 0:
        return None
    return _pass_accuracy(row.statistics, "passes.accuracy", "passes.total")


def observed_pivots(rows: list[SimRow]) -> dict[str, float]:
    """Mediana osservata della precisione dei passaggi per ruolo (con almeno 20 passaggi)."""
    values: dict[str, list[float]] = {role: [] for role in ACCURACY_ROLES}
    for row in rows:
        if not row.eligible or row.role not in ACCURACY_ROLES:
            continue
        if _stat(row.statistics, "passes.total") < ACCURACY_MIN_PASSES:
            continue
        accuracy = _accuracy(row)
        if accuracy is not None:
            values[str(row.role)].append(accuracy)
    return {
        role: (statistics.median(items) if len(items) >= 10 else ACCURACY_FALLBACK_PIVOT)
        for role, items in values.items()
    }


def _round_display(raw: float) -> float:
    return round_to_step(_clamp(raw, CLAMP_MIN, CLAMP_MAX), DISPLAY_STEP)


def team_result_modifier(row: SimRow) -> float:
    """Modifica del risultato (variante B): 0 se manca il risultato o ha giocato poco."""
    if row.team_goals_for is None or row.team_goals_against is None:
        return 0.0
    if (row.minutes or 0) < RESULT_MIN_MINUTES:
        return 0.0
    diff = row.team_goals_for - row.team_goals_against
    if diff == 0:
        return 0.0
    magnitude = RESULT_ONE_GOAL if abs(diff) == 1 else RESULT_TWO_GOALS
    return magnitude if diff > 0 else -magnitude


def simulate(row: SimRow, variant: str, pivots: dict[str, float]) -> SimResult:
    """Voto e fantavoto di `row` con la variante richiesta."""
    if variant not in VARIANTS:
        raise ValueError(f"variante sconosciuta: {variant}")
    if not row.eligible or row.display_v1 is None or row.role is None:
        return SimResult(variant=variant, display=None, fantasy=None)
    if variant == "v1":
        return SimResult(
            variant=variant,
            display=row.display_v1,
            fantasy=round(row.display_v1 + row.bonus_total, 2),
            parts=tuple((key, value) for key, value in row.components.items()),
        )

    parts: list[tuple[str, float]] = []
    components = dict(row.components)

    # A: la precisione dei passaggi di oggi viene sostituita da quella rispetto alla mediana.
    if row.role in ACCURACY_ROLES and ACCURACY_COMPONENT_ID in components:
        components.pop(ACCURACY_COMPONENT_ID)
        accuracy = _accuracy(row)
        replacement = 0.0
        if accuracy is not None and _stat(row.statistics, "passes.total") >= ACCURACY_MIN_PASSES:
            pivot = pivots.get(row.role, ACCURACY_FALLBACK_PIVOT)
            replacement = _clamp(
                ACCURACY_COEFF * (accuracy - pivot), -ACCURACY_MAX_ABS, ACCURACY_MAX_ABS
            )
        components["pass_accuracy_vs_median"] = replacement

    # C: malus di gioco in più.
    if variant == "c":
        stats = row.statistics
        if row.role in DRIBBLED_PAST_ROLES:
            components["dribbled_past"] = _clamp(
                DRIBBLED_PAST_COEFF * _stat(stats, "dribbles.past"),
                -DRIBBLED_PAST_MAX,
                0.0,
            )
        if row.role in DUELS_LOST_ROLES:
            lost = max(0.0, _stat(stats, "duels.total") - _stat(stats, "duels.won"))
            components["duels_lost"] = _clamp(DUELS_LOST_COEFF * lost, -DUELS_LOST_MAX, 0.0)
        committed = _stat(stats, "penalty.committed") or _stat(stats, "penalty.commited")
        if committed > 0:
            components["penalty_committed"] = _clamp(
                PENALTY_COMMITTED_COEFF * committed, -PENALTY_COMMITTED_MAX, 0.0
            )
        # Tetto alle statistiche positive sommate.
        positive = sum(value for value in components.values() if value > 0)
        if positive > POSITIVE_STATS_CAP:
            scale = POSITIVE_STATS_CAP / positive
            for key, value in list(components.items()):
                if value > 0:
                    components[key] = value * scale

    parts.extend(components.items())

    # B: risultato della squadra (anche in C).
    if variant in ("b", "c"):
        result = team_result_modifier(row)
        if (
            row.role in CONCEDED_MANY_ROLES
            and row.team_goals_against is not None
            and row.team_goals_against >= CONCEDED_MANY_THRESHOLD
            and (row.minutes or 0) >= RESULT_MIN_MINUTES
        ):
            result += CONCEDED_MANY_PENALTY
        if result:
            parts.append(("team_result", result))

    raw = BASE + sum(value for _, value in parts)
    display = _round_display(raw)
    return SimResult(
        variant=variant,
        display=display,
        fantasy=round(display + row.bonus_total, 2),
        parts=tuple((key, round(value, 3)) for key, value in parts),
    )


# --- Riepiloghi ------------------------------------------------------------------------


def _share(values: list[float], predicate: Any) -> float:
    if not values:
        return 0.0
    return round(100.0 * sum(1 for value in values if predicate(value)) / len(values), 1)


def _summary(values: list[float]) -> dict[str, Any]:
    return {
        "n": len(values),
        "mean": round(statistics.fmean(values), 3) if values else None,
        "median": round(statistics.median(values), 2) if values else None,
        "ge7": _share(values, lambda v: v >= 7.0),
        "ge75": _share(values, lambda v: v >= 7.5),
        "ge8": _share(values, lambda v: v >= 8.0),
        "le55": _share(values, lambda v: v <= 5.5),
    }


def histogram(values: list[float]) -> dict[str, int]:
    out: dict[str, int] = {}
    step = DISPLAY_STEP
    value = CLAMP_MIN
    while value <= CLAMP_MAX + 1e-9:
        out[f"{value:.1f}"] = 0
        value += step
    for item in values:
        key = f"{round_to_step(item, step):.1f}"
        out[key] = out.get(key, 0) + 1
    return out


def normalize_name(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in folded if not unicodedata.combining(ch)).casefold().strip()


def build_report(
    rows: list[SimRow],
    *,
    query: str | None = None,
    min_matches: int = 3,
    top: int = 25,
) -> dict[str, Any]:
    """Confronto completo, serializzabile in JSON."""
    pivots = observed_pivots(rows)
    sims: dict[str, dict[str, SimResult]] = {}
    for row in rows:
        sims[row.row_id] = {variant: simulate(row, variant, pivots) for variant in VARIANTS}

    eligible = [row for row in rows if sims[row.row_id]["v1"].display is not None]

    def collect(variant: str, role: str | None = None, field_name: str = "display") -> list[float]:
        out: list[float] = []
        for row in eligible:
            if role is not None and row.role != role:
                continue
            value = getattr(sims[row.row_id][variant], field_name)
            if value is not None:
                out.append(float(value))
        return out

    by_variant: dict[str, Any] = {}
    for variant in VARIANTS:
        by_variant[variant] = {
            "label": VARIANT_LABEL[variant],
            "overall": _summary(collect(variant)),
            "fantasy_mean": _summary(collect(variant, field_name="fantasy"))["mean"],
            "histogram": histogram(collect(variant)),
            "by_role": {role: _summary(collect(variant, role)) for role in ("P", "D", "C", "A")},
        }

    # Vicinanza al voto del fornitore (solo dove c'è).
    provider: dict[str, Any] = {"n": 0, "mean": None, "mean_abs_diff": {}}
    paired = [(row, row.provider_rating) for row in eligible if row.provider_rating is not None]
    if paired:
        provider["n"] = len(paired)
        provider["mean"] = round(statistics.fmean(rating for _, rating in paired), 3)
        for variant in VARIANTS:
            diffs = [abs(_shown(sims[row.row_id][variant]) - rating) for row, rating in paired]
            provider["mean_abs_diff"][variant] = round(statistics.fmean(diffs), 3)

    # Per calciatore (media sulle partite).
    grouped: dict[tuple[str, str], list[SimRow]] = {}
    for row in eligible:
        grouped.setdefault((row.athlete_name, row.role or ""), []).append(row)
    athletes: list[dict[str, Any]] = []
    for (name, role), items in grouped.items():
        if len(items) < min_matches:
            continue
        athletes.append(
            {
                "name": name,
                "role": role,
                "team": items[-1].team_name,
                "matches": len(items),
                **{
                    variant: round(
                        statistics.fmean(_shown(sims[r.row_id][variant]) for r in items), 2
                    )
                    for variant in VARIANTS
                },
            }
        )
    athletes.sort(key=lambda item: (-item["v1"], item["name"]))

    # Variazioni più grandi per singola partita (v1 → c).
    changes: list[dict[str, Any]] = []
    for row in eligible:
        before = _shown(sims[row.row_id]["v1"])
        after = _shown(sims[row.row_id]["c"])
        changes.append({**_match_view(row, sims[row.row_id]), "delta": round(after - before, 2)})
    drops = sorted(changes, key=lambda item: item["delta"])[:top]
    rises = sorted(changes, key=lambda item: -item["delta"])[:top]

    matches: list[dict[str, Any]] = []
    if query and query.strip():
        needle = normalize_name(query)
        for row in rows:
            if needle in normalize_name(row.athlete_name):
                matches.append(_match_view(row, sims[row.row_id]))
        matches.sort(key=lambda item: (item["athlete"], item["kickoff"]))

    return {
        "rows": len(rows),
        "eligible": len(eligible),
        "pivots": {role: round(value, 3) for role, value in pivots.items()},
        "variants": by_variant,
        "provider": provider,
        "athletes": athletes,
        "biggestDrops": drops,
        "biggestRises": rises,
        "query": query or "",
        "matches": matches,
        "parameters": {
            "accuracyMinPasses": ACCURACY_MIN_PASSES,
            "accuracyCoeff": ACCURACY_COEFF,
            "accuracyMaxAbs": ACCURACY_MAX_ABS,
            "resultOneGoal": RESULT_ONE_GOAL,
            "resultTwoGoals": RESULT_TWO_GOALS,
            "resultMinMinutes": RESULT_MIN_MINUTES,
            "concededManyPenalty": CONCEDED_MANY_PENALTY,
            "dribbledPastCoeff": DRIBBLED_PAST_COEFF,
            "duelsLostCoeff": DUELS_LOST_COEFF,
            "penaltyCommittedCoeff": PENALTY_COMMITTED_COEFF,
            "positiveStatsCap": POSITIVE_STATS_CAP,
        },
    }


def _match_view(row: SimRow, sims: dict[str, SimResult]) -> dict[str, Any]:
    stats = row.statistics
    accuracy = _accuracy(row)
    return {
        "athlete": row.athlete_name,
        "role": row.role,
        "team": row.team_name,
        "opponent": row.opponent_name,
        "fixture": row.fixture_label,
        "kickoff": row.kickoff,
        "minutes": row.minutes,
        "score": (
            f"{row.team_goals_for}-{row.team_goals_against}"
            if row.team_goals_for is not None and row.team_goals_against is not None
            else None
        ),
        "providerRating": row.provider_rating,
        "stats": {
            "passes": _stat(stats, "passes.total"),
            "keyPasses": _stat(stats, "passes.key"),
            "accuracy": round(accuracy, 3) if accuracy is not None else None,
            "dribblesSuccess": _stat(stats, "dribbles.success"),
            "dribbledPast": _stat(stats, "dribbles.past"),
            "tackles": _stat(stats, "tackles.total"),
            "duelsWon": _stat(stats, "duels.won"),
            "duelsTotal": _stat(stats, "duels.total"),
            "shotsOn": _stat(stats, "shots.on"),
            "foulsCommitted": _stat(stats, "fouls.committed"),
            "yellow": _stat(stats, "cards.yellow"),
            "red": _stat(stats, "cards.red"),
            "goals": _stat(stats, "goals.total"),
            "assists": _stat(stats, "goals.assists"),
        },
        "bonusTotal": row.bonus_total,
        "variants": {
            variant: {
                "display": sims[variant].display,
                "fantasy": sims[variant].fantasy,
                "parts": [[key, value] for key, value in sims[variant].parts],
            }
            for variant in VARIANTS
        },
    }
