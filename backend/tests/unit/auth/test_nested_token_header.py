"""Rivalidazione 10/12 (N3): token con intestazione JSON annidata migliaia di volte.

PyJWT 2.13 lasciava uscire un ``RecursionError`` (→ errore 500); dalla 2.14 diventa ``DecodeError``.
I punti che leggono i token intercettano comunque anche ``RecursionError``: il caso «forzato»
lo verifica qualunque sia la versione installata.
"""

from __future__ import annotations

import base64

import jwt
import pytest
from fastapi.security import HTTPAuthorizationCredentials

from auth import google_oauth
from auth.dependencies import get_current_user
from auth.exceptions import GoogleAuthError, SessionRequiredError, ValidationAuthError
from auth.tester_requests import read_request_token

_SECRET = "s" * 32


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def nested_header_token(depth: int = 10_000) -> str:
    header = b'{"alg":"HS256","typ":"JWT","x":' + b"[" * depth + b"]" * depth + b"}"
    return f"{_b64(header)}.{_b64(b'{}')}.{_b64(b'sig')}"


@pytest.fixture(params=["nested_header", "forced_recursion_error"])
def hostile_token(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> str:
    if request.param == "forced_recursion_error":

        def _recurse(*args: object, **kwargs: object) -> None:
            raise RecursionError("maximum recursion depth exceeded")

        monkeypatch.setattr(jwt, "decode", _recurse)
        return "a.b.c"
    return nested_header_token()


class _Settings:
    def resolved_jwt_secret(self) -> str:
        return _SECRET


def test_access_token_with_nested_header_is_a_normal_401(hostile_token: str) -> None:
    credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials=hostile_token)
    with pytest.raises(SessionRequiredError):
        get_current_user(
            request=None,  # type: ignore[arg-type]
            background_tasks=None,  # type: ignore[arg-type]
            credentials=credentials,
            session=None,  # type: ignore[arg-type]
            settings=_Settings(),  # type: ignore[arg-type]
            impersonation_store=None,
        )


def test_tester_request_token_with_nested_header_is_rejected(hostile_token: str) -> None:
    with pytest.raises(ValidationAuthError) as exc:
        read_request_token(secret=_SECRET, token=hostile_token)
    assert exc.value.code == "tester_request_token_invalid"


class _FakeSigningKey:
    key = _SECRET


class _FakeJwksClient:
    """Non legge il token: così arriva intatto fino a ``jwt.decode``."""

    def get_signing_key_from_jwt(self, token: str) -> _FakeSigningKey:
        del token
        return _FakeSigningKey()


class _RecursingJwksClient:
    def get_signing_key_from_jwt(self, token: str) -> _FakeSigningKey:
        del token
        raise RecursionError("maximum recursion depth exceeded")


@pytest.mark.parametrize("jwks_client", [_FakeJwksClient, _RecursingJwksClient])
def test_google_id_token_with_nested_header_is_rejected(
    monkeypatch: pytest.MonkeyPatch, hostile_token: str, jwks_client: type
) -> None:
    monkeypatch.setattr(google_oauth, "_get_jwks_client", jwks_client)
    with pytest.raises(GoogleAuthError):
        google_oauth.verify_id_token(hostile_token, allowed_audiences=["test-client-id"])
