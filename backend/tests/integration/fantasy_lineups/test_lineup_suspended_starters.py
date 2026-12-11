# ruff: noqa: F811
"""La formazione automatica sostituisce i titolari squalificati con la panchina (Rosario, 30/11).

Segnalazione della corsa QA: nella copia automatica del turno 12 di qa-02 (`previous_round`, 11
titolari, `submittedAt` 28/11 09:00) restava titolare Thiago, squalificato (alone rosso, S.V.).
Rosario: quando il sistema schiera da solo una formazione (formazione mancante: bozza o copia
dell'ultimo turno; regola di inizio turno) un titolare squalificato lascia il posto al primo della
panchina dello stesso ruolo che può giocare, e prende il suo posto in panchina. Le formazioni
salvate a mano non si toccano.

Squalificato = la stessa definizione dell'alone rosso di sito e app: assenza `suspended` che
blocca la selezione, dalla formazione probabile (`availability.suspended_ids`).

Nei test la formazione del turno 1 è quella di `_payload` (4-3-3, titolari P1 D1-D4 C1-C3 A1-A3).
La copia automatica del turno 2 ha la panchina riordinata a blocchi di ruolo (`copy_previous_lineup`
rimette in regola la panchina attiva): P2 D5 D6 D7 C4 C5 C6 A4 A5 A6, poi la tribuna P3 D8-D11
C7-C11 A7-A10. La bozza invece resta come è stata salvata.
"""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session
from tests.integration.fantasy_lineups.test_lineup_athlete_left_roster import _replace_in_roster
from tests.integration.fantasy_lineups.test_lineup_departure_purge import (
    _add_future_round,
    _bench,
    _close_round,
    _name,
    _round_clubs,
    _save_draft,
    _starters,
    _stored,
    _submission,
)
from tests.integration.fantasy_lineups.test_lineup_turn_start_autofill import (
    _bench_ids,
    _left_roster_messages,
    _payload,
    _run_job,
    _save,
    _start_turn,
    _turn_start_audits,
    _url,
)
from tests.integration.fantasy_lineups.test_trade_overflow_lineup import (  # noqa: F401
    _headers,
    _trade_league,
    competition_ids,
    db_session,
)

from database.enums import FantasyRole
from fantasy_lineups.fallback_service import ensure_lineup_submissions_for_round
from fantasy_lineups.substitution_service import compute_round_effective_lineups
from fantasy_turns.round_calculation_service import calculate_league_round
from sports_data.predicted.models import PredictedLineupPlayer, PredictedLineupSnapshot

# (tipo, etichetta, blocca la scelta): come li scrive la sincronizzazione delle formazioni.
ABSENCES = {
    "suspended": ("suspension", "Squalificato", True),
    "injured": ("injury", "Infortunato", True),
    "doubtful": ("doubtful", "Dubbio", False),
}


# -- helper -------------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _retire_fixtures(db_session: Session):
    """Le partite del test escono dalla finestra dei turni: con tante partite future nel database
    di prova (ogni test ne crea di nuove) la lega del test dopo avrebbe un turno 1 già generato
    dal sistema, e `_trade_league` ne crea un altro (`uq_fantasy_rounds_league_number`)."""
    yield
    db_session.rollback()
    db_session.execute(text("UPDATE fixtures SET kickoff_at = kickoff_at - interval '90 days'"))
    db_session.commit()


def _seed_absences(db_session: Session, round_id: str, absences: dict[UUID, str]) -> None:
    """Formazione probabile validata del turno con gli assenti dati: {calciatore: tipo}.

    Un solo snapshot per partita (conta l'ultimo): tutti gli assenti del test stanno qui.
    """
    fixture = _round_clubs(db_session, round_id)[0]
    db_session.add(
        PredictedLineupSnapshot(
            fixture_id=fixture.id,
            fotmob_match_id=None,
            lineup_type="predicted",
            source="fotmob",
            reliability="validated",
            warning_codes=[],
            fetched_at=datetime.now(UTC) - timedelta(minutes=30),
            home_formation="4-3-3",
            players=[
                PredictedLineupPlayer(
                    athlete_id=athlete_id,
                    side="home",
                    display_name=_name(db_session, athlete_id),
                    is_starter=False,
                    is_unavailable=True,
                    unavailability_type=ABSENCES[kind][0],
                    unavailability_label=ABSENCES[kind][1],
                    blocks_selection=ABSENCES[kind][2],
                    sort_order=index,
                )
                for index, (athlete_id, kind) in enumerate(absences.items(), start=1)
            ],
        )
    )
    db_session.commit()


