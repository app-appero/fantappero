"""Auth HTTP routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import JSONResponse

from auth.dependencies import (
    get_auth_service,
    get_client_ip,
    get_current_user,
    get_mobile_handoff_store,
)
from auth.exceptions import (
    AuthError,
    MobileHandoffExpiredError,
    RateLimitExceededError,
    error_headers,
)
from auth.mobile_handoff import MobileHandoffStore
from auth.models.user import User
from auth.schemas import (
    AuthOptionsResponse,
    AuthTokensResponse,
    ForgotPasswordRequest,
    GoogleHandoffClaimRequest,
    GoogleHandoffStartResponse,
    GoogleLoginRequest,
    LoginRequest,
    MessageResponse,
    RefreshRequest,
    RegisterRequest,
    ResendVerificationRequest,
    ResetPasswordRequest,
    SessionUserResponse,
    TesterRequestSubmit,
    TokenPayloadRequest,
)
from auth.service import AuthService
from config.settings.loader import get_api_settings
from database.enums import platform_role_to_global_role

router = APIRouter(prefix="/auth", tags=["auth"])


def _error_response(exc: AuthError) -> JSONResponse:
    status_code = status.HTTP_400_BAD_REQUEST
    if exc.code in ("invalid_credentials", "google_auth_failed"):
        status_code = status.HTTP_401_UNAUTHORIZED
    elif exc.code in (
        "email_not_verified",
        "email_registration_disabled",
        "tester_only",
        "account_blocked",
    ):
        status_code = status.HTTP_403_FORBIDDEN
    elif exc.code == "rate_limit_exceeded":
        status_code = status.HTTP_429_TOO_MANY_REQUESTS
    return JSONResponse(
        status_code=status_code,
        content={"message": exc.message, "code": exc.code, **getattr(exc, "extra", {})},
        headers=error_headers(exc),
    )


@router.get("/options", response_model=AuthOptionsResponse)
def auth_options() -> AuthOptionsResponse:
    """Cosa è attivo per accedere/registrarsi: pubblico, serve alle schermate di accesso."""
    settings = get_api_settings()
    return AuthOptionsResponse(
        emailRegistrationEnabled=settings.auth_email_registration_enabled,
        emailVerificationRequired=settings.auth_email_verification_required,
    )


@router.post("/register", response_model=MessageResponse, status_code=status.HTTP_201_CREATED)
def register(
    body: RegisterRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
) -> MessageResponse | JSONResponse:
    try:
        return service.register(
            email=body.email,
            password=body.password,
            display_name=body.display_name,
            client_ip=get_client_ip(request),
        )
    except AuthError as exc:
        return _error_response(exc)


@router.post("/login", response_model=AuthTokensResponse)
def login(
    body: LoginRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
) -> AuthTokensResponse | JSONResponse:
    try:
        return service.login(
            email=body.email,
            password=body.password,
            client_ip=get_client_ip(request),
            user_agent=request.headers.get("User-Agent"),
        )
    except AuthError as exc:
        return _error_response(exc)


@router.post("/google", response_model=AuthTokensResponse)
def login_with_google(
    body: GoogleLoginRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
) -> AuthTokensResponse | JSONResponse:
    try:
        return service.login_with_google(
            id_token=body.id_token,
            client_ip=get_client_ip(request),
            user_agent=request.headers.get("User-Agent"),
        )
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/tester-requests", response_model=MessageResponse, status_code=status.HTTP_201_CREATED
)
def submit_tester_request(
    body: TesterRequestSubmit,
    request: Request,
    service: AuthService = Depends(get_auth_service),
) -> MessageResponse | JSONResponse:
    """Richiesta di accesso al pilota di chi non è tester (modalità test accesa)."""
    try:
        service.submit_tester_request(
            request_token=body.request_token,
            first_name=body.first_name,
            last_name=body.last_name,
            phone=body.phone,
            motivation=body.motivation,
            consent=body.consent,
            client_ip=get_client_ip(request),
        )
    except AuthError as exc:
        return _error_response(exc)
    return MessageResponse(message="Richiesta inviata: ti faremo sapere.")


@router.post("/google/handoff", response_model=GoogleHandoffStartResponse)
def start_google_handoff(
    body: GoogleLoginRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
    store: MobileHandoffStore = Depends(get_mobile_handoff_store),
) -> GoogleHandoffStartResponse | JSONResponse:
    """Called by the web handoff page (`/accedi/google-app`), never by the app directly.

    Exchanges the Google ID token for a real session right here, in the browser, over HTTPS,
    then hands back a one-time pickup code instead of the session itself — the deep link back
    to the app carries only that code (see `auth.mobile_handoff`).
    """
    try:
        tokens = service.login_with_google(
            id_token=body.id_token,
            client_ip=get_client_ip(request),
            user_agent=request.headers.get("User-Agent"),
        )
    except AuthError as exc:
        return _error_response(exc)
    code = store.put(tokens.model_dump(by_alias=True))
    return GoogleHandoffStartResponse(code=code)


@router.post("/google/handoff/claim", response_model=AuthTokensResponse)
def claim_google_handoff(
    body: GoogleHandoffClaimRequest,
    store: MobileHandoffStore = Depends(get_mobile_handoff_store),
) -> AuthTokensResponse | JSONResponse:
    """Called by the app after the deep link from `/accedi/google-app` delivers the code."""
    payload = store.claim(body.code)
    if payload is None:
        return _error_response(MobileHandoffExpiredError())
    return AuthTokensResponse.model_validate(payload)


@router.post("/refresh", response_model=AuthTokensResponse)
def refresh(
    body: RefreshRequest,
    service: AuthService = Depends(get_auth_service),
) -> AuthTokensResponse | JSONResponse:
    try:
        return service.refresh(refresh_token=body.refresh_token)
    except AuthError as exc:
        return _error_response(exc)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT, response_class=Response)
def logout(
    body: RefreshRequest,
    service: AuthService = Depends(get_auth_service),
) -> Response:
    service.logout(refresh_token=body.refresh_token)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/me", response_model=SessionUserResponse)
def me(current_user: User = Depends(get_current_user)) -> SessionUserResponse:
    return SessionUserResponse(
        id=str(current_user.id),
        displayName=current_user.display_name,
        globalRole=platform_role_to_global_role(current_user.platform_role).value,
    )


@router.post("/verify-email", response_model=MessageResponse)
def verify_email(
    body: TokenPayloadRequest,
    service: AuthService = Depends(get_auth_service),
) -> MessageResponse | JSONResponse:
    try:
        return service.verify_email(token=body.token)
    except AuthError as exc:
        return _error_response(exc)


@router.post("/resend-verification", response_model=MessageResponse)
def resend_verification(
    body: ResendVerificationRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
) -> MessageResponse | JSONResponse:
    try:
        return service.resend_verification(email=body.email, client_ip=get_client_ip(request))
    except RateLimitExceededError as exc:
        return _error_response(exc)


@router.post("/forgot-password", response_model=MessageResponse)
def forgot_password(
    body: ForgotPasswordRequest,
    request: Request,
    service: AuthService = Depends(get_auth_service),
) -> MessageResponse | JSONResponse:
    try:
        return service.forgot_password(email=body.email, client_ip=get_client_ip(request))
    except RateLimitExceededError as exc:
        return _error_response(exc)


@router.post("/reset-password", response_model=MessageResponse)
def reset_password(
    body: ResetPasswordRequest,
    service: AuthService = Depends(get_auth_service),
) -> MessageResponse | JSONResponse:
    try:
        return service.reset_password(token=body.token, new_password=body.new_password)
    except AuthError as exc:
        return _error_response(exc)
