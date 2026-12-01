"""Configurazione versionata della formula Rating (EP07-01 / spike EP00-05)."""

from __future__ import annotations

import copy
from dataclasses import dataclass, replace
from typing import Any, Literal

from fantasy_ratings.eligibility import (
    STANDARD_MINUTES_THRESHOLD,
    coerce_minutes_threshold,
)

Transform = Literal["raw", "rate", "accuracy"]
RoleCode = Literal["P", "D", "C", "A"]

DEFAULT_FORMULA_VERSION = "beta-v0.1"
DEFAULT_FORMULA_CARD = "EP07-01"

# Coefficienti e soglie dello spike EP00-05 (config/beta-v0.1.yaml).
# Gol/assist restano fuori dal voto statistico (bonus FR-SCO-02 / EP07-03).
BETA_V0_1: dict[str, Any] = {
    "version": DEFAULT_FORMULA_VERSION,
    "card": DEFAULT_FORMULA_CARD,
    "base": 6.0,
    "clamp_min": 3.0,
    "clamp_max": 10.0,
    "display_step": 0.5,
    "minutes_threshold": STANDARD_MINUTES_THRESHOLD,
    "goalkeeper_starter_always_eligible": True,
    "relevant_event_flags": [
        "goal",
        "assist",
        "penalty_missed",
        "own_goal",
        "red_card",
    ],
    "excluded_stat_paths": ["goals.total", "goals.assists"],
    "position_map": {"G": "P", "D": "D", "M": "C", "F": "A"},
    "roles": {
        "P": {
            "components": [
                {
                    "id": "saves",
                    "path": "goals.saves",
                    "coeff": 0.18,
                    "max_abs": 1.8,
                    "transform": "raw",
                },
                {
                    "id": "pass_volume",
                    "path": "passes.total",
                    "coeff": 0.008,
                    "max_abs": 0.6,
                    "transform": "raw",
                },
                {
                    "id": "fouls_committed",
                    "path": "fouls.committed",
                    "coeff": -0.12,
                    "max_abs": 0.6,
                    "transform": "raw",
                },
            ]
        },
        "D": {
            "components": [
                {
                    "id": "tackles",
                    "path": "tackles.total",
                    "coeff": 0.12,
                    "max_abs": 1.2,
                    "transform": "raw",
                },
                {
                    "id": "interceptions",
                    "path": "tackles.interceptions",
                    "coeff": 0.10,
                    "max_abs": 1.0,
                    "transform": "raw",
                },
                {
                    "id": "blocks",
                    "path": "tackles.blocks",
                    "coeff": 0.10,
                    "max_abs": 0.8,
                    "transform": "raw",
                },
                {
                    "id": "duels_won",
                    "path": "duels.won",
                    "coeff": 0.06,
                    "max_abs": 1.0,
                    "transform": "raw",
                },
                {
                    "id": "pass_accuracy",
                    "path": "passes.accuracy",
                    "denom_path": "passes.total",
                    "coeff": 0.8,
                    "max_abs": 0.8,
                    "transform": "accuracy",
                },
                {
                    "id": "fouls_committed",
                    "path": "fouls.committed",
                    "coeff": -0.10,
                    "max_abs": 0.8,
                    "transform": "raw",
                },
            ]
        },
        "C": {
            "components": [
                {
                    "id": "key_passes",
                    "path": "passes.key",
                    "coeff": 0.18,
                    "max_abs": 1.2,
                    "transform": "raw",
                },
                {
                    "id": "pass_accuracy",
                    "path": "passes.accuracy",
                    "denom_path": "passes.total",
                    "coeff": 0.9,
                    "max_abs": 0.9,
                    "transform": "accuracy",
                },
                {
                    "id": "tackles",
                    "path": "tackles.total",
                    "coeff": 0.08,
                    "max_abs": 0.8,
                    "transform": "raw",
                },
                {
                    "id": "dribbles_success",
                    "path": "dribbles.success",
                    "coeff": 0.12,
                    "max_abs": 1.0,
                    "transform": "raw",
                },
                {
                    "id": "shots_on",
                    "path": "shots.on",
                    "coeff": 0.15,
                    "max_abs": 0.9,
                    "transform": "raw",
                },
                {
                    "id": "fouls_committed",
                    "path": "fouls.committed",
                    "coeff": -0.10,
                    "max_abs": 0.8,
                    "transform": "raw",
                },
            ]
        },
        "A": {
            "components": [
                {
                    "id": "shots_on",
                    "path": "shots.on",
                    "coeff": 0.25,
                    "max_abs": 1.5,
                    "transform": "raw",
                },
                {
                    "id": "shots_total",
                    "path": "shots.total",
                    "coeff": 0.08,
                    "max_abs": 0.8,
                    "transform": "raw",
                },
                {
                    "id": "key_passes",
                    "path": "passes.key",
                    "coeff": 0.15,
                    "max_abs": 1.0,
                    "transform": "raw",
                },
                {
                    "id": "dribbles_success",
                    "path": "dribbles.success",
                    "coeff": 0.14,
                    "max_abs": 1.2,
                    "transform": "raw",
                },
                {
                    "id": "duels_won",
                    "path": "duels.won",
                    "coeff": 0.05,
                    "max_abs": 0.8,
                    "transform": "raw",
                },
                {
                    "id": "fouls_committed",
                    "path": "fouls.committed",
                    "coeff": -0.10,
                    "max_abs": 0.8,
                    "transform": "raw",
                },
            ]
        },
    },
}


