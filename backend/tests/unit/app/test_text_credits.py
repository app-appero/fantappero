"""Il numero di crediti nei testi fissi: «1 credito», mai «1 crediti»."""

from __future__ import annotations

import pytest

from app.text_credits import credits_text


@pytest.mark.parametrize(
    ("amount", "expected"),
    [
        (1, "1 credito"),
        (0, "0 crediti"),
        (2, "2 crediti"),
        (12, "12 crediti"),
        (1000, "1000 crediti"),
    ],
)
def test_credits_text_uses_singular_only_for_one(amount: int, expected: str) -> None:
    assert credits_text(amount) == expected


def test_credits_text_leaves_a_missing_amount_as_it_was() -> None:
    # Un importo che manca nei parametri di una notifica non deve far cambiare il testo di prima.
    assert credits_text(None) == "None crediti"
    assert credits_text(True) == "True crediti"
