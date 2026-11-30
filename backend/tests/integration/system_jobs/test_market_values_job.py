"""«Medie e Valore di mercato» nel pannello Job (QA 28→29/11, area 11).

Il job girava ogni ora ma il pannello scriveva «Mai eseguito» e l'interruttore non lo fermava:
il task non chiamava `allow_periodic`. Qui il task gira davvero (Celery eager) con la tabella
`system_jobs` vera; il calcolo dei Valori è finto (nessun dato di stagione da preparare) e il
fornitore sportivo non c'entra: questo job non lo chiama mai.
"""

from __future__ import annotations

import re
from types import SimpleNamespace
from uuid import UUID

import pytest
import redis
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url

from auth.models.user import User
from database.enums import LeagueAuditAction, PlatformRole
from database.session import create_session_factory
from leagues.models.league_audit_event import LeagueAuditEvent
from mail.capture import get_captured_emails
from market import valuation_tasks
from system_jobs import manual as manual_module
from system_jobs import running
from system_jobs.catalog import SYSTEM_JOBS_BY_KEY
from system_jobs.models import SystemJob, SystemJobRun
from system_jobs.service import ensure_defaults

PASSWORD = "Password123!"
KEY = "market-values-refresh"
TASK = SYSTEM_JOBS_BY_KEY[KEY].task


@pytest.fixture
def db_session(db_url: str, migrated_engine: object) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.rollback()
        session.execute(delete(SystemJobRun))
        session.execute(delete(SystemJob))
        session.execute(
            delete(LeagueAuditEvent).where(
                LeagueAuditEvent.action == LeagueAuditAction.SYSTEM_JOB_RUN_MANUAL
            )
        )
        session.commit()
        session.close()
        engine.dispose()


@pytest.fixture(autouse=True)
def _clean_running_markers(redis_url: str) -> None:
    client = redis.Redis.from_url(redis_url, decode_responses=True)
    for key in client.scan_iter(f"{running.KEY_PREFIX}*"):
        client.delete(key)
    yield
    for key in client.scan_iter(f"{running.KEY_PREFIX}*"):
        client.delete(key)


@pytest.fixture
def refreshed(monkeypatch: pytest.MonkeyPatch) -> list[int]:
    """Il calcolo dei Valori è finto: registra le stagioni che avrebbe ricalcolato."""
    calls: list[int] = []

    def fake_refresh(_session: object, *, season_year: int, force: bool) -> SimpleNamespace:
        calls.append(season_year)
        return SimpleNamespace(as_dict=lambda: {"seasonYear": season_year, "skipped": False})

    monkeypatch.setattr(valuation_tasks, "seasons_to_refresh", lambda _session: [2026])
    monkeypatch.setattr(valuation_tasks, "refresh_market_values", fake_refresh)
    return calls


def _only_enabled(session: Session, *keys: str) -> None:
    ensure_defaults(session)
    for row in session.scalars(select(SystemJob)).all():
        row.enabled = row.key in keys
    session.commit()


def _row(session: Session) -> SystemJob:
    session.expire_all()
    row = session.get(SystemJob, KEY)
    assert row is not None
    return row


def _runs(session: Session) -> list[SystemJobRun]:
    session.expire_all()
    query = select(SystemJobRun).where(SystemJobRun.job_key == KEY)
    return list(session.scalars(query.order_by(SystemJobRun.started_at)).all())


def _beat_run(task_id: str) -> object:
    """Un giro del beat: il task senza argomenti, in coda con un id suo."""
    return manual_module.dispatch_task(TASK, task_id=task_id, kwargs={})


def _login(client: TestClient, db_session: Session, email: str) -> dict[str, str]:
    client.post(
        "/auth/register",
        json={"email": email, "password": PASSWORD, "displayName": email.split("@")[0]},
    )
    emails = get_captured_emails()
    if emails:
        match = re.search(r"token=([A-Za-z0-9_-]+)", emails[-1].message.text_body)
        if match:
            client.post("/auth/verify-email", json={"token": match.group(1)})
    login = client.post("/auth/login", json={"email": email, "password": PASSWORD})
    assert login.status_code == 200, login.text
    user = db_session.get(User, UUID(login.json()["user"]["id"]))
    assert user is not None
    user.platform_role = PlatformRole.OPERATOR
    db_session.commit()
    return {"Authorization": f"Bearer {login.json()['accessToken']}"}


def _panel_job(client: TestClient, headers: dict[str, str]) -> dict[str, object]:
    response = client.get("/admin/job", headers=headers)
    assert response.status_code == 200, response.text
    return {job["key"]: job for job in response.json()}[KEY]


# --- il giro del beat -----------------------------------------------------------------------------


