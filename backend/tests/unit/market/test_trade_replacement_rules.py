"""Regole del sostituto dopo uno scambio sbilanciato (1.5): ruoli, testi, notifica."""

from __future__ import annotations

from urllib.parse import parse_qs, urlsplit

from database.enums import FantasyRole
from fantasy_teams.composition import UnderQuotaRole, limits_from_rules, under_quota_roles
from market.trade_replacement import (
    ReplacementCost,
    can_afford_replacements,
    missing_roles_label,
    net_outgoing_roles,
    plan_replacement_roles,
    replacement_costs,
    replacement_price,
    role_count_label,
)
from market.trade_replacement_service import insufficient_credits_message
from notifications.templates import render_notification

D, C, A, P = FantasyRole.D, FantasyRole.C, FantasyRole.A, FantasyRole.P
LIMITS = limits_from_rules(roster_size=35, goalkeepers=3, defenders=11, midfielders=11, forwards=10)


def _roster(p: int, d: int, c: int, a: int) -> list[FantasyRole]:
    return [P] * p + [D] * d + [C] * c + [A] * a


def test_two_defenders_out_one_midfielder_in_leaves_one_defender_to_choose() -> None:
    roles = _roster(3, 9, 12, 10)  # 34 in rosa, un C in esubero
    assert plan_replacement_roles(
        limits=LIMITS, roster_roles=roles, roster_count=len(roles), cap=1, preferred=[D, D]
    ) == [D]


def test_three_for_one_leaves_two_to_choose_never_more_than_the_empty_places() -> None:
    roles = _roster(3, 8, 12, 10)  # 33: mancano 2 posti, tre D sotto quota
    assert plan_replacement_roles(
        limits=LIMITS, roster_roles=roles, roster_count=33, cap=2, preferred=[D, D, D]
    ) == [D, D]
    # Il diritto non supera mai i giocatori ceduti in più né i posti vuoti.
    assert plan_replacement_roles(
        limits=LIMITS, roster_roles=roles, roster_count=33, cap=5, preferred=[D]
    ) == [D, D]
    assert (
        plan_replacement_roles(
            limits=LIMITS, roster_roles=_roster(3, 11, 11, 10), roster_count=35, cap=3
        )
        == []
    )


def test_the_role_follows_the_quotas_and_ties_go_to_the_player_given_away_in_excess() -> None:
    # Ceduti un D e un C per un A: un posto solo, D e C entrambi sotto quota.
    roles = _roster(3, 10, 10, 11)
    assert plan_replacement_roles(
        limits=LIMITS, roster_roles=roles, roster_count=34, cap=1, preferred=[C, D]
    ) == [C]
    assert plan_replacement_roles(
        limits=LIMITS, roster_roles=roles, roster_count=34, cap=1, preferred=[D, C]
    ) == [D]
    # Il ceduto in più conta solo se il suo ruolo manca davvero: qui manca solo un D.
    assert plan_replacement_roles(
        limits=LIMITS, roster_roles=_roster(3, 10, 11, 10), roster_count=34, cap=1, preferred=[C]
    ) == [D]


def test_without_any_role_under_quota_the_role_of_the_player_given_away_is_used() -> None:
    small = limits_from_rules(roster_size=4, goalkeepers=1, defenders=1, midfielders=0, forwards=1)
    roles = [P, D, A]
    assert plan_replacement_roles(
        limits=small, roster_roles=roles, roster_count=3, cap=1, preferred=[C]
    ) == [C]


def test_net_outgoing_roles_skip_the_roles_that_came_back() -> None:
    assert net_outgoing_roles([D, C], [C]) == [D]
    assert net_outgoing_roles([D, D], [C]) == [D, D]
    assert net_outgoing_roles([D, None], [A]) == [D]


def test_labels_count_and_plural() -> None:
    assert role_count_label(D, 1) == "1 Difensore"
    assert role_count_label(D, 2) == "2 Difensori"
    assert role_count_label(P, 2) == "2 Portieri"
    assert missing_roles_label([D]) == "1 Difensore"
    assert missing_roles_label([D, D]) == "2 Difensori"
    assert missing_roles_label([C, D]) == "1 Difensore e 1 Centrocampista"
    assert missing_roles_label([A, C, D]) == "1 Difensore, 1 Centrocampista e 1 Attaccante"
    assert missing_roles_label([]) == ""