def _second_round(
    client: TestClient,
    db_session: Session,
    setup: dict,
    *,
    id_offset: int,
    teams: tuple[str, ...] = ("a",),
) -> dict:
    """Il turno 1 giocato e omologato con la formazione di ogni squadra in ``teams``; il turno 2
    aperto tra due ore, senza formazioni. Restituisce ``setup`` col turno 2 come turno corrente."""
    for team in teams:
        _save(client, setup, _payload(setup, team), team=team)
    _close_round(
        db_session,
        setup["round_id"],
        started=datetime.now(UTC) - timedelta(hours=3),
        homologated=True,
    )
    second_round = _add_future_round(
        db_session,
        setup,
        number=2,
        kickoff=datetime.now(UTC) + timedelta(hours=2),
        provider_offset=id_offset + 60_000,
    )
    return {**setup, "round_id": second_round}


def _get(client: TestClient, setup: dict, team: str = "a") -> dict:
    response = client.get(_url(setup), headers=_headers(setup[f"token_{team}"]))
    assert response.status_code == 200, response.json()
    return response.json()


def _audits(db_session: Session, setup: dict, team: str = "a") -> list[dict]:
    return [
        audit
        for audit in _turn_start_audits(db_session, setup, team)
        if audit["roundId"] == setup["round_id"]
    ]


def _lineup(
    payload: dict,
    setup: dict,
    *,
    copied: bool = True,
    team: str = "a",
    starters: dict[int, UUID] | None = None,
    bench: dict[int, UUID] | None = None,
) -> tuple[list[tuple[int, UUID]], list[tuple[int, UUID]]]:
    """(titolari, panchina) attesi nel DB: la formazione di base con i posti cambiati.

    Di base la copia automatica (panchina a blocchi di ruolo, vedi la descrizione del file) o,
    con ``copied=False``, la formazione come è nel payload (la bozza).
    """
    p, d, c, a = (
        setup[f"roles_{team}"][role]
        for role in (FantasyRole.P, FantasyRole.D, FantasyRole.C, FantasyRole.A)
    )
    starter_ids = [UUID(item) for item in payload["starterAthleteIds"]]
    bench_ids = (
        [p[1], *d[4:7], *c[3:6], *a[3:6], p[2], *d[7:], *c[6:], *a[6:]]
        if copied
        else [UUID(item) for item in payload["benchAthleteIds"]]
    )
    for position, athlete_id in (starters or {}).items():
        starter_ids[position] = athlete_id
    for position, athlete_id in (bench or {}).items():
        bench_ids[position] = athlete_id
    return list(enumerate(starter_ids)), list(enumerate(bench_ids))


def _assert_lineup(db_session: Session, setup: dict, expected, team: str = "a") -> None:
    stored = _stored(db_session, setup["round_id"], setup[f"team_{team}"])
    assert (_starters(stored), _bench(stored)) == expected


# -- 1. formazione automatica al primo blocco: bozza o copia del turno prima ---------------


