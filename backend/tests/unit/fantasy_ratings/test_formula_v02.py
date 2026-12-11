"""Formula `beta-v0.2` (variante C, 1.6): test «d'oro» contro la simulazione e registro formule."""

from __future__ import annotations

from typing import Any

import pytest

import database.models  # noqa: F401 — registra tutti i modelli ORM
from database.enums import FantasyRoundHomologationStatus
from fantasy_ratings import simulation as sim
from fantasy_ratings.config import (
    BETA_V0_2,
    DEFAULT_FORMULA_VERSION,
    UnknownFormulaError,
    default_formula_config,
    formula_config_for_version,
    known_formula_versions,
    list_formulas,
)
from fantasy_ratings.formula import compute_rating, reconstruct_raw_from_stored
from fantasy_ratings.input import PlayerMatchInput, RelevantEvents
from fantasy_ratings.round_formula import formula_version_for_round
from fantasy_turns.models import FantasyRound

#: Il perno fisso di `beta-v0.2`: lo stesso che si passa alla simulazione.
PIVOTS = {"D": 0.82, "C": 0.82}


@pytest.fixture(scope="module")
def v1():
    return default_formula_config()


@pytest.fixture(scope="module")
def v2():
    return formula_config_for_version("beta-v0.2")


def _player(position: str, statistics: dict[str, Any], *, minutes: int = 90, **kwargs: Any):
    return PlayerMatchInput(
        fixture_id=1,
        player_id=100,
        player_name="Test",
        team_id=None,
        position=position,
        minutes=minutes,
        substitute=kwargs.pop("substitute", False),
        provider_rating=None,
        statistics=statistics,
        relevant_events=kwargs.pop("relevant_events", RelevantEvents()),
        **kwargs,
    )


def _golden(
    v1,
    v2,
    player: PlayerMatchInput,
    goals_for: int | None,
    goals_against: int | None,
):
    """Stessi input → stessi voti di `simulate(row, "c", perni)`."""
    today = compute_rating(player, v1)
    row = sim.SimRow(
        row_id="r",
        athlete_name="Test",
        role=today.role,
        minutes=player.minutes,
        eligible=today.eligible,
        display_v1=today.display,
        bonus_total=0.0,
        components={item.id: item.contribution for item in today.components},
        statistics=player.statistics,
        team_goals_for=goals_for,
        team_goals_against=goals_against,
    )
    simulated = sim.simulate(row, "c", PIVOTS)
    engine = compute_rating(player, v2, team_goals_for=goals_for, team_goals_against=goals_against)
    assert engine.formula_version == "beta-v0.2"
    assert engine.display == simulated.display
    if simulated.display is not None:
        # Stesse parti del voto, nello stesso ordine (la simulazione le arrotonda a 3 decimali).
        assert [(item.id, round(item.contribution, 3)) for item in engine.components] == list(
            simulated.parts
        )
        assert engine.raw == pytest.approx(
            max(3.0, min(10.0, 6.0 + sum(value for _, value in simulated.parts))), abs=2e-3
        )
    # Il voto resta ricostruibile da formula e componenti salvati.
    formula = v2.as_dict()
    components = [item.as_dict() for item in engine.components]
    assert reconstruct_raw_from_stored(formula, components) == pytest.approx(engine.raw)
    return engine, simulated


MIDFIELDER = {
    "passes": {"total": 60, "key": 2, "accuracy": 54},
    "dribbles": {"success": 2, "past": 3},
    "duels": {"total": 14, "won": 6},
    "tackles": {"total": 2, "interceptions": 1, "blocks": 0},
    "shots": {"on": 1, "total": 2},
    "fouls": {"committed": 1},
}


