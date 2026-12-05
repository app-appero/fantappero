"""Avanzamento e blocco di «Ricalcola turno» (1.6), su Redis.

- Avanzamento del lavoro: stessa struttura di «Ricalcola storico» (`round_calculation_progress.py`)
  ma con un proprio prefisso di chiave Redis.
- Un solo ricalcolo alla volta: chiave ``SET NX`` con scadenza (come ``admin.turni_batch``). La
  prenota chi mette in coda il lavoro, la rilascia il lavoro quando finisce; se il worker muore a
  metà la chiave scade da sola.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from typing import Any
from uuid import uuid4

import redis

from app.settings import redis_url
from observability.logging import get_logger

logger = get_logger(__name__)

_PROGRESS_PREFIX = "fantasy_turns:round_formula_recalc:job:"
_LOCK_KEY = "fantasy_turns:round_formula_recalc:lock"
PROGRESS_TTL_SECONDS = 60 * 60
#: Il blocco scade da solo se il worker muore a metà: dopo questo tempo si può rilanciare.
LOCK_TTL_SECONDS = 60 * 60

_RELEASE_LUA = """
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0
"""


class RecalcUnavailableError(RuntimeError):
    """Redis non risponde: senza blocco non si può escludere il doppio lancio."""


@dataclass
class RoundFormulaRecalcProgress:
    job_id: str
    status: str  # queued | running | completed | failed
    percent: int
    stage: str
    message: str
    error_code: str | None = None
    result: dict[str, Any] | None = None
    #: Leghe a cui appartengono i turni del lavoro (solo se lo ha avviato un amministratore di
    #: lega: serve a lasciargli leggere l'avanzamento). Vuoto per il lavoro dell'operatore.
    league_ids: list[str] = field(default_factory=list)
    #: Turni elaborati finora e turni totali del lavoro («3 di 8 turni»).
    rounds_done: int = 0
    rounds_total: int = 0

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, payload: dict[str, Any]) -> RoundFormulaRecalcProgress:
        return cls(
            job_id=str(payload["job_id"]),
            status=str(payload["status"]),
            percent=int(payload.get("percent") or 0),
            stage=str(payload.get("stage") or ""),
            message=str(payload.get("message") or ""),
            error_code=payload.get("error_code"),
            result=payload.get("result"),
            league_ids=[str(item) for item in (payload.get("league_ids") or [])],
            rounds_done=int(payload.get("rounds_done") or 0),
            rounds_total=int(payload.get("rounds_total") or 0),
        )


def new_job_id() -> str:
    return str(uuid4())


def _client() -> redis.Redis:
    url = redis_url()
    if not url:
        raise RecalcUnavailableError("REDIS_URL non impostato.")
    return redis.Redis.from_url(
        url, decode_responses=True, socket_connect_timeout=2, socket_timeout=2
    )


def acquire_lock(job_id: str) -> bool:
    """Prenota «un solo ricalcolo alla volta». False se un altro ricalcolo sta girando."""
    try:
        return bool(_client().set(_LOCK_KEY, job_id, nx=True, ex=LOCK_TTL_SECONDS))
    except redis.RedisError as exc:
        raise RecalcUnavailableError(str(exc)) from exc


def release_lock(job_id: str) -> None:
    try:
        _client().eval(_RELEASE_LUA, 1, _LOCK_KEY, job_id)
    except (redis.RedisError, RecalcUnavailableError):
        logger.warning("round_formula_recalc_lock_release_failed", extra={"job_id": job_id})


def save_progress(progress: RoundFormulaRecalcProgress) -> None:
    """Pubblica l'avanzamento. Senza Redis il ricalcolo continua (si perde solo il dato)."""
    try:
        _client().setex(
            f"{_PROGRESS_PREFIX}{progress.job_id}",
            PROGRESS_TTL_SECONDS,
            json.dumps(progress.to_dict()),
        )
    except (redis.RedisError, RecalcUnavailableError):
        logger.warning(
            "round_formula_recalc_progress_save_failed", extra={"job_id": progress.job_id}
        )


def load_progress(job_id: str) -> RoundFormulaRecalcProgress | None:
    try:
        raw = _client().get(f"{_PROGRESS_PREFIX}{job_id}")
    except (redis.RedisError, RecalcUnavailableError):
        logger.warning("round_formula_recalc_progress_load_failed", extra={"job_id": job_id})
        return None
    if not raw or not isinstance(raw, str):
        return None
    try:
        return RoundFormulaRecalcProgress.from_dict(json.loads(raw))
    except (TypeError, ValueError, KeyError):
        return None
