"""Titolari squalificati sostituiti dalla panchina nelle formazioni del sistema (Rosario, 30/11).

Segnalazione della corsa QA: nella copia automatica del turno 12 di qa-02 (`previous_round`)
restava titolare Thiago, squalificato (alone rosso, S.V.). Quando il sistema schiera da solo, ogni
titolare squalificato lascia il posto al primo della panchina dello stesso ruolo che può giocare,
e prende il suo posto in panchina. ``replace_suspended_starters`` è la funzione pura.
"""

from __future__ import annotations

from collections import Counter
from uuid import uuid4

from database.enums import FantasyRole, LineupAutoResolutionSource
from fantasy_lineups.availability import suspended_ids
from fantasy_lineups.kickoffs import KickoffRef
from fantasy_lineups.rules import (
    LineupPlayerRef,
    SuspendedStarterSwap,
    evaluate_lineup,
    replace_suspended_starters,
)
from fantasy_lineups.turn_start import suspended_swap_applies, turn_start_messages
from sports_data.predicted.read import AthleteProbable


def _refs(ids: list[str]) -> list[LineupPlayerRef]:
    return [LineupPlayerRef(athlete_id=item, role=FantasyRole(item[0])) for item in ids]


def _starters(ids: list[str]) -> list[tuple[int, LineupPlayerRef]]:
    return list(enumerate(_refs(ids)))


def _ids(refs) -> list[object]:
    return [ref.athlete_id for ref in refs]


# 4-3-3: P1 D1-D4 C1-C3 A1-A3 titolari; in panchina la panchina attiva (1P·3D·3C·3A) e la tribuna.
STARTERS = ["P1", "D1", "D2", "D3", "D4", "C1", "C2", "C3", "A1", "A2", "A3"]
BENCH = ["P2", "D5", "C4", "A4", "D6", "C5", "A5", "D7", "C6", "A6", "P3", "D8", "C7", "A7"]


def _by_position(result) -> dict[int, object]:
    return {position: ref.athlete_id for position, ref in result.starters}


def test_a_suspended_starter_is_replaced_by_the_first_bench_player_of_the_role() -> None:
    result = replace_suspended_starters(
        starters=_starters(STARTERS), bench=_refs(BENCH), suspended_ids={"D2"}
    )

    # D2 (posto 2) lascia il posto al primo difensore della panchina (D5, 2° in panchina) e
    # prende il suo posto in panchina: gli altri non si spostano.
    assert _ids(ref for _, ref in result.starters) == [
        "P1",
        "D1",
        "D5",
        "D3",
        "D4",
        "C1",
        "C2",
        "C3",
        "A1",
        "A2",
        "A3",
    ]
    assert _ids(result.bench) == [
        "P2",
        "D2",
        *BENCH[2:],
    ]
    assert result.changed
    assert result.swaps == (
        SuspendedStarterSwap(
            starter_position=2,
            role=FantasyRole.D,
            suspended_athlete_id="D2",
            substitute_athlete_id="D5",
            bench_position=1,
        ),
    )
    assert result.without_substitute == ()


def test_roles_module_and_bench_quota_stay_the_same_after_the_swap() -> None:
    before = evaluate_lineup(
        module="4-3-3",
        starters=_refs(STARTERS),
        bench=_refs(BENCH),
        roster_athlete_ids=[*STARTERS, *BENCH],
    )
    assert before.valid
    result = replace_suspended_starters(
        starters=_starters(STARTERS), bench=_refs(BENCH), suspended_ids={"P1", "D2", "C3", "A1"}
    )
    starters = [ref for _, ref in result.starters]

    assert Counter(ref.role for ref in starters) == Counter(
        FantasyRole(item[0]) for item in STARTERS
    )
    assert len(starters) == 11
    after = evaluate_lineup(
        module="4-3-3",
        starters=starters,
        bench=list(result.bench),
        roster_athlete_ids=[*STARTERS, *BENCH],
    )
    # Valida come prima (nessun avviso nuovo: moduli e quota per ruolo dei primi 10 invariati),
    # e nessuno è sparito dalla formazione: lo squalificato è in panchina.
    assert after.valid
    assert after.issues == before.issues
    assert set(_ids(starters)) | set(_ids(result.bench)) == {*STARTERS, *BENCH}
    assert [ref.role for ref in result.bench[:10]] == [ref.role for ref in _refs(BENCH)[:10]]