def test_roles_under_quota_even_with_the_roster_at_full_size() -> None:
    # 35/35 dopo uno scambio 1 per 1 tra ruoli diversi: 10 C su 11, un D in esubero.
    counts = {P: 3, D: 12, C: 10, A: 10}
    assert under_quota_roles(LIMITS, counts) == [UnderQuotaRole(role=C, count=10, quota=11)]
    # Le chiavi possono essere anche le lettere (i conteggi della composizione).
    assert under_quota_roles(LIMITS, {"P": 2, "D": 11, "C": 9, "A": 10}) == [
        UnderQuotaRole(role=P, count=2, quota=3),
        UnderQuotaRole(role=C, count=9, quota=11),
    ]
    assert under_quota_roles(LIMITS, {P: 3, D: 11, C: 11, A: 10}) == []
    # Un ruolo assente conta zero.
    assert under_quota_roles(LIMITS, {P: 3, D: 11, C: 11}) == [
        UnderQuotaRole(role=A, count=0, quota=10)
    ]


def test_replacement_costs_take_the_cheapest_free_players_of_each_missing_role() -> None:
    prices = {D: [1, 4, 9], C: [7]}
    assert replacement_costs([D], prices) == (
        ReplacementCost(role=D, count=1, cheapest_price=1, total_price=1),
    )
    # Due D: i due più economici insieme; un C senza liberi abbastanza.
    assert replacement_costs([C, D, D], {**prices, C: []}) == (
        ReplacementCost(role=D, count=2, cheapest_price=1, total_price=5),
        ReplacementCost(role=C, count=1, cheapest_price=None, total_price=None),
    )
    assert replacement_costs([], prices) == ()


def test_can_afford_compares_the_credits_with_the_cheapest_total() -> None:
    one = (ReplacementCost(role=D, count=1, cheapest_price=8, total_price=8),)
    assert can_afford_replacements(8, one) is True
    assert can_afford_replacements(7, one) is False
    assert can_afford_replacements(0, one) is False
    two = (*one, ReplacementCost(role=C, count=1, cheapest_price=3, total_price=3))
    assert can_afford_replacements(10, two) is False
    assert can_afford_replacements(11, two) is True
    # Senza liberi del ruolo non può prenderlo da sola, quali che siano i crediti.
    none = (ReplacementCost(role=D, count=1, cheapest_price=None, total_price=None),)
    assert can_afford_replacements(1_000, none) is False
    # Senza sostituti da scegliere non c'è niente da pagare.
    assert can_afford_replacements(0, ()) is True


def test_replacement_price_is_the_value_or_the_minimum() -> None:
    assert replacement_price(12) == 12
    assert replacement_price(None) == 1
    assert replacement_price(0) == 1


def test_replacement_notification_says_what_is_missing_and_opens_the_choice() -> None:
    content = render_notification(
        "mercato.sostituto_scambio",
        1,
        {
            "league_id": "lega-x",
            "league_name": "Lega X",
            "other_team": "Giulia United",
            "missing_label": "1 Difensore",
            "count": 1,
        },
    )
    assert content.title == "Scegli il sostituto dopo lo scambio"
    assert content.body == (
        "«Lega X» · Scambio con Giulia United fatto: ti manca 1 Difensore. Sceglilo dagli "
        "svincolati, al suo Valore, per schierare la formazione."
    )
    assert content.deep_link is not None
    link = urlsplit(content.deep_link)
    assert link.path == "/rosa"
    assert parse_qs(link.query) == {"sostituto": ["1"], "lega": ["lega-x"]}

    many = render_notification(
        "mercato.sostituto_scambio",
        1,
        {"missing_label": "2 Difensori", "count": 2},
    )
    assert many.body == (
        "Scambio fatto: ti mancano 2 Difensori. Sceglili dagli svincolati, al loro Valore, per "
        "schierare la formazione."
    )


def test_insufficient_credits_message_uses_singular_for_one_credit() -> None:
    """QA notturna: «costa 1 crediti» era sbagliato; con prezzo 1 si scrive «1 credito»."""
    assert insufficient_credits_message("Rossi", 1, 0) == (
        "Rossi costa 1 credito, più dei tuoi crediti (0): scegline un altro."
    )
    assert insufficient_credits_message("Bianchi", 12, 3) == (
        "Bianchi costa 12 crediti, più dei tuoi crediti (3): scegline un altro."
    )
