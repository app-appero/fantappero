"""Componenti del voto per la formula `beta-v0.2` (la «variante C» della simulazione).

`formula.compute_rating` valuta i componenti di oggi (pesi per ruolo, uguali a `beta-v0.1`) e, se la
configurazione ha `stricter_rules`, li passa qui: le regole sono quelle di `variant_rules.py`, le
stesse funzioni che usa la simulazione, così motore e simulazione non possono divergere. Il perno
della precisione dei passaggi viene dalla configurazione (fisso, non calcolato dai dati).

Ogni contributo resta spiegabile: oltre ai componenti di oggi (con il valore ridotto dal tetto, se
scatta) compaiono `pass_accuracy_vs_median`, `dribbled_past`, `duels_lost`, `penalty_committed` e
`team_result`, e il voto resta ricostruibile come `clamp(base + Σ contributi)`.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

from fantasy_ratings import variant_rules as rules
from fantasy_ratings.config import FormulaConfig, RoleCode
from fantasy_ratings.formula import ComponentContribution
from fantasy_ratings.input import PlayerMatchInput


def apply_stricter_rules(
    components: tuple[ComponentContribution, ...],
    *,
    role: RoleCode,
    player: PlayerMatchInput,
    config: FormulaConfig,
    team_goals_for: int | None,
    team_goals_against: int | None,
) -> tuple[ComponentContribution, ...]:
    """I componenti di `beta-v0.2` a partire da quelli di oggi (stesso ordine della simulazione)."""
    stricter = config.stricter_rules
    if stricter is None:
        return components
    stats = player.statistics
    parts = rules.variant_parts(
        stricter.variant,
        role=role,
        components={item.id: item.contribution for item in components},
        stats=stats,
        minutes=player.minutes,
        goals_for=team_goals_for,
        goals_against=team_goals_against,
        pivots=stricter.pass_accuracy_pivots,
    )
    today = {item.id: item for item in components}
    return tuple(
        _contribution(
            key,
            value,
            today.get(key),
            stats=stats,
            role=role,
            pivots=stricter.pass_accuracy_pivots,
        )
        for key, value in parts
    )


def _contribution(
    key: str,
    value: float,
    existing: ComponentContribution | None,
    *,
    stats: dict[str, Any],
    role: RoleCode,
    pivots: dict[str, float],
) -> ComponentContribution:
    if existing is not None:
        # Componente di oggi: stesso significato, il valore può essere ridotto dal tetto.
        return replace(existing, contribution=value)
    if key == rules.ACCURACY_REPLACEMENT_ID:
        accuracy = rules.pass_accuracy_ratio(stats)
        pivot = pivots.get(role, rules.ACCURACY_FALLBACK_PIVOT)
        has_volume = rules.stat(stats, "passes.total") >= rules.ACCURACY_MIN_PASSES
        raw_value = (accuracy - pivot) if accuracy is not None and has_volume else 0.0
        return _new(
            key,
            "passes.accuracy",
            raw_value,
            rules.ACCURACY_COEFF,
            rules.ACCURACY_MAX_ABS,
            value,
        )
    if key == "dribbled_past":
        return _new(
            key,
            "dribbles.past",
            rules.stat(stats, "dribbles.past"),
            rules.DRIBBLED_PAST_COEFF,
            rules.DRIBBLED_PAST_MAX,
            value,
        )
    if key == "duels_lost":
        return _new(
            key,
            "duels.total-duels.won",
            rules.duels_lost(stats),
            rules.DUELS_LOST_COEFF,
            rules.DUELS_LOST_MAX,
            value,
        )
    if key == "penalty_committed":
        return _new(
            key,
            "penalty.committed",
            rules.penalty_committed(stats),
            rules.PENALTY_COMMITTED_COEFF,
            rules.PENALTY_COMMITTED_MAX,
            value,
        )
    if key == rules.RESULT_COMPONENT_ID:
        # Valore già deciso dalle regole del risultato (±0,25 / ±0,5, −0,25 a P/D con 3+ gol).
        return ComponentContribution(
            id=key,
            path="team.result",
            raw_value=value,
            coeff=1.0,
            uncapped=value,
            contribution=value,
            max_abs=rules.RESULT_TWO_GOALS + abs(rules.CONCEDED_MANY_PENALTY),
        )
    raise ValueError(f"componente sconosciuto nelle regole più severe: {key}")


def _new(
    key: str,
    path: str,
    raw_value: float,
    coeff: float,
    max_abs: float,
    value: float,
) -> ComponentContribution:
    return ComponentContribution(
        id=key,
        path=path,
        raw_value=raw_value,
        coeff=coeff,
        uncapped=coeff * raw_value,
        contribution=value,
        max_abs=max_abs,
    )
