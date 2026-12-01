"""«Ricalcola turno»: testi con singolare/plurale e richiesta senza motivo (1.6)."""

from __future__ import annotations

from uuid import uuid4

import pytest

from admin.round_recalc_schemas import RoundRecalcRequest
from fantasy_turns.round_formula_recalc_service import (
    RoundFormulaRecalcResult,
    count_label,
    progress_message,
)


@pytest.mark.parametrize(
    ("count", "expected"),
    [(0, "0 turni"), (1, "1 turno"), (2, "2 turni"), (12, "12 turni")],
)
def test_count_label_uses_singular_only_for_one(count: int, expected: str) -> None:
    assert count_label(count, "turno", "turni") == expected


@pytest.mark.parametrize(
    ("done", "total", "expected"),
    [
        (1, 1, "Elaborato 1 turno su 1…"),
        (1, 3, "Elaborato 1 turno su 3…"),
        (2, 3, "Elaborati 2 turni su 3…"),
        (3, 3, "Elaborati 3 turni su 3…"),
    ],
)
def test_progress_message_agrees_with_the_number_of_rounds(
    done: int, total: int, expected: str
) -> None:
    assert progress_message(done, total) == expected


@pytest.mark.parametrize(
    ("considered", "recalculated", "failed", "expected"),
    [
        (1, 1, 0, "1 turno considerato: 1 ricalcolato, 0 falliti."),
        (1, 0, 1, "1 turno considerato: 0 ricalcolati, 1 fallito."),
        (2, 1, 1, "2 turni considerati: 1 ricalcolato, 1 fallito."),
        (5, 5, 0, "5 turni considerati: 5 ricalcolati, 0 falliti."),
    ],
)
def test_result_summary_agrees_with_the_numbers(
    considered: int, recalculated: int, failed: int, expected: str
) -> None:
    result = RoundFormulaRecalcResult(
        rounds_considered=considered, rounds_recalculated=recalculated, rounds_failed=failed
    )
    assert result.summary() == expected


def test_request_accepts_a_blank_reason_so_that_the_route_can_answer_in_italian() -> None:
    """Il motivo vuoto non si ferma più nella validazione («Dati non validi: reason.»)."""
    body = {"roundIds": [str(uuid4())], "formulaVersion": "beta-v0.2"}
    assert RoundRecalcRequest.model_validate({**body, "reason": ""}).reason == ""
    assert RoundRecalcRequest.model_validate({**body, "reason": "  \n\t "}).reason == ""
    assert RoundRecalcRequest.model_validate(body).reason == ""
    assert RoundRecalcRequest.model_validate({**body, "reason": "  Prova  "}).reason == "Prova"
