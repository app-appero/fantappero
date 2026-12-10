"""Gol annullati dal VAR: abbinamento prudente tra evento ``Var`` e ``Goal`` (QA 28/11)."""

from __future__ import annotations

import pytest

from sports_data.normalization import ScoringEventKind, normalize_scoring_events
from sports_data.normalization.disallowed import (
    disallowed_goal_indexes,
    disallowed_reason_it,
    goal_cancelled_by_var_of_player,
    goal_disallowed_reason,
    without_disallowed_goals,
)

VENEZIA = 517
BOLOGNA = 500


def _row(type_: str, detail: str, minute: int, player: int | None, team: int | None, assist=None):
    return {
        "type": type_,
        "detail": detail,
        "player": {"id": player, "name": None},
        "assist": {"id": assist, "name": None},
        "team": {"id": team, "name": None},
        "time": {"elapsed": minute, "extra": None},
        "comments": None,
    }


def _goal(minute: int, player: int, team: int, *, assist: int | None = None, detail="Normal Goal"):
    return _row("Goal", detail, minute, player, team, assist)


def _var(minute: int, player: int | None, team: int | None, detail="Goal Disallowed - offside"):
    return _row("Var", detail, minute, player, team)


def test_var_disallowed_matches_goal_by_player():
    events = [
        _goal(15, 11, VENEZIA, assist=22),
        _row("Card", "Yellow Card", 15, 33, BOLOGNA),
        _var(15, 11, VENEZIA),
    ]
    assert disallowed_goal_indexes(events) == {0}
    assert [e["type"] for e in without_disallowed_goals(events)] == ["Card", "Var"]


def test_var_disallowed_falls_back_to_team_when_player_differs():
    events = [_goal(15, 11, VENEZIA, assist=22), _var(16, 99, VENEZIA)]
    assert disallowed_goal_indexes(events) == {0}


def test_var_disallowed_ignores_other_team_goals_and_goals_outside_window():
    events = [
        _goal(10, 11, VENEZIA),
        _goal(30, 12, BOLOGNA),
        _var(31, 99, VENEZIA),  # nessun gol del Venezia tra il 26' e il 31'
        _var(29, 12, BOLOGNA),  # il VAR non annulla un gol venuto dopo
    ]
    assert disallowed_goal_indexes(events) == set()


def test_var_disallowed_picks_goal_closest_before_var():
    # Due gol dello stesso calciatore nella finestra: vale quello più vicino al Var.
    events = [_goal(40, 11, VENEZIA), _goal(43, 11, VENEZIA), _var(44, 11, VENEZIA)]
    assert disallowed_goal_indexes(events) == {1}


# -- Ripiego «stessa squadra»: solo con un candidato e senza un gol già del calciatore nominato --
# (29/11, Inter–Genoa: il Var nominava Dimarco, il cui gol era già sparito dagli eventi, e
# annullava il gol valido di Thuram segnato 3 minuti prima.)

INTER = 505
THURAM = 70
DIMARCO = 71


def test_var_without_player_and_two_team_goals_cancels_nothing():
    """Prima si prendeva il più vicino al Var: con due candidati non si indovina."""
    events = [_goal(40, 11, VENEZIA), _goal(43, 12, VENEZIA), _var(44, None, VENEZIA)]
    assert disallowed_goal_indexes(events) == set()


def test_var_without_player_and_a_single_team_goal_cancels_it():
    events = [_goal(10, 11, VENEZIA), _goal(43, 12, VENEZIA), _var(44, None, VENEZIA)]
    assert disallowed_goal_indexes(events) == {1}


def test_var_naming_a_player_without_goals_and_two_team_goals_cancels_nothing():
    events = [_goal(40, 11, VENEZIA), _goal(43, 12, VENEZIA), _var(44, 99, VENEZIA)]
    assert disallowed_goal_indexes(events) == set()


