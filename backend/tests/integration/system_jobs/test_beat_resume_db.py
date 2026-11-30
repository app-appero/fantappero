"""Il beat riparte dalla tabella `system_jobs` vera (QA 28→29/11, area 11).

Il beat vero (`SystemJobScheduler`) legge le righe del database di prova; l'orologio è quello vero
e i margini sono di ore. Nessun task parte: ``apply_entry`` si limita a segnare cosa sarebbe stato
mandato. Nessuna chiamata al fornitore.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from celery import Celery
from sqlalchemy import delete
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url

from database.session import create_session_factory
from sports_data.schedule import sports_data_beat_schedule
from system_jobs.models import SystemJob, SystemJobRun
from system_jobs.scheduler import SystemJobScheduler
from system_jobs.service import allow_periodic, ensure_defaults

CATALOG = "sports-data-sync-catalog"
FIXTURES = "sports-data-sync-fixtures"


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
        session.commit()
        session.close()
        engine.dispose()


def _rows(
    session: Session,
    *,
    catalog: datetime | None,
    fixtures: datetime | None,
    enabled: tuple[str, ...] = (CATALOG, FIXTURES),
) -> None:
    """Solo i job dati sono accesi; ``None`` = mai partito."""
    ensure_defaults(session)
    for row in session.query(SystemJob).all():
        row.enabled = row.key in enabled
        row.last_started_at = None
    session.get(SystemJob, CATALOG).last_started_at = catalog
    session.get(SystemJob, FIXTURES).last_started_at = fixtures
    session.commit()


def _beat(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: str = "beat") -> tuple:
    """Un beat appena avviato (file di stato vuoto, voci d'ambiente) e l'elenco dei giri mandati."""
    monkeypatch.setattr(SystemJobScheduler, "producer", None, raising=False)
    app = Celery(f"prova-{name}")
    app.conf.beat_schedule = sports_data_beat_schedule(
        catalog_enabled=True,
        fixtures_enabled=True,
        predicted_lineups_enabled=False,
        market_values_enabled=False,
    )
    scheduler = SystemJobScheduler(app=app, schedule_filename=str(tmp_path / name), lazy=False)
    sent: list[str] = []
    scheduler.apply_entry = lambda entry, producer=None: sent.append(entry.name)  # type: ignore[method-assign]
    return scheduler, sent


def _drain(scheduler: SystemJobScheduler, sent: list[str]) -> None:
    for _ in range(50):
        before = len(sent)
        scheduler.tick()
        if len(sent) == before:
            return
    raise AssertionError("il beat non smette di mandare giri")


def test_beat_riavviato_manda_il_job_da_24_ore_se_l_ultima_partenza_e_vecchia(
    db_session: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = datetime.now(UTC)
    _rows(db_session, catalog=now - timedelta(hours=26), fixtures=now - timedelta(hours=30))
    scheduler, sent = _beat(tmp_path, monkeypatch)
    try:
        _drain(scheduler, sent)
    finally:
        scheduler.close()

    # Il catalogo (24 ore) è in ritardo di 2 ore; il calendario (72 ore) parte solo dopo 72.
    assert sent == [CATALOG]


def test_beat_riavviato_non_manda_il_job_da_24_ore_se_l_ultima_partenza_e_recente(
    db_session: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = datetime.now(UTC)
    _rows(db_session, catalog=now - timedelta(hours=3), fixtures=now - timedelta(hours=3))
    scheduler, sent = _beat(tmp_path, monkeypatch)
    try:
        _drain(scheduler, sent)
        remaining = scheduler.schedule[CATALOG].is_due().next
    finally:
        scheduler.close()

    assert sent == []
    # Il beat sa che l'ultima partenza è di 3 ore fa: il prossimo giro è tra 21 ore, non tra 24.
    assert 20 * 3600 < remaining <= 21 * 3600


def test_un_job_mai_partito_parte_al_primo_giro_dopo_il_riavvio(
    db_session: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """«Calendario partite» su dev: nessuna riga con `last_started_at`, mai partito."""
    now = datetime.now(UTC)
    _rows(db_session, catalog=now - timedelta(hours=3), fixtures=None)
    scheduler, sent = _beat(tmp_path, monkeypatch)
    try:
        _drain(scheduler, sent)
    finally:
        scheduler.close()

    assert sent == [FIXTURES]


def test_un_giro_vero_segna_la_partenza_e_il_riavvio_dopo_non_lo_rimanda(
    db_session: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Dal worker al beat: `allow_periodic` scrive la partenza, il beat nuovo la legge."""
    _rows(db_session, catalog=None, fixtures=datetime.now(UTC) - timedelta(hours=3))
    first, first_sent = _beat(tmp_path, monkeypatch, "beat-1")
    try:
        _drain(first, first_sent)
    finally:
        first.close()
    assert first_sent == [CATALOG]

    assert allow_periodic(CATALOG, True) is True  # il worker comincia il giro

    second, second_sent = _beat(tmp_path, monkeypatch, "beat-2")
    try:
        _drain(second, second_sent)
    finally:
        second.close()
    assert second_sent == []


def test_un_job_spento_dal_pannello_non_parte_ne_dopo_un_riavvio(
    db_session: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = datetime.now(UTC)
    _rows(
        db_session,
        catalog=now - timedelta(days=9),
        fixtures=now - timedelta(days=9),
        enabled=(FIXTURES,),
    )
    scheduler, sent = _beat(tmp_path, monkeypatch)
    try:
        _drain(scheduler, sent)
    finally:
        scheduler.close()

    assert sent == [FIXTURES]  # il catalogo è spento: nessuna voce, nemmeno quella dell'ambiente