def test_con_il_job_spento_dal_pannello_il_giro_del_beat_si_salta(
    db_session: Session, refreshed: list[int]
) -> None:
    _only_enabled(db_session)  # tutti spenti

    _beat_run("beat-run-spento")

    assert refreshed == []
    assert _runs(db_session) == []  # un giro saltato non lascia un esito
    assert _row(db_session).last_started_at is None


def test_acceso_il_giro_parte_segna_la_partenza_e_il_pannello_non_dice_piu_mai_eseguito(
    client: TestClient, db_session: Session, refreshed: list[int]
) -> None:
    operator = _login(client, db_session, "marketjob-op1@example.com")
    _only_enabled(db_session, KEY)
    assert _panel_job(client, operator)["lastStartedAt"] is None  # prima: «Mai eseguito»

    _beat_run("beat-run-acceso")

    assert refreshed == [2026]
    row = _row(db_session)
    assert row.last_started_at is not None
    assert [run.outcome for run in _runs(db_session)] == ["ok"]
    job = _panel_job(client, operator)
    assert job["lastStartedAt"] is not None
    assert job["nextRunAt"] is not None  # partenza + frequenza: il pannello sa il prossimo giro
    assert job["lastRun"]["outcome"] == "ok"
    assert job["enabled"] is True


def test_il_giro_con_stagione_o_forza_parte_anche_a_job_spento_senza_toccare_la_partenza(
    db_session: Session, refreshed: list[int]
) -> None:
    """Da riga di comando (`celery call … --kwargs`): chi lo chiede lo vuole davvero."""
    _only_enabled(db_session)
    _beat_run("beat-run-spento")
    assert refreshed == []  # il giro del beat si salta

    valuation_tasks.refresh_market_values_task.apply(kwargs={"season_year": 2025}).get()
    valuation_tasks.refresh_market_values_task.apply(kwargs={"force": True}).get()

    assert refreshed == [2025, 2026]
    assert _row(db_session).last_started_at is None


# --- «Esegui» e «Esegui tutti» ------------------------------------------------------------------


def test_esegui_lancia_il_job_spento_una_volta_sola_e_registra_il_giro(
    client: TestClient, db_session: Session, refreshed: list[int]
) -> None:
    operator = _login(client, db_session, "marketjob-op2@example.com")
    _only_enabled(db_session)
    _beat_run("beat-run-1")  # spento: saltato
    assert refreshed == []

    response = client.post(f"/admin/job/{KEY}/esegui", headers=operator)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "started"
    assert "spento" in body["warning"]
    assert refreshed == [2026]  # il giro lanciato a mano ha girato davvero, una volta
    runs = _runs(db_session)
    assert [(run.outcome, run.task_id) for run in runs] == [("ok", body["taskId"])]
    row = _row(db_session)
    assert row.enabled is False  # resta spento
    assert row.last_started_at is None  # il lancio a mano non sposta il beat
    assert running.read(KEY) is None  # finito il giro, il segno «in esecuzione» è tolto
    audit = db_session.scalars(
        select(LeagueAuditEvent).where(
            LeagueAuditEvent.action == LeagueAuditAction.SYSTEM_JOB_RUN_MANUAL
        )
    ).all()
    assert [event.details["jobKey"] for event in audit] == [KEY]
    job = _panel_job(client, operator)
    assert job["lastRun"]["outcome"] == "ok"
    assert job["running"] is False
    # E il giro del beat, a job ancora spento, continua a saltarsi.
    _beat_run("beat-run-2")
    assert refreshed == [2026]


def test_esegui_tutti_lancia_il_job_acceso_e_il_giro_si_registra(
    client: TestClient, db_session: Session, refreshed: list[int], monkeypatch: pytest.MonkeyPatch
) -> None:
    operator = _login(client, db_session, "marketjob-op3@example.com")
    _only_enabled(db_session, KEY)
    _beat_run("beat-run-acceso")  # il beat lo ha mandato: segna la partenza
    started_by_beat = _row(db_session).last_started_at
    assert started_by_beat is not None
    refreshed.clear()
    # Gli altri job (non ce ne sono di accesi) non servono: nessun fornitore da chiamare.
    sent: list[str] = []
    real_dispatch = manual_module.dispatch_task

    def dispatch(task_name: str, *, task_id: str, kwargs: dict[str, object]) -> None:
        sent.append(task_name)
        real_dispatch(task_name, task_id=task_id, kwargs=kwargs)

    monkeypatch.setattr(manual_module, "dispatch_task", dispatch)

    response = client.post("/admin/job/esegui-tutti", headers=operator)

    assert response.status_code == 200, response.text
    body = response.json()
    assert [(result["key"], result["status"]) for result in body["results"]] == [(KEY, "started")]
    assert sent == [TASK]
    assert refreshed == [2026]
    assert [run.outcome for run in _runs(db_session)] == ["ok", "ok"]  # il giro del beat e il suo
    assert _row(db_session).last_started_at == started_by_beat  # il lancio a mano non lo sposta
