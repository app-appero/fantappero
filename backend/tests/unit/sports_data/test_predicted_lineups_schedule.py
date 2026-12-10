"""Giro delle formazioni probabili: parte da solo ogni ora.

Il 28/11 il giro a ora fissa (crontab 07:00 UTC) non è partito: lo scheduler del
pannello (``SystemJobScheduler``) riscrive ogni voce del beat come intervallo con la
frequenza salvata, e il crontab diventava "ogni 24 ore dall'avvio del beat". Qui si
prova lo scheduler vero di Celery in memoria. Nessuna rete.
"""

from __future__ import annotations

import contextlib
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from celery import Celery
from celery.schedules import crontab

from config.settings.worker import WorkerSettings
from sports_data.predicted.sync import snapshot_min_age
from sports_data.schedule import sports_data_beat_schedule
from system_jobs.catalog import SYSTEM_JOBS_BY_KEY
from system_jobs.models import SystemJob
from system_jobs.service import _to_view

_KEY = "sports-predicted-lineups"


# ---------------------------------------------------------------------------
# Schedule del beat e scheduler del pannello
# ---------------------------------------------------------------------------


def test_beat_schedules_are_intervals() -> None:
    """Lo scheduler del pannello sa fare solo intervalli: nessun crontab nel beat."""
    from fantasy_lineups.schedule import ai_lineups_beat_schedule
    from fantasy_turns.schedule import fantasy_turns_beat_schedule
    from notifications.schedule import notifications_beat_schedule
    from sports_data.scheduler.policy import beat_schedule_entries

    entries: dict[str, dict] = {}
    entries.update(beat_schedule_entries(enabled=True))
    entries.update(fantasy_turns_beat_schedule(enabled=True))
    entries.update(ai_lineups_beat_schedule(enabled=True))
    entries.update(
        notifications_beat_schedule(
            enabled=True,
            broadcast_enabled=True,
            lock_reminder_enabled=True,
            trade_expiry_enabled=True,
        )
    )
    for interval in (3600, 86_400):
        entries.update(
            sports_data_beat_schedule(
                catalog_enabled=True,
                fixtures_enabled=True,
                predicted_lineups_enabled=True,
                predicted_lineups_interval_seconds=interval,
                market_values_enabled=True,
            )
        )
        not_intervals = {
            key: spec["schedule"]
            for key, spec in entries.items()
            if not isinstance(spec["schedule"], int | float)
        }
        assert not_intervals == {}


def test_defaults_agree_on_an_hourly_check() -> None:
    beat = sports_data_beat_schedule(catalog_enabled=False, fixtures_enabled=False)
    assert beat[_KEY]["schedule"] == 3600.0
    assert beat[_KEY]["options"] == {"expires": 3600.0}
    assert SYSTEM_JOBS_BY_KEY[_KEY].default_interval_seconds == 3600
    fields = WorkerSettings.model_fields
    assert fields["predicted_lineups_interval_seconds"].default == 3600
    assert fields["predicted_lineups_daily_refresh_hour_utc"].default == 7


def _scheduler(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    *,
    beat_entry: dict,
    saved_interval: float,
):  # type: ignore[no-untyped-def]
    """Lo ``SystemJobScheduler`` vero, con la tabella ``system_jobs`` finta."""
    import system_jobs.scheduler as scheduler_module

    desired = {
        _KEY: {
            "task": "sports_data.sync_predicted_lineups",
            "schedule": saved_interval,
            "options": {"expires": saved_interval},
        }
    }
    monkeypatch.setattr(
        scheduler_module,
        "get_api_settings",
        lambda: SimpleNamespace(database_url="postgresql://finto"),
    )
    monkeypatch.setattr(
        scheduler_module,
        "create_engine_from_url",
        lambda _url: SimpleNamespace(dispose=lambda: None),
    )
    monkeypatch.setattr(scheduler_module, "create_session_factory", lambda _engine: None)
    monkeypatch.setattr(
        scheduler_module, "session_scope", lambda _factory: contextlib.nullcontext(None)
    )
    monkeypatch.setattr(scheduler_module, "beat_schedule_dict", lambda _session: desired)
    app = Celery("prova-beat")
    app.conf.beat_schedule = {_KEY: beat_entry}
    return scheduler_module.SystemJobScheduler(
        app=app, schedule_filename=str(tmp_path / "beat"), lazy=False
    )


