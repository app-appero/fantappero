"""Rivalidazione 10/12 (N3): token con intestazione annidata → 401/400, mai 500."""

from __future__ import annotations

import base64

import jwt
import pytest
from fastapi.testclient import TestClient


def _nested_header_token(depth: int = 10_000) -> str:
    def b64(raw: bytes) -> str:
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    header = b'{"alg":"HS256","typ":"JWT","x":' + b"[" * depth + b"]" * depth + b"}"
    return f"{b64(header)}.{b64(b'{}')}.{b64(b'sig')}"


FORM = {
    "firstName": "Mario",
    "lastName": "Rossi",
    "phone": "+39 333 1234567",
    "consent": True,
}


def _assert_rejected_normally(client: TestClient, token: str) -> None:
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 401
    tester = client.post("/auth/tester-requests", json={**FORM, "requestToken": token})
    assert tester.status_code == 400
    assert tester.json()["code"] == "tester_request_token_invalid"


def test_nested_token_header_is_401_not_500(client: TestClient) -> None:
    _assert_rejected_normally(client, _nested_header_token())


def test_recursion_error_while_decoding_is_401_not_500(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Anche se la libreria lasciasse di nuovo uscire un RecursionError."""

    def _recurse(*args: object, **kwargs: object) -> None:
        raise RecursionError("maximum recursion depth exceeded")

    monkeypatch.setattr(jwt, "decode", _recurse)
    _assert_rejected_normally(client, "a.b.c")