@pytest.mark.parametrize(
    ("source", "id_offset", "bench_position"),
    [("previous_round", 11_000_000, 1), ("draft", 11_200_000, 3)],
)
def test_automatic_lineup_replaces_a_suspended_starter_with_the_first_bench_player(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    source: str,
    id_offset: int,
    bench_position: int,
) -> None:
    """Il caso della segnalazione: titolare squalificato nella copia (o nella bozza) automatica."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix=f"sq.base.{source}", id_offset=id_offset
    )
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=id_offset)
    if source == "draft":
        _save_draft(client, second, payload)
    _seed_absences(db_session, second["round_id"], {d[1]: "suspended"})
    _start_turn(db_session, second)

    body = _get(client, second)

    assert body["lineup"]["autoResolutionSource"] == source
    assert body["lineup"]["module"] == "4-3-3"
    # D2 (3° titolare, squalificato) lascia il posto a D5, primo difensore della panchina, e va
    # al suo posto in panchina: nessuno sparisce, gli altri non si spostano.
    expected = _lineup(
        payload,
        second,
        copied=source == "previous_round",
        starters={2: d[4]},
        bench={bench_position: d[1]},
    )
    _assert_lineup(db_session, second, expected)
    stored = _stored(db_session, second["round_id"], second["team_a"])
    roles = second["role_of"]
    assert Counter(roles[athlete_id] for _, athlete_id in _starters(stored)) == Counter(
        {FantasyRole.P: 1, FantasyRole.D: 4, FantasyRole.C: 3, FantasyRole.A: 3}
    )
    assert Counter(roles[item] for item in _bench_ids(stored)[:10])[FantasyRole.D] == 3

    # Traccia: l'avviso con i nomi, e l'audit con chi è entrato e dove è andato lo squalificato.
    assert _left_roster_messages(body) == [
        "All'inizio della giornata 2 (turno europeo 2) "
        f"{_name(db_session, d[4])} è entrato al posto di "
        f"{_name(db_session, d[1])} (squalificato), che va in panchina."
    ]
    audits = _audits(db_session, second)
    assert len(audits) == 1
    assert audits[0]["fills"] == []
    assert audits[0]["suspendedNoSubstitute"] == []
    assert audits[0]["suspended"] == [
        {
            "athleteId": str(d[1]),
            "athleteName": _name(db_session, d[1]),
            "role": "D",
            "starterSortOrder": 2,
            "substituteId": str(d[4]),
            "substituteName": _name(db_session, d[4]),
            "benchSortOrder": bench_position,
        }
    ]
    submission = _submission(db_session, second["round_id"], second["team_a"])
    assert submission.revision == 1  # nessuna mossa tattica, nessuna nuova revisione
    assert body["tacticalMovesUsed"] == 0

    # Riaperta, o con il giro del job, non cambia più niente: né la formazione né l'audit.
    stored = _stored(db_session, second["round_id"], second["team_a"])
    _get(client, second)
    _run_job(db_session)
    _get(client, second)
    assert _stored(db_session, second["round_id"], second["team_a"]) == stored
    assert len(_audits(db_session, second)) == 1


def test_several_suspended_starters_skip_suspended_and_injured_bench_players(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Due titolari squalificati; il primo e il secondo difensore della panchina non possono
    giocare (uno squalificato, uno infortunato confermato): entrano i successivi, in ordine."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.piu", id_offset=11_400_000
    )
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=11_400_000)
    _seed_absences(
        db_session,
        second["round_id"],
        {d[1]: "suspended", d[2]: "suspended", d[4]: "suspended", d[5]: "injured"},
    )
    _start_turn(db_session, second)

    body = _get(client, second)

    # Difensori in panchina, nell'ordine: D5 (squalificato), D6 (infortunato), D7, poi D8 (tribuna).
    # D2 -> D7 (4° in panchina), D3 -> D8 (12°); D5 e D6 restano dove sono.
    assert body["lineup"]["autoResolutionSource"] == "previous_round"
    expected = _lineup(payload, second, starters={2: d[6], 3: d[7]}, bench={3: d[1], 11: d[2]})
    _assert_lineup(db_session, second, expected)
    stored = _stored(db_session, second["round_id"], second["team_a"])
    assert _bench_ids(stored)[1] == d[4]
    assert _bench_ids(stored)[2] == d[5]
    assert _left_roster_messages(body) == [
        "All'inizio della giornata 2 (turno europeo 2) "
        f"{_name(db_session, d[6])} è entrato al posto di "
        f"{_name(db_session, d[1])} (squalificato), che va in panchina.",
        "All'inizio della giornata 2 (turno europeo 2) "
        f"{_name(db_session, d[7])} è entrato al posto di "
        f"{_name(db_session, d[2])} (squalificato), che va in panchina.",
    ]
    assert [item["athleteId"] for item in _audits(db_session, second)[0]["suspended"]] == [
        str(d[1]),
        str(d[2]),
    ]


def test_without_a_substitute_of_the_role_the_suspended_starter_stays_and_is_reported_once(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Il portiere titolare è squalificato e gli altri due portieri non possono giocare: resta
    titolare (non si peggiora) e l'avviso «nessun sostituto» è uno solo. Nello stesso turno il
    difensore squalificato si sostituisce."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.nessuno", id_offset=11_600_000
    )
    p = setup["roles_a"][FantasyRole.P]
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=11_600_000)
    _seed_absences(
        db_session,
        second["round_id"],
        {p[0]: "suspended", p[1]: "injured", p[2]: "suspended", d[3]: "suspended"},
    )
    _start_turn(db_session, second)

    body = _get(client, second)

    # Il portiere P1 resta; D4 (4° difensore titolare, posto 4) lascia il posto a D5.
    _assert_lineup(
        db_session, second, _lineup(payload, second, starters={4: d[4]}, bench={1: d[3]})
    )
    assert _left_roster_messages(body) == [
        "All'inizio della giornata 2 (turno europeo 2) "
        f"{_name(db_session, d[4])} è entrato al posto di "
        f"{_name(db_session, d[3])} (squalificato), che va in panchina.",
        "All'inizio della giornata 2 (turno europeo 2) "
        f"{_name(db_session, p[0])} è squalificato e resta titolare: "
        "in panchina non c'è nessun portiere che possa prendere il suo posto.",
    ]
    audits = _audits(db_session, second)
    assert len(audits) == 1
    assert [item["athleteId"] for item in audits[0]["suspendedNoSubstitute"]] == [str(p[0])]

    # Il job passa ogni minuto: la formazione non cambia e l'avviso non si ripete.
    stored = _stored(db_session, second["round_id"], second["team_a"])
    _run_job(db_session)
    _run_job(db_session)
    _get(client, second)
    assert _stored(db_session, second["round_id"], second["team_a"]) == stored
    assert len(_audits(db_session, second)) == 1


def test_a_doubtful_player_is_not_replaced_and_a_doubtful_bench_player_can_come_in(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Gli «in dubbio» (alone arancione) non sono squalificati né indisponibili."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.dubbio", id_offset=11_800_000
    )
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=11_800_000)
    _seed_absences(
        db_session,
        second["round_id"],
        {d[1]: "doubtful", d[2]: "suspended", d[4]: "doubtful"},
    )
    _start_turn(db_session, second)

    body = _get(client, second)

    # D2, in dubbio, resta titolare; D3, squalificato, lascia il posto a D5 (in dubbio, ma può
    # giocare) che è il primo difensore della panchina.
    _assert_lineup(
        db_session, second, _lineup(payload, second, starters={3: d[4]}, bench={1: d[2]})
    )
    assert len(_left_roster_messages(body)) == 1
    audits = _audits(db_session, second)
    assert [item["athleteId"] for item in audits[0]["suspended"]] == [str(d[2])]
    assert audits[0]["suspendedNoSubstitute"] == []


def test_a_suspended_player_already_on_the_bench_does_not_come_in(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """D5 è squalificato ed è già in panchina (2°): resta lì, e non entra al posto del
    centrocampista squalificato (che lascia il posto a C4, primo centrocampista della panchina)."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.panca", id_offset=12_000_000
    )
    c = setup["roles_a"][FantasyRole.C]
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=12_000_000)
    _seed_absences(db_session, second["round_id"], {d[4]: "suspended", c[0]: "suspended"})
    _start_turn(db_session, second)

    _get(client, second)

    # C1 (posto 5) lascia il posto a C4 (5° in panchina); D5 resta in panchina, al 2° posto.
    _assert_lineup(
        db_session, second, _lineup(payload, second, starters={5: c[3]}, bench={4: c[0]})
    )
    stored = _stored(db_session, second["round_id"], second["team_a"])
    assert _bench_ids(stored)[1] == d[4]
    assert [item["athleteId"] for item in _audits(db_session, second)[0]["suspended"]] == [
        str(c[0])
    ]


