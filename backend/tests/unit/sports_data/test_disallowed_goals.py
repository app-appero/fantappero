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
    events = [_goal(40, 11, VENEZIA), _goal(43, 12, VENEZIA), _var(44, None, VENEZIA)]
    assert disallowed_goal_indexes(events) == {1}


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
