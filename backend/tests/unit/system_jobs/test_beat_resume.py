"""Il beat riparte dall'ultima partenza salvata (QA 28→29/11, area 11).

Il 28/11 su dev il catalogo campionati era fermo dal 26/11 e «Calendario partite» non era mai
partito. Causa: ogni pubblicazione riavvia il beat, e il beat ricostruiva l'ultimo invio di ogni
job dall'avvio (``last_run_at`` = adesso). Un job da 24 o 72 ore aspetta un intervallo intero dal
riavvio: con pubblicazioni più frequenti non diventava mai «in scadenza».

Qui si prova lo scheduler vero di Celery (``SystemJobScheduler``, orologio e database finti) e le
funzioni di ``system_jobs.schedule_sync``. Nessuna rete, nessun fornitore.
"""

from __future__ import annotations

import contextlib
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from celery import Celery

from sports_data.schedule import sports_data_beat_schedule
from system_jobs.schedule_sync import (
    LONG_INTERVAL_SECONDS,
    STAGGER_SECONDS,
    resume_last_run,
    sync_schedule_entries,
)

NOW = datetime(2026, 11, 29, 10, 0, tzinfo=UTC)
DAY = 86_400.0
CATALOG = "sports-data-sync-catalog"
FIXTURES = "sports-data-sync-fixtures"
CATALOG_TASK = "sports_data.sync_mvp_catalog"
FIXTURES_TASK = "sports_data.sync_mvp_fixtures"


# ---------------------------------------------------------------------------
# Il punto di ripresa
# ---------------------------------------------------------------------------


def test_resume_goes_back_to_the_saved_start() -> None:
    saved = NOW - timedelta(hours=5)
    assert resume_last_run(saved, DAY, NOW) == saved


def test_a_job_never_started_is_due_at_once() -> None:
    last = resume_last_run(None, DAY, NOW)
    assert last + timedelta(seconds=DAY) <= NOW


def test_a_start_in_the_future_waits_a_full_interval() -> None:
    """Orologi sfasati: meglio aspettare un intero giro che partire a raffica."""
    assert resume_last_run(NOW + timedelta(hours=3), DAY, NOW) == NOW


def test_a_naive_saved_start_is_read_as_utc() -> None:
    naive = datetime(2026, 11, 28, 8, 0)
    assert resume_last_run(naive, DAY, NOW) == datetime(2026, 11, 28, 8, 0, tzinfo=UTC)


# ---------------------------------------------------------------------------
# sync_schedule_entries con lo stato salvato
# ---------------------------------------------------------------------------


class _Interval:
    def __init__(self, seconds: float) -> None:
        self.run_every = timedelta(seconds=seconds)


def _entry(seconds: float, last_run_at: object = "beat") -> SimpleNamespace:
    return SimpleNamespace(
        task="t", schedule=_Interval(seconds), kwargs={}, options={}, last_run_at=last_run_at
    )


def _make_entry(key: str, spec: dict[str, object]) -> SimpleNamespace:
    return SimpleNamespace(
        task=spec["task"],
        schedule=_Interval(float(spec["schedule"])),  # type: ignore[arg-type]
        kwargs=dict(spec.get("kwargs") or {}),
        options=dict(spec.get("options") or {}),
        last_run_at=NOW,  # come Celery per una voce nuova: adesso
    )


def _spec(seconds: float, last_started_at: datetime | None) -> dict[str, object]:
    return {
        "task": "t",
        "schedule": seconds,
        "options": {"expires": seconds},
        "last_started_at": last_started_at,
    }


def _sync(current: dict[str, object], desired: dict[str, dict[str, object]], **kwargs: object):
    sync_schedule_entries(
        current,
        desired,
        make_entry=_make_entry,
        interval_schedule=lambda run_every: _Interval(run_every.total_seconds()),
        now=NOW,
        **kwargs,  # type: ignore[arg-type]
    )


def _due_at(entry: SimpleNamespace, seconds: float) -> datetime:
    return entry.last_run_at + timedelta(seconds=seconds)