def test_var_naming_a_player_whose_goal_is_gone_does_not_cancel_a_team_mate():
    """Inter–Genoa: Thuram segna al 38', il Var del 41' nomina Dimarco e il gol di Dimarco non
    è più negli eventi, ma è nelle righe già salvate (attive o ritirate): il Var parla del
    suo gol, e il gol di Thuram resta."""
    events = [_goal(38, THURAM, INTER, assist=9), _var(41, DIMARCO, INTER)]
    assert disallowed_goal_indexes(events, known_scorer_ids={DIMARCO}) == set()
    assert [e["type"] for e in without_disallowed_goals(events, known_scorer_ids={DIMARCO})] == [
        "Goal",
        "Var",
    ]
    # Il database non sa niente di Dimarco (prima lettura della partita): resta il ripiego.
    assert disallowed_goal_indexes(events) == {0}
    assert disallowed_goal_indexes(events, known_scorer_ids={THURAM}) == {0}


def test_var_naming_a_player_with_another_goal_in_the_events_does_not_cancel_a_team_mate():
    """Anche senza il database: Dimarco ha già un gol negli eventi (fuori finestra)."""
    events = [_goal(10, DIMARCO, INTER), _goal(38, THURAM, INTER), _var(41, DIMARCO, INTER)]
    assert disallowed_goal_indexes(events) == set()


def test_var_naming_a_player_with_a_goal_in_the_window_keeps_the_direct_match():
    events = [_goal(38, THURAM, INTER), _goal(40, DIMARCO, INTER), _var(41, DIMARCO, INTER)]
    assert disallowed_goal_indexes(events, known_scorer_ids={DIMARCO, THURAM}) == {1}


def test_goal_confirmed_by_a_var_of_another_player_still_restores_by_team():
    """Il ripiego per squadra più stretto vale solo per l'annullamento: «Goal confirmed»
    rimette il gol annullato come prima."""
    events = [
        _goal(15, 11, VENEZIA),
        _var(15, 11, VENEZIA, detail="Goal cancelled"),
        _var(17, 99, VENEZIA, detail="Goal confirmed"),
    ]
    assert disallowed_goal_indexes(events) == set()


def test_normalization_keeps_the_goal_of_a_team_mate_when_the_var_names_a_gone_goal():
    payload = {
        "response": [
            _goal(38, THURAM, INTER, assist=9),
            _var(41, DIMARCO, INTER),
        ]
    }
    result = normalize_scoring_events(
        fixture_id=1, events_payload=payload, players_payload=None, known_scorer_ids={DIMARCO}
    )
    pairs = {(e.kind, e.player_id) for e in result.events}
    assert pairs == {(ScoringEventKind.GOAL, THURAM), (ScoringEventKind.ASSIST, 9)}


def test_goal_confirmed_after_cancel_restores_goal():
    events = [
        _goal(15, 11, VENEZIA),
        _var(15, 11, VENEZIA, detail="Goal cancelled"),
        _var(17, 11, VENEZIA, detail="Goal confirmed"),
    ]
    assert disallowed_goal_indexes(events) == set()


def test_penalty_confirmed_and_other_var_do_not_cancel_goals():
    events = [
        _goal(68, 11, VENEZIA, detail="Penalty"),
        _var(68, 11, VENEZIA, detail="Penalty confirmed"),
        _var(69, 11, VENEZIA, detail="Card upgrade"),
    ]
    assert disallowed_goal_indexes(events) == set()


def test_normalization_drops_goal_and_assist_of_disallowed_goal():
    payload = {
        "response": [
            _goal(15, 11, VENEZIA, assist=22),
            _var(15, 11, VENEZIA),
            _goal(60, 13, BOLOGNA, assist=14),
        ]
    }
    result = normalize_scoring_events(fixture_id=1, events_payload=payload, players_payload=None)
    pairs = {(e.kind, e.player_id) for e in result.events}
    assert pairs == {(ScoringEventKind.GOAL, 13), (ScoringEventKind.ASSIST, 14)}


# -- Motivo dell'annullamento, per la notifica «Gol annullato» ---------------------------------


