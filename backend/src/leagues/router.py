"""League HTTP routes with authorization policies (EP02-03 / EP03-01)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from auth.dependencies import get_db_session, get_rate_limiter
from auth.exceptions import AuthError, error_headers
from auth.models.user import User
from auth.rate_limit import AuthRateLimiter
from authorization.context import LeagueAccess, PermissionContext
from authorization.dependencies import (
    get_authorization_service,
    require_league_permissions,
    require_permissions,
)
from authorization.exceptions import AuthorizationError
from authorization.permissions import has_permissions
from authorization.service import AuthorizationService
from billing.entitlement_service import EntitlementService
from config.settings.api import ApiSettings
from config.settings.loader import get_api_settings
from database.enums import LeagueAuditAction, LeagueRole, Permission, SubscriptionPlan, UserType
from fantasy_teams.models import FantasyTeam
from leagues.audit_log_schemas import AuditLogListResponse
from leagues.audit_log_service import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, AuditLogService
from leagues.calendar_service import LeagueCalendarService
from leagues.h2h_matchday_service import get_h2h_calendar, get_h2h_matchup_detail
from leagues.invite_service import LeagueInviteService
from leagues.listone_service import LeagueListoneService
from leagues.membership_service import LeagueMembershipService
from leagues.models.league_membership import LeagueMembership
from leagues.named_invite_service import NamedLeagueInviteService
from leagues.pro_export_schemas import LeagueProExportResponse
from leagues.pro_export_service import build_league_export
from leagues.rating_variant_service import (
    RatingVariantHttpError,
    change_rating_variant,
    list_variants_response,
    recalc_progress_response,
)
from leagues.schemas import (
    AcceptLeagueInviteRequest,
    AcceptLeagueInviteResponse,
    CompetitionAvailabilityResponse,
    CompetitionSummaryResponse,
    CreateLeagueInviteRequest,
    CreateLeagueInviteResponse,
    CreateLeagueRequest,
    CreateNamedLeagueInviteRequest,
    FantasyCoachDirectoryResponse,
    FantasyCoachProfileResponse,
    H2HCalendarResponse,
    H2HMatchupDetailResponse,
    LeagueAdminPanelResponse,
    LeagueCalendarActionRequest,
    LeagueCalendarPlanResponse,
    LeagueCalendarResponse,
    LeagueCalendarRosterCheckResponse,
    LeagueDetailResponse,
    LeagueInviteResponse,
    LeagueLifecycleResponse,
    LeagueListoneEntryResponse,
    LeagueListoneRefreshJobResponse,
    LeagueListoneRefreshProgressResponse,
    LeagueMemberResponse,
    LeagueRulesResponse,
    LeagueStandingResponse,
    LeagueSummaryResponse,
    NamedLeagueInviteResponse,
    PendingInviteCountResponse,
    RatingVariantChangeResponse,
    RatingVariantListResponse,
    RatingVariantRecalcProgressResponse,
    ReplaceLeagueMemberRequest,
    RespondNamedLeagueInviteResponse,
    SetLeagueRoleOverrideRequest,
    TransferLeagueAdminRequest,
    TransitionLeagueStateRequest,
    UpdateLeagueRulesRequest,
    UpdateRatingVariantRequest,
)
from leagues.service import LeagueService
from leagues.standings_service import compute_league_standings, list_league_standings
from observability.metrics import get_metrics

router = APIRouter(prefix="/leagues", tags=["leagues"])


def _error_response(exc: AuthError) -> JSONResponse:
    status_code = (
        status.HTTP_429_TOO_MANY_REQUESTS
        if exc.code == "rate_limit_exceeded"
        else status.HTTP_400_BAD_REQUEST
    )
    # I campi in più dell'errore (es. ``teams`` delle rose non in regola per il calendario)
    # arrivano al client accanto a ``message`` e ``code``, che restano quelli dell'errore.
    return JSONResponse(
        status_code=status_code,
        content={**exc.extra, "message": exc.message, "code": exc.code},
        headers=error_headers(exc),
    )


def get_league_service(
    session: Session = Depends(get_db_session, scope="function"),
    authz: AuthorizationService = Depends(get_authorization_service),
) -> LeagueService:
    return LeagueService(session, authz)


def get_league_invite_service(
    session: Session = Depends(get_db_session, scope="function"),
    settings: ApiSettings = Depends(get_api_settings),
) -> LeagueInviteService:
    return LeagueInviteService(session, settings)


def get_league_membership_service(
    session: Session = Depends(get_db_session, scope="function"),
) -> LeagueMembershipService:
    return LeagueMembershipService(session)


def get_named_league_invite_service(
    session: Session = Depends(get_db_session, scope="function"),
    rate_limiter: AuthRateLimiter | None = Depends(get_rate_limiter),
) -> NamedLeagueInviteService:
    return NamedLeagueInviteService(session, rate_limiter)


def get_league_calendar_service(
    session: Session = Depends(get_db_session, scope="function"),
) -> LeagueCalendarService:
    return LeagueCalendarService(session)


def get_league_listone_service(
    session: Session = Depends(get_db_session, scope="function"),
) -> LeagueListoneService:
    return LeagueListoneService(session)


@router.get("/competitions", response_model=list[CompetitionSummaryResponse])
def list_competitions(
    _current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueService = Depends(get_league_service),
) -> list[CompetitionSummaryResponse]:
    """List MVP competitions available when configuring a league."""
    return service.list_competitions()


@router.get(
    "/available-competitions",
    response_model=list[CompetitionAvailabilityResponse],
)
def list_available_competitions(
    season_year: int = Query(alias="seasonYear"),
    _current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueService = Depends(get_league_service),
) -> list[CompetitionAvailabilityResponse]:
    """Competizioni con stato di selezionabilità per la stagione (TASK 9).

    ``selectable=false`` quando il girone di ritorno è già iniziato: la UI
    può disabilitare la competizione prima del submit di creazione lega,
    che applica comunque lo stesso controllo lato server.
    """
    return service.list_available_competitions(season_year)


@router.get("/rating-variants", response_model=RatingVariantListResponse)
def list_rating_variants(
    _current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    session: Session = Depends(get_db_session, scope="function"),
) -> RatingVariantListResponse:
    """Le varianti del calcolo voti tra cui scegliere (dalla tabella), con i dettagli."""
    return list_variants_response(session)


@router.post("", response_model=LeagueDetailResponse, status_code=status.HTTP_201_CREATED)
def create_league(
    body: CreateLeagueRequest,
    current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueService = Depends(get_league_service),
) -> LeagueDetailResponse | JSONResponse:
    """Create a private league in draft state; caller becomes league admin."""
    try:
        return service.create_league(current_user, body)
    except AuthError as exc:
        return _error_response(exc)


@router.get("/mine", response_model=list[LeagueSummaryResponse])
def list_my_leagues(
    current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueService = Depends(get_league_service),
) -> list[LeagueSummaryResponse]:
    """List leagues the caller belongs to (tenant membership, no cross-league data)."""
    return service.list_user_leagues(current_user.id)


@router.post("/inviti/accetta", response_model=AcceptLeagueInviteResponse)
def accept_league_invite(
    body: AcceptLeagueInviteRequest,
    current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueInviteService = Depends(get_league_invite_service),
) -> AcceptLeagueInviteResponse | JSONResponse:
    """Join a draft league using a valid invite token or code."""
    try:
        return service.accept(current_user, body)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/inviti-ricevuti/conteggio",
    response_model=PendingInviteCountResponse,
)
def count_pending_named_invites(
    current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> PendingInviteCountResponse:
    """Inviti pendenti per il badge rosso (EP13-P07)."""
    return service.pending_count(current_user)


@router.get(
    "/inviti-ricevuti",
    response_model=list[NamedLeagueInviteResponse],
)
def list_received_named_invites(
    current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> list[NamedLeagueInviteResponse]:
    return service.received(current_user)


@router.post(
    "/inviti-ricevuti/{invite_id}/accetta",
    response_model=RespondNamedLeagueInviteResponse,
)
def accept_named_invite(
    invite_id: UUID,
    current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> RespondNamedLeagueInviteResponse | JSONResponse:
    try:
        return service.accept(current_user, invite_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/inviti-ricevuti/{invite_id}/rifiuta",
    response_model=RespondNamedLeagueInviteResponse,
)
def decline_named_invite(
    invite_id: UUID,
    current_user: User = Depends(require_permissions(Permission.LEAGUE_VIEW)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> RespondNamedLeagueInviteResponse | JSONResponse:
    try:
        return service.decline(current_user, invite_id)
    except AuthError as exc:
        return _error_response(exc)


@router.get("/{league_id}", response_model=LeagueDetailResponse)
def get_league(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueService = Depends(get_league_service),
) -> LeagueDetailResponse:
    return service.get_league_detail(league_access)


@router.delete(
    "/{league_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def delete_league(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueService = Depends(get_league_service),
) -> Response:
    """Hard-delete a league still in draft/configuring; archive otherwise."""
    try:
        service.delete_league(league_access)
    except AuthError as exc:
        return _error_response(exc)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/{league_id}/partecipanti",
    response_model=list[LeagueMemberResponse],
)
def list_league_members_public(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueMembershipService = Depends(get_league_membership_service),
) -> list[LeagueMemberResponse]:
    """Read-only participant roster for any league member (EP03-UX-02)."""
    return service.list(league_access)


@router.get(
    "/{league_id}/amministrazione/fantallenatori/{user_id}",
    response_model=FantasyCoachProfileResponse,
)
def get_fantasy_coach_profile(
    user_id: UUID,
    page: int = Query(default=1, ge=1, le=100_000),
    page_size: int = Query(default=20, ge=1, le=50, alias="pageSize"),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> FantasyCoachProfileResponse | JSONResponse:
    """Profilo storico limitato di un fantallenatore (EP13-P06).

    Accessibile a qualunque membro della lega (non solo admin): l'email la
    vedono solo l'operatore e l'admin della lega per chi ne fa parte o ne ha
    un invito nominativo (``can_see_coach_email``, EP13-P06bis); per gli altri
    è ``null``.
    """
    try:
        return service.coach_profile(league_access, user_id, page=page, page_size=page_size)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/amministrazione/fantallenatori",
    response_model=FantasyCoachDirectoryResponse,
)
def list_fantasy_coaches(
    page: int = Query(default=1, ge=1, le=100_000),
    page_size: int = Query(default=20, ge=1, le=50, alias="pageSize"),
    search: str | None = Query(default=None, max_length=80),
    user_type: UserType | None = Query(default=None, alias="userType"),
    available: bool | None = Query(default=None),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> FantasyCoachDirectoryResponse:
    """Directory per gli inviti; l'email solo dove `can_see_coach_email` lo consente."""
    return service.directory(
        league_access,
        page=page,
        page_size=page_size,
        search=search,
        user_type=user_type,
        available=available,
    )