def test_a_new_entry_resumes_from_the_saved_start() -> None:
    saved = NOW - timedelta(hours=25)
    current: dict[str, object] = {}

    _sync(current, {CATALOG: _spec(DAY, saved)})

    assert current[CATALOG].last_run_at == saved  # type: ignore[attr-defined]


def test_at_restart_an_existing_entry_resumes_from_the_saved_start() -> None:
    """Il beat appena ripartito ha già la voce dell'ambiente con «ultimo invio = adesso»."""
    saved = NOW - timedelta(hours=25)
    fresh = _entry(DAY, last_run_at=NOW)
    current: dict[str, object] = {CATALOG: fresh}

    _sync(current, {CATALOG: _spec(DAY, saved)}, first_sync=True)

    assert current[CATALOG] is fresh
    assert fresh.last_run_at == saved


def test_a_later_reload_keeps_the_last_send_the_beat_remembers() -> None:
    """Ogni 15 secondi il beat rilegge il database: l'ultimo invio vero non si tocca.

    Il worker segna `last_started_at` solo quando il giro parte davvero: nel frattempo il database
    può avere ancora la partenza vecchia, e rimandare il job a ogni rilettura sarebbe peggio.
    """
    just_sent = _entry(DAY, last_run_at=NOW)
    current: dict[str, object] = {CATALOG: just_sent}

    _sync(current, {CATALOG: _spec(DAY, NOW - timedelta(hours=25))})

    assert just_sent.last_run_at == NOW


def test_a_job_never_started_is_due_at_the_first_sync() -> None:
    entry = _entry(DAY, last_run_at=NOW)
    current: dict[str, object] = {CATALOG: entry}

    _sync(current, {CATALOG: _spec(DAY, None)}, first_sync=True)

    assert _due_at(entry, DAY) <= NOW


def test_without_saved_state_nothing_is_touched() -> None:
    """Chi non passa lo stato salvato (le voci di prima) non cambia comportamento."""
    entry = _entry(DAY, last_run_at="beat")
    current: dict[str, object] = {CATALOG: entry}
    spec = _spec(DAY, NOW)
    del spec["last_started_at"]

    _sync(current, {CATALOG: spec}, first_sync=True)

    assert entry.last_run_at == "beat"


def test_a_job_switched_off_leaves_and_comes_back_resumed_from_its_last_start() -> None:
    last_start = NOW - timedelta(days=3)
    current: dict[str, object] = {CATALOG: _entry(DAY, last_run_at=NOW)}

    _sync(current, {})
    assert CATALOG not in current

    _sync(current, {CATALOG: _spec(DAY, last_start)})
    assert _due_at(current[CATALOG], DAY) <= NOW  # type: ignore[arg-type]


def test_long_jobs_late_at_restart_start_one_every_few_minutes_oldest_first() -> None:
    week = 7 * DAY
    entries = {key: _entry(DAY, last_run_at=NOW) for key in ("a", "b", "c", "recent")}
    entries["short"] = _entry(900, last_run_at=NOW)
    current: dict[str, object] = dict(entries)

    _sync(
        current,
        {
            "a": _spec(DAY, NOW - timedelta(days=1, hours=1)),  # in ritardo di un'ora
            "b": _spec(DAY, NOW - timedelta(days=4)),  # il più in ritardo
            "c": _spec(week, None),  # mai partito
            "recent": _spec(DAY, NOW - timedelta(hours=2)),  # non in scadenza
            "short": _spec(900, NOW - timedelta(hours=2)),  # corto: mai ritardato
        },
        first_sync=True,
    )

    slot = timedelta(seconds=STAGGER_SECONDS)
    assert LONG_INTERVAL_SECONDS <= DAY
    assert _due_at(entries["b"], DAY) <= NOW  # il più in ritardo parte subito
    assert _due_at(entries["a"], DAY) == NOW + slot  # poi, ogni pochi minuti, gli altri
    assert _due_at(entries["c"], week) == NOW + 2 * slot  # mai partito: scade «adesso»
    assert entries["recent"].last_run_at == NOW - timedelta(hours=2)
    assert _due_at(entries["short"], 900) <= NOW  # in scadenza, ma senza ritardo


