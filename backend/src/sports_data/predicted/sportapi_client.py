"""Client HTTP di SportAPI7 (RapidAPI, dati e ID Sofascore).

La chiave resta nell'header ``X-RapidAPI-Key`` e non entra in log, eccezioni o URL
(``redact_secrets``). In cloud/dev il proxy sostituisce la chiave: basta un segnaposto.
Ogni risposta ricevuta conta come richiesta (consuma quota anche se è un 404 o un 429).
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

import httpx

from config.settings.redaction import redact_secrets

SPORTAPI7_HOST = "sportapi7.p.rapidapi.com"
_API_PREFIX = "/api/v1"


class SportApiError(Exception):
    def __init__(self, status: int | None, message: str) -> None:
        super().__init__(redact_secrets(message))
        self.status = status


class SportApiClient:
    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = f"https://{SPORTAPI7_HOST}",
        timeout_seconds: float = 8.0,
        max_retries: int = 1,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self._max_retries = max_retries
        self._sleep = sleep
        self.requests_made = 0
        self._http = httpx.Client(
            base_url=base_url.rstrip("/"),
            timeout=timeout_seconds,
            transport=transport,
            headers={
                "X-RapidAPI-Key": api_key,
                "X-RapidAPI-Host": SPORTAPI7_HOST,
                "accept": "application/json",
            },
        )

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> SportApiClient:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def tournament_events(
        self, tournament_id: int, season_id: int, *, page: int = 0, direction: str = "next"
    ) -> Any:
        """Partite di un campionato/stagione (``next`` = future, ``last`` = giocate)."""
        if direction not in {"next", "last"}:
            raise SportApiError(None, "Direzione non valida.")
        return self._request(
            f"/unique-tournament/{tournament_id}/season/{season_id}/events/{direction}/{page}"
        )

    def tournament_seasons(self, tournament_id: int) -> Any:
        return self._request(f"/unique-tournament/{tournament_id}/seasons")

    def lineups(self, event_id: int) -> Any | None:
        """Formazioni di una partita. ``None`` se non ancora disponibili (404)."""
        return self._request(f"/event/{event_id}/lineups", allow_404=True)

    def standings(self, tournament_id: int, season_id: int) -> Any:
        """Classifica totale: serve solo a ricavare le squadre (id e nome) di un campionato."""
        return self._request(
            f"/unique-tournament/{tournament_id}/season/{season_id}/standings/total"
        )

    def incidents(self, event_id: int) -> Any | None:
        """Gol, cartellini, sostituzioni e decisioni VAR della partita (404 = non disponibile)."""
        return self._request(f"/event/{event_id}/incidents", allow_404=True)

    def team_players(self, team_id: int) -> Any | None:
        """Rosa di una squadra. ``None`` se non trovata (404, mai ritentato)."""
        return self._request(f"/team/{team_id}/players", allow_404=True)

    def _request(self, path: str, *, allow_404: bool = False) -> Any:
        url = f"{_API_PREFIX}{path}"
        attempt = 0
        while True:
            try:
                response = self._http.get(url)
            except httpx.TimeoutException as exc:
                if attempt >= self._max_retries:
                    raise SportApiError(None, "Timeout verso SportAPI7.") from exc
                self._sleep(self._backoff(attempt))
                attempt += 1
                continue
            except httpx.HTTPError as exc:
                if attempt >= self._max_retries:
                    raise SportApiError(None, "Errore di rete verso SportAPI7.") from exc
                self._sleep(self._backoff(attempt))
                attempt += 1
                continue
            self.requests_made += 1
            status = response.status_code
            if status == 200:
                try:
                    return response.json()
                except ValueError as exc:
                    raise SportApiError(status, "Risposta non in JSON.") from exc
            if status == 404 and allow_404:
                return None
            if status in {401, 403}:
                raise SportApiError(status, f"SportAPI7: accesso rifiutato ({status}).")
            if status == 404:
                raise SportApiError(status, "SportAPI7: risorsa non trovata.")
            if status == 429 and "monthly" in response.text.lower():
                # Quota mensile finita: riprovare è inutile e brucia altre richieste.
                raise SportApiError(status, "SportAPI7: quota mensile esaurita (429).")
            if status == 429 or status >= 500:
                # Un 429 vuol dire quota finita o troppe richieste: un solo nuovo tentativo.
                if attempt >= self._max_retries:
                    raise SportApiError(status, f"SportAPI7 non disponibile ({status}).")
                delay = self._retry_after(response) if status == 429 else self._backoff(attempt)
                self._sleep(delay)
                attempt += 1
                continue
            raise SportApiError(status, f"SportAPI7: risposta {status}.")

    @staticmethod
    def _backoff(attempt: int) -> float:
        return min(4.0, 0.5 * (2**attempt))

    @staticmethod
    def _retry_after(response: httpx.Response) -> float:
        raw = response.headers.get("retry-after")
        if raw and raw.isdigit():
            return min(15.0, float(raw))
        return 1.0


def build_sportapi_client(settings: Any) -> SportApiClient | None:
    """Client dalle impostazioni; senza chiave la fonte è spenta (``None``, nessuna chiamata)."""
    key = settings.resolved_sportapi7_key()
    if key is None:
        return None
    return SportApiClient(
        key,
        base_url=settings.sportapi7_base_url,
        timeout_seconds=settings.sportapi7_timeout_seconds,
        max_retries=settings.sportapi7_max_retries,
    )