@router.post(
    "/{league_id}/amministrazione/inviti-nominativi",
    response_model=NamedLeagueInviteResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_named_invite(
    body: CreateNamedLeagueInviteRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> NamedLeagueInviteResponse | JSONResponse:
    try:
        return service.create(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.delete(
    "/{league_id}/amministrazione/inviti-nominativi/{invite_id}",
    response_model=NamedLeagueInviteResponse,
)
def revoke_named_invite(
    invite_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: NamedLeagueInviteService = Depends(get_named_league_invite_service),
) -> NamedLeagueInviteResponse | JSONResponse:
    try:
        return service.revoke(league_access, invite_id)
    except AuthError as exc:
        return _error_response(exc)


@router.get("/{league_id}/amministrazione", response_model=LeagueAdminPanelResponse)
def get_league_admin_panel(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueService = Depends(get_league_service),
) -> LeagueAdminPanelResponse:
    return service.get_admin_panel(league_access)


@router.post(
    "/{league_id}/amministrazione/stato",
    response_model=LeagueLifecycleResponse,
)
def transition_league_state(
    body: TransitionLeagueStateRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueService = Depends(get_league_service),
) -> LeagueLifecycleResponse | JSONResponse:
    """Validate and apply an atomic league lifecycle transition."""
    try:
        return service.transition_state(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.put("/{league_id}/amministrazione/regolamento", response_model=LeagueRulesResponse)
def update_league_rules(
    body: UpdateLeagueRulesRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueService = Depends(get_league_service),
) -> LeagueRulesResponse | JSONResponse:
    """Update league rules while the league is configurable."""
    try:
        return service.update_rules(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.put(
    "/{league_id}/amministrazione/variante-voti",
    response_model=RatingVariantChangeResponse,
)
def update_league_rating_variant(
    body: UpdateRatingVariantRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    session: Session = Depends(get_db_session, scope="function"),
) -> RatingVariantChangeResponse | JSONResponse:
    """Cambia la variante del calcolo voti; con `recalcMode=all` ricalcola i turni già finiti."""
    try:
        return change_rating_variant(session, league_access, body)
    except RatingVariantHttpError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"message": exc.message, "code": exc.code},
        )
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/amministrazione/variante-voti/ricalcolo/{job_id}",
    response_model=RatingVariantRecalcProgressResponse,
)
def get_league_rating_variant_recalc_progress(
    job_id: str,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
) -> RatingVariantRecalcProgressResponse | JSONResponse:
    """Avanzamento del ricalcolo avviato dal cambio variante (solo se riguarda questa lega)."""
    progress = recalc_progress_response(league_access.league.id, job_id)
    if progress is None:
        return JSONResponse(
            status_code=404,
            content={
                "message": "Ricalcolo non trovato (o scaduto).",
                "code": "round_recalc_job_not_found",
            },
        )
    return progress


@router.get(
    "/{league_id}/amministrazione/calendario",
    response_model=LeagueCalendarResponse | None,
)
def get_admin_league_calendar(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueCalendarService = Depends(get_league_calendar_service),
) -> LeagueCalendarResponse | None:
    """Return the current draft or confirmed H2H calendar for league administration."""
    return service.get_admin_calendar(league_access)


@router.get(
    "/{league_id}/amministrazione/calendario/finestre",
    response_model=LeagueCalendarPlanResponse,
)
def get_league_calendar_plan(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueCalendarService = Depends(get_league_calendar_service),
) -> LeagueCalendarPlanResponse:
    """Anteprima finestre europee: usate, scartate e motivo (EP13-P03)."""
    return service.plan_preview_response(league_access)


@router.get(
    "/{league_id}/amministrazione/calendario/rose",
    response_model=LeagueCalendarRosterCheckResponse,
)
def get_league_calendar_roster_check(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueCalendarService = Depends(get_league_calendar_service),
) -> LeagueCalendarRosterCheckResponse:
    """Rose non in regola per il calendario, per l'avviso prima di generarlo (solo lettura)."""
    return service.roster_check(league_access)


@router.post(
    "/{league_id}/amministrazione/calendario/genera",
    response_model=LeagueCalendarResponse,
)
def generate_league_calendar(
    body: LeagueCalendarActionRequest | None = None,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueCalendarService = Depends(get_league_calendar_service),
) -> LeagueCalendarResponse | JSONResponse:
    """Generate a balanced single round-robin preview (FR-LEG-04).

    Rose non in regola: ``league_rosters_invalid`` con ``teams`` (squadra e problemi); con
    ``{"force": true}`` si genera comunque (vedi `LeagueCalendarService.generate`).
    """
    try:
        return service.generate(league_access, force=body is not None and body.force)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/amministrazione/calendario/conferma",
    response_model=LeagueCalendarResponse,
)
def confirm_league_calendar(
    body: LeagueCalendarActionRequest | None = None,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueCalendarService = Depends(get_league_calendar_service),
) -> LeagueCalendarResponse | JSONResponse:
    """Confirm the generated calendar; idempotent when already confirmed.

    Stesso prerequisito sulle rose di «Genera», saltabile con ``{"force": true}``.
    """
    try:
        return service.confirm(league_access, force=body is not None and body.force)
    except AuthError as exc:
        return _error_response(exc)


@router.get("/{league_id}/calendario", response_model=LeagueCalendarResponse | None)
def get_league_calendar(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueCalendarService = Depends(get_league_calendar_service),
) -> LeagueCalendarResponse | None:
    """Return the confirmed calendar for all league members."""
    return service.get_public_calendar(league_access)


@router.get(
    "/{league_id}/calendario/h2h",
    response_model=H2HCalendarResponse | None,
)
def get_league_h2h_calendar(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MATCHDAY_VIEW)),
    session: Session = Depends(get_db_session, scope="function"),
) -> H2HCalendarResponse | None:
    """Calendario H2H: confermato per tutti; bozza solo per admin (anteprima post-genera)."""
    include_draft = (
        league_access.operator_bypass or league_access.api_role == LeagueRole.LEAGUE_ADMIN
    )
    return get_h2h_calendar(
        session,
        league_id=league_access.league.id,
        include_draft=include_draft,
    )