def test_a_job_switched_on_later_is_not_delayed() -> None:
    """Lo scaglionamento serve al riavvio; un job acceso a mano dal pannello parte subito."""
    current: dict[str, object] = {}

    _sync(
        current,
        {
            "a": _spec(DAY, NOW - timedelta(days=4)),
            "b": _spec(DAY, NOW - timedelta(days=5)),
        },
    )

    assert _due_at(current["a"], DAY) <= NOW  # type: ignore[arg-type]
    assert _due_at(current["b"], DAY) <= NOW  # type: ignore[arg-type]


# ---------------------------------------------------------------------------
# Lo scheduler vero di Celery, riavviato
# ---------------------------------------------------------------------------


class _World:
    """Orologio, tabella ``system_jobs`` e coda di invio finti attorno a un beat vero."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path, start: datetime) -> None:
        import system_jobs.scheduler as scheduler_module

        self.monkeypatch = monkeypatch
        self.tmp_path = tmp_path
        self.now = start
        #: chiave → {"interval", "enabled", "last_started_at"} come le righe di `system_jobs`
        self.rows: dict[str, dict[str, object]] = {}
        self.sent: list[tuple[str, datetime]] = []
        self.database_up = True
        self.restarts = 0
        self.scheduler: object | None = None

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
        monkeypatch.setattr(scheduler_module, "beat_schedule_dict", self._beat_schedule_dict)
        # Il produttore vero aprirebbe una connessione al broker.
        monkeypatch.setattr(scheduler_module.SystemJobScheduler, "producer", None, raising=False)

    def add_job(self, key: str, task: str, interval: float, **extra: object) -> None:
        self.rows[key] = {
            "task": task,
            "interval": interval,
            "enabled": True,
            "last_started_at": None,
            **extra,
        }

    def _beat_schedule_dict(self, _session: object) -> dict[str, dict[str, object]]:
        if not self.database_up:
            raise ConnectionError("database spento")
        return {
            key: {
                "task": row["task"],
                "schedule": float(row["interval"]),  # type: ignore[arg-type]
                "options": {"expires": float(row["interval"])},  # type: ignore[arg-type]
                "last_started_at": row["last_started_at"],
                **({"kwargs": row["kwargs"]} if "kwargs" in row else {}),
            }
            for key, row in self.rows.items()
            if row["enabled"]
        }

    def start_beat(self, beat_schedule: dict[str, dict[str, object]]) -> object:
        """Un beat nuovo, come dopo una pubblicazione: file di stato vuoto, voci d'ambiente."""
        import system_jobs.scheduler as scheduler_module

        if self.scheduler is not None:
            self.scheduler.close()  # type: ignore[attr-defined]
        app = Celery(f"prova-beat-{self.restarts}")
        app.now = lambda: self.now  # type: ignore[method-assign]
        app.conf.beat_schedule = beat_schedule
        scheduler = scheduler_module.SystemJobScheduler(
            app=app, schedule_filename=str(self.tmp_path / f"beat{self.restarts}"), lazy=False
        )
        self.restarts += 1

        def apply_entry(entry: object, producer: object = None) -> None:
            self.sent.append((entry.name, self.now))  # type: ignore[attr-defined]
            # Il worker segna la partenza quando il giro comincia (`allow_periodic`).
            if self.worker_touches_rows and entry.name in self.rows:  # type: ignore[attr-defined]
                self.rows[entry.name]["last_started_at"] = self.now  # type: ignore[attr-defined]

        scheduler.apply_entry = apply_entry  # type: ignore[method-assign]
        self.scheduler = scheduler
        return scheduler

    worker_touches_rows = True

    def tick(self) -> None:
        """Il beat gira finché ha giri scaduti da mandare (uno per chiamata di `tick`)."""
        assert self.scheduler is not None
        for _ in range(100):
            before = len(self.sent)
            self.scheduler.tick()  # type: ignore[attr-defined]
            if len(self.sent) == before:
                return
        raise AssertionError("il beat non smette di mandare giri")

    def reload(self) -> None:
        """Il beat rilegge il database (ogni 15 secondi nella realtà)."""
        assert self.scheduler is not None
        self.scheduler._reloaded_at = -1e9  # type: ignore[attr-defined]
        self.tick()

    def sent_keys(self) -> list[str]:
        return [key for key, _ in self.sent]

    def close(self) -> None:
        if self.scheduler is not None:
            self.scheduler.close()  # type: ignore[attr-defined]
            self.scheduler = None