# -- 2. regola di inizio turno (job): dati che arrivano dopo la formazione automatica ------


def test_turn_start_job_replaces_a_suspended_starter_of_an_automatic_lineup(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """La copia automatica nasce al primo blocco senza squalificati; la squalifica arriva dopo
    (prima del primo calcolo): il giro del job la sistema con la stessa regola."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.job", id_offset=12_200_000
    )
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=12_200_000)
    _start_turn(db_session, second)
    first = _get(client, second)
    assert first["lineup"]["autoResolutionSource"] == "previous_round"
    _assert_lineup(db_session, second, _lineup(payload, second))
    assert _audits(db_session, second) == []

    _seed_absences(db_session, second["round_id"], {d[1]: "suspended"})
    _run_job(db_session)

    _assert_lineup(
        db_session, second, _lineup(payload, second, starters={2: d[4]}, bench={1: d[1]})
    )
    audits = _audits(db_session, second)
    assert len(audits) == 1
    assert [item["substituteId"] for item in audits[0]["suspended"]] == [str(d[4])]
    submission = _submission(db_session, second["round_id"], second["team_a"])
    assert submission.revision == 1
    body = _get(client, second)
    assert _left_roster_messages(body) == [
        "All'inizio della giornata 2 (turno europeo 2) "
        f"{_name(db_session, d[4])} è entrato al posto di "
        f"{_name(db_session, d[1])} (squalificato), che va in panchina."
    ]

    # Una seconda volta non cambia più niente.
    stored = _stored(db_session, second["round_id"], second["team_a"])
    _run_job(db_session)
    assert _stored(db_session, second["round_id"], second["team_a"]) == stored
    assert len(_audits(db_session, second)) == 1


# -- 3. formazioni salvate a mano: restano come le ha scelte il fantallenatore -------------


def test_a_lineup_saved_by_hand_keeps_its_suspended_starter(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """A salva la sua formazione col titolare squalificato; B ha la copia automatica con lo
    stesso caso. Al primo blocco cambia solo quella di B."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.mano", id_offset=12_400_000
    )
    d_a = setup["roles_a"][FantasyRole.D]
    d_b = setup["roles_b"][FantasyRole.D]
    payload_a = _payload(setup, "a")
    payload_b = _payload(setup, "b")
    second = _second_round(client, db_session, setup, id_offset=12_400_000, teams=("a", "b"))
    _save(client, second, payload_a, team="a")
    _seed_absences(db_session, second["round_id"], {d_a[1]: "suspended", d_b[1]: "suspended"})
    _start_turn(db_session, second)
    stored_a = _stored(db_session, second["round_id"], second["team_a"])

    body_a = _get(client, second, "a")
    body_b = _get(client, second, "b")
    _run_job(db_session)

    assert body_a["lineup"]["autoResolutionSource"] is None
    assert _stored(db_session, second["round_id"], second["team_a"]) == stored_a
    assert (2, d_a[1]) in _starters(stored_a)
    assert _audits(db_session, second, "a") == []
    assert _left_roster_messages(body_a) == []
    # La copia automatica di B: lo stesso caso, sostituito.
    assert body_b["lineup"]["autoResolutionSource"] == "previous_round"
    expected_b = _lineup(payload_b, second, team="b", starters={2: d_b[4]}, bench={1: d_b[1]})
    _assert_lineup(db_session, second, expected_b, "b")
    assert len(_audits(db_session, second, "b")) == 1


