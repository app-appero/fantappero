"""Dynamic regression for untrusted forwarding headers in auth rate limits."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_login_rate_limit_ignores_client_supplied_forwarded_for(client: TestClient) -> None:
    payload = {"email": "rate-limit-missing@example.com", "password": "WrongPassword123!"}

    for index in range(5):
        response = client.post(
            "/auth/login",
            json=payload,
            headers={"X-Forwarded-For": f"198.18.0.{index + 1}"},
        )
        assert response.status_code == 401

    blocked = client.post(
        "/auth/login",
        json=payload,
        headers={"X-Forwarded-For": "198.18.0.250"},
    )
    assert blocked.status_code == 429
    assert blocked.json()["code"] == "rate_limit_exceeded"


def test_login_429_says_how_long_to_wait(client: TestClient) -> None:
    payload = {"email": "rate-limit-retry@example.com", "password": "WrongPassword123!"}
    for _ in range(5):
        assert client.post("/auth/login", json=payload).status_code == 401

    blocked = client.post("/auth/login", json=payload)
    assert blocked.status_code == 429
    body = blocked.json()
    retry_after = int(blocked.headers["Retry-After"])
    assert 1 <= retry_after <= 3600
    assert body["retryAfterSeconds"] == retry_after
    assert body["message"].startswith("Troppi tentativi. Riprova tra ")
    assert body["message"].endswith(
        (" secondi.", " secondo.", " minuti.", " minuto.", " ora.", " ore.")
    )


def test_wait_is_written_in_plain_italian() -> None:
    from auth.exceptions import RateLimitExceededError, error_headers, format_wait_it

    assert format_wait_it(1) == "1 secondo"
    assert format_wait_it(30) == "30 secondi"
    assert format_wait_it(60) == "1 minuto"
    assert format_wait_it(61) == "2 minuti"
    assert format_wait_it(3600) == "1 ora"
    assert format_wait_it(3480) == "58 minuti"
    assert format_wait_it(7200) == "2 ore"
    assert error_headers(RateLimitExceededError(45)) == {"Retry-After": "45"}
    assert error_headers(RateLimitExceededError()) is None