@pytest.fixture
def world(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):  # type: ignore[no-untyped-def]
    holder = _World(monkeypatch, tmp_path, NOW)
    yield holder
    holder.close()


def _env_schedule() -> dict[str, dict[str, object]]:
    """Il beat dell'ambiente: catalogo ogni 24 ore e calendario ogni 72 ore."""
    return sports_data_beat_schedule(
        catalog_enabled=True,
        fixtures_enabled=True,
        predicted_lineups_enabled=False,
        market_values_enabled=False,
    )


def _jobs(world: _World) -> None:
    world.add_job(CATALOG, CATALOG_TASK, DAY)
    world.add_job(FIXTURES, FIXTURES_TASK, 3 * DAY, kwargs={"include_details": False})


def test_restarted_beat_sends_the_24h_job_when_its_last_start_is_older_than_24h(
    world: _World,
) -> None:
    _jobs(world)
    world.rows[CATALOG]["last_started_at"] = NOW - timedelta(hours=26)  # fermo dal 28/11
    world.rows[FIXTURES]["last_started_at"] = NOW - timedelta(hours=30)  # 72 ore: non in scadenza

    world.start_beat(_env_schedule())
    world.tick()

    assert world.sent_keys() == [CATALOG]


def test_restarted_beat_does_not_send_the_24h_job_when_its_last_start_is_recent(
    world: _World,
) -> None:
    _jobs(world)
    world.rows[CATALOG]["last_started_at"] = NOW - timedelta(hours=3)
    world.rows[FIXTURES]["last_started_at"] = NOW - timedelta(hours=3)

    world.start_beat(_env_schedule())
    world.tick()
    world.now += timedelta(hours=20)  # 23 ore dalla partenza
    world.tick()
    assert world.sent == []

    world.now += timedelta(hours=2, minutes=1)  # 25 ore e un minuto: scaduto
    world.tick()
    assert world.sent_keys() == [CATALOG]


def test_the_72h_job_comes_due_only_after_72_hours_from_its_last_start(world: _World) -> None:
    _jobs(world)
    world.rows[CATALOG]["last_started_at"] = NOW
    world.rows[FIXTURES]["last_started_at"] = NOW - timedelta(hours=71, minutes=30)

    world.start_beat(_env_schedule())
    world.tick()
    assert world.sent == []

    world.now += timedelta(minutes=31)
    world.tick()
    assert world.sent_keys() == [FIXTURES]


def test_a_job_never_started_leaves_at_the_first_turn_after_a_restart(world: _World) -> None:
    """«Calendario partite» su dev: mai partito, ogni riavvio lo rimandava di 72 ore."""
    _jobs(world)

    world.start_beat(_env_schedule())
    world.tick()
    assert world.sent_keys() == [CATALOG]  # al primo giro utile (l'altro, pochi minuti dopo)

    world.now += timedelta(seconds=STAGGER_SECONDS)
    world.tick()
    assert world.sent_keys() == [CATALOG, FIXTURES]


