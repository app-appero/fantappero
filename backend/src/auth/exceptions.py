"""Auth domain exceptions."""

from __future__ import annotations


class AuthError(Exception):
    """Base auth error with user-facing Italian message."""

    def __init__(
        self, message: str, *, code: str = "auth_error", extra: dict[str, object] | None = None
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        # Campi in più per il client (es. il gettone per inviare la richiesta tester).
        self.extra = extra or {}


class InvalidCredentialsError(AuthError):
    def __init__(self, message: str = "Email o password non validi.") -> None:
        super().__init__(message, code="invalid_credentials")


class SessionRequiredError(InvalidCredentialsError):
    """Richiesta autenticata senza token valido (stesso codice, messaggio chiaro)."""

    def __init__(self) -> None:
        super().__init__("Accesso richiesto: sessione mancante o scaduta.")


class EmailNotVerifiedError(AuthError):
    def __init__(self) -> None:
        super().__init__(
            "Verifica la tua email prima di accedere.",
            code="email_not_verified",
        )


class EmailAlreadyRegisteredError(AuthError):
    def __init__(self) -> None:
        super().__init__(
            "Se l'indirizzo email è valido, riceverai un messaggio con le istruzioni.",
            code="email_already_registered",
        )


class InvalidTokenError(AuthError):
    def __init__(self) -> None:
        super().__init__(
            "Il link non è valido o è scaduto. Richiedi un nuovo messaggio.",
            code="invalid_token",
        )


class GoogleAuthError(AuthError):
    def __init__(self) -> None:
        super().__init__(
            "Accesso con Google non riuscito. Riprova.",
            code="google_auth_failed",
        )


class MobileHandoffExpiredError(AuthError):
    def __init__(self) -> None:
        super().__init__(
            "Il collegamento con l'app è scaduto. Torna all'app e riprova.",
            code="mobile_handoff_expired",
        )


class TesterOnlyError(AuthError):
    """Modalità test attiva: l'account non è tra i tester autorizzati."""

    def __init__(self, extra: dict[str, object] | None = None) -> None:
        super().__init__(
            "Non autorizzato: l'accesso è riservato ai tester del pilota.",
            code="tester_only",
            extra=extra,
        )


class AccountBlockedError(AuthError):
    """L'indirizzo è in lista nera: nessun accesso e nessuna nuova registrazione."""

    def __init__(self) -> None:
        super().__init__(
            "Accesso non consentito: questo account è stato bloccato.",
            code="account_blocked",
        )


def format_wait_it(seconds: int) -> str:
    """Attesa in italiano semplice: «30 secondi», «1 minuto», «2 minuti», «1 ora»."""
    seconds = max(1, int(seconds))
    if seconds < 60:
        return "1 secondo" if seconds == 1 else f"{seconds} secondi"
    minutes = -(-seconds // 60)
    if minutes < 60:
        return "1 minuto" if minutes == 1 else f"{minutes} minuti"
    hours = -(-minutes // 60)
    return "1 ora" if hours == 1 else f"{hours} ore"


class RateLimitExceededError(AuthError):
    def __init__(self, retry_after_seconds: int | None = None) -> None:
        if retry_after_seconds is None or retry_after_seconds < 1:
            super().__init__(
                "Troppi tentativi. Riprova tra qualche minuto.",
                code="rate_limit_exceeded",
            )
            self.retry_after_seconds: int | None = None
            return
        wait = int(retry_after_seconds)
        super().__init__(
            f"Troppi tentativi. Riprova tra {format_wait_it(wait)}.",
            code="rate_limit_exceeded",
            extra={"retryAfterSeconds": wait},
        )
        self.retry_after_seconds = wait


def error_headers(exc: AuthError) -> dict[str, str] | None:
    """Intestazioni della risposta d'errore: ``Retry-After`` (secondi) per i limiti di frequenza."""
    wait = getattr(exc, "retry_after_seconds", None)
    return {"Retry-After": str(wait)} if wait else None


class ValidationAuthError(AuthError):
    pass
