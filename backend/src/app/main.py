"""FastAPI entrypoint with health probes and observability baseline (EP01-05)."""

from __future__ import annotations

import math
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from admin.app_version import admin_router as admin_app_version_router
from admin.app_version import router as app_version_router
from admin.jobs_router import router as admin_jobs_router
from admin.round_recalc_router import router as admin_round_recalc_router
from admin.router import router as admin_router
from admin.turni_router import router as admin_turni_router
from ai_assistant.router import feedback_router as ai_assistant_feedback_router
from ai_assistant.router import router as ai_assistant_router
from app.deps_health import aggregate_health
from app.security_middleware import install_body_size_guard, install_range_header_guard
from app.static_files import FlatStaticFiles
from auth.exceptions import AuthError, error_headers
from auth.profile_router import router as profile_router
from auth.router import router as auth_router
from authorization.exceptions import AuthorizationError
from billing.router import router as billing_router
from config.settings.loader import get_api_settings, validate_api_settings
from fantasy_lineups.router import effective_lineup_router
from fantasy_lineups.router import router as fantasy_lineups_router
from fantasy_ratings.exceptions import FantasyRatingError
from fantasy_ratings.router import rating_error_handler
from fantasy_ratings.router import router as fantasy_ratings_router
from fantasy_teams.router import router as fantasy_teams_router
from fantasy_turns.moved_fixtures_router import router as moved_fixtures_router
from fantasy_turns.router import router as fantasy_turns_router
from feedback.router import admin_router as admin_feedback_router
from feedback.router import router as feedback_router
from leagues.router import router as leagues_router
from leagues.scoring_router import router as scoring_router
from market.live_router import router as market_live_router
from market.router import router as market_router
from notifications.admin_router import router as admin_notifications_router
from notifications.router import router as notifications_router
from observability.error_tracking import configure_error_tracking
from observability.health import as_readiness, liveness
from observability.logging import configure_logging
from observability.metrics import get_metrics
from observability.middleware import install_correlation_middleware
from realtime.middleware import RealtimeMarketMiddleware
from realtime.router import router as realtime_router
from sports_data.quality.retry import QualityRetryError
from sports_data.quality.router import quality_error_handler
from sports_data.quality.router import router as quality_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = validate_api_settings()
    configure_logging(settings.log_level)
    configure_error_tracking(
        enabled=settings.error_tracking_enabled,
        dsn=settings.error_tracking_dsn,
    )
    avatar_dir = Path(settings.avatar_storage_path)
    avatar_dir.mkdir(parents=True, exist_ok=True)
    yield


# Read directly from the environment (not via get_api_settings): this decides whether the docs
# routes exist at all, before anything else has validated the rest of the configuration, and
# must not fail just because some other secret isn't set yet. Same normalization as
# config.settings.base.FantapperoEnv (strip + lowercase); unknown values fall back to
# "leave docs on", matching the FantapperoEnv default of development.
_env_name = os.environ.get("FANTAPPERO_ENV", "development").strip().lower()
_docs_enabled = _env_name not in {"staging", "production"}

app = FastAPI(
    title="FantApperò API",
    version="0.0.0",
    description="Scaffold health surface — local stack wires Postgres/Redis (EP01-02).",
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
    # Da FastAPI 0.132 un corpo JSON senza header Content-Type viene rifiutato. Qui si
    # tiene il comportamento di prima (corpo letto come JSON) per non rompere i client
    # che non mandano l'header: l'API è solo Bearer, senza cookie.
    strict_content_type=False,
)
install_correlation_middleware(app)
install_range_header_guard(app)
install_body_size_guard(app)
# EP12-04 security review: auth is Bearer-token-only (no Set-Cookie anywhere in
# backend/src, verified by grep), so the browser never needs to send/receive
# ambient credentials for this API. allow_credentials=False makes the wildcard
# origin safe again (the browser will simply refuse to expose a credentialed
# response to a wildcard-origin API, but we never ask for credentialed
# requests in the first place) instead of restricting to a per-environment
# origin allowlist that would need new configuration to keep in sync with
# apps/web + apps/mobile across dev/staging/prod.
app.add_middleware(RealtimeMarketMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router)
app.include_router(profile_router)
app.include_router(admin_router)
app.include_router(admin_turni_router)
app.include_router(admin_round_recalc_router)
app.include_router(admin_jobs_router)
app.include_router(admin_app_version_router)
app.include_router(app_version_router)
app.include_router(leagues_router)
app.include_router(scoring_router)
app.include_router(fantasy_teams_router)
app.include_router(market_router)
app.include_router(market_live_router)
app.include_router(fantasy_turns_router)
app.include_router(moved_fixtures_router)
app.include_router(fantasy_lineups_router)
app.include_router(effective_lineup_router)
app.include_router(fantasy_ratings_router)
app.include_router(quality_router)
app.include_router(notifications_router)
app.include_router(admin_notifications_router)
app.include_router(realtime_router)
app.include_router(ai_assistant_router)
app.include_router(ai_assistant_feedback_router)
app.include_router(billing_router)
app.include_router(feedback_router)
app.include_router(admin_feedback_router)
app.add_exception_handler(QualityRetryError, quality_error_handler)
app.add_exception_handler(FantasyRatingError, rating_error_handler)