@router.get(
    "/{league_id}/calendario/scontri/{slot_id}",
    response_model=H2HMatchupDetailResponse,
)
def get_league_h2h_matchup(
    slot_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MATCHDAY_VIEW)),
    session: Session = Depends(get_db_session, scope="function"),
) -> H2HMatchupDetailResponse | JSONResponse:
    """Dettaglio scontro: formazioni a confronto, fantavoti e risultato H2H."""
    try:
        return get_h2h_matchup_detail(
            session,
            league_id=league_access.league.id,
            slot_id=slot_id,
        )
    except AuthError as exc:
        if exc.code == "matchup_not_found":
            return JSONResponse(
                status_code=status.HTTP_404_NOT_FOUND,
                content={"message": exc.message, "code": exc.code},
            )
        return _error_response(exc)


@router.get(
    "/{league_id}/listone",
    response_model=list[LeagueListoneEntryResponse],
)
def list_league_listone(
    current_round: int = Query(default=0, ge=0, alias="currentRound"),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    service: LeagueListoneService = Depends(get_league_listone_service),
) -> list[LeagueListoneEntryResponse]:
    """Listone ufficiale della stagione con eventuali override di lega."""
    return service.list_entries(league_access, current_round=current_round)


LISTONE_REFRESH_OPERATOR_ONLY_MESSAGE = "Solo l'operatore può aggiornare il listone."


