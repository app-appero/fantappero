"""SportAPI7 con il db vero: collegamenti, snapshot, controlli a scadenza, priorità tra fonti.

Rete finta (``httpx.MockTransport``) con le risposte reali ridotte di ``tests/fixtures/sportapi7``.
La rosa di prova è ricavata dai giocatori della risposta, scritti come li scrive il fornitore
principale (metà «F. Cognome» con nome e cognome, metà nome intero con data di nascita).
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from itertools import count
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from leagues.models.competition import Competition
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import Fixture
from sports_data.predicted import sync as sync_module
from sports_data.predicted.models import (
    PredictedLineupPlayer,
    PredictedLineupSnapshot,
    SportapiFixtureLink,
    SportapiPlayerLink,
)
from sports_data.predicted.sportapi_client import SportApiClient
from sports_data.predicted.sportapi_match import DEFAULT_TOURNAMENT_MAP
from sports_data.predicted.sportapi_sync import sync_sportapi_lineups
from sports_data.predicted.sync import PredictedSyncSummary, sync_predicted_lineups
from sports_data.roster.models import Athlete, SquadMembership

_FIX = Path(__file__).resolve().parents[2] / "fixtures" / "sportapi7"
_ids = count(980_000)

# id evento → (casa, trasferta) con i nomi del nostro fornitore
_GAMES = {
    16285107: ("Fiorentina", "Cagliari"),
    16285113: ("Juventus", "Udinese"),
    16285116: ("Lazio", "Atalanta"),
    16285120: ("Inter", "Torino"),
}


def _load(name: str) -> Any:
    return json.loads((_FIX / name).read_text(encoding="utf-8"))


class FakeSportApi:
    """Server finto: eventi per giorno e formazioni per evento. Conta le richieste."""

    def __init__(self) -> None:
        self.events = _load("events_next_serie_a.json")["events"]
        # Stessa coppia di squadre in un altro torneo: deve essere ignorata.
        decoy = json.loads(json.dumps(self.events[0]))
        decoy["id"] = 999
        decoy["tournament"]["uniqueTournament"]["id"] = 17
        self.events.append(decoy)
        self.lineups: dict[int, Any] = {
            event_id: _load(f"lineups_{event_id}.json") for event_id in _GAMES
        }
        self.lineup_status: dict[int, int] = {}
        self.calls: list[str] = []
        self.global_status: int | None = None

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request.url.path)
        if self.global_status is not None:
            return httpx.Response(self.global_status, json={"message": "x"})
        path = request.url.path
        if path.endswith("/unique-tournament/23/seasons"):
            return httpx.Response(200, json=_load("seasons_serie_a.json"))
        if path.endswith("/unique-tournament/23/season/95836/events/next/0"):
            return httpx.Response(200, json={"events": self.events, "hasNextPage": True})
        if path.endswith("/lineups"):
            event_id = int(path.split("/")[-2])
            status = self.lineup_status.get(event_id)
            if status is not None:
                return httpx.Response(status, json={"error": "Not found"})
            return httpx.Response(200, json=self.lineups[event_id])
        return httpx.Response(500)

    def client(self) -> SportApiClient:
        return SportApiClient(
            "segnaposto",
            base_url="https://sportapi7.test",
            transport=httpx.MockTransport(self.handler),
            sleep=lambda _s: None,
            max_retries=0,
        )

    def lineup_calls(self) -> int:
        return sum(1 for c in self.calls if c.endswith("/lineups"))


@pytest.fixture
def fake() -> FakeSportApi:
    return FakeSportApi()


@pytest.fixture
def world(session: Session, fake: FakeSportApi) -> dict[str, Any]:
    serie_a = session.scalar(select(Competition).where(Competition.provider_id == 135))
    assert serie_a is not None
    season = session.scalar(
        select(SportSeason).where(
            SportSeason.competition_id == serie_a.id, SportSeason.year == 2026
        )
    )
    if season is None:
        season = SportSeason(competition_id=serie_a.id, year=2026, is_current=True)
        session.add(season)
        session.flush()
    events = {e["id"]: e for e in fake.events}
    clubs: dict[str, Club] = {}
    fixtures: dict[int, Fixture] = {}
    for event_id, (home, away) in _GAMES.items():
        for name in (home, away):
            if name not in clubs:
                clubs[name] = Club(provider_id=next(_ids), name=name)
                session.add(clubs[name])
        session.flush()
        kickoff = datetime.fromtimestamp(events[event_id]["startTimestamp"], UTC)
        fixture = Fixture(
            provider_id=next(_ids),
            sport_season_id=season.id,
            home_club_id=clubs[home].id,
            away_club_id=clubs[away].id,
            kickoff_at=kickoff,
            status_short="NS",
        )
        session.add(fixture)
        fixtures[event_id] = fixture
    session.flush()
    people = 0
    for event_id, (home, away) in _GAMES.items():
        data = fake.lineups[event_id]
        for side, name in (("home", home), ("away", away)):
            rows = [x["player"] for x in data[side]["players"]]
            rows += [x["player"] for x in data[side]["missingPlayers"]]
            for index, person in enumerate(rows):
                last = person["name"].split()[-1]
                even = index % 2 == 0
                athlete = Athlete(
                    provider_id=next(_ids),
                    canonical_name=f"{person['name'][0]}. {last}" if even else person["name"],
                    first_name=person["name"].split()[0]
                    if even and " " in person["name"]
                    else None,
                    last_name=last if even and " " in person["name"] else None,
                    birth_date=None
                    if even
                    else datetime.fromtimestamp(person["dateOfBirthTimestamp"], UTC).date(),
                )
                session.add(athlete)
                session.flush()
                session.add(
                    SquadMembership(
                        athlete_id=athlete.id,
                        club_id=clubs[name].id,
                        sport_season_id=season.id,
                        is_active=True,
                        shirt_number=int(person["jerseyNumber"])
                        if str(person.get("jerseyNumber", "")).isdigit()
                        else None,
                    )
                )
                people += 1
    session.flush()
    return {"fixtures": fixtures, "season": season, "clubs": clubs, "people": people}


def _sync(session, fake, fixtures, now, *, max_calls=30, force=False):
    summary = PredictedSyncSummary()
    client = fake.client()
    covered = sync_sportapi_lineups(
        session,
        client,
        fixtures,
        summary,
        now=now,
        tournament_map=DEFAULT_TOURNAMENT_MAP,
        max_calls=max_calls,
        force=force,
    )
    return summary, covered, client


def _snapshots(session: Session, fixture: Fixture) -> list[PredictedLineupSnapshot]:
    return list(
        session.scalars(
            select(PredictedLineupSnapshot)
            .where(PredictedLineupSnapshot.fixture_id == fixture.id)
            .order_by(PredictedLineupSnapshot.fetched_at)
        ).all()
    )


def _players(session: Session, snapshot: PredictedLineupSnapshot) -> list[PredictedLineupPlayer]:
    return list(
        session.scalars(
            select(PredictedLineupPlayer).where(PredictedLineupPlayer.snapshot_id == snapshot.id)
        ).all()
    )


def test_predicted_lineup_links_fixture_and_players_and_is_not_repeated(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285107]
    now = fixture.kickoff_at - timedelta(minutes=100)  # dopo il punto a 3 ore

    summary, covered, client = _sync(session, fake, [fixture], now)

    assert covered == {fixture.id}
    assert client.requests_made == 3  # stagione + partite del campionato + formazioni
    link = session.scalar(
        select(SportapiFixtureLink).where(SportapiFixtureLink.fixture_id == fixture.id)
    )
    assert link is not None and link.sportapi_event_id == 16285107
    assert link.matched_by == "names+time" and link.tournament_id == 23
    assert link.checks_count == 1 and link.last_status == "ok" and link.confirmed_at is None
    [snapshot] = _snapshots(session, fixture)
    assert (snapshot.source, snapshot.lineup_type) == ("sportapi7", "predicted")
    assert (snapshot.home_formation, snapshot.away_formation) == ("4-3-3", "4-3-3")
    assert snapshot.reliability == "validated"
    assert snapshot.warning_codes == ["sportapi_reason:1", "sportapi_reason:4"]
    rows = _players(session, snapshot)
    starters = [r for r in rows if r.is_starter]
    absent = [r for r in rows if r.is_unavailable]
    assert len(starters) == 22 and all(r.athlete_id for r in starters)
    assert len(absent) == 6 and all(r.athlete_id for r in absent)
    assert not any(r.is_unavailable and r.is_starter for r in rows)
    assert session.scalar(select(SportapiPlayerLink.id).limit(1)) is not None
    assert summary.diag["sportapi_requests"] == 3 and summary.diag["sportapi_snapshots"] == 1

    # Stesso giro subito dopo: niente richieste (punto già controllato).
    summary2, _, client2 = _sync(session, fake, [fixture], now + timedelta(minutes=5))
    assert client2.requests_made == 0 and summary2.snapshots_saved == 0

    # Al punto T-90 il legame c'è già: una sola richiesta, quella delle formazioni.
    _, _, client3 = _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(minutes=85))
    assert client3.requests_made == 1
    assert len(_snapshots(session, fixture)) == 2


def test_absences_get_provider_types_and_doubtful_does_not_block(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285113]
    now = fixture.kickoff_at - timedelta(minutes=100)
    _sync(session, fake, [fixture], now)
    [snapshot] = _snapshots(session, fixture)
    by_name = {r.display_name: r for r in _players(session, snapshot) if r.is_unavailable}
    red = by_name["Randal Kolo Muani"]
    assert (red.unavailability_type, red.unavailability_label) == ("suspension", "Squalificato")
    assert red.blocks_selection is True
    doubtful = by_name["Jeff Ekhator"]
    assert doubtful.unavailability_type == "doubtful" and doubtful.blocks_selection is False
    assert by_name["Juan Cabal"].unavailability_type == "injury"
    assert "sportapi_reason:13" in snapshot.warning_codes


def test_confirmed_lineup_has_bench_and_stops_further_checks(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285116]
    _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(minutes=100))
    assert (
        session.scalar(
            select(SportapiFixtureLink.confirmed_at).where(
                SportapiFixtureLink.fixture_id == fixture.id
            )
        )
        is not None
    )
    snapshot = _snapshots(session, fixture)[-1]
    assert snapshot.lineup_type == "confirmed" and snapshot.reliability == "validated"
    rows = _players(session, snapshot)
    assert sum(r.is_starter for r in rows) == 22
    bench = [r for r in rows if not r.is_starter and not r.is_unavailable]
    assert len(bench) == 14 + 12 - 0

    before = len(fake.calls)
    for minutes in (60, 45, 31):
        _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(minutes=minutes))
    assert len(fake.calls) == before  # dopo la conferma nessuna chiamata


def test_only_absences_far_from_kickoff_are_kept_but_not_used_as_a_lineup(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285120]
    summary, covered, _ = _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(hours=47))
    assert covered == set()  # le altre fonti restano da chiedere
    [snapshot] = _snapshots(session, fixture)
    assert snapshot.reliability == "rejected"
    assert "sportapi_absences_only" in snapshot.warning_codes
    rows = _players(session, snapshot)
    assert len(rows) == 4 and all(r.is_unavailable and not r.is_starter for r in rows)
    assert (snapshot.home_formation, snapshot.away_formation) == (None, None)
    assert summary.snapshots_saved == 0 and summary.diag["sportapi_absences_only"] == 1


def test_404_before_the_lineup_is_quiet(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285107]
    fake.lineup_status[16285107] = 404
    summary, covered, _ = _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(hours=40))
    assert covered == set() and _snapshots(session, fixture) == []
    assert summary.warnings == 0 and summary.diag["sportapi_404"] == 1
    link = session.scalar(
        select(SportapiFixtureLink).where(SportapiFixtureLink.fixture_id == fixture.id)
    )
    assert link is not None and link.last_status == "not_available"


def test_started_or_far_fixtures_make_no_calls(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285107]
    for moment in (
        fixture.kickoff_at + timedelta(minutes=1),
        fixture.kickoff_at - timedelta(days=5),
    ):
        _, covered, client = _sync(session, fake, [fixture], moment, force=True)
        assert client.requests_made == 0 and covered == set()
    fixture.status_short = "1H"
    _, _, client = _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(minutes=40))
    assert client.requests_made == 0
    assert fake.calls == []


def test_call_limit_per_round(session: Session, fake: FakeSportApi, world: dict[str, Any]) -> None:
    fixtures = [world["fixtures"][16285107], world["fixtures"][16285113]]
    now = min(f.kickoff_at for f in fixtures) - timedelta(minutes=100)
    summary, _, client = _sync(session, fake, fixtures, now, max_calls=2)
    assert client.requests_made <= 2
    assert summary.diag.get("sportapi_budget_exhausted", 0) >= 1


def test_unmatched_fixture_waits_before_asking_again(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285107]
    fake.events = [e for e in fake.events if e["id"] != 16285107]
    now = fixture.kickoff_at - timedelta(minutes=100)
    summary, _, client = _sync(session, fake, [fixture], now, force=True)
    assert summary.diag["sportapi_link_not_found"] == 1 and client.requests_made == 2
    # Poco dopo: nessuna nuova chiamata (attesa di 3 ore prima di ritentare).
    summary2, _, client2 = _sync(session, fake, [fixture], now + timedelta(minutes=10), force=True)
    assert client2.requests_made == 0 and summary2.diag["sportapi_link_retry_wait"] == 1


def test_quota_error_stops_the_round_without_raising(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285107]
    fake.global_status = 429
    summary, covered, client = _sync(
        session, fake, [fixture], fixture.kickoff_at - timedelta(hours=1)
    )
    assert covered == set() and client.requests_made == 1
    assert summary.diag["sportapi_error_status_429"] == 1 and summary.message


def test_manual_player_link_is_kept_and_wins(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixture = world["fixtures"][16285107]
    # Un legame «manual» per un giocatore con un nome che da solo non si abbinerebbe.
    data = fake.lineups[16285107]
    target = data["home"]["players"][0]["player"]
    athlete = Athlete(provider_id=next(_ids), canonical_name="Nome Strano")
    session.add(athlete)
    session.flush()
    session.add(
        SportapiPlayerLink(
            athlete_id=athlete.id, sportapi_player_id=target["id"], source="manual", confidence=1.0
        )
    )
    session.flush()
    _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(minutes=100))
    [snapshot] = _snapshots(session, fixture)
    row = next(r for r in _players(session, snapshot) if r.display_name == target["name"])
    assert row.athlete_id == athlete.id
    link = session.scalar(
        select(SportapiPlayerLink).where(SportapiPlayerLink.sportapi_player_id == target["id"])
    )
    assert link is not None and link.source == "manual"


def test_match_rates_on_the_real_responses(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    fixtures = list(world["fixtures"].values())
    for fixture in fixtures:
        _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(minutes=100))
    linked = session.scalars(
        select(SportapiFixtureLink).where(
            SportapiFixtureLink.fixture_id.in_([f.id for f in fixtures]),
            SportapiFixtureLink.sportapi_event_id.is_not(None),
        )
    ).all()
    assert len(linked) == 4
    # L'id stagione si chiede una volta sola: poi si riusa dai legami salvati.
    assert sum(c.endswith("/seasons") for c in fake.calls) == 1
    assert {link.sportapi_season_id for link in linked} == {95836}
    players = [
        row
        for fixture in fixtures
        for snapshot in _snapshots(session, fixture)
        for row in _players(session, snapshot)
    ]
    mapped = [row for row in players if row.athlete_id is not None]
    assert len(mapped) == len(players)
    assert (
        len({link.sportapi_player_id for link in session.scalars(select(SportapiPlayerLink)).all()})
        > 80
    )


# --- priorità tra fonti ---------------------------------------------------------------------


def _full_sync(session, fixtures, sportapi, oracle, monkeypatch, now):
    monkeypatch.setattr(sync_module, "_candidate_fixtures", lambda *a, **k: list(fixtures))
    return sync_predicted_lineups(
        session,
        None,
        now=now,
        oracle=oracle,
        sportapi=sportapi,
        sportapi_tournament_map=DEFAULT_TOURNAMENT_MAP,
        min_age=timedelta(hours=20),
    )


def test_sportapi_first_then_oracle_is_not_asked_for_covered_fixtures(
    session: Session, fake: FakeSportApi, world: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    covered_fixture = world["fixtures"][16285107]
    other = world["fixtures"][16285120]  # solo assenti: resta a Oracle
    now = covered_fixture.kickoff_at - timedelta(minutes=100)
    other.kickoff_at = now + timedelta(hours=30)
    oracle = MagicMock()
    oracle.lineups.return_value = {"count": 0, "fixtures": []}

    summary = _full_sync(session, [covered_fixture, other], fake.client(), oracle, monkeypatch, now)

    asked = oracle.lineups.call_args.args[0]
    assert asked == [other.provider_id]
    assert covered_fixture.provider_id not in asked
    assert summary.diag["covered_by_sportapi"] == 1


def test_sportapi_failure_falls_back_to_oracle(
    session: Session, fake: FakeSportApi, world: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    fixture = world["fixtures"][16285107]
    fake.global_status = 429
    oracle = MagicMock()
    oracle.lineups.return_value = {"count": 0, "fixtures": []}
    now = fixture.kickoff_at - timedelta(minutes=100)

    summary = _full_sync(session, [fixture], fake.client(), oracle, monkeypatch, now)

    assert oracle.lineups.call_args.args[0] == [fixture.provider_id]
    assert summary.diag["sportapi_error_status_429"] == 1


def test_without_sportapi_nothing_changes_for_the_other_sources(
    session: Session, world: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    fixture = world["fixtures"][16285107]
    oracle = MagicMock()
    oracle.lineups.return_value = {"count": 0, "fixtures": []}
    summary = _full_sync(
        session, [fixture], None, oracle, monkeypatch, fixture.kickoff_at - timedelta(hours=2)
    )
    assert oracle.lineups.call_args.args[0] == [fixture.provider_id]
    assert not any(k.startswith("sportapi") for k in summary.diag)


def test_absences_only_snapshot_reaches_the_halos_without_a_lineup(
    session: Session, fake: FakeSportApi, world: dict[str, Any]
) -> None:
    from sports_data.availability.models import PlayerAvailability
    from sports_data.predicted.read import hints_for_fixtures

    fixture = world["fixtures"][16285120]
    _sync(session, fake, [fixture], fixture.kickoff_at - timedelta(hours=47))
    [snapshot] = _snapshots(session, fixture)
    absent = [r for r in _players(session, snapshot) if r.is_unavailable and r.athlete_id]
    assert absent
    hints = hints_for_fixtures(session, [fixture.id], [r.athlete_id for r in absent])
    assert set(hints) == {r.athlete_id for r in absent}
    for row in absent:
        hint = hints[row.athlete_id]
        assert hint.hint == "unavailable" and hint.blocked == row.blocks_selection
        assert hint.doubtful == (row.unavailability_type == "doubtful")
    assert session.scalar(select(PlayerAvailability.id).limit(1)) is None
