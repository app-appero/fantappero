"""Applica uno schedule desiderato senza azzerare l'ultima esecuzione.

Il beat riparte a ogni pubblicazione e dimentica quando ha mandato un job: per Celery una voce
nuova ha «ultimo invio = adesso» e aspetta un intervallo intero. Un job da 24 o 72 ore, con
pubblicazioni più frequenti, non diventava mai in scadenza (QA 28→29/11: catalogo campionati
fermo dal 26/11, «Calendario partite» mai partito). L'ultima partenza vera sta nella tabella
``system_jobs`` (``last_started_at``, la scrive ``allow_periodic`` quando il giro comincia):
da lì il beat riparte.
"""

from __future__ import annotations

from collections.abc import Callable, MutableMapping
from datetime import UTC, datetime, timedelta
from typing import Any

from observability.logging import get_logger

logger = get_logger(__name__)

#: Da qui in su un job è «lungo» (catalogo ogni 24 ore, calendario ogni 72, calendario stagione
#: ogni 6): se al riavvio ne trovo più d'uno in ritardo li faccio partire a distanza di pochi
#: minuti, non tutti nello stesso istante. I giri frequenti (risultati live, promemoria) non
#: aspettano mai: sono in ritardo solo di qualche minuto.
LONG_INTERVAL_SECONDS = 6 * 3600
#: Distanza tra una partenza e la successiva dei job lunghi in ritardo al riavvio.
STAGGER_SECONDS = 120


def resume_last_run(
    last_started_at: datetime | None, interval_seconds: float, now: datetime
) -> datetime:
    """Il ``last_run_at`` da dare a Celery per una voce che riparte.

    - partenza salvata: si riparte da lì, così il job è in scadenza solo se è passato un
      intervallo intero dall'ultima volta (anche prima del riavvio);
    - mai partito: è in scadenza subito, al primo giro utile;
    - partenza nel futuro (orologi sfasati): vale «adesso», si aspetta un intervallo intero.
    """
    if last_started_at is None:
        return now - timedelta(seconds=interval_seconds)
    if last_started_at.tzinfo is None:
        last_started_at = last_started_at.replace(tzinfo=UTC)
    return min(last_started_at, now)


def sync_schedule_entries(
    current: MutableMapping[str, Any],
    desired: dict[str, dict[str, object]],
    *,
    make_entry: Callable[[str, dict[str, object]], Any],
    interval_schedule: Callable[..., Any],
    first_sync: bool = False,
    now: datetime | None = None,
) -> None:
    """Allinea `current` a `desired`.

    Un job spento viene tolto. Un job acceso già presente cambia solo la
    frequenza, così Celery non lo considera mai eseguito e non lo rilancia
    subito a ogni rilettura. Ogni voce diventa un intervallo: un crontab nel
    ``beat_schedule`` non sopravvive (vedi ``test_beat_schedules_are_intervals``).

    Se la voce di ``desired`` porta ``last_started_at`` (anche ``None``, «mai partito»), il suo
    ``last_run_at`` riparte da lì (``resume_last_run``):

    - per ogni voce nuova (un job appena acceso dal pannello);
    - per tutte le voci al primo allineamento dopo l'avvio del beat (``first_sync``): è il
      momento in cui il beat ha dimenticato tutto. Le riletture successive non lo toccano: il
      beat ricorda meglio del database di aver appena mandato un giro, perché il worker segna la
      partenza solo quando lo comincia.

    Al primo allineamento i job lunghi in ritardo partono a distanza di ``STAGGER_SECONDS`` l'uno
    dall'altro, dal più in ritardo.
    """
    moment = (now or datetime.now(UTC)).astimezone(UTC)
    for key in list(current):
        if key not in desired:
            current.pop(key, None)
    to_resume: list[tuple[str, Any, float, datetime | None]] = []
    for key, spec in desired.items():
        seconds = float(spec["schedule"])  # type: ignore[arg-type]
        existing = current.get(key)
        if existing is None:
            entry = make_entry(key, spec)
            current[key] = entry
            if "last_started_at" in spec:
                to_resume.append((key, entry, seconds, spec["last_started_at"]))  # type: ignore[arg-type]
            continue
        run_every = getattr(getattr(existing, "schedule", None), "run_every", None)
        target = timedelta(seconds=seconds)
        if run_every is None:
            # Un crontab (o altro schedule non a intervallo) qui diventa un intervallo:
            # è successo al giro delle 07:00 delle formazioni probabili (28/11).
            logger.warning(
                f"system_job_schedule_not_interval_replaced job_key={key}",
                extra={"job_key": key},
            )
        if run_every != target:
            existing.schedule = interval_schedule(run_every=target)
        existing.task = spec["task"]
        existing.kwargs = dict(spec.get("kwargs") or {})
        options = spec.get("options") or {}
        existing.options = dict(options) if isinstance(options, dict) else {}
        if first_sync and "last_started_at" in spec:
            to_resume.append((key, existing, seconds, spec["last_started_at"]))  # type: ignore[arg-type]
    _resume_entries(to_resume, moment, stagger=first_sync)


def _resume_entries(
    entries: list[tuple[str, Any, float, datetime | None]], now: datetime, *, stagger: bool
) -> None:
    """Dà a ogni voce il suo ``last_run_at`` di ripresa, e scagiona i job lunghi in ritardo."""
    resumed = [
        (key, entry, seconds, resume_last_run(saved, seconds, now))
        for key, entry, seconds, saved in entries
    ]
    late_long = sorted(
        (
            (last_run_at + timedelta(seconds=seconds), key)
            for key, _entry, seconds, last_run_at in resumed
            if stagger
            and seconds >= LONG_INTERVAL_SECONDS
            and last_run_at + timedelta(seconds=seconds) <= now
        )
    )
    slot_of = {key: slot for slot, (_due, key) in enumerate(late_long)}
    for key, entry, seconds, last_run_at in resumed:
        slot = slot_of.get(key, 0)
        if slot:
            # In scadenza tra `slot` passi: il primo parte subito, gli altri a seguire.
            wait = timedelta(seconds=slot * STAGGER_SECONDS)
            last_run_at = now - timedelta(seconds=seconds) + wait
        entry.last_run_at = last_run_at
        due_in = (last_run_at + timedelta(seconds=seconds) - now).total_seconds()
        if due_in <= 0 or slot:
            logger.info(
                f"system_job_schedule_resumed job_key={key} due_in_seconds={max(due_in, 0):.0f}",
                extra={"job_key": key},
            )
