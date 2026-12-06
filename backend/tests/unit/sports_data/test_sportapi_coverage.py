"""Misura di copertura SportAPI7 (sola lettura): client finto, nessuna rete né db."""

from __future__ import annotations

import json
from uuid import uuid4

import httpx

from sports_data.predicted.sportapi_client import SportApiClient
from sports_data.predicted.sportapi_coverage import run
from sports_data.predicted.sportapi_match import SquadEntry

_STANDINGS = {
    "standings": [
        {
            "rows": [
                {"team": {"id": 1, "name": "AC Milan"}},
                {"team": {"id": 2, "name": "Squadra Sconosciuta"}},
                {"team": {"id": 3, "name": "Inter"}},
            ]
        }
    ]
}
_MILAN = {
    "players": [
        {"player": {"id": 10, "name": "Rafael Leao", "shortName": "R. Leao"}},
        {"player": {"id": 11, "name": "Tizio Caio"}},
    ]
}


def _entry(first: str, last: str) -> SquadEntry:
    return SquadEntry(uuid4(), f"{first} {last}", first, last, None, None)


def _client(handler) -> SportApiClient:
    return SportApiClient(
        "key-di-prova-1234567890",
        base_url="https://sportapi7.test",
        transport=httpx.MockTransport(handler),
        sleep=lambda _s: None,
    )


def _rosters():
    return {135: {"Milan": [_entry("Rafael", "Leao")], "Inter": [_entry("Lautaro", "Martinez")]}}


def test_misura_abbinati_non_abbinati_e_chiamate(tmp_path) -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        if "standings" in request.url.path:
            return httpx.Response(200, json=_STANDINGS)
        if request.url.path.endswith("/team/1/players"):
            return httpx.Response(200, json=_MILAN)
        return httpx.Response(404, json={})

    out: list[str] = []
    with _client(handler) as client:
        run(client, _rosters(), cache_dir=tmp_path, pause=0, sleep=lambda _s: None, emit=out.append)
    report = json.loads(out[0])
    assert report["campionato"] == "Serie A"
    assert (report["abbinati"], report["non_abbinati"]) == (1, 1)
    assert report["non_abbinati_elenco"][0]["nome"] == "Tizio Caio"
    assert report["non_abbinati_elenco"][0]["squadra"] == "AC Milan"
    assert report["squadre_senza_club_nostro"] == ["Squadra Sconosciuta"]
    assert report["squadre_404"] == ["Inter"]
    assert report["chiamate"] == 3
    assert "key-di-prova" not in "".join(out)

    # Seconda esecuzione: tutto dalla cache tranne il 404 (mai salvato in cache).
    seen.clear()
    out.clear()
    with _client(handler) as client:
        run(client, _rosters(), cache_dir=tmp_path, pause=0, sleep=lambda _s: None, emit=out.append)
    assert seen == ["/api/v1/team/3/players"]


def test_quota_mensile_ferma_subito_senza_ritentare() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(429, text="You have exceeded the MONTHLY quota for requests")

    out: list[str] = []
    with _client(handler) as client:
        reports = run(
            client, _rosters(), cache_dir=None, pause=0, sleep=lambda _s: None, emit=out.append
        )
    assert calls == 1
    assert reports[0].stopped is not None
    assert json.loads(out[0])["fermato"] is not None
    assert len(reports) == 1


def test_404_mai_ritentato_e_nessuna_scrittura_db() -> None:
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        if "standings" in request.url.path:
            return httpx.Response(200, json=_STANDINGS)
        return httpx.Response(404, json={})

    with _client(handler) as client:
        run(
            client, _rosters(), cache_dir=None, pause=0, sleep=lambda _s: None, emit=lambda _l: None
        )
    assert calls == 3  # classifica + Milan + Inter, un solo tentativo ciascuno