def test_an_automatic_lineup_saved_over_by_the_manager_is_left_alone(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Dopo un salvataggio del fantallenatore su una formazione automatica la revisione sale
    (ma `autoResolutionSource` resta): da lì è sua e il job non la tocca più."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.rev", id_offset=12_600_000
    )
    d_a = setup["roles_a"][FantasyRole.D]
    d_b = setup["roles_b"][FantasyRole.D]
    payload_b = _payload(setup, "b")
    second = _second_round(client, db_session, setup, id_offset=12_600_000, teams=("a", "b"))
    _start_turn(db_session, second)
    assert _get(client, second, "a")["lineup"]["autoResolutionSource"] == "previous_round"
    assert _get(client, second, "b")["lineup"]["autoResolutionSource"] == "previous_round"
    # Come un salvataggio del fantallenatore (`FantasyLineupService.save_lineup`: revisione + 1):
    # dopo il primo blocco ogni calciatore è bloccato, quindi lo si simula nel DB.
    submission = _submission(db_session, second["round_id"], second["team_a"])
    submission.revision = 2
    db_session.commit()
    stored_a = _stored(db_session, second["round_id"], second["team_a"])

    _seed_absences(db_session, second["round_id"], {d_a[1]: "suspended", d_b[1]: "suspended"})
    _run_job(db_session)

    assert _stored(db_session, second["round_id"], second["team_a"]) == stored_a
    assert (2, d_a[1]) in _starters(stored_a)
    assert _audits(db_session, second, "a") == []
    expected_b = _lineup(payload_b, second, team="b", starters={2: d_b[4]}, bench={1: d_b[1]})
    _assert_lineup(db_session, second, expected_b, "b")


# -- 4. chi è uscito dalla rosa: la regola 6.7 vince -------------------------------------