#: Seconda formula (1/12/2026, richiesta di Rosario): la «variante C» della simulazione
#: (`simulation.py`) portata nel motore dei voti. Stessi pesi per ruolo di `beta-v0.1`, più le
#: regole di `variant_rules.py` (precisione dei passaggi rispetto a un perno, risultato della
#: squadra, malus di gioco, tetto +2,0). NON è la formula predefinita: si applica solo con
#: «Ricalcola turno». Il perno della precisione dei passaggi è FISSO (0,82 per difensori e
#: centrocampisti), non calcolato dai dati: è un parametro di configurazione da ritarare con le
#: mediane vere.
BETA_V0_2_VERSION = "beta-v0.2"
BETA_V0_2: dict[str, Any] = {
    **copy.deepcopy(BETA_V0_1),
    "version": BETA_V0_2_VERSION,
    "card": "1.6",
    "stricter_rules": {
        "variant": "c",
        "pass_accuracy_pivots": {"D": 0.82, "C": 0.82},
    },
}

#: Le configurazioni note, per versione. Una versione che non è qui non si può calcolare.
FORMULA_CONFIGS: dict[str, dict[str, Any]] = {
    DEFAULT_FORMULA_VERSION: BETA_V0_1,
    BETA_V0_2_VERSION: BETA_V0_2,
}


@dataclass(frozen=True)
class FormulaInfo:
    """Una formula per le persone (elenco del pannello operatore, futura scelta della lega)."""

    version: str
    label: str
    description: str
    #: Data di creazione `AAAA-MM-GG`.
    introduced_on: str


#: Il registro delle formule: nessuna formula si cancella, ogni lega potrà sceglierne una.
FORMULA_REGISTRY: tuple[FormulaInfo, ...] = (
    FormulaInfo(
        version=DEFAULT_FORMULA_VERSION,
        label="Formula attuale",
        description=(
            "Il voto parte da 6 e sale o scende con le statistiche della partita, "
            "arrotondato al mezzo punto."
        ),
        introduced_on="2026-11-12",
    ),
    FormulaInfo(
        version=BETA_V0_2_VERSION,
        label="Nuova formula (variante C)",
        description=(
            "Più severa: i passaggi contano solo se sopra la media, pesa il risultato della "
            "squadra e dribbling subiti, duelli persi e rigori causati tolgono punti."
        ),
        introduced_on="2026-12-01",
    ),
)