_avatar_settings = get_api_settings()
_avatar_mount = Path(_avatar_settings.avatar_storage_path)
_avatar_mount.mkdir(parents=True, exist_ok=True)


app.mount("/media/avatars", FlatStaticFiles(directory=str(_avatar_mount)), name="avatars")


class AvatarCacheControlMiddleware:
    """Path avatar stabile: senza no-cache il browser continua a mostrare la prima foto."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not str(scope.get("path", "")).startswith("/media/avatars/"):
            await self.app(scope, receive, send)
            return

        async def send_no_cache(message: dict) -> None:
            if message["type"] == "http.response.start":
                headers = [
                    (key, value)
                    for key, value in message.get("headers") or []
                    if key.lower() not in (b"cache-control", b"x-content-type-options")
                ]
                headers.append((b"cache-control", b"no-cache"))
                # Il browser non deve mai "indovinare" un tipo diverso da quello
                # dichiarato (decisione 13, 18/11).
                headers.append((b"x-content-type-options", b"nosniff"))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_no_cache)


app.add_middleware(AvatarCacheControlMiddleware)


def _json_safe(value: object) -> object:
    """NaN e Infinity non sono JSON valido: nel dettaglio dell'errore diventano testo."""
    if isinstance(value, float) and not math.isfinite(value):
        return str(value)
    if isinstance(value, str):
        # Surrogati UTF-16 isolati non sono codificabili in JSON/UTF-8: niente 500.
        return value.encode("utf-8", "replace").decode("utf-8")
    if isinstance(value, dict):
        return {key: _json_safe(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_json_safe(item) for item in value]
    return value


@app.exception_handler(RequestValidationError)
def request_validation_error_handler(_request: object, exc: RequestValidationError) -> JSONResponse:
    """422 nel formato `{message, code}` degli altri errori, con `detail` per i client esistenti."""
    # Mai rimandare indietro i valori inviati (`input`): possono contenere la password.
    errors = _json_safe(
        jsonable_encoder([{k: v for k, v in e.items() if k != "input"} for e in exc.errors()])
    )
    assert isinstance(errors, list)
    first = errors[0] if errors else {}
    # Solo i nomi dei campi: le posizioni numeriche (es. "1") non dicono nulla.
    location = ".".join(
        str(part) for part in first.get("loc", ()) if isinstance(part, str) and part != "body"
    )
    if "json" in str(first.get("type", "")):
        message = "Il corpo della richiesta non è un JSON valido."
    else:
        message = "Dati non validi" + (f": {location}" if location else "") + "."
    return JSONResponse(
        status_code=422,
        content={"message": message, "code": "validation_error", "detail": errors},
    )


@app.exception_handler(AuthError)
def auth_error_handler(_request: object, exc: AuthError) -> JSONResponse:
    status_code = 400
    if exc.code == "invalid_credentials":
        status_code = 401
    elif exc.code in ("email_not_verified", "email_registration_disabled", "account_blocked"):
        status_code = 403
    elif exc.code == "rate_limit_exceeded":
        status_code = 429
    return JSONResponse(
        status_code=status_code,
        content={"message": exc.message, "code": exc.code, **getattr(exc, "extra", {})},
        headers=error_headers(exc),
    )


@app.exception_handler(AuthorizationError)
def authorization_error_handler(_request: object, exc: AuthorizationError) -> JSONResponse:
    status_code = 403
    if exc.code == "league_not_found":
        status_code = 404
    return JSONResponse(
        status_code=status_code,
        content={"message": exc.message, "code": exc.code},
    )


@app.get("/")
def root() -> dict[str, str]:
    return {"service": "fantappero-api", "status": "ok"}


@app.get("/live")
def live() -> JSONResponse:
    """Liveness: process is running (no dependency checks)."""
    status_code, body = liveness()
    return JSONResponse(status_code=status_code, content=body)


@app.get("/ready")
def ready() -> JSONResponse:
    """Readiness: configured dependencies must respond."""
    status_code, body = as_readiness(*aggregate_health())
    return JSONResponse(status_code=status_code, content=body)


@app.get("/health")
def health() -> JSONResponse:
    """
    Readiness alias kept for Compose healthchecks (EP01-02).

    Prefer ``/live`` vs ``/ready`` for new integrations.
    """
    status_code, body = as_readiness(*aggregate_health())
    return JSONResponse(status_code=status_code, content=body)


@app.get("/metrics", include_in_schema=False)
def metrics() -> PlainTextResponse:
    """Dependency-free Prometheus snapshot for Beta operations/load tests."""
    return PlainTextResponse(
        get_metrics().render_prometheus(),
        media_type="text/plain; version=0.0.4",
    )