@pytest.mark.parametrize(
    ("detail", "expected"),
    [
        ("Goal Disallowed - offside", "fuorigioco"),
        ("Goal Disallowed - Offside", "fuorigioco"),
        ("Goal Disallowed - handball", "fallo di mano"),
        ("Goal Disallowed - hand ball", "fallo di mano"),
        ("Goal Disallowed - foul", "fallo"),
        # Senza motivo, o un motivo che non conosciamo: niente (la notifica lo omette).
        ("Goal cancelled", None),
        ("Goal Disallowed", None),
        ("Goal Disallowed - ball out of play", None),
        (None, None),
        (12, None),
    ],
)
def test_disallowed_reason_it(detail, expected):
    assert disallowed_reason_it(detail) == expected


def test_goal_disallowed_reason_matches_the_var_after_the_goal_by_player():
    events = [_goal(15, 11, VENEZIA, assist=22), _var(16, 11, VENEZIA)]
    reason = goal_disallowed_reason(
        events, player_provider_id=11, club_provider_id=VENEZIA, minute=15
    )
    assert reason == "fuorigioco"


def test_goal_disallowed_reason_works_when_the_goal_is_already_gone_from_the_events():
    """Il fornitore toglie il gol e lascia solo il Var: il motivo si legge comunque."""
    events = [
        _row("Card", "Yellow Card", 14, 33, BOLOGNA),
        _var(15, 11, VENEZIA, "Goal Disallowed - handball"),
    ]
    reason = goal_disallowed_reason(
        events, player_provider_id=11, club_provider_id=VENEZIA, minute=15
    )
    assert reason == "fallo di mano"


def test_goal_disallowed_reason_falls_back_to_team_and_prefers_the_player():
    events = [
        _var(16, 99, VENEZIA, "Goal Disallowed - foul"),
        _var(18, 11, VENEZIA, "Goal Disallowed - offside"),
    ]
    # Stessa squadra, calciatore diverso: vale il Var della squadra (il primo).
    assert (
        goal_disallowed_reason(events, player_provider_id=12, club_provider_id=VENEZIA, minute=15)
        == "fallo"
    )
    # Chi corrisponde per calciatore passa avanti, anche se più lontano nel tempo.
    assert (
        goal_disallowed_reason(events, player_provider_id=11, club_provider_id=VENEZIA, minute=15)
        == "fuorigioco"
    )


def test_goal_disallowed_reason_ignores_other_team_var_and_var_outside_window():
    events = [
        _var(16, 99, BOLOGNA),  # altra squadra
        _var(30, 11, VENEZIA),  # oltre la finestra del VAR
        _var(14, 11, VENEZIA),  # prima del gol
    ]
    assert (
        goal_disallowed_reason(events, player_provider_id=11, club_provider_id=VENEZIA, minute=15)
        is None
    )
    # Minuto sconosciuto: niente motivo inventato.
    assert (
        goal_disallowed_reason(
            [_var(16, 11, VENEZIA)], player_provider_id=11, club_provider_id=VENEZIA, minute=None
        )
        is None
    )


def test_goal_disallowed_reason_ignores_malformed_rows():
    events = ["non è una riga", None, {"type": "Var"}, _var(16, 11, VENEZIA)]
    assert (
        goal_disallowed_reason(events, player_provider_id=11, club_provider_id=None, minute=15)
        == "fuorigioco"
    )


# -- Il Var di QUESTO calciatore: il gol annullato non è mai «ricodificato» -------------------


def test_goal_cancelled_by_var_of_player_needs_the_same_player_within_the_window():
    events = [_goal(53, 11, VENEZIA), _var(54, 11, VENEZIA)]
    assert goal_cancelled_by_var_of_player(events, player_provider_id=11, minute=53) is True
    # Fino a VAR_WINDOW_MINUTES dopo il gol; non prima, non oltre.
    assert (
        goal_cancelled_by_var_of_player([_var(58, 11, VENEZIA)], player_provider_id=11, minute=53)
        is True
    )
    assert (
        goal_cancelled_by_var_of_player([_var(59, 11, VENEZIA)], player_provider_id=11, minute=53)
        is False
    )
    assert (
        goal_cancelled_by_var_of_player([_var(52, 11, VENEZIA)], player_provider_id=11, minute=53)
        is False
    )


