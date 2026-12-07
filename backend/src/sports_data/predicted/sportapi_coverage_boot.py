"""Interruttore TEMPORANEO: lancia UNA volta la misura di copertura SportAPI7 all'avvio del worker.

Si attiva solo con ``SPORTAPI_COVERAGE_ON_BOOT=1``. Una chiave Redis ``sportapi_coverage:done``
(con scadenza) evita che riparta ai riavvii successivi. La misura gira in un thread a parte e
scrive righe di log ``sportapi_coverage {json}`` (mai segreti). DA RIMUOVERE dopo la misura
(vedi docs/data/predicted_lineups.md).
"""

from __future__ import annotations

import json
import logging
import os
import threading
from collections.abc import Callable, Mapping
from typing import Any

logger = logging.getLogger(__name__)

ENV_FLAG = "SPORTAPI_COVERAGE_ON_BOOT"
DONE_KEY = "sportapi_coverage:done2"
DONE_TTL_SECONDS = 7 * 24 * 3600


def _log_line(line: str) -> None:
    logger.info("sportapi_coverage %s", line)


def _measure() -> None:
    from pathlib import Path

    from config.settings import get_api_settings
    from database.session import create_engine_from_url, create_session_factory
    from sports_data.predicted.sportapi_client import SportApiClient
    from sports_data.predicted.sportapi_coverage import (
        DEFAULT_CACHE_DIR,
        load_rosters,
        run,
    )

    settings = get_api_settings()
    key = settings.resolved_sportapi7_key()
    if key is None:
        _log_line(json.dumps({"errore": "SPORTAPI7_API_KEY mancante"}))
        return
    engine = create_engine_from_url(settings.database_url)
    try:
        with create_session_factory(engine)() as session:
            rosters = load_rosters(session)
            session.rollback()
        with SportApiClient(
            key,
            base_url=settings.sportapi7_base_url,
            timeout_seconds=settings.sportapi7_timeout_seconds,
            max_retries=settings.sportapi7_max_retries,
        ) as client:
            run(client, rosters, cache_dir=Path(DEFAULT_CACHE_DIR), emit=_log_line)
    finally:
        engine.dispose()


def _safe_measure(measure: Callable[[], None]) -> None:
    _log_line(json.dumps({"stato": "inizio"}))
    try:
        measure()
    except Exception as exc:  # noqa: BLE001 - la misura non deve mai far cadere il worker
        _log_line(json.dumps({"errore": type(exc).__name__}))
    else:
        _log_line(json.dumps({"stato": "fine"}))


def _redis_from_settings() -> Any:
    import redis

    from config.settings import get_api_settings

    return redis.Redis.from_url(get_api_settings().redis_url)


def maybe_start(
    environ: Mapping[str, str] | None = None,
    *,
    redis_factory: Callable[[], Any] = _redis_from_settings,
    measure: Callable[[], None] = _measure,
) -> threading.Thread | None:
    """Parte in un thread solo se la variabile è ``1`` e la chiave Redis non c'è già."""
    env = os.environ if environ is None else environ
    if env.get(ENV_FLAG) != "1":
        return None
    try:
        acquired = redis_factory().set(DONE_KEY, "1", nx=True, ex=DONE_TTL_SECONDS)
    except Exception as exc:  # noqa: BLE001
        _log_line(json.dumps({"errore": f"redis:{type(exc).__name__}"}))
        return None
    if not acquired:
        _log_line(json.dumps({"stato": "gia_eseguita"}))
        return None
    thread = threading.Thread(
        target=_safe_measure, args=(measure,), name="sportapi-coverage", daemon=True
    )
    thread.start()
    return thread
