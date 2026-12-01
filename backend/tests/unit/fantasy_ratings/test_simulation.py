"""Simulazione di una formula del voto più severa (1/12/2026): logica pura, nessun database."""

from __future__ import annotations

import pytest

from fantasy_ratings import simulation as sim


def _row(
    *,
    role: str = "C",
    components: dict[str, float] | None = None,
    stats: dict | None = None,
    display: float = 7.5,
    bonus: float = 0.0,
    minutes: int = 90,
    gf: int | None = 0,
    ga: int | None = 1,
    name: str = "Isco",
    row_id: str = "r1",
    eligible: bool = True,
) -> sim.SimRow:
    return sim.SimRow(
        row_id=row_id,
        athlete_name=name,
        role=role,
        minutes=minutes,
        eligible=eligible,
        display_v1=display if eligible else None,
        bonus_total=bonus,
        components=components
        if components is not None
        else {"key_passes": 0.36, "pass_accuracy": 0.8, "tackles": 0.16, "dribbles_success": 0.24},
        statistics=stats
        if stats is not None
        else {
            "passes": {"total": 60, "key": 2, "accuracy": 54},
            "dribbles": {"success": 2, "past": 1},
            "duels": {"total": 12, "won": 6},
            "fouls": {"committed": 1},
            "cards": {"yellow": 1},
        },
        team_goals_for=gf,
        team_goals_against=ga,
    )


PIVOTS = {"D": 0.84, "C": 0.84}


def test_today_is_returned_unchanged() -> None:
    result = sim.simulate(_row(bonus=-0.5), "v1", PIVOTS)
    assert result.display == 7.5
    assert result.fantasy == pytest.approx(7.0)


def test_variant_a_accuracy_is_relative_to_the_median_and_needs_volume() -> None:
    # 54/60 = 90%: sopra la mediana 84% di 0,06 → +0,12 invece di +0,8.
    result = sim.simulate(_row(), "a", PIVOTS)
    parts = dict(result.parts)
    assert "pass_accuracy" not in parts
    assert parts["pass_accuracy_vs_median"] == pytest.approx(0.12, abs=1e-3)
    # 6 + 0,36 + 0,16 + 0,24 + 0,12 = 6,88 → 7,0.
    assert result.display == 7.0

    few = _row(stats={"passes": {"total": 10, "key": 2, "accuracy": 10}})
    assert dict(sim.simulate(few, "a", PIVOTS).parts)["pass_accuracy_vs_median"] == 0.0

    # Sotto la mediana il contributo è negativo (tetto −0,5).
    poor = _row(stats={"passes": {"total": 40, "key": 0, "accuracy": 20}})
    assert dict(sim.simulate(poor, "a", PIVOTS).parts)["pass_accuracy_vs_median"] == pytest.approx(
        -0.5
    )


def test_goalkeepers_and_forwards_keep_today_in_variant_a() -> None:
    row = _row(role="A", components={"shots_on": 0.25, "dribbles_success": 0.28}, display=6.5)
    assert sim.simulate(row, "a", PIVOTS).display == 6.5


def test_variant_b_losing_costs_a_quarter_with_one_goal_and_half_with_two() -> None:
    one = sim.simulate(_row(gf=0, ga=1), "b", PIVOTS)
    two = sim.simulate(_row(gf=0, ga=2), "b", PIVOTS)
    win = sim.simulate(_row(gf=2, ga=0), "b", PIVOTS)
    assert dict(one.parts)["team_result"] == -0.25
    assert dict(two.parts)["team_result"] == -0.5
    assert dict(win.parts)["team_result"] == 0.5
    # Pareggio e minuti pochi: nessuna modifica.
    assert "team_result" not in dict(sim.simulate(_row(gf=1, ga=1), "b", PIVOTS).parts)
    assert "team_result" not in dict(sim.simulate(_row(minutes=20), "b", PIVOTS).parts)
    # Risultato ignoto (partita senza dati): nessuna modifica.
    assert "team_result" not in dict(sim.simulate(_row(gf=None, ga=None), "b", PIVOTS).parts)