def require_listone_refresh_operator(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
) -> LeagueAccess:
    """Aggiornamento del listone dal fornitore: solo operatore (decisione di Rosario, 22/11).

    Il listone è uno solo per tutte le leghe della stagione: amministrare una lega non basta
    per riscriverlo. All'amministratore di lega un 403 con il motivo; l'operatore passa,
    anche se non è iscritto alla lega. Stesso permesso di ``POST /admin/listone/aggiorna``.
    """
    context = PermissionContext.for_user(league_access.user, league_access=league_access)
    if not has_permissions(context, (Permission.GLOBAL_OPERATE,)):
        get_metrics().incr(
            "authorization_denied_total",
            labels={"reason": "forbidden", "permission": Permission.GLOBAL_OPERATE.value},
        )
        raise AuthorizationError(
            LISTONE_REFRESH_OPERATOR_ONLY_MESSAGE, code="listone_refresh_operator_only"
        )
    return league_access


@router.post(
    "/{league_id}/amministrazione/listone/aggiorna",
    response_model=LeagueListoneRefreshJobResponse,
)
def refresh_league_listone(
    league_access: LeagueAccess = Depends(require_listone_refresh_operator),
    service: LeagueListoneService = Depends(get_league_listone_service),
) -> LeagueListoneRefreshJobResponse | JSONResponse:
    """Avvia sync async catalogo+rose MVP e generazione listone (poll progresso)."""
    try:
        return service.start_refresh_job(league_access)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/amministrazione/listone/aggiorna/{job_id}",
    response_model=LeagueListoneRefreshProgressResponse,
)
def get_league_listone_refresh_progress(
    job_id: UUID,
    league_access: LeagueAccess = Depends(require_listone_refresh_operator),
    service: LeagueListoneService = Depends(get_league_listone_service),
) -> LeagueListoneRefreshProgressResponse | JSONResponse:
    """Stato percentuale di un job di aggiornamento listone."""
    try:
        return service.get_refresh_progress(league_access, str(job_id))
    except AuthError as exc:
        return _error_response(exc)