class UnknownFormulaError(ValueError):
    """La versione chiesta non è nel registro."""

    def __init__(self, version: str) -> None:
        super().__init__(f"Formula sconosciuta: {version}")
        self.version = version


def known_formula_versions() -> tuple[str, ...]:
    return tuple(info.version for info in FORMULA_REGISTRY)


def formula_config_for_version(version: str) -> FormulaConfig:
    """La configurazione di una versione del registro (`UnknownFormulaError` se non c'è)."""
    raw = FORMULA_CONFIGS.get(version)
    if raw is None:
        raise UnknownFormulaError(version)
    return load_formula_config(raw)


def list_formulas() -> list[dict[str, Any]]:
    """Le formule del registro, nell'ordine di creazione, come le legge il pannello operatore."""
    return [
        {
            "version": info.version,
            "label": info.label,
            "description": info.description,
            "introducedOn": info.introduced_on,
            "isDefault": info.version == DEFAULT_FORMULA_VERSION,
        }
        for info in FORMULA_REGISTRY
    ]


@dataclass(frozen=True)
class ComponentSpec:
    id: str
    path: str
    coeff: float
    max_abs: float
    transform: Transform = "raw"
    denom_path: str | None = None

    def as_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": self.id,
            "path": self.path,
            "coeff": self.coeff,
            "max_abs": self.max_abs,
            "transform": self.transform,
        }
        if self.denom_path is not None:
            payload["denom_path"] = self.denom_path
        return payload


@dataclass(frozen=True)
class StricterRules:
    """Parametri di configurazione delle regole più severe (`variant_rules.py`, variante C).

    Gli altri coefficienti stanno in `variant_rules.py`, uguali a quelli della simulazione: qui c'è
    solo ciò che l'operatore potrà ritarare, cioè il perno della precisione dei passaggi per ruolo.
    """

    variant: str
    pass_accuracy_pivots: dict[str, float]

    def as_dict(self) -> dict[str, Any]:
        return {
            "variant": self.variant,
            "pass_accuracy_pivots": dict(self.pass_accuracy_pivots),
        }


@dataclass(frozen=True)
class FormulaConfig:
    version: str
    card: str
    base: float
    clamp_min: float
    clamp_max: float
    display_step: float
    minutes_threshold: int
    goalkeeper_starter_always_eligible: bool
    relevant_event_flags: tuple[str, ...]
    excluded_stat_paths: tuple[str, ...]
    position_map: dict[str, RoleCode]
    roles: dict[RoleCode, tuple[ComponentSpec, ...]]
    #: Solo per `beta-v0.2`: assente (`None`) nella formula di oggi, il cui snapshot non cambia.
    stricter_rules: StricterRules | None = None

    def components_for(self, role: RoleCode) -> tuple[ComponentSpec, ...]:
        return self.roles[role]

    def with_minutes_threshold(self, minutes_threshold: int) -> FormulaConfig:
        return replace(self, minutes_threshold=coerce_minutes_threshold(minutes_threshold))

    def as_dict(self) -> dict[str, Any]:
        payload = {
            "version": self.version,
            "card": self.card,
            "base": self.base,
            "clamp_min": self.clamp_min,
            "clamp_max": self.clamp_max,
            "display_step": self.display_step,
            "minutes_threshold": self.minutes_threshold,
            "goalkeeper_starter_always_eligible": self.goalkeeper_starter_always_eligible,
            "relevant_event_flags": list(self.relevant_event_flags),
            "excluded_stat_paths": list(self.excluded_stat_paths),
            "position_map": dict(self.position_map),
            "roles": {
                role: {"components": [spec.as_dict() for spec in specs]}
                for role, specs in self.roles.items()
            },
        }
        if self.stricter_rules is not None:
            payload["stricter_rules"] = self.stricter_rules.as_dict()
        return payload


def default_formula_config() -> FormulaConfig:
    return load_formula_config(BETA_V0_1)