def test_variant_b_defenders_and_goalkeepers_pay_for_three_goals_conceded() -> None:
    defender = _row(role="D", components={"tackles": 0.4}, gf=0, ga=3)
    assert dict(sim.simulate(defender, "b", PIVOTS).parts)["team_result"] == pytest.approx(-0.75)
    midfielder = _row(role="C", gf=0, ga=3)
    assert dict(sim.simulate(midfielder, "b", PIVOTS).parts)["team_result"] == pytest.approx(-0.5)


def test_variant_c_adds_play_maluses_and_caps_the_positive_stats() -> None:
    stats = {
        "passes": {"total": 60, "key": 2, "accuracy": 54},
        "dribbles": {"success": 2, "past": 4},
        "duels": {"total": 20, "won": 6},
        "penalty": {"commited": 1},
    }
    result = sim.simulate(_row(stats=stats, gf=1, ga=1), "c", PIVOTS)
    parts = dict(result.parts)
    assert parts["dribbled_past"] == pytest.approx(-0.24)
    assert parts["duels_lost"] == pytest.approx(-0.42)
    assert parts["penalty_committed"] == pytest.approx(-0.5)

    many = _row(
        components={"a": 1.5, "b": 1.5, "c": -0.2},
        stats={"passes": {"total": 0}},
        gf=1,
        ga=1,
    )
    capped = dict(sim.simulate(many, "c", PIVOTS).parts)
    assert capped["a"] + capped["b"] == pytest.approx(sim.POSITIVE_STATS_CAP)
    assert capped["c"] == -0.2


def test_non_eligible_players_have_no_vote_in_any_variant() -> None:
    row = _row(eligible=False)
    for variant in sim.VARIANTS:
        result = sim.simulate(row, variant, PIVOTS)
        assert result.display is None and result.fantasy is None


def test_observed_pivots_use_the_median_with_at_least_ten_players() -> None:
    rows = [
        _row(
            role="D",
            row_id=f"d{i}",
            stats={"passes": {"total": 30, "accuracy": 24 + (i % 3)}},
        )
        for i in range(12)
    ]
    pivots = sim.observed_pivots(rows)
    assert pivots["D"] == pytest.approx(25 / 30, abs=0.04)
    # Troppo pochi dati per il centrocampo: valore di ripiego.
    assert pivots["C"] == sim.ACCURACY_FALLBACK_PIVOT


def test_report_compares_variants_and_finds_the_player_by_name() -> None:
    rows = [
        _row(row_id="1", name="Isco", gf=0, ga=1),
        _row(
            row_id="2", name="Altro Giocatore", gf=2, ga=0, display=6.5, components={"tackles": 0.5}
        ),
    ]
    report = sim.build_report(rows, query="isco", min_matches=1)
    assert report["rows"] == 2 and report["eligible"] == 2
    assert set(report["variants"]) == set(sim.VARIANTS)
    assert report["variants"]["v1"]["overall"]["mean"] == 7.0
    assert [m["athlete"] for m in report["matches"]] == ["Isco"]
    isco = report["matches"][0]
    assert isco["variants"]["v1"]["display"] == 7.5
    assert isco["variants"]["c"]["display"] < isco["variants"]["v1"]["display"]
    assert isco["score"] == "0-1"
    assert {item["name"] for item in report["athletes"]} == {"Isco", "Altro Giocatore"}
    # Nessuna ricerca → nessun elenco di partite.
    assert sim.build_report(rows, query=None, min_matches=1)["matches"] == []


def test_search_ignores_accents_and_case() -> None:
    rows = [_row(row_id="1", name="Álvaro Morata")]
    assert sim.build_report(rows, query="ALVARO", min_matches=1)["matches"]


def test_histogram_covers_the_whole_scale() -> None:
    hist = sim.histogram([6.0, 6.5, 6.5, 7.5])
    assert hist["6.0"] == 1 and hist["6.5"] == 2 and hist["7.5"] == 1
    assert hist["3.0"] == 0 and hist["10.0"] == 0
