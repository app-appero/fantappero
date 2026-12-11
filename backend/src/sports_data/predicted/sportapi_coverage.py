"""Misura (SOLA LETTURA) quanti giocatori SportAPI7 si abbinano alle nostre rose vere.

Non scrive nel db, nemmeno i legami giocatore. Le risposte si salvano su file, così una
seconda esecuzione non rifà le chiamate. Un solo thread, pausa tra le chiamate, stop
immediato alla quota mensile esaurita (o a 401/403/429).

Uso (worker dev, con ``SPORTAPI7_API_KEY``)::

    python -m sports_data.predicted.sportapi_coverage
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import Any

from sports_data.predicted.names import normalize_person
from sports_data.predicted.sportapi_client import SportApiClient, SportApiError
from sports_data.predicted.sportapi_match import (
    SquadEntry,
    find_our_club,
    match_player,
    unmatched_reason,
)
from sports_data.predicted.sportapi_parse import _player_fields

#: Campionato (id fornitore nostro) → (nome, torneo Sofascore, id stagione 26/27).
LEAGUES: dict[int, tuple[str, int, int]] = {
    135: ("Serie A", 23, 95836),
    39: ("Premier League", 17, 96668),
    140: ("La Liga", 8, 97268),
    78: ("Bundesliga", 35, 97464),
    61: ("Ligue 1", 34, 96127),
}
# Script a mano, in sola lettura, nel container del worker: la cache contiene solo risposte
# pubbliche del fornitore (mai la chiave) e si cambia con --cache-dir o si spegne con --no-cache.
DEFAULT_CACHE_DIR = "/tmp/sportapi_coverage_cache"  # noqa: S108  # nosec B108
DEFAULT_PAUSE_SECONDS = 1.0
MAX_UNMATCHED_LISTED = 300


class QuotaStop(Exception):
    """Quota esaurita o accesso rifiutato: si ferma tutto."""


class Fetcher:
    """Chiamate con cache su file. ``calls`` conta solo quelle vere verso il fornitore."""

    def __init__(
        self,
        client: SportApiClient,
        cache_dir: Path | None,
        pause: float,
        sleep: Callable[[float], None],
    ) -> None:
        self.client = client
        self._dir = cache_dir
        self._pause = pause
        self._sleep = sleep
        self.calls = 0
        self.cached = 0

    def get(self, key: str, call: Callable[[], Any]) -> Any:
        path = None
        if self._dir is not None:
            digest = hashlib.sha256(key.encode()).hexdigest()[:16]
            path = self._dir / f"{digest}.json"
            if path.exists():
                try:
                    payload = json.loads(path.read_text(encoding="utf-8"))["payload"]
                except (OSError, ValueError, KeyError):
                    payload = None
                else:
                    self.cached += 1
                    return payload
        if self.calls:
            self._sleep(self._pause)
        self.calls += 1
        try:
            payload = call()
        except SportApiError as exc:
            if exc.status in {401, 403, 429}:
                raise QuotaStop(f"{key}: stato {exc.status}") from exc
            raise
        if path is not None and payload is not None:
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"key": key, "payload": payload}), encoding="utf-8")
            except OSError:
                pass
        return payload


@dataclass
class LeagueReport:
    league: str
    teams: int = 0
    teams_without_our_club: list[str] = field(default_factory=list)
    teams_missing: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    matched: int = 0
    unmatched: list[dict[str, Any]] = field(default_factory=list)
    our_players_not_covered: int = 0
    calls: int = 0
    stopped: str | None = None

    def as_json(self) -> dict[str, Any]:
        total = self.matched + len(self.unmatched)
        return {
            "campionato": self.league,
            "squadre": self.teams,
            "squadre_senza_club_nostro": self.teams_without_our_club,
            "squadre_404": self.teams_missing,
            "errori": self.errors,
            "abbinati": self.matched,
            "non_abbinati": len(self.unmatched),
            "tasso": round(self.matched / total, 4) if total else None,
            "rosa_nostra_non_coperta": self.our_players_not_covered,
            "chiamate": self.calls,
            "fermato": self.stopped,
            "non_abbinati_elenco": self.unmatched[:MAX_UNMATCHED_LISTED],
        }


def parse_teams(payload: Any) -> list[tuple[int, str]]:
    out: list[tuple[int, str]] = []
    seen: set[int] = set()
    tables = payload.get("standings") if isinstance(payload, dict) else None
    for table in tables or []:
        for row in (table.get("rows") if isinstance(table, dict) else None) or []:
            team = row.get("team") if isinstance(row, dict) else None
            if not isinstance(team, dict):
                continue
            team_id, name = team.get("id"), team.get("name")
            if isinstance(team_id, int) and isinstance(name, str) and team_id not in seen:
                seen.add(team_id)
                out.append((team_id, name))
    return out


def _similar(name: str, squad: Sequence[SquadEntry]) -> list[str]:
    tokens = {t for t in normalize_person(name).split() if len(t) >= 3}
    found = [
        e.canonical_name for e in squad if tokens & set(normalize_person(e.canonical_name).split())
    ]
    return found[:3]


def measure_league(
    fetcher: Fetcher,
    provider_id: int,
    rosters: Mapping[str, Sequence[SquadEntry]],
) -> LeagueReport:
    """``rosters``: nome club nostro → rosa nostra. Solo calcolo, nessuna scrittura."""
    name, tournament, season = LEAGUES[provider_id]
    report = LeagueReport(league=name)
    start = fetcher.calls
    try:
        payload = fetcher.get(
            f"standings:{tournament}:{season}",
            lambda: fetcher.client.standings(tournament, season),
        )
        teams = parse_teams(payload)
        report.teams = len(teams)
        for team_id, team_name in teams:
            club = find_our_club(list(rosters), team_name)
            if club is None:
                report.teams_without_our_club.append(team_name)
                continue
            squad = rosters[club]
            try:
                data = fetcher.get(f"team:{team_id}", partial(fetcher.client.team_players, team_id))
            except SportApiError as exc:
                report.errors.append(f"{team_name}: stato {exc.status}")
                continue
            if data is None:
                report.teams_missing.append(team_name)
                continue
            covered: set[Any] = set()
            for raw in (data.get("players") if isinstance(data, dict) else None) or []:
                fields = _player_fields(raw) if isinstance(raw, dict) else None
                if fields is None:
                    continue
                _sofa_id, player_name, short, shirt, birth = fields
                found = match_player(
                    name=player_name,
                    short_name=short,
                    shirt_number=shirt,
                    birth_date=birth,
                    squad=squad,
                    club_name=team_name,
                )
                if found is not None:
                    report.matched += 1
                    covered.add(found.athlete_id)
                    continue
                report.unmatched.append(
                    {
                        "nome": player_name,
                        "squadra": team_name,
                        "motivo": unmatched_reason(
                            name=player_name, birth_date=birth, squad=squad, shirt_number=shirt
                        ),
                        "simili_in_rosa": _similar(player_name, squad),
                    }
                )
            report.our_players_not_covered += sum(1 for e in squad if e.athlete_id not in covered)
    except QuotaStop as exc:
        report.stopped = str(exc)
    report.calls = fetcher.calls - start
    return report


def run(
    client: SportApiClient,
    rosters_by_league: Mapping[int, Mapping[str, Sequence[SquadEntry]]],
    *,
    cache_dir: Path | None,
    pause: float = DEFAULT_PAUSE_SECONDS,
    sleep: Callable[[float], None] = time.sleep,
    emit: Callable[[str], None] = print,
) -> list[LeagueReport]:
    fetcher = Fetcher(client, cache_dir, pause, sleep)
    reports: list[LeagueReport] = []
    for provider_id, (league_name, _t, _s) in LEAGUES.items():
        rosters = rosters_by_league.get(provider_id)
        if not rosters:
            emit(json.dumps({"campionato": league_name, "saltato": "nessuna rosa nostra"}))
            continue
        report = measure_league(fetcher, provider_id, rosters)
        reports.append(report)
        emit(json.dumps(report.as_json(), ensure_ascii=False, separators=(",", ":")))
        if report.stopped:
            break
    totale = {
        "abbinati": sum(r.matched for r in reports),
        "non_abbinati": sum(len(r.unmatched) for r in reports),
        "chiamate": fetcher.calls,
        "da_cache": fetcher.cached,
    }
    emit(json.dumps({"totale": totale}, separators=(",", ":")))
    return reports


def load_rosters(session: Any, our_year: int = 2026) -> dict[int, dict[str, list[SquadEntry]]]:
    """Rose nostre attive per campionato (solo letture), costruite come in ``sportapi_sync``."""
    from sqlalchemy import select

    from leagues.models.competition import Competition
    from sports_data.catalog.models import Club, CompetitionSeasonClub, SportSeason
    from sports_data.predicted.sportapi_sync import _squad_entries

    out: dict[int, dict[str, list[SquadEntry]]] = {}
    for provider_id in LEAGUES:
        season = session.scalar(
            select(SportSeason)
            .join(Competition, Competition.id == SportSeason.competition_id)
            .where(Competition.provider_id == provider_id, SportSeason.year == our_year)
        )
        if season is None:
            continue
        clubs = session.scalars(
            select(Club)
            .join(CompetitionSeasonClub, CompetitionSeasonClub.club_id == Club.id)
            .where(CompetitionSeasonClub.sport_season_id == season.id)
        ).all()
        out[provider_id] = {c.name: _squad_entries(session, c.id, season.id) for c in clubs}
    return out


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Tasso di abbinamento giocatori SportAPI7 (sola lettura)."
    )
    parser.add_argument("--cache-dir", default=DEFAULT_CACHE_DIR)
    parser.add_argument("--no-cache", action="store_true")
    parser.add_argument("--pause", type=float, default=DEFAULT_PAUSE_SECONDS)
    parser.add_argument("--year", type=int, default=2026, help="Anno nostro (2026 = 26/27).")
    args = parser.parse_args(argv)

    import database.models  # noqa: F401
    from config.settings.loader import get_api_settings
    from database.session import create_engine_from_url, create_session_factory

    settings = get_api_settings()
    if settings.sportapi7_api_key is None:
        print("SPORTAPI7_API_KEY mancante.", file=sys.stderr)
        return 2
    if not settings.database_url:
        print("DATABASE_URL mancante.", file=sys.stderr)
        return 2
    engine = create_engine_from_url(settings.database_url)
    try:
        with create_session_factory(engine)() as session:
            rosters = load_rosters(session, args.year)
            session.rollback()
        with SportApiClient(
            settings.sportapi7_api_key.get_secret_value(),
            base_url=settings.sportapi7_base_url,
            timeout_seconds=settings.sportapi7_timeout_seconds,
            max_retries=settings.sportapi7_max_retries,
        ) as client:
            reports = run(
                client,
                rosters,
                cache_dir=None if args.no_cache else Path(args.cache_dir),
                pause=args.pause,
            )
        return 1 if any(r.stopped for r in reports) else 0
    finally:
        engine.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