def test_more_suspended_starters_each_take_the_next_bench_player_of_their_role() -> None:
    result = replace_suspended_starters(
        starters=_starters(STARTERS), bench=_refs(BENCH), suspended_ids={"D1", "D3", "A2"}
    )

    positions = _by_position(result)
    # Due difensori: i primi due difensori della panchina (D5 e D6), nell'ordine dei posti; un
    # attaccante: il primo (A4).
    assert (positions[1], positions[3], positions[9]) == ("D5", "D6", "A4")
    assert _ids(result.bench) == [
        "P2",
        "D1",
        "C4",
        "A2",
        "D3",
        *BENCH[5:],
    ]
    assert [item.substitute_athlete_id for item in result.swaps] == ["D5", "D6", "A4"]


def test_a_bench_player_who_is_suspended_or_confirmed_injured_does_not_enter() -> None:
    result = replace_suspended_starters(
        starters=_starters(STARTERS),
        bench=_refs(BENCH),
        suspended_ids={"D2", "D5"},
        unavailable_ids={"D6"},
    )

    # D5 è squalificato anche lui (ma è in panchina e ci resta) e D6 è infortunato: il primo
    # difensore che può giocare è D7, e D2 prende il suo posto in panchina.
    assert _by_position(result)[2] == "D7"
    assert _ids(result.bench)[7] == "D2"
    assert _ids(result.bench)[1] == "D5"
    assert _ids(result.bench)[4] == "D6"


def test_a_suspended_player_already_on_the_bench_is_left_where_he_is() -> None:
    result = replace_suspended_starters(
        starters=_starters(STARTERS), bench=_refs(BENCH), suspended_ids={"D5", "C4"}
    )

    assert not result.changed
    assert result.swaps == ()
    assert _ids(ref for _, ref in result.starters) == STARTERS
    assert _ids(result.bench) == BENCH


def test_without_a_substitute_of_the_same_role_the_suspended_starter_stays() -> None:
    bench = [item for item in BENCH if item[0] != "P"]
    result = replace_suspended_starters(
        starters=_starters(STARTERS), bench=_refs(bench), suspended_ids={"P1"}
    )

    assert not result.changed
    assert _ids(ref for _, ref in result.starters) == STARTERS
    assert _ids(result.bench) == bench
    assert [item.suspended_athlete_id for item in result.without_substitute] == ["P1"]
    assert result.without_substitute[0].role == FantasyRole.P
    assert result.replaced == ()


def test_without_an_available_substitute_the_suspended_starter_stays_too() -> None:
    result = replace_suspended_starters(
        starters=_starters(STARTERS),
        bench=_refs(BENCH),
        suspended_ids={"P1", "P3"},
        unavailable_ids={"P2"},
    )

    assert not result.changed
    assert _ids(ref for _, ref in result.starters) == STARTERS
    assert _ids(result.bench) == BENCH
    assert [item.suspended_athlete_id for item in result.without_substitute] == ["P1"]


def test_a_doubtful_player_is_not_replaced_and_can_come_in() -> None:
    # I «in dubbio» non sono né squalificati né indisponibili: chi chiama non li passa.
    result = replace_suspended_starters(
        starters=_starters(STARTERS),
        bench=_refs(BENCH),
        suspended_ids={"D2"},
        unavailable_ids={"C4"},
    )

    positions = _by_position(result)
    assert positions[1] == "D1"  # D1, in dubbio, resta titolare
    assert positions[2] == "D5"  # D5, in dubbio, entra: non è tra gli indisponibili


def test_the_swap_is_idempotent() -> None:
    first = replace_suspended_starters(
        starters=_starters(STARTERS),
        bench=_refs(BENCH),
        suspended_ids={"D2", "A3", "P1"},
        unavailable_ids={"P2", "P3"},
    )
    second = replace_suspended_starters(
        starters=first.starters,
        bench=first.bench,
        suspended_ids={"D2", "A3", "P1"},
        unavailable_ids={"P2", "P3"},
    )

    assert first.changed
    assert second.starters == first.starters
    assert second.bench == first.bench
    # Solo chi non aveva un sostituto (P1) si ripresenta, e la formazione non cambia.
    assert not second.changed
    assert [item.suspended_athlete_id for item in second.swaps] == ["P1"]


