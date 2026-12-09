"""Celery tasks for automatic european turn generation."""

from __future__ import annotations

import database.models  # noqa: F401 — register ORM mappers
from app.worker import celery_app
from auth.exceptions import ValidationAuthError
from config.settings.loader import get_api_settings, validate_worker_settings
from database.session import create_engine_from_url, create_session_factory, session_scope
from fantasy_turns.calendar_refresh_progress import CalendarRefreshProgress, save_progress
from fantasy_turns.service import FantasyTurnService
from leagues.models.league import League
from observability.logging import get_logger
from sports_data.provider.errors import (
    PROVIDER_RATE_LIMITED_USER_MESSAGE,
    PROVIDER_UNAVAILABLE_USER_MESSAGE,
    ProviderAuthError,
    ProviderError,
    ProviderRateLimitError,
)

logger = get_logger(__name__)


@celery_app.task(name="fantasy_turns.ensure_upcoming")
def ensure_upcoming_fantasy_turns_task() -> dict[str, int]:
    """Materialize upcoming weekend/midweek turns for all ACTIVE leagues."""
    try:
        worker = validate_worker_settings()
        horizon = worker.fantasy_turns_horizon_days
        enabled = worker.fantasy_turns_auto_generate_enabled
    except Exception:
        api = get_api_settings()
        horizon = api.fantasy_turns_horizon_days
        enabled = api.fantasy_turns_auto_generate_enabled

    from system_jobs.service import allow_periodic

    if not allow_periodic("fantasy-turns-ensure-upcoming", enabled):
        logger.info("fantasy_turns_ensure_skipped_disabled")
        return {
            "leagues": 0,
            "created": 0,
            "opened": 0,
            "upgraded": 0,
            "duplicates": 0,
            "waiting": 0,
        }

    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)
    try:
        with session_scope(factory) as session:
            totals = FantasyTurnService(session).ensure_upcoming_for_active_leagues(
                horizon_days=horizon,
                auto_open=True,
            )
            from notifications.league_events import notify_turns_locking_soon

            totals["turns_locking_soon"] = notify_turns_locking_soon(session)
    finally:
        engine.dispose()
    logger.info("fantasy_turns_ensure_task_done", extra=totals)
    return totals


@celery_app.task(name="fantasy_turns.refresh_full_calendar_active_leagues")
def refresh_full_calendar_active_leagues_task() -> dict[str, int]:
    """Giro periodico automatico di "Aggiorna calendario" per tutte le leghe attive.

    Copre l'intera stagione (non solo l'orizzonte di `ensure_upcoming`), così
    una fixture "da aggiornare" che riceve una data lontana nel tempo entra
    comunque in un turno senza che l'admin debba premere il pulsante. Il
    pulsante resta disponibile per un aggiornamento immediato su richiesta.
    """
    try:
        worker = validate_worker_settings()
        enabled = worker.fantasy_turns_full_refresh_enabled
    except Exception:
        api = get_api_settings()
        enabled = api.fantasy_turns_full_refresh_enabled

    from system_jobs.service import allow_periodic

    if not allow_periodic("fantasy-turns-refresh-full-calendar", enabled):
        logger.info("fantasy_calendar_refresh_periodic_skipped_disabled")
        return {"leagues": 0, "refreshed": 0, "failed": 0}

    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)
    try:
        with session_scope(factory) as session:
            totals = FantasyTurnService(session).refresh_full_calendar_for_active_leagues()
    finally:
        engine.dispose()
    return totals


@celery_app.task(name="fantasy_turns.materialize_initial_for_league")
def materialize_initial_fantasy_turns_task(
    *, league_id: str, actor_id: str | None
) -> dict[str, int]:
    """Backfill stagionale post-creazione lega (EP13-P04).

    Agganciato alla fine di ``LeagueService.create_league`` invece che
    eseguito in modo sincrono nella request: sposta all'esterno il costo
    (potenzialmente decine di finestre da valutare) senza far attendere
    l'admin che ha appena creato la lega. Materializza la struttura
    stagionale dalle fixture anche a rose vuote; se il task non gira,
    ``ensure_upcoming_for_league`` recupera lo stesso backfill alla prima
    occasione utile. ``auto_open=False``: alla creazione non si aprono turni.
    """
    try:
        worker = validate_worker_settings()
        enabled = worker.fantasy_turns_auto_generate_enabled
    except Exception:
        api = get_api_settings()
        enabled = api.fantasy_turns_auto_generate_enabled

    from system_jobs.service import is_job_enabled

    # Stesso interruttore del job "Turni in arrivo": se l'operatore lo accende dal
    # pannello (riga in `system_jobs`) vale anche per i turni iniziali. Prima qui
    # contava solo la variabile d'ambiente e su dev le leghe nuove restavano senza
    # turni (calendario `european_turns_missing`, QA 18/11).
    if not is_job_enabled("fantasy-turns-ensure-upcoming", enabled):
        logger.info(
            "fantasy_turns_materialize_initial_skipped_disabled", extra={"league_id": league_id}
        )
        return {"created": 0, "upgraded": 0, "opened": 0, "removed": 0}

    from uuid import UUID

    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)
    try:
        with session_scope(factory) as session:
            league = session.get(League, UUID(league_id))
            if league is None:
                logger.warning(
                    "fantasy_turns_materialize_initial_league_missing",
                    extra={"league_id": league_id},
                )
                return {"created": 0, "upgraded": 0, "opened": 0, "removed": 0}
            result = FantasyTurnService(session).materialize_full_season(
                league,
                actor_id=UUID(actor_id) if actor_id else None,
                auto_open=False,
            )
    finally:
        engine.dispose()
    totals = {
        "created": result.created,
        "upgraded": result.upgraded,
        "opened": result.opened,
        "removed": result.removed,
    }
    logger.info("fantasy_turns_materialize_initial_done", extra={"league_id": league_id, **totals})
    return totals


