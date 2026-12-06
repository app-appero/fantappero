"""Stima dei titolari dall'ultima partita: composizione senza database (6/12)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock
from uuid import uuid4

import pytest

from sports_data.fixtures.models import Fixture
from sports_data.predicted import estimate


def _fixture(status: str = "NS") -> Fixture:
    return Fixture(
        id=uuid4(),
        home_club_id=uuid4(),
        away_club_id=uuid4(),
        status_short=status,
        kickoff_at=datetime.now(UTC) + timedelta(days=1),
    )


def _patch(monkeypatch: pytest.MonkeyPatch, starters: list, bench: set, gone: set) -> None:
    last = _fixture("FT")
    monkeypatch.setattr(
        estimate, "_last_finished_fixture_by_club", lambda s, c, n: dict.fromkeys(c, last)
    )
    monkeypatch.setattr(estimate, "_last_match_lineup", lambda s, c, f: (set(starters), set(bench)))
    monkeypatch.setattr(estimate, "_out_of_squad", lambda s, c, a: set(a) & gone)
    monkeypatch.setattr(estimate, "absences_for", lambda *a, **kw: {})


def test_fewer_than_eleven_after_the_cuts_shows_only_who_is_left(monkeypatch) -> None:
    starters = [uuid4() for _ in range(11)]
    _patch(monkeypatch, starters, bench=set(), gone={starters[0], starters[1], starters[2]})
    sides = estimate.estimated_sides(MagicMock(), [_fixture()])
    # Le due squadre hanno lo stesso finto elenco: 8 rimasti, non completati.
    assert [side.starters for side in sides] == [frozenset(starters[3:])] * 2


def test_no_known_starters_means_no_estimate(monkeypatch) -> None:
    _patch(monkeypatch, [], bench=set(), gone=set())
    assert estimate.estimated_sides(MagicMock(), [_fixture()]) == []


def test_started_or_inactive_matches_are_ignored(monkeypatch) -> None:
    _patch(monkeypatch, [uuid4()], bench=set(), gone=set())
    fixtures = [_fixture("1H"), _fixture("PST"), _fixture("FT")]
    assert estimate.estimated_sides(MagicMock(), fixtures) == []