def test_goal_cancelled_by_var_of_player_ignores_other_players_and_other_vars():
    # Un altro calciatore (anche della stessa squadra): per questo segnale non basta.
    assert (
        goal_cancelled_by_var_of_player([_var(54, 99, VENEZIA)], player_provider_id=11, minute=53)
        is False
    )
    # Solo i Var di annullamento: un «Goal confirmed» o un Var sul rigore non contano.
    for detail in ("Goal confirmed", "Penalty confirmed", "Card upgrade"):
        assert (
            goal_cancelled_by_var_of_player(
                [_var(54, 11, VENEZIA, detail=detail)], player_provider_id=11, minute=53
            )
            is False
        )
    # Dati mancanti o rovinati: nessun segnale.
    assert (
        goal_cancelled_by_var_of_player([_var(54, 11, VENEZIA)], player_provider_id=None, minute=53)
        is False
    )
    assert (
        goal_cancelled_by_var_of_player([_var(54, 11, VENEZIA)], player_provider_id=11, minute=None)
        is False
    )
    assert (
        goal_cancelled_by_var_of_player(["non è una riga", None], player_provider_id=11, minute=53)
        is False
    )


ALAVES = 542
ESPANYOL = 540


def test_var_does_not_remove_a_goal_the_final_score_still_counts():
    """10/12, Alavés–Espanyol 2-2: un Var dopo il rigore del 90+4' lo toglieva e la cronologia
    diceva 1-2. Il risultato del fornitore conta il gol: resta valido."""
    events = [
        _goal(11, 10, ALAVES, detail="Penalty"),
        _goal(43, 20, ESPANYOL),
        _goal(76, 21, ESPANYOL),
        _goal(94, 11, ALAVES, detail="Penalty"),
        _var(98, 11, ALAVES, detail="Goal cancelled"),
    ]
    assert disallowed_goal_indexes(events) == {3}
    assert disallowed_goal_indexes(events, team_goals={ALAVES: 2, ESPANYOL: 2}) == set()
    kept = without_disallowed_goals(events, team_goals={ALAVES: 2, ESPANYOL: 2})
    assert sum(1 for row in kept if row["type"] == "Goal") == 4

    scored = normalize_scoring_events(
        fixture_id=1,
        events_payload={"response": events},
        players_payload=None,
        team_goals={ALAVES: 2, ESPANYOL: 2},
    )
    goals = [e for e in scored.events if e.kind == ScoringEventKind.PENALTY_SCORED]
    assert {e.player_id for e in goals} == {10, 11}


def test_var_still_removes_a_goal_once_the_score_drops():
    events = [_goal(30, 1, VENEZIA), _goal(60, 2, VENEZIA), _var(62, 2, VENEZIA)]
    # risultato già sceso a 1: il gol del 60' resta annullato
    assert disallowed_goal_indexes(events, team_goals={VENEZIA: 1, BOLOGNA: 0}) == {1}
    # in diretta il risultato dice ancora 2: il gol resta finché non scende
    assert disallowed_goal_indexes(events, team_goals={VENEZIA: 2, BOLOGNA: 0}) == set()


def test_score_check_puts_back_only_the_missing_goals_latest_first():
    events = [
        _goal(20, 1, VENEZIA),
        _var(22, 1, VENEZIA),
        _goal(70, 2, VENEZIA),
        _var(73, 2, VENEZIA, detail="Goal cancelled"),
        _goal(80, 3, BOLOGNA),
        _var(81, 3, BOLOGNA),
    ]
    assert disallowed_goal_indexes(events) == {0, 2, 4}
    # Venezia 1 nel risultato: torna solo il gol più recente (70'); Bologna 0: resta annullato
    assert disallowed_goal_indexes(events, team_goals={VENEZIA: 1, BOLOGNA: 0}) == {0, 4}