def test_a_reload_does_not_send_a_job_the_worker_has_not_yet_marked(world: _World) -> None:
    """Il beat manda il giro; il worker segna la partenza qualche istante dopo. Nel frattempo
    una rilettura del database vede ancora la partenza vecchia e non deve rimandarlo."""
    _jobs(world)
    world.worker_touches_rows = False
    world.rows[CATALOG]["last_started_at"] = NOW - timedelta(hours=26)
    world.rows[FIXTURES]["last_started_at"] = NOW

    world.start_beat(_env_schedule())
    world.tick()
    world.reload()
    world.now += timedelta(minutes=1)
    world.reload()

    assert world.sent_keys() == [CATALOG]


def test_if_the_database_is_down_at_startup_the_first_good_reload_resumes(world: _World) -> None:
    _jobs(world)
    world.rows[CATALOG]["last_started_at"] = NOW - timedelta(hours=26)
    world.rows[FIXTURES]["last_started_at"] = NOW
    world.database_up = False

    world.start_beat(_env_schedule())
    world.tick()  # prova a rileggere, fallisce: restano le voci dell'ambiente
    assert world.sent == []

    world.database_up = True
    world.now += timedelta(minutes=1)
    world.reload()

    assert world.sent_keys() == [CATALOG]


def test_a_job_switched_off_in_the_panel_does_not_run_and_runs_when_switched_on(
    world: _World,
) -> None:
    _jobs(world)
    world.rows[CATALOG]["last_started_at"] = NOW - timedelta(days=5)
    world.rows[CATALOG]["enabled"] = False
    world.rows[FIXTURES]["last_started_at"] = NOW

    world.start_beat(_env_schedule())
    world.tick()
    world.now += timedelta(hours=6)
    world.reload()
    assert world.sent == []  # spento: nessuna voce nel beat, nemmeno quella dell'ambiente

    world.rows[CATALOG]["enabled"] = True  # l'operatore lo riaccende
    world.reload()
    assert world.sent_keys() == [CATALOG]  # ultima partenza di 5 giorni fa: parte subito


def test_restarts_every_three_hours_never_starve_the_long_jobs(
    world: _World,
) -> None:
    """La causa del 28/11: pubblicazioni più frequenti dell'intervallo. Dieci giorni, un
    riavvio ogni 3 ore: il job da 24 ore parte ogni giorno, quello da 72 ore ogni tre."""
    _jobs(world)
    end = NOW + timedelta(days=10)
    next_restart = NOW

    while world.now < end:
        if world.now >= next_restart:
            world.start_beat(_env_schedule())
            next_restart += timedelta(hours=3)
        world.tick()
        world.now += timedelta(minutes=10)

    catalog = [moment for key, moment in world.sent if key == CATALOG]
    fixtures = [moment for key, moment in world.sent if key == FIXTURES]
    assert 9 <= len(catalog) <= 11
    assert 3 <= len(fixtures) <= 4
    for earlier, later in zip(catalog, catalog[1:], strict=False):
        assert timedelta(hours=24) <= later - earlier <= timedelta(hours=24, minutes=40)
    for earlier, later in zip(fixtures, fixtures[1:], strict=False):
        assert timedelta(hours=72) <= later - earlier <= timedelta(hours=72, minutes=40)


def test_long_jobs_late_after_a_restart_leave_a_few_minutes_apart(world: _World) -> None:
    """Dopo la pubblicazione catalogo e calendario sono tutti e due in ritardo: non partono
    nello stesso istante (le richieste al fornitore si distribuiscono)."""
    _jobs(world)
    world.rows[CATALOG]["last_started_at"] = NOW - timedelta(days=3)
    world.rows[FIXTURES]["last_started_at"] = None

    world.start_beat(_env_schedule())
    world.tick()
    assert [key for key, _ in world.sent] == [CATALOG]  # il più in ritardo parte subito

    world.now += timedelta(seconds=STAGGER_SECONDS - 1)
    world.tick()
    assert len(world.sent) == 1

    world.now += timedelta(seconds=2)
    world.tick()
    assert world.sent_keys() == [CATALOG, FIXTURES]