@router.put(
    "/{league_id}/amministrazione/listone/{athlete_id}/ruolo",
    response_model=LeagueListoneEntryResponse,
)
def set_league_role_override(
    athlete_id: UUID,
    body: SetLeagueRoleOverrideRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueListoneService = Depends(get_league_listone_service),
) -> LeagueListoneEntryResponse | JSONResponse:
    """Imposta override ruolo pre-asta (immediato) o post-avvio (turno successivo).

    A lega avviata vale dal turno dopo il più alto già aperto, bloccato o in corso, calcolato
    dal server: ``currentRound`` è facoltativo e conta solo se è più avanti.
    """
    try:
        return service.set_override(
            league_access,
            athlete_id=athlete_id,
            role=body.role,
            current_round=body.current_round,
            reason=body.reason,
        )
    except AuthError as exc:
        return _error_response(exc)


@router.delete(
    "/{league_id}/amministrazione/listone/{athlete_id}/ruolo",
    response_model=LeagueListoneEntryResponse,
)
def clear_league_role_override(
    athlete_id: UUID,
    current_round: int = Query(default=0, ge=0, alias="currentRound"),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueListoneService = Depends(get_league_listone_service),
) -> LeagueListoneEntryResponse | JSONResponse:
    """Rimuove l'override attivo e ripristina il ruolo ufficiale."""
    try:
        return service.clear_role_override(
            league_access,
            athlete_id=athlete_id,
            current_round=current_round,
        )
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/amministrazione/partecipanti",
    response_model=list[LeagueMemberResponse],
)
def list_league_members(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueMembershipService = Depends(get_league_membership_service),
) -> list[LeagueMemberResponse]:
    """List current league participants for league administration."""
    return service.list(league_access, include_email=True)