def test_an_empty_starter_place_is_left_for_the_turn_start_rule() -> None:
    starters = [(position, ref) for position, ref in _starters(STARTERS) if position != 2]
    result = replace_suspended_starters(
        starters=starters, bench=_refs(BENCH), suspended_ids={"D2", "D1"}
    )

    # Il posto 2 è vuoto (chi era lì è uscito dalla rosa): lo copre la regola di inizio turno, non
    # questa; qui cambia solo D1 (posto 1).
    assert [position for position, _ in result.starters] == [p for p in range(11) if p != 2]
    assert _by_position(result)[1] == "D5"
    assert [item.starter_position for item in result.swaps] == [1]


# -- chi è «squalificato»: la stessa regola dell'alone rosso -----------------------------------


def _kickoffs(athletes: list) -> dict:
    return {athlete: KickoffRef(kickoff_at=None, status_short="NS") for athlete in athletes}


def test_suspended_means_a_blocking_suspension_and_nothing_else() -> None:
    suspended, injured, doubtful, returns, plain, no_game = (uuid4() for _ in range(6))
    everyone = [suspended, injured, doubtful, returns, plain]
    probable = {
        suspended: AthleteProbable(
            hint="unavailable", note="Squalificato", blocked=True, absence="suspended"
        ),
        injured: AthleteProbable(
            hint="unavailable", note="Infortunato", blocked=True, absence="injured"
        ),
        doubtful: AthleteProbable(
            hint="unavailable", note="Dubbio", blocked=False, absence="other", doubtful=True
        ),
        # Squalifica che finisce prima del calcio d'inizio: non blocca la scelta.
        returns: AthleteProbable(
            hint="unavailable", note="Squalificato", blocked=False, absence="suspended"
        ),
        plain: AthleteProbable(hint="starter", note="Titolare probabile", blocked=False),
    }

    assert suspended_ids(everyone, _kickoffs(everyone), probable) == {suspended}
    # Senza partita nel turno non prende il voto, ma non è «squalificato».
    assert suspended_ids([no_game], {}, {}) == set()


# -- traccia e avviso ----------------------------------------------------------------------


def test_the_swap_only_applies_to_system_lineups_nobody_saved_afterwards() -> None:
    draft = LineupAutoResolutionSource.DRAFT
    copied = LineupAutoResolutionSource.PREVIOUS_ROUND
    zero = LineupAutoResolutionSource.ZERO_FALLBACK

    assert suspended_swap_applies(draft, 1)
    assert suspended_swap_applies(copied, 1)
    # Salvata a mano da chi l'ha ricevuta (la revisione sale), o formazione normale, o a zero.
    assert not suspended_swap_applies(copied, 2)
    assert not suspended_swap_applies(None, 1)
    assert not suspended_swap_applies(zero, 1)


def test_the_notice_names_who_came_in_and_who_went_to_the_bench() -> None:
    details = {
        "roundNumber": 12,
        "suspended": [
            {
                "athleteName": "A. Rossi",
                "substituteName": "B. Verdi",
                "role": "D",
            }
        ],
    }

    assert turn_start_messages(details) == [
        "All'inizio del turno 12 B. Verdi è entrato al posto di A. Rossi (squalificato), "
        "che va in panchina."
    ]


def test_the_notice_says_when_nobody_can_take_the_place() -> None:
    details = {
        "roundNumber": 12,
        "suspendedNoSubstitute": [{"athleteName": "Thiago", "role": "P"}],
    }

    assert turn_start_messages(details) == [
        "All'inizio del turno 12 Thiago è squalificato e resta titolare: "
        "in panchina non c'è nessun portiere che possa prendere il suo posto."
    ]


def test_the_notice_names_the_league_round_and_the_european_round() -> None:
    """Rosario 7/12: «All'inizio della giornata N (turno europeo M)», come sito e app."""
    details = {
        "roundNumber": 14,
        "suspendedNoSubstitute": [{"athleteName": "Thiago", "role": "P"}],
    }

    assert turn_start_messages(details, league_round_number=2) == [
        "All'inizio della giornata 2 (turno europeo 14) Thiago è squalificato e resta titolare: "
        "in panchina non c'è nessun portiere che possa prendere il suo posto."
    ]