@celery_app.task(name="fantasy_turns.refresh_full_calendar_active_leagues_now")
def refresh_full_calendar_active_leagues_now_task(*, job_id: str, actor_id: str | None) -> dict:
    """Azione massiva dell'operatore: "Aggiorna calendario" per tutte le leghe
    attive, on-demand invece che al prossimo giro del cron 6h.

    Stesso corpo del cron periodico (`refresh_full_calendar_active_leagues_task`)
    — isola già i fallimenti per lega — solo tracciato come job con progress
    perché può iterare molte leghe e ognuna chiama il provider esterno.
    """
    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)

    PLATFORM_SCOPE = "platform"
    try:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=PLATFORM_SCOPE,
                status="running",
                percent=1,
                stage="running",
                message="Aggiornamento calendario avviato per tutte le leghe attive…",
            )
        )
        with session_scope(factory) as session:
            totals = FantasyTurnService(session).refresh_full_calendar_for_active_leagues()
        message = (
            f"Leghe attive: {totals['leagues']}, aggiornate: {totals['refreshed']}, "
            f"fallite: {totals['failed']}. Fixture nuove: {totals['fixturesCreated']}, "
            f"aggiornate: {totals['fixturesUpdated']}."
        )
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=PLATFORM_SCOPE,
                status="completed",
                percent=100,
                stage="completed",
                message=message,
                result=totals,
            )
        )
        return {"status": "completed", "job_id": job_id, "actor_id": actor_id}
    except Exception:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=PLATFORM_SCOPE,
                status="failed",
                percent=0,
                stage="failed",
                message="Aggiornamento calendario massivo non riuscito.",
                error_code="calendar_refresh_failed",
            )
        )
        raise
    finally:
        engine.dispose()


@celery_app.task(name="fantasy_turns.refresh_full_calendar_from_provider")
def refresh_full_calendar_task(*, job_id: str, league_id: str, actor_id: str | None) -> dict:
    """Comando admin "Aggiorna calendario": sync provider + backfill stagionale."""
    from uuid import UUID

    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)

    def publish(percent: int, stage: str, message: str, *, status: str = "running") -> None:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=league_id,
                status=status,
                percent=percent,
                stage=stage,
                message=message,
            )
        )

    try:
        publish(1, "running", "Aggiornamento calendario avviato…")
        with session_scope(factory) as session:
            league = session.get(League, UUID(league_id))
            if league is None:
                save_progress(
                    CalendarRefreshProgress(
                        job_id=job_id,
                        league_id=league_id,
                        status="failed",
                        percent=0,
                        stage="failed",
                        message="Lega non trovata.",
                        error_code="league_not_found",
                    )
                )
                return {"status": "failed", "code": "league_not_found"}
            result = FantasyTurnService(session).refresh_full_calendar(
                league,
                actor_id=UUID(actor_id) if actor_id else None,
                on_progress=lambda percent, stage, message: publish(percent, stage, message),
            )
            save_progress(
                CalendarRefreshProgress(
                    job_id=job_id,
                    league_id=league_id,
                    status="completed",
                    percent=100,
                    stage="completed",
                    message=result.message,
                    result=result.model_dump(by_alias=True, mode="json"),
                )
            )
            return {"status": "completed", "job_id": job_id}
    except ValidationAuthError as exc:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=league_id,
                status="failed",
                percent=0,
                stage="failed",
                message=exc.message,
                error_code=exc.code,
            )
        )
        return {"status": "failed", "code": exc.code}
    except ProviderRateLimitError:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=league_id,
                status="failed",
                percent=0,
                stage="failed",
                message=PROVIDER_RATE_LIMITED_USER_MESSAGE,
                error_code="provider_rate_limited",
            )
        )
        return {"status": "failed", "code": "provider_rate_limited"}
    except ProviderAuthError:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=league_id,
                status="failed",
                percent=0,
                stage="failed",
                message=PROVIDER_UNAVAILABLE_USER_MESSAGE,
                error_code="provider_auth_failed",
            )
        )
        return {"status": "failed", "code": "provider_auth_failed"}
    except ProviderError:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=league_id,
                status="failed",
                percent=0,
                stage="failed",
                message="Aggiornamento calendario non riuscito dal provider sportivo.",
                error_code="provider_sync_failed",
            )
        )
        return {"status": "failed", "code": "provider_sync_failed"}
    except Exception:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=league_id,
                status="failed",
                percent=0,
                stage="failed",
                message="Aggiornamento calendario non riuscito.",
                error_code="calendar_refresh_failed",
            )
        )
        raise
    finally:
        engine.dispose()