@pytest.mark.parametrize(
    ("position", "statistics", "minutes", "goals_for", "goals_against"),
    [
        pytest.param(
            "G", {"goals": {"saves": 4}, "passes": {"total": 25}}, 90, 0, 1, id="portiere"
        ),
        pytest.param("D", MIDFIELDER, 90, 1, 1, id="difensore-pareggio"),
        pytest.param("M", MIDFIELDER, 90, 3, 0, id="centrocampista-vince-di-3"),
        pytest.param("F", {"shots": {"on": 3, "total": 5}}, 90, 0, 1, id="attaccante-perde-di-1"),
        pytest.param(
            "D",
            {"passes": {"total": 15, "accuracy": 15}, "tackles": {"total": 3}},
            90,
            2,
            0,
            id="meno-di-20-passaggi",
        ),
        pytest.param("M", MIDFIELDER, 25, 0, 2, id="meno-di-30-minuti"),
        pytest.param("D", {"tackles": {"total": 4}}, 90, 0, 3, id="difensore-3-gol-subiti"),
        pytest.param("G", {"goals": {"saves": 2}}, 90, 0, 4, id="portiere-4-gol-subiti"),
        pytest.param(
            "M", {"penalty": {"commited": 1}}, 90, 1, 1, id="rigore-causato-errore-fornitore"
        ),
        pytest.param("D", {"penalty": {"committed": 2}}, 90, 0, 0, id="rigori-causati-tetto"),
        pytest.param(
            "F",
            {
                "shots": {"on": 6, "total": 10},
                "passes": {"key": 6},
                "dribbles": {"success": 6},
                "duels": {"total": 10, "won": 9},
            },
            90,
            2,
            0,
            id="tetto-positivi-2",
        ),
        pytest.param("M", MIDFIELDER, 90, None, None, id="risultato-ignoto"),
        pytest.param("M", MIDFIELDER, 10, 0, 1, id="senza-voto-sotto-soglia"),
    ],
)
def test_engine_gives_the_same_votes_as_the_simulation(
    v1, v2, position, statistics, minutes, goals_for, goals_against
) -> None:
    _golden(v1, v2, _player(position, statistics, minutes=minutes), goals_for, goals_against)


def test_golden_cases_really_exercise_each_rule(v1, v2) -> None:
    """I casi sopra cambiano davvero il voto: la regola c'è, non è un confronto 0 = 0."""
    engine, _ = _golden(v1, v2, _player("M", MIDFIELDER), 0, 2)
    ids = {item.id for item in engine.components}
    assert {"pass_accuracy_vs_median", "dribbled_past", "duels_lost", "team_result"} <= ids
    assert "pass_accuracy" not in ids
    assert next(i for i in engine.components if i.id == "team_result").contribution == -0.5
    # 54/60 = 90% contro il perno fisso 0,82: +0,16 invece del +0,81 di oggi.
    accuracy = next(i for i in engine.components if i.id == "pass_accuracy_vs_median")
    assert accuracy.contribution == pytest.approx(0.16)
    assert engine.display < compute_rating(_player("M", MIDFIELDER), v1).display

    few, _ = _golden(v1, v2, _player("D", {"passes": {"total": 19, "accuracy": 19}}), 1, 1)
    assert next(i for i in few.components if i.id == "pass_accuracy_vs_median").contribution == 0.0

    short, _ = _golden(v1, v2, _player("M", MIDFIELDER, minutes=25), 0, 3)
    assert "team_result" not in {item.id for item in short.components}

    conceded, _ = _golden(v1, v2, _player("D", {"tackles": {"total": 1}}), 0, 3)
    # −0,25 per i 3 gol subiti, −0,5 perché la squadra perde di 3.
    assert next(i for i in conceded.components if i.id == "team_result").contribution == -0.75

    penalty, _ = _golden(v1, v2, _player("M", {"penalty": {"commited": 1}}), 1, 1)
    assert next(i for i in penalty.components if i.id == "penalty_committed").contribution == -0.5

    capped, _ = _golden(
        v1,
        v2,
        _player(
            "F",
            {
                "shots": {"on": 6, "total": 10},
                "passes": {"key": 6},
                "dribbles": {"success": 6},
                "duels": {"total": 10, "won": 9},
            },
        ),
        1,
        1,
    )
    positives = sum(i.contribution for i in capped.components if i.contribution > 0)
    assert positives == pytest.approx(sim.POSITIVE_STATS_CAP)