def load_formula_config(raw: dict[str, Any] | None = None) -> FormulaConfig:
    payload = raw if raw is not None else BETA_V0_1
    return _from_dict(payload, source="formula_config")


def _from_dict(raw: dict[str, Any], *, source: str) -> FormulaConfig:
    required = (
        "version",
        "base",
        "clamp_min",
        "clamp_max",
        "display_step",
        "minutes_threshold",
        "roles",
        "position_map",
    )
    missing = [key for key in required if key not in raw]
    if missing:
        raise ValueError(f"config {source} missing keys: {missing}")

    roles: dict[RoleCode, tuple[ComponentSpec, ...]] = {}
    for role, payload in raw["roles"].items():
        if role not in ("P", "D", "C", "A"):
            raise ValueError(f"unknown role {role!r} in {source}")
        comps = payload.get("components") if isinstance(payload, dict) else payload
        if not isinstance(comps, list):
            raise ValueError(f"roles.{role}.components must be a list in {source}")
        roles[role] = tuple(_component(item, role=role, source=source) for item in comps)

    for role in ("P", "D", "C", "A"):
        if role not in roles:
            raise ValueError(f"config {source} missing role formula for {role}")

    position_map = {str(key): value for key, value in raw["position_map"].items()}
    for key, value in position_map.items():
        if value not in ("P", "D", "C", "A"):
            raise ValueError(f"invalid position map {key}->{value} in {source}")

    return FormulaConfig(
        version=str(raw["version"]),
        card=str(raw.get("card", DEFAULT_FORMULA_CARD)),
        base=float(raw["base"]),
        clamp_min=float(raw["clamp_min"]),
        clamp_max=float(raw["clamp_max"]),
        display_step=float(raw["display_step"]),
        minutes_threshold=coerce_minutes_threshold(int(raw["minutes_threshold"])),
        goalkeeper_starter_always_eligible=bool(
            raw.get("goalkeeper_starter_always_eligible", True)
        ),
        relevant_event_flags=tuple(raw.get("relevant_event_flags") or ()),
        excluded_stat_paths=tuple(raw.get("excluded_stat_paths") or ()),
        position_map=position_map,  # type: ignore[arg-type]
        roles=roles,
        stricter_rules=_stricter_rules(raw.get("stricter_rules"), source=source),
    )


def _stricter_rules(raw: Any, *, source: str) -> StricterRules | None:
    if raw is None:
        return None
    if not isinstance(raw, dict) or raw.get("variant") != "c":
        raise ValueError(f"stricter_rules.variant must be 'c' in {source}")
    pivots_raw = raw.get("pass_accuracy_pivots")
    if not isinstance(pivots_raw, dict):
        raise ValueError(f"stricter_rules.pass_accuracy_pivots must be a mapping in {source}")
    pivots: dict[str, float] = {}
    for role in ("D", "C"):
        if role not in pivots_raw:
            raise ValueError(f"stricter_rules.pass_accuracy_pivots missing role {role} in {source}")
        value = float(pivots_raw[role])
        if not 0.0 < value < 1.0:
            raise ValueError(f"pass accuracy pivot for {role} must be between 0 and 1 in {source}")
        pivots[role] = value
    return StricterRules(variant="c", pass_accuracy_pivots=pivots)


def _component(raw: dict[str, Any], *, role: str, source: str) -> ComponentSpec:
    for key in ("id", "path", "coeff", "max_abs"):
        if key not in raw:
            raise ValueError(f"component missing {key} in roles.{role} ({source})")
    transform = str(raw.get("transform", "raw"))
    if transform not in ("raw", "rate", "accuracy"):
        raise ValueError(f"invalid transform {transform!r} in roles.{role}.{raw['id']}")
    return ComponentSpec(
        id=str(raw["id"]),
        path=str(raw["path"]),
        coeff=float(raw["coeff"]),
        max_abs=float(raw["max_abs"]),
        transform=transform,  # type: ignore[arg-type]
        denom_path=str(raw["denom_path"]) if raw.get("denom_path") else None,
    )