@celery_app.task(name="fantasy_turns.recover_stale_results")
def recover_stale_results_task(*, job_id: str, actor_id: str | None) -> dict:
    """Override operatore: risincronizza i risultati arretrati e calcola i turni.

    Stessa catena che il polling dovrebbe chiudere da solo (calendario di
    tutti i campionati, dettagli delle partite finite, omologazione), in un
    colpo solo, per il caso in cui una giornata è rimasta «in programma».
    """
    from fantasy_turns.result_recovery import recover_stale_match_results
    from sports_data.provider.client import build_client_from_settings

    platform_scope = "platform"
    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)

    def publish(percent: int, stage: str, message: str, *, status: str = "running") -> None:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=platform_scope,
                status=status,
                percent=percent,
                stage=stage,
                message=message,
            )
        )

    try:
        publish(5, "fixtures", "Recupero stati delle partite dal provider…")
        with build_client_from_settings(settings) as client:
            with session_scope(factory) as session:
                publish(40, "details", "Recupero statistiche delle partite già finite…")
                result = recover_stale_match_results(session, client)
        message = (
            f"Fixture nuove: {result['fixturesCreated']}, "
            f"aggiornate: {result['fixturesUpdated']}. "
            f"Dettagli recuperati: {result['detailsFetched']}. "
            f"Turni elaborati: {result['roundsProcessed']}, "
            f"omologati: {result['roundsFinalized']}."
        )
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=platform_scope,
                status="completed",
                percent=100,
                stage="completed",
                message=message,
                result=result,
            )
        )
        logger.info("fantasy_results_recovered", extra={"job_id": job_id, "actor_id": actor_id})
        return {"status": "completed", "job_id": job_id, "actor_id": actor_id}
    except ProviderRateLimitError:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=platform_scope,
                status="failed",
                percent=0,
                stage="failed",
                message=PROVIDER_RATE_LIMITED_USER_MESSAGE,
                error_code="provider_rate_limited",
            )
        )
        return {"status": "failed", "code": "provider_rate_limited"}
    except ProviderAuthError:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=platform_scope,
                status="failed",
                percent=0,
                stage="failed",
                message=PROVIDER_UNAVAILABLE_USER_MESSAGE,
                error_code="provider_auth_failed",
            )
        )
        return {"status": "failed", "code": "provider_auth_failed"}
    except (ProviderError, ValidationAuthError):
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=platform_scope,
                status="failed",
                percent=0,
                stage="failed",
                message="Recupero risultati non riuscito dal provider sportivo.",
                error_code="provider_sync_failed",
            )
        )
        return {"status": "failed", "code": "provider_sync_failed"}
    except Exception:
        save_progress(
            CalendarRefreshProgress(
                job_id=job_id,
                league_id=platform_scope,
                status="failed",
                percent=0,
                stage="failed",
                message="Recupero risultati non riuscito.",
                error_code="result_recovery_failed",
            )
        )
        raise
    finally:
        engine.dispose()