def test_a_starter_who_left_the_roster_and_is_suspended_follows_the_existing_hole_rule(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """D2 è uscito dalla rosa ed è anche squalificato: non viene «sostituito come squalificato»,
    il suo posto resta vuoto e lo copre la regola di inizio turno (voce 6.7) dalla panchina.
    Un altro titolare squalificato (D3) si sostituisce in più."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.uscito", id_offset=12_800_000
    )
    d = setup["roles_a"][FantasyRole.D]
    second = _second_round(client, db_session, setup, id_offset=12_800_000)
    newcomer = _replace_in_roster(db_session, setup, d[1], provider_id=12_899_999)
    _seed_absences(db_session, second["round_id"], {d[1]: "suspended", d[2]: "suspended"})
    _start_turn(db_session, second)

    body = _get(client, second)

    assert body["lineup"]["autoResolutionSource"] == "previous_round"
    stored = _stored(db_session, second["round_id"], second["team_a"])
    athletes = {athlete_id for _, _, athlete_id in stored}
    assert d[1] not in athletes  # uscito: non c'è più nella formazione, né titolare né panchina
    assert d[2] in athletes  # lo squalificato che è ancora in rosa è in panchina
    assert newcomer in _bench_ids(stored)
    starters = dict(_starters(stored))
    assert sorted(starters) == list(range(11))
    assert d[2] not in starters.values()
    # In campo i difensori sono ancora 4, tutti giocabili: D5 e D6, i primi due della panchina,
    # hanno preso i posti di D2 (uscito) e di D3 (squalificato).
    assert {starters[2], starters[3]} == {d[4], d[5]}
    audits = _audits(db_session, second)
    suspended = [item for audit in audits for item in audit["suspended"]]
    fills = [item for audit in audits for item in audit["fills"]]
    # D2 non compare tra i «sostituiti come squalificati»: era un posto vuoto (6.7) …
    assert [item["athleteId"] for item in suspended] == [str(d[2])]
    # … e il suo posto (il 3°) lo ha coperto la regola di inizio turno dalla panchina.
    assert [(fill["starterSortOrder"], fill["source"]) for fill in fills] == [(2, "bench")]


# -- 5. a fine turno, anche quando la regola di inizio turno non vale più -----------------


def test_end_of_turn_fallback_replaces_a_suspended_starter_even_after_the_first_calculation(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """B ha schierato e il turno è già stato calcolato; A non ha schierato e la sua copia nasce
    a fine turno (`ensure_lineup_submissions_for_round`): la regola di inizio turno non vale più
    (turno già calcolato), quindi lo squalificato lo sostituisce il servizio che crea la copia."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.fine", id_offset=13_000_000
    )
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=13_000_000, teams=("a", "b"))
    _save(client, second, _payload(setup, "b"), team="b")
    _seed_absences(db_session, second["round_id"], {d[1]: "suspended"})
    _close_round(
        db_session,
        second["round_id"],
        started=datetime.now(UTC) - timedelta(hours=3),
        homologated=False,
    )
    compute_round_effective_lineups(db_session, round_id=UUID(second["round_id"]))
    db_session.commit()

    result = ensure_lineup_submissions_for_round(
        db_session,
        round_id=UUID(second["round_id"]),
        league_id=UUID(second["league_id"]),
        actor_id=None,
        team_ids={UUID(second["team_a"])},
    )
    db_session.commit()

    assert result.resolved_from_previous_round == 1
    _assert_lineup(
        db_session, second, _lineup(payload, second, starters={2: d[4]}, bench={1: d[1]})
    )
    audits = _audits(db_session, second)
    assert [item["substituteId"] for item in audits[0]["suspended"]] == [str(d[4])]
    submission = _submission(db_session, second["round_id"], second["team_a"])
    assert submission.auto_resolution_source.value == "previous_round"


def test_calculation_of_a_finished_turn_fields_the_replacement_not_the_suspended_player(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Il calcolo di un turno concluso senza formazione di A: la copia ha già il sostituto."""
    setup = _trade_league(
        client, db_session, competition_ids, prefix="sq.calcolo", id_offset=13_200_000
    )
    d = setup["roles_a"][FantasyRole.D]
    payload = _payload(setup)
    second = _second_round(client, db_session, setup, id_offset=13_200_000)
    _seed_absences(db_session, second["round_id"], {d[1]: "suspended"})
    _close_round(
        db_session,
        second["round_id"],
        started=datetime.now(UTC) - timedelta(hours=3),
        homologated=False,
    )

    calculate_league_round(
        db_session,
        round_id=UUID(second["round_id"]),
        league_id=UUID(second["league_id"]),
        actor_id=None,
        automatic=True,
    )
    db_session.commit()

    _assert_lineup(
        db_session, second, _lineup(payload, second, starters={2: d[4]}, bench={1: d[1]})
    )