@router.post(
    "/{league_id}/amministrazione/partecipanti/{user_id}/trasferimento-admin",
    response_model=LeagueMemberResponse,
)
def transfer_league_admin(
    user_id: UUID,
    body: TransferLeagueAdminRequest | None = None,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueMembershipService = Depends(get_league_membership_service),
) -> LeagueMemberResponse | JSONResponse:
    """Passa l'amministrazione a un altro partecipante, o la condivide (`keepCurrent`)."""
    try:
        return service.transfer_admin(
            league_access, user_id, keep_current=bool(body and body.keep_current)
        )
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/amministrazione/partecipanti/{user_id}/revoca-admin",
    response_model=LeagueMemberResponse,
)
def revoke_league_admin(
    user_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueMembershipService = Depends(get_league_membership_service),
) -> LeagueMemberResponse | JSONResponse:
    """Toglie il ruolo di amministratore a un co-amministratore (ne resta almeno uno)."""
    try:
        return service.revoke_admin(league_access, user_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/amministrazione/partecipanti/{user_id}/sostituzione",
    response_model=LeagueMemberResponse,
)
def replace_league_member(
    user_id: UUID,
    body: ReplaceLeagueMemberRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueMembershipService = Depends(get_league_membership_service),
) -> LeagueMemberResponse | JSONResponse:
    """Sostituisce un fantallenatore con un altro, mantenendone squadra, rosa e punti."""
    try:
        return service.replace(league_access, user_id, body.new_user_id)
    except AuthError as exc:
        return _error_response(exc)


