"""«Media 25/26» di ripiego: nello storico solo i campionati senior contano (QA 4/12).

Prima `isYouthOrReserve` escludeva solo le giovanili, con la tabella dei tipi vuota: coppe,
amichevoli e competizioni sconosciute entravano nella media (es. Copa del Rey 6,20).
"""

from __future__ import annotations

from types import SimpleNamespace

from market.valuation_service import _is_youth_or_reserve_row
from sports_data.season_stats.competition_types import COMPETITION_TYPE_CUP, COMPETITION_TYPE_LEAGUE


def _row(provider_id: int, name: str, source: str = "provider") -> SimpleNamespace:
    return SimpleNamespace(
        source=source, competition_provider_id=provider_id, competition_name=name, club_name="Club"
    )


def test_cup_and_unknown_competitions_are_excluded_from_the_fallback_average() -> None:
    types = {143: COMPETITION_TYPE_CUP}
    assert _is_youth_or_reserve_row(_row(143, "Copa del Rey"), types) is True
    assert _is_youth_or_reserve_row(_row(9999, "Amichevoli"), {}) is True


def test_a_known_league_still_counts() -> None:
    assert _is_youth_or_reserve_row(_row(555, "Serie B"), {555: COMPETITION_TYPE_LEAGUE}) is False


def test_our_own_catalog_rows_are_never_excluded() -> None:
    assert _is_youth_or_reserve_row(_row(143, "Copa del Rey", source="fantappero"), {}) is False