@celery_app.task(name="fantasy_turns.repair_historical_rounds")
def repair_historical_rounds_task(*, job_id: str, actor_id: str | None, reason: str) -> dict:
    """Azione massiva dell'operatore: "Ricalcola storico" (EP-turni-calcolo).

    Riapre (se serve, con motivo obbligatorio) e ricalcola i turni con un
    buco storico — formazioni mai risolte, scontri H2H mai chiusi — con lo
    stesso motore usato dal job automatico e dai comandi puntuali. Tracciato
    come job con progress: può iterare molti turni di molte leghe.
    """
    from uuid import UUID

    from fantasy_turns.round_calculation_progress import RoundRepairProgress
    from fantasy_turns.round_calculation_progress import save_progress as save_repair_progress
    from fantasy_turns.round_repair_service import repair_historical_rounds_for_active_leagues

    PLATFORM_SCOPE = "platform"
    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)
    try:
        save_repair_progress(
            RoundRepairProgress(
                job_id=job_id,
                league_id=PLATFORM_SCOPE,
                status="running",
                percent=1,
                stage="running",
                message="Ricalcolo storico avviato…",
            )
        )
        with session_scope(factory) as session:
            result = repair_historical_rounds_for_active_leagues(
                session,
                actor_id=UUID(actor_id) if actor_id else None,
                reason=reason,
            )
        message = (
            f"Leghe attive: {result.leagues}, turni con un buco storico: "
            f"{result.rounds_considered}, riparati: {result.rounds_repaired}, "
            f"falliti: {result.rounds_failed}."
        )
        save_repair_progress(
            RoundRepairProgress(
                job_id=job_id,
                league_id=PLATFORM_SCOPE,
                status="completed",
                percent=100,
                stage="completed",
                message=message,
                result=result.as_dict(),
            )
        )
        return {"status": "completed", "job_id": job_id, "actor_id": actor_id}
    except Exception:
        save_repair_progress(
            RoundRepairProgress(
                job_id=job_id,
                league_id=PLATFORM_SCOPE,
                status="failed",
                percent=0,
                stage="failed",
                message="Ricalcolo storico non riuscito.",
                error_code="round_repair_failed",
            )
        )
        raise
    finally:
        engine.dispose()


@celery_app.task(name="fantasy_turns.recalc_rounds_formula")
def recalc_rounds_formula_task(
    *,
    job_id: str,
    actor_id: str,
    round_ids: list[str],
    formula_version: str,
    reason: str,
) -> dict:
    """«Ricalcola turno» (1.6): rifà voti e risultati dei turni scelti con la formula scelta.

    Riapre (se serve), ricalcola e richiude ogni turno senza notifiche; un turno che fallisce
    non ferma gli altri. Un solo ricalcolo alla volta: il blocco Redis lo prenota chi mette in
    coda il lavoro, qui si rilascia a fine lavoro (comunque vada).
    """
    from uuid import UUID

    from fantasy_turns.round_formula_recalc_progress import (
        RoundFormulaRecalcProgress,
        release_lock,
    )
    from fantasy_turns.round_formula_recalc_progress import (
        load_progress as load_recalc_progress,
    )
    from fantasy_turns.round_formula_recalc_progress import save_progress as save_recalc_progress
    from fantasy_turns.round_formula_recalc_service import progress_message, recalc_rounds_formula

    settings = get_api_settings()
    engine = create_engine_from_url(settings.database_url)
    factory = create_session_factory(engine)

    # Chi mette in coda il lavoro può aver scritto le leghe dei turni: si tengono fino alla fine.
    queued = load_recalc_progress(job_id)
    league_ids = list(queued.league_ids) if queued is not None else []
    rounds_total = len(dict.fromkeys(round_ids))

    def publish(
        percent: int, message: str, *, status: str = "running", done: int = 0, total: int = 0
    ) -> None:
        save_recalc_progress(
            RoundFormulaRecalcProgress(
                job_id=job_id,
                status=status,
                percent=percent,
                stage=status,
                message=message,
                league_ids=league_ids,
                rounds_done=done,
                rounds_total=total or rounds_total,
            )
        )

    def on_progress(done: int, total: int) -> None:
        publish(
            max(1, int(95 * done / max(total, 1))),
            progress_message(done, total),
            done=done,
            total=total,
        )

    try:
        publish(1, "Ricalcolo turno avviato…")
        with session_scope(factory) as session:
            result = recalc_rounds_formula(
                session,
                round_ids=[UUID(item) for item in round_ids],
                formula_version=formula_version,
                actor_id=UUID(actor_id),
                reason=reason,
                on_progress=on_progress,
            )
        save_recalc_progress(
            RoundFormulaRecalcProgress(
                job_id=job_id,
                status="completed",
                percent=100,
                stage="completed",
                message=result.summary(),
                result=result.as_dict(),
                league_ids=league_ids,
                rounds_done=result.rounds_considered,
                rounds_total=result.rounds_considered,
            )
        )
        logger.info(
            "round_formula_recalc_done",
            extra={"job_id": job_id, "formula_version": formula_version, **result.as_dict()},
        )
        return {"status": "completed", "job_id": job_id, "actor_id": actor_id}
    except Exception:
        save_recalc_progress(
            RoundFormulaRecalcProgress(
                job_id=job_id,
                status="failed",
                percent=0,
                stage="failed",
                message="Ricalcolo turno non riuscito.",
                error_code="round_formula_recalc_failed",
                league_ids=league_ids,
                rounds_total=rounds_total,
            )
        )
        raise
    finally:
        release_lock(job_id)
        engine.dispose()