def test_pivot_is_a_fixed_configuration_value_not_computed_from_data(v2) -> None:
    assert v2.stricter_rules is not None
    assert v2.stricter_rules.pass_accuracy_pivots == {"D": 0.82, "C": 0.82}
    assert BETA_V0_2["stricter_rules"]["pass_accuracy_pivots"] == {"D": 0.82, "C": 0.82}
    # Cambiare il perno in configurazione cambia il voto: non c'è nessuna mediana dai dati.
    raw = {
        **BETA_V0_2,
        "stricter_rules": {"variant": "c", "pass_accuracy_pivots": {"D": 0.9, "C": 0.9}},
    }
    from fantasy_ratings.config import load_formula_config

    stricter = load_formula_config(raw)
    player = _player("M", MIDFIELDER)
    base = compute_rating(player, v2, team_goals_for=1, team_goals_against=1)
    harsher = compute_rating(player, stricter, team_goals_for=1, team_goals_against=1)
    assert harsher.raw < base.raw


def test_default_stays_the_current_formula_and_its_snapshot_is_unchanged(v1, v2) -> None:
    assert default_formula_config().version == DEFAULT_FORMULA_VERSION == "beta-v0.1"
    assert v1.stricter_rules is None
    assert "stricter_rules" not in v1.as_dict()
    assert v2.as_dict()["stricter_rules"]["variant"] == "c"
    # Con beta-v0.1 il risultato della squadra non conta: gli stessi voti di sempre.
    player = _player("M", MIDFIELDER)
    assert compute_rating(player, v1) == compute_rating(
        player, v1, team_goals_for=0, team_goals_against=5
    )


def test_registry_lists_both_formulas_and_only_the_current_one_is_default() -> None:
    formulas = list_formulas()
    assert [item["version"] for item in formulas] == ["beta-v0.1", "beta-v0.2"]
    assert [item["isDefault"] for item in formulas] == [True, False]
    assert formulas[0]["label"] == "Formula attuale"
    assert formulas[0]["introducedOn"] == "2026-11-12"
    assert formulas[1]["label"] == "Nuova formula (variante C)"
    assert formulas[1]["introducedOn"] == "2026-12-01"
    assert all(item["description"] for item in formulas)
    assert set(formulas[0]) == {"version", "label", "description", "introducedOn", "isDefault"}
    assert known_formula_versions() == ("beta-v0.1", "beta-v0.2")


def test_unknown_formula_is_refused() -> None:
    with pytest.raises(UnknownFormulaError):
        formula_config_for_version("beta-v9.9")


def _round(status: FantasyRoundHomologationStatus, version: str | None) -> FantasyRound:
    return FantasyRound(homologation_status=status, homologation_formula_version=version)


def test_formula_version_for_round_follows_the_homologation() -> None:
    # Per un turno provvisorio si legge la variante della lega:
    # qui nessuna variante nota → predefinita.
    session: Any = type("S", (), {"scalar": lambda self, *a, **k: None})()
    homologated_v2 = _round(FantasyRoundHomologationStatus.HOMOLOGATED, "beta-v0.2")
    assert formula_version_for_round(session, homologated_v2) == "beta-v0.2"
    homologated_v1 = _round(FantasyRoundHomologationStatus.HOMOLOGATED, "beta-v0.1")
    assert formula_version_for_round(session, homologated_v1) == "beta-v0.1"
    # Provvisorio: la formula predefinita, anche se il campo ha un valore vecchio.
    provisional = _round(FantasyRoundHomologationStatus.PROVISIONAL, None)
    assert formula_version_for_round(session, provisional) == "beta-v0.1"
    # Omologato prima che il campo esistesse: la predefinita.
    legacy = _round(FantasyRoundHomologationStatus.HOMOLOGATED, None)
    assert formula_version_for_round(session, legacy) == "beta-v0.1"