@router.delete(
    "/{league_id}/amministrazione/partecipanti/{user_id}",
    response_model=LeagueMemberResponse,
)
def remove_league_member(
    user_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueMembershipService = Depends(get_league_membership_service),
) -> LeagueMemberResponse | JSONResponse:
    """Remove a non-admin participant while the league is in draft."""
    try:
        return service.remove(league_access, user_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/amministrazione/inviti",
    response_model=CreateLeagueInviteResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_league_invite(
    body: CreateLeagueInviteRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueInviteService = Depends(get_league_invite_service),
) -> CreateLeagueInviteResponse | JSONResponse:
    """Create an expiring, revocable invite for a draft league."""
    try:
        return service.create(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/amministrazione/inviti",
    response_model=list[LeagueInviteResponse],
)
def list_league_invites(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueInviteService = Depends(get_league_invite_service),
) -> list[LeagueInviteResponse]:
    return service.list(league_access)


@router.delete(
    "/{league_id}/amministrazione/inviti/{invite_id}",
    response_model=LeagueInviteResponse,
)
def revoke_league_invite(
    invite_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    service: LeagueInviteService = Depends(get_league_invite_service),
) -> LeagueInviteResponse | JSONResponse:
    """Revoke an invite; repeated revocation is idempotent."""
    try:
        return service.revoke(league_access, invite_id)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/classifica",
    response_model=list[LeagueStandingResponse],
)
def get_league_standings(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    session: Session = Depends(get_db_session, scope="function"),
) -> list[LeagueStandingResponse]:
    """Classifica persistita (EP07-06), ordinata per posizione.

    La ricalcola quando la tabella salvata non elenca esattamente le
    squadre iscritte: prima lettura, oppure un fantallenatore entrato
    dopo l'ultimo calcolo (invito, asta a turno). Ogni squadra senza
    incontri parte da 0. I punti già assegnati restano, perché il
    ricalcolo riparte dai risultati H2H e non li somma due volte.
    """
    league_id = league_access.league.id
    teams = list(
        session.scalars(select(FantasyTeam).where(FantasyTeam.league_id == league_id)).all()
    )
    rows = list_league_standings(session, league_id=league_id)
    stored_team_ids = {row.fantasy_team_id for row in rows}
    enrolled_team_ids = {team.id for team in teams}
    if stored_team_ids != enrolled_team_ids:
        compute_league_standings(session, league_id=league_id)
        session.commit()
        rows = list_league_standings(session, league_id=league_id)
    team_names = {team.id: team.name for team in teams}
    membership_owners = dict(
        session.execute(
            select(LeagueMembership.id, LeagueMembership.user_id).where(
                LeagueMembership.id.in_([team.membership_id for team in teams])
            )
        ).all()
    )
    manager_ids = {
        team.id: membership_owners[team.membership_id]
        for team in teams
        if team.membership_id in membership_owners
    }
    owners = session.scalars(
        select(User)
        .where(User.id.in_(set(manager_ids.values())))
        .options(selectinload(User.profile))
    ).all()
    manager_labels = {user.id: user.display_name for user in owners}
    manager_nicknames = {
        user.id: user.profile.nickname if user.profile is not None else None for user in owners
    }
    manager_avatars = {
        user.id: user.profile.avatar_url if user.profile is not None else None for user in owners
    }
    return [
        LeagueStandingResponse(
            fantasyTeamId=str(row.fantasy_team_id),
            teamName=team_names.get(row.fantasy_team_id, "Squadra"),
            managerUserId=str(manager_ids[row.fantasy_team_id]),
            managerDisplayName=manager_labels.get(manager_ids[row.fantasy_team_id]),
            managerNickname=manager_nicknames.get(manager_ids[row.fantasy_team_id]),
            managerAvatarUrl=manager_avatars.get(manager_ids[row.fantasy_team_id]),
            position=row.position,
            played=row.played,
            won=row.won,
            drawn=row.drawn,
            lost=row.lost,
            fantasyGoalsFor=row.fantasy_goals_for,
            fantasyGoalsAgainst=row.fantasy_goals_against,
            fantasyPointsFor=row.fantasy_points_for,
            fantasyPointsAgainst=row.fantasy_points_against,
            points=row.points,
            computedAt=row.computed_at,
        )
        for row in rows
    ]


@router.get(
    "/{league_id}/audit",
    response_model=AuditLogListResponse,
)
def get_league_audit_log(
    action: LeagueAuditAction | None = Query(default=None),
    date_from: str | None = Query(default=None, alias="dateFrom"),
    date_to: str | None = Query(default=None, alias="dateTo"),
    page: int = Query(default=1, ge=1, le=100_000),
    page_size: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE, alias="pageSize"),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    session: Session = Depends(get_db_session, scope="function"),
) -> AuditLogListResponse | JSONResponse:
    """Registro di audit della lega: chi/cosa/quando, secondo permessi (EP11-03)."""
    try:
        parsed_from = datetime.fromisoformat(date_from) if date_from else None
        parsed_to = datetime.fromisoformat(date_to) if date_to else None
    except ValueError:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"message": "Data non valida.", "code": "invalid_date"},
        )
    return AuditLogService(session).list_events(
        league_id=league_access.league.id,
        action=action,
        date_from=parsed_from,
        date_to=parsed_to,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/{league_id}/pro/export",
    response_model=LeagueProExportResponse,
)
def export_league_pro_data(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    session: Session = Depends(get_db_session, scope="function"),
) -> LeagueProExportResponse | JSONResponse:
    """Esportazione classifica e riepilogo lega, riservata agli abbonati Pro (EP11-05)."""
    status_row = EntitlementService(session).get_status(league_access.user.id)
    if status_row.plan != SubscriptionPlan.PRO:
        return JSONResponse(
            status_code=status.HTTP_403_FORBIDDEN,
            content={
                "message": "Funzionalità riservata agli abbonati Pro.",
                "code": "pro_entitlement_required",
            },
        )
    return build_league_export(session, league_id=league_access.league.id)