def test_cause_a_crontab_entry_becomes_every_24h_from_beat_start(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """La causa del 28/11: il crontab delle 07:00 non arriva mai al beat."""
    scheduler = _scheduler(
        monkeypatch,
        tmp_path,
        beat_entry={
            "task": "sports_data.sync_predicted_lineups",
            "schedule": crontab(hour=7, minute=0),
            "options": {"expires": 86_400.0},
        },
        saved_interval=86_400.0,
    )
    try:
        entry = scheduler.schedule[_KEY]
        assert not isinstance(entry.schedule, crontab)
        assert entry.schedule.run_every == timedelta(days=1)
        # Ultimo invio il 27/11 alle 11:30: alle 07:00:30 del 28/11 non è dovuto,
        # mentre il crontab da solo lo sarebbe stato.
        last = datetime(2026, 11, 27, 11, 30, tzinfo=UTC)
        at_seven = datetime(2026, 11, 28, 7, 0, 30, tzinfo=UTC)
        entry.schedule.nowfun = lambda: at_seven
        assert entry.schedule.is_due(last).is_due is False
        assert crontab(hour=7, minute=0, nowfun=lambda: at_seven).is_due(last).is_due
    finally:
        scheduler.schedule[_KEY].schedule.nowfun = None
        scheduler.close()


def test_hourly_entry_survives_the_operator_scheduler_and_comes_due(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    beat = sports_data_beat_schedule(catalog_enabled=False, fixtures_enabled=False)
    scheduler = _scheduler(monkeypatch, tmp_path, beat_entry=beat[_KEY], saved_interval=3600.0)
    try:
        entry = scheduler.schedule[_KEY]
        assert entry.schedule.run_every == timedelta(hours=1)
        assert entry.options == {"expires": 3600.0}
        # Beat (ri)avviato alle 07:20 del 28/11: il giro parte alle 08:20, non il 29.
        started = datetime(2026, 11, 28, 7, 20, tzinfo=UTC)
        entry.schedule.nowfun = lambda: started + timedelta(minutes=59)
        assert entry.schedule.is_due(started).is_due is False
        entry.schedule.nowfun = lambda: started + timedelta(hours=1, seconds=1)
        assert entry.schedule.is_due(started).is_due is True
    finally:
        scheduler.schedule[_KEY].schedule.nowfun = None
        scheduler.close()


def test_panel_next_run_is_last_start_plus_one_hour() -> None:
    spec = SYSTEM_JOBS_BY_KEY[_KEY]
    started = datetime(2026, 11, 28, 7, 20, tzinfo=UTC)
    row = SystemJob(key=_KEY, enabled=True, interval_seconds=3600, last_started_at=started)
    assert _to_view(spec, row).next_run_at == started + timedelta(hours=1)
    never = SystemJob(key=_KEY, enabled=True, interval_seconds=3600, last_started_at=None)
    assert _to_view(spec, never).next_run_at is None


def test_migration_moves_only_the_old_daily_default() -> None:
    migration = (
        Path(__file__).resolve().parents[3]
        / "alembic"
        / "versions"
        / "a4d7c2e9f610_predicted_lineups_hourly.py"
    ).read_text(encoding="utf-8")
    assert "SET interval_seconds = 3600" in migration
    assert "AND interval_seconds = 86400" in migration


# ---------------------------------------------------------------------------
# Guardia per partita: il mattino come scadenza dello snapshot
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("now", "expected"),
    [
        (datetime(2026, 11, 28, 7, 0, tzinfo=UTC), timedelta(0)),
        (datetime(2026, 11, 28, 7, 40, tzinfo=UTC), timedelta(minutes=40)),
        (datetime(2026, 11, 28, 23, 0, tzinfo=UTC), timedelta(hours=16)),
        (datetime(2026, 11, 29, 6, 59, tzinfo=UTC), timedelta(hours=23, minutes=59)),
    ],
)
def test_snapshot_min_age_runs_back_to_the_last_morning(now: datetime, expected: timedelta) -> None:
    assert snapshot_min_age(now, min_age_hours=20, daily_refresh_hour_utc=7) == expected


def test_snapshot_min_age_without_morning_hour_is_the_fixed_age() -> None:
    now = datetime(2026, 11, 28, 9, 0, tzinfo=UTC)
    assert snapshot_min_age(now, min_age_hours=20, daily_refresh_hour_utc=None) == timedelta(
        hours=20
    )


def test_empty_morning_hour_env_means_fixed_age(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PREDICTED_LINEUPS_DAILY_REFRESH_HOUR_UTC", "")
    assert WorkerSettings().predicted_lineups_daily_refresh_hour_utc is None
