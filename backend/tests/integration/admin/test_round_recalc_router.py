"""«Ricalcola turno» nel pannello operatore (1.6): percorsi, permessi, blocco e registro."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_turns.test_fantasy_turns import (
    _promote_to_operator,
    _register_and_login,
)
from tests.integration.fantasy_turns.test_round_formula_recalc import (
    _calculated_round,
    _fixture_status,
    _notification_count,
    _slot_state,
    _state,
)

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueState,
)
from database.session import create_session_factory
from fantasy_turns.models import FantasyRound
from fantasy_turns.round_formula_recalc_progress import acquire_lock, release_lock
from leagues.models.league import League

FORMULA_KEYS = {"version", "label", "description", "introducedOn", "isDefault"}
ROW_KEYS = {
    "key",
    "roundIds",
    "leagueIds",
    "leaguesCount",
    "roundNumber",
    "label",
    "windowStart",
    "windowEnd",
    "status",
    "canRecalc",
    "blockedReason",
    "formulaVersion",
    "calculatedAt",
}
LOG_KEYS = {
    "id",
    "at",
    "roundId",
    "actorName",
    "leagueId",
    "leagueName",
    "roundNumber",
    "fromVersion",
    "toVersion",
    "reason",
    "status",
    "message",
}
PROGRESS_KEYS = {"jobId", "status", "percent", "stage", "message", "errorCode", "result"}
RESULT_KEYS = {"leagues", "roundsConsidered", "roundsRecalculated", "roundsFailed", "errors"}
ERROR_KEYS = {"leagueName", "roundNumber", "message"}


@pytest.fixture()
def db_session(db_url: str, migrated_engine: object) -> Iterator[Session]:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _operator_headers(client: TestClient, db_session: Session, email: str) -> dict[str, str]:
    token, user_id = _register_and_login(client, email)
    _promote_to_operator(db_session, user_id)
    return {"Authorization": f"Bearer {token}"}


def _post(client: TestClient, headers: dict[str, str], body: dict) -> object:
    return client.post("/admin/turni/ricalcolo", headers=headers, json=body)


def test_every_endpoint_rejects_a_user_who_is_not_an_operator(
    client: TestClient, db_session: Session
) -> None:
    token, _user_id = _register_and_login(client, "ricalcolo-turno.member@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    body = {"roundIds": [str(uuid4())], "formulaVersion": "beta-v0.2", "reason": "Prova"}
    assert client.get("/admin/formule", headers=headers).status_code == 403
    assert client.get("/admin/turni/ricalcolo/turni", headers=headers).status_code == 403
    assert client.get("/admin/turni/ricalcolo/registro", headers=headers).status_code == 403
    assert client.post("/admin/turni/ricalcolo", headers=headers, json=body).status_code == 403
    assert client.get(f"/admin/turni/ricalcolo/{uuid4()}", headers=headers).status_code == 403
    # Senza accesso nemmeno si arriva alla validazione.
    assert client.get("/admin/formule").status_code in {401, 403}


def test_formulas_endpoint_lists_both_with_the_contract_fields(
    client: TestClient, db_session: Session
) -> None:
    headers = _operator_headers(client, db_session, "ricalcolo-turno.formule@example.com")
    response = client.get("/admin/formule", headers=headers)
    assert response.status_code == 200, response.text
    formulas = response.json()["formulas"]
    assert [item["version"] for item in formulas] == ["beta-v0.1", "beta-v0.2"]
    assert all(set(item) == FORMULA_KEYS for item in formulas)
    assert [item["isDefault"] for item in formulas] == [True, False]
    assert [item["introducedOn"] for item in formulas] == ["2026-11-12", "2026-12-01"]
    assert [item["label"] for item in formulas] == [
        "Formula attuale",
        "Nuova formula (variante C)",
    ]


def test_static_paths_are_not_swallowed_by_the_job_id_path(
    client: TestClient, db_session: Session
) -> None:
    """Ordine delle rotte: «turni» e «registro» sono percorsi veri, non un {jobId}."""
    headers = _operator_headers(client, db_session, "ricalcolo-turno.rotte@example.com")
    rounds = client.get("/admin/turni/ricalcolo/turni", headers=headers)
    assert rounds.status_code == 200, rounds.text
    assert set(rounds.json()) == {"rounds", "leagueFormulaVersion"}
    log = client.get("/admin/turni/ricalcolo/registro", headers=headers)
    assert log.status_code == 200, log.text
    assert set(log.json()) == {"entries"}
    missing = client.get(f"/admin/turni/ricalcolo/{uuid4()}", headers=headers)
    assert missing.status_code == 404
    assert missing.json()["code"] == "round_recalc_job_not_found"
    # Gli altri percorsi dell'amministrazione dei turni non cambiano.
    assert client.get("/admin/turni/leghe", headers=headers).status_code == 200


def test_round_list_says_which_formula_the_league_uses_for_new_rounds(
    client: TestClient, db_session: Session
) -> None:
    """«In uso per i turni nuovi» è la formula della variante della lega, non la predefinita.

    QA 10-11/12: la finestra segnava `isDefault` (formula predefinita globale, beta-v0.1) anche per
    le leghe con la variante C, che i turni nuovi li calcolano con beta-v0.2.
    """
    headers = _operator_headers(client, db_session, "ricalcolo-turno.in-uso@example.com")
    leagues = {}
    for code in ("variante_c", "formula_attuale"):
        league = League(
            name=f"Lega {code}",
            season_year=2026,
            state=LeagueState.ACTIVE,
            rating_variant_code=code,
        )
        db_session.add(league)
        db_session.flush()
        leagues[code] = league.id
    db_session.commit()

    def in_use(params: dict[str, str] | None = None) -> object:
        response = client.get("/admin/turni/ricalcolo/turni", headers=headers, params=params)
        assert response.status_code == 200, response.text
        return response.json()["leagueFormulaVersion"]

    assert in_use({"leagueId": str(leagues["variante_c"])}) == "beta-v0.2"
    assert in_use({"leagueId": str(leagues["formula_attuale"])}) == "beta-v0.1"
    # Con tutte le leghe attive non c'è UNA formula dei turni nuovi: ogni lega ha la sua.
    assert in_use() is None


def test_post_validates_reason_formula_rounds_and_round_ids(
    client: TestClient, db_session: Session
) -> None:
    headers = _operator_headers(client, db_session, "ricalcolo-turno.validazione@example.com")
    fantasy_round = _calculated_round(db_session)
    good = {
        "roundIds": [str(fantasy_round.id)],
        "formulaVersion": "beta-v0.2",
        "reason": "Prova della variante C",
    }
    # Motivo vuoto, di soli spazi o mancante: stesso messaggio italiano e stesso formato degli
    # altri 422 di questo percorso (`message` e `code`, nient'altro).
    no_reason = {key: value for key, value in good.items() if key != "reason"}
    for body in (
        {**good, "reason": ""},
        {**good, "reason": "   "},
        {**good, "reason": "\n\t"},
        no_reason,
    ):
        response = _post(client, headers, body)
        assert response.status_code == 422, (body, response.text)
        assert response.json() == {
            "message": "Indica il motivo del ricalcolo.",
            "code": "recalc_reason_required",
        }
    assert _post(client, headers, {**good, "roundIds": []}).status_code == 422
    assert _post(client, headers, {**good, "roundIds": ["non-un-uuid"]}).status_code == 422
    unknown_formula = _post(client, headers, {**good, "formulaVersion": "beta-v9.9"})
    assert unknown_formula.status_code == 422
    assert unknown_formula.json()["code"] == "unknown_formula"
    unknown_round = _post(client, headers, {**good, "roundIds": [str(uuid4())]})
    assert unknown_round.status_code == 422
    assert unknown_round.json()["code"] == "round_not_found"
    # Nessuna richiesta sbagliata ha lasciato il blocco acceso né toccato il turno.
    assert acquire_lock("controllo") is True
    release_lock("controllo")
    assert _state(db_session, fantasy_round.id).homologation_formula_version == "beta-v0.1"


def test_recalc_job_changes_the_round_with_no_notification_and_can_be_undone(
    client: TestClient, db_session: Session
) -> None:
    headers = _operator_headers(client, db_session, "ricalcolo-turno.operatore@example.com")
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    base_slot = _slot_state(db_session, league_id)
    notifications_before = _notification_count(db_session, league_id)

    started = _post(
        client,
        headers,
        {
            "roundIds": [str(fantasy_round.id)],
            "formulaVersion": "beta-v0.2",
            "reason": "Prova della variante C",
        },
    )
    assert started.status_code == 200, started.text
    job = started.json()
    assert set(job) == {"jobId", "status", "message"} and job["status"] == "queued"
    assert job["message"] == "Ricalcolo avviato per 1 turno."

    # In test Celery gira subito (eager): il lavoro è già finito.
    progress = client.get(f"/admin/turni/ricalcolo/{job['jobId']}", headers=headers)
    assert progress.status_code == 200, progress.text
    body = progress.json()
    assert set(body) == PROGRESS_KEYS
    assert body["status"] == "completed" and body["percent"] == 100
    assert body["message"] == "1 turno considerato: 1 ricalcolato, 0 falliti."
    assert set(body["result"]) == RESULT_KEYS
    assert body["result"] == {
        "leagues": 1,
        "roundsConsidered": 1,
        "roundsRecalculated": 1,
        "roundsFailed": 0,
        "errors": [],
    }
    # Il blocco è stato rilasciato a fine lavoro.
    assert acquire_lock("controllo") is True
    release_lock("controllo")

    changed = _state(db_session, fantasy_round.id)
    assert changed.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert changed.homologation_formula_version == "beta-v0.2"
    assert _slot_state(db_session, league_id) != base_slot
    assert _notification_count(db_session, league_id) == notifications_before

    # L'elenco della lega dice con quale formula è stato calcolato il turno.
    listed = client.get(
        "/admin/turni/ricalcolo/turni", headers=headers, params={"leagueId": str(league_id)}
    )
    assert listed.status_code == 200, listed.text
    (row,) = listed.json()["rounds"]
    assert set(row) == ROW_KEYS
    assert row["roundIds"] == [str(fantasy_round.id)]
    assert row["leagueIds"] == [str(league_id)] and row["leaguesCount"] == 1
    assert row["label"] == "Turno 1" and row["roundNumber"] == 1
    assert row["status"] == "homologated" and row["canRecalc"] is True
    assert row["blockedReason"] is None and row["formulaVersion"] == "beta-v0.2"
    assert row["calculatedAt"] and row["windowStart"] and row["windowEnd"]

    # Senza `leagueId`: le leghe attive (la lega di prova si era conclusa da sola: la si riattiva).
    assert not any(
        str(fantasy_round.id) in item["roundIds"]
        for item in client.get("/admin/turni/ricalcolo/turni", headers=headers).json()["rounds"]
    )
    db_session.expire_all()
    league = db_session.get(League, league_id)
    assert league is not None
    league.state = LeagueState.ACTIVE
    db_session.commit()
    everywhere = client.get("/admin/turni/ricalcolo/turni", headers=headers).json()["rounds"]
    mine = [item for item in everywhere if str(fantasy_round.id) in item["roundIds"]]
    assert len(mine) == 1 and set(mine[0]) == ROW_KEYS
    assert mine[0]["formulaVersion"] == "beta-v0.2" and mine[0]["leaguesCount"] == 1

    # Si torna alla formula attuale: stessi punti di prima.
    back = _post(
        client,
        headers,
        {
            "roundIds": [str(fantasy_round.id)],
            "formulaVersion": "beta-v0.1",
            "reason": "Si torna alla formula attuale",
        },
    )
    assert back.status_code == 200, back.text
    assert (
        client.get(f"/admin/turni/ricalcolo/{back.json()['jobId']}", headers=headers).json()[
            "result"
        ]["roundsRecalculated"]
        == 1
    )
    assert _slot_state(db_session, league_id) == base_slot
    assert _state(db_session, fantasy_round.id).homologation_formula_version == "beta-v0.1"
    assert _notification_count(db_session, league_id) == notifications_before

    # Registro: dal più recente, con il turno (`roundId`) e le due formule.
    log = client.get(
        "/admin/turni/ricalcolo/registro",
        headers=headers,
        params={"leagueId": str(league_id), "limit": 10},
    )
    assert log.status_code == 200, log.text
    entries = log.json()["entries"]
    assert len(entries) == 2 and all(set(entry) == LOG_KEYS for entry in entries)
    assert [(e["fromVersion"], e["toVersion"], e["status"]) for e in entries] == [
        ("beta-v0.2", "beta-v0.1", "ok"),
        ("beta-v0.1", "beta-v0.2", "ok"),
    ]
    assert all(e["roundId"] == str(fantasy_round.id) and e["roundNumber"] == 1 for e in entries)
    assert all(e["leagueId"] == str(league_id) for e in entries)
    assert entries[1]["reason"] == "Prova della variante C"
    assert entries[0]["leagueName"] == "Lega Scontro Diretto" and entries[0]["actorName"]
    one = client.get(
        "/admin/turni/ricalcolo/registro",
        headers=headers,
        params={"leagueId": str(league_id), "limit": 1},
    )
    assert len(one.json()["entries"]) == 1
    nobody = client.get(
        "/admin/turni/ricalcolo/registro", headers=headers, params={"leagueId": str(uuid4())}
    )
    assert nobody.json() == {"entries": []}


def test_only_one_recalc_at_a_time(client: TestClient, db_session: Session) -> None:
    headers = _operator_headers(client, db_session, "ricalcolo-turno.blocco@example.com")
    fantasy_round = _calculated_round(db_session)
    body = {
        "roundIds": [str(fantasy_round.id)],
        "formulaVersion": "beta-v0.2",
        "reason": "Mentre ne gira un altro",
    }
    assert acquire_lock("un-altro-ricalcolo") is True
    try:
        refused = _post(client, headers, body)
        assert refused.status_code == 409, refused.text
        assert refused.json()["code"] == "round_recalc_already_running"
        # Il turno non è stato toccato e il blocco dell'altro ricalcolo non è stato rilasciato.
        assert _state(db_session, fantasy_round.id).homologation_formula_version == "beta-v0.1"
        assert acquire_lock("terzo") is False
    finally:
        release_lock("un-altro-ricalcolo")
    assert _post(client, headers, body).status_code == 200


def test_unfinished_round_ends_in_errors_with_fixed_keys_and_the_log(
    client: TestClient, db_session: Session
) -> None:
    headers = _operator_headers(client, db_session, "ricalcolo-turno.partite@example.com")
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    base_slot = _slot_state(db_session, league_id)

    with _fixture_status(db_session, "1H"):
        listed = client.get(
            "/admin/turni/ricalcolo/turni", headers=headers, params={"leagueId": str(league_id)}
        ).json()["rounds"]
        assert listed[0]["canRecalc"] is False
        assert "partite in corso" in listed[0]["blockedReason"]
        started = _post(
            client,
            headers,
            {
                "roundIds": [str(fantasy_round.id)],
                "formulaVersion": "beta-v0.2",
                "reason": "Partita ancora in corso",
            },
        )
        assert started.status_code == 200, started.text
        progress = client.get(
            f"/admin/turni/ricalcolo/{started.json()['jobId']}", headers=headers
        ).json()

    assert progress["status"] == "completed"
    result = progress["result"]
    assert result["roundsConsidered"] == 1
    assert result["roundsRecalculated"] == 0 and result["roundsFailed"] == 1
    (error,) = result["errors"]
    assert set(error) == ERROR_KEYS
    assert error["leagueName"] == "Lega Scontro Diretto" and error["roundNumber"] == "1"
    assert "partite in corso" in error["message"]

    assert _state(db_session, fantasy_round.id).homologation_formula_version == "beta-v0.1"
    assert _slot_state(db_session, league_id) == base_slot
    (entry,) = client.get(
        "/admin/turni/ricalcolo/registro", headers=headers, params={"leagueId": str(league_id)}
    ).json()["entries"]
    assert entry["status"] == "failed" and entry["roundId"] == str(fantasy_round.id)
    assert "partite in corso" in entry["message"]


def test_job_messages_use_singular_and_plural_for_the_number_of_rounds(
    client: TestClient, db_session: Session
) -> None:
    headers = _operator_headers(client, db_session, "ricalcolo-turno.plurale@example.com")
    first = _calculated_round(db_session)
    second = _calculated_round(db_session)
    started = _post(
        client,
        headers,
        {
            "roundIds": [str(first.id), str(second.id)],
            "formulaVersion": "beta-v0.2",
            "reason": "Due turni insieme",
        },
    )
    assert started.status_code == 200, started.text
    assert started.json()["message"] == "Ricalcolo avviato per 2 turni."
    progress = client.get(
        f"/admin/turni/ricalcolo/{started.json()['jobId']}", headers=headers
    ).json()
    assert progress["status"] == "completed"
    assert progress["message"] == "2 turni considerati: 2 ricalcolati, 0 falliti."
    assert progress["result"]["roundsRecalculated"] == 2


def test_list_puts_the_recalculable_rounds_first_then_the_grey_ones(
    client: TestClient, db_session: Session
) -> None:
    """Prima i turni con `canRecalc=true` (dal più recente), poi gli altri (dal più recente)."""
    headers = _operator_headers(client, db_session, "ricalcolo-turno.ordine@example.com")
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    now = datetime.now(UTC)
    # Turni futuri saltati (grigi), tutti PIÙ recenti di quello giocato.
    for number in (2, 3, 4):
        db_session.add(
            FantasyRound(
                league_id=league_id,
                number=number,
                kind=FantasyTurnKind.WEEKEND,
                window_start_at=now + timedelta(days=7 * number),
                window_end_at=now + timedelta(days=7 * number + 3),
                status=FantasyTurnStatus.SKIPPED,
                generated_at=now,
            )
        )
    db_session.commit()

    def check(rounds: list[dict]) -> None:
        flags = [item["canRecalc"] for item in rounds]
        assert flags == sorted(flags, reverse=True), flags
        for recalculable in (True, False):
            starts = [item["windowStart"] for item in rounds if item["canRecalc"] is recalculable]
            assert starts == sorted(starts, reverse=True)

    own = client.get(
        "/admin/turni/ricalcolo/turni", headers=headers, params={"leagueId": str(league_id)}
    ).json()["rounds"]
    assert [item["label"] for item in own] == ["Turno 1", "Turno 4", "Turno 3", "Turno 2"]
    assert [item["canRecalc"] for item in own] == [True, False, False, False]
    check(own)

    # Senza `leagueId` (leghe attive): la lega di prova si era conclusa da sola, la si riattiva.
    db_session.expire_all()
    league = db_session.get(League, league_id)
    assert league is not None
    league.state = LeagueState.ACTIVE
    db_session.commit()
    everywhere = client.get("/admin/turni/ricalcolo/turni", headers=headers).json()["rounds"]
    assert any(item["canRecalc"] for item in everywhere)
    assert any(not item["canRecalc"] for item in everywhere)
    check(everywhere)
    mine = [
        index for index, item in enumerate(everywhere) if str(fantasy_round.id) in item["roundIds"]
    ]
    assert len(mine) == 1 and everywhere[mine[0]]["canRecalc"] is True
