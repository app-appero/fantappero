"""Gol ricodificato dal fornitore (29/11): quando due righe gol sono lo stesso gol.

Il fornitore non ha un id dell'evento e la chiave della riga contiene minuto, recupero,
marcatore e assistente: se cambia uno di questi nasce una riga nuova. La finestra è stretta
apposta (1 minuto totale): una doppietta vera, anche a 3-5 minuti, deve restare due gol.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from sports_data.fixtures.sync import FreshGoal, _take_fresh_goal, _take_recoded_goal
from sports_data.normalization.keys import (
    GOAL_RECODE_WINDOW_MINUTES,
    same_goal_minute,
    total_minute,
)

THURAM = 7
DIMARCO = 8


def _row(player: int | None, elapsed: int | None, extra: int | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        athlete_provider_id=player,
        minute_elapsed=elapsed,
        minute_extra=extra,
        related_athlete_provider_id=None,
    )


def _goal(player: int | None, minute: int | None, assist: int | None = None) -> FreshGoal:
    return FreshGoal(scorer_provider_id=player, assist_provider_id=assist, minute=minute)


def test_the_window_is_one_minute() -> None:
    assert GOAL_RECODE_WINDOW_MINUTES == 1


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        (53, 53, True),
        (53, 54, True),
        (54, 53, True),
        (53, 55, False),
        (53, 58, False),
        (45, 90, False),
        (None, 53, False),
        (53, None, False),
        (None, None, False),
    ],
)
def test_same_goal_minute(first: int | None, second: int | None, expected: bool) -> None:
    assert same_goal_minute(first, second) is expected


def test_total_minute_adds_the_extra_time() -> None:
    assert total_minute(90, 2) == 92
    assert total_minute(90, None) == 90
    assert total_minute(53, 0) == 53
    assert total_minute(None, 3) is None


def test_recoded_goal_is_the_active_goal_of_the_same_scorer_one_minute_away() -> None:
    active = [_goal(DIMARCO, 53), _goal(THURAM, 54, assist=9)]
    found = _take_recoded_goal(_row(THURAM, 53), active)
    assert found is not None
    assert found.assist_provider_id == 9
    # Preso una volta sola: lo stesso gol sostituto non copre due righe sparite.
    assert [goal.scorer_provider_id for goal in active] == [DIMARCO]
    assert _take_recoded_goal(_row(THURAM, 53), active) is None


@pytest.mark.parametrize("minute", [56, 58, 61, 80])
def test_a_second_real_goal_a_few_minutes_away_is_not_a_recode(minute: int) -> None:
    """Cautela: più debole il segnale (gol già attivo da un giro), più stretta la finestra:
    una doppietta vera non fa sparire l'annullamento del primo gol."""
    active = [_goal(THURAM, minute)]
    assert _take_recoded_goal(_row(THURAM, 53), active) is None
    assert len(active) == 1


def test_recoded_goal_needs_the_same_scorer_and_a_known_minute() -> None:
    assert _take_recoded_goal(_row(THURAM, 53), [_goal(DIMARCO, 53)]) is None
    assert _take_recoded_goal(_row(None, 53), [_goal(None, 53)]) is None
    assert _take_recoded_goal(_row(THURAM, None), [_goal(THURAM, 53)]) is None
    assert _take_recoded_goal(_row(THURAM, 53), [_goal(THURAM, None)]) is None


def test_recoded_goal_counts_the_extra_time() -> None:
    assert _take_recoded_goal(_row(THURAM, 90, 2), [_goal(THURAM, 93)]) is not None
    assert _take_recoded_goal(_row(THURAM, 90, 2), [_goal(THURAM, 94)]) is None


def test_fresh_goal_keeps_the_wider_window_of_the_var() -> None:
    """Il gol comparso in questo stesso giro (e sparito il vecchio) resta riconosciuto entro
    5 minuti, come prima di questa correzione."""
    fresh = [_goal(THURAM, 57)]
    assert _take_fresh_goal(_row(THURAM, 53), fresh) is not None
    assert _take_fresh_goal(_row(THURAM, 53), [_goal(THURAM, 59)]) is None
