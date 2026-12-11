"""La sessione DB della richiesta si chiude prima di inviare la risposta.

Da FastAPI 0.118 il codice dopo ``yield`` di una dipendenza gira, di default, dopo l'invio
della risposta. ``get_db_session`` deve quindi essere usata ovunque con
``scope="function"``: commit prima della risposta, come con FastAPI 0.116.
"""

from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from starlette.types import ASGIApp, Message, Receive, Scope, Send

import auth.dependencies as auth_dependencies
from auth.dependencies import get_db_session


def _db_session_scopes(dependant: object) -> list[str | None]:
    scopes: list[str | None] = []
    for sub in getattr(dependant, "dependencies", []):
        if sub.call is get_db_session:
            scopes.append(sub.scope)
        scopes.extend(_db_session_scopes(sub))
    return scopes


def test_every_route_uses_function_scoped_db_session() -> None:
    from app.main import app

    scopes = [
        scope
        for route in app.routes
        if hasattr(route, "dependant")
        for scope in _db_session_scopes(route.dependant)
    ]

    assert scopes, "nessuna rotta usa get_db_session: il test non controlla nulla"
    assert set(scopes) == {"function"}


class _FakeSession:
    def __init__(self, events: list[str]) -> None:
        self._events = events

    def commit(self) -> None:
        self._events.append("commit")

    def rollback(self) -> None:
        self._events.append("rollback")

    def close(self) -> None:
        self._events.append("close")


def test_db_session_commits_and_closes_before_the_response_is_sent(monkeypatch) -> None:
    events: list[str] = []
    monkeypatch.setattr(
        auth_dependencies, "_get_session_factory", lambda: lambda: _FakeSession(events)
    )

    app = FastAPI()

    @app.get("/probe")
    def probe(_session: object = Depends(get_db_session, scope="function")) -> dict[str, bool]:
        events.append("endpoint")
        return {"ok": True}

    def record_send(inner: ASGIApp) -> ASGIApp:
        async def wrapped(scope: Scope, receive: Receive, send: Send) -> None:
            async def send_and_record(message: Message) -> None:
                if message["type"] == "http.response.start":
                    events.append("response")
                await send(message)

            await inner(scope, receive, send_and_record)

        return wrapped

    response = TestClient(record_send(app)).get("/probe")

    assert response.status_code == 200
    assert events == ["endpoint", "commit", "close", "response"]
