"""Salvataggi formazione concorrenti sulle stesse partite reali (rivalidazione perf 10/12/2026).

Le partite reali sono le stesse per tutte le leghe. Il salvataggio le blocca fino al commit
perché lo scheduler non cambi kickoff o stato a metà salvataggio (EP12 B5); con un blocco
esclusivo, però, ogni salvataggio della piattaforma aspettava il precedente, anche in leghe
diverse (spike: p95 del salvataggio ~10 s contro un budget di 8 s). Ora il blocco è condiviso:
qui si prova che i salvataggi non si aspettano più tra loro, che lo scheduler aspetta ancora il
salvataggio (e il salvataggio lo scheduler, leggendo poi il valore nuovo), che nessuna
formazione va persa o raddoppiata e che la squadra si carica senza una query per calciatore.
"""

from __future__ import annotations

import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_lineups.test_fantasy_lineups import (
    _create_league,
    _create_open_round,
    _fill_validated_roster,
    _lineup_payload,
    _register_and_login,
    _round_fixtures,
    _seed_roster_athletes,
    _set_athlete_club,
)

import auth.dependencies as auth_dependencies
from database.enums import LeagueAuditAction
from database.session import create_session_factory
from fantasy_lineups.kickoffs import athlete_kickoffs
from fantasy_lineups.models import LineupPlayer, LineupSubmission
from fantasy_lineups.service import FantasyLineupService
from fantasy_teams.models import FantasyTeam
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from leagues.models.competition import Competition
from leagues.models.league_audit_event import LeagueAuditEvent
from sports_data.fixtures.models import Fixture

# Un salvataggio nei test dura meno di un secondo: 20 s vogliono dire che è rimasto in attesa.
SAVE_TIMEOUT_SECONDS = 20


@pytest.fixture
def db_session(db_url: str) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.rollback()
        session.close()
        engine.dispose()


@pytest.fixture
def competition_ids(db_session: Session) -> list[str]:
    rows = db_session.scalars(select(Competition).order_by(Competition.name.asc())).all()
    assert len(rows) >= 3
    return [str(row.id) for row in rows[:3]]


def _league_with_roster(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    *,
    slug: str,
    id_offset: int,
) -> dict:
    token, _ = _register_and_login(client, f"lineup.concurrency.{slug}@example.com")
    league_id = _create_league(client, token, competition_ids, f"Lega Concorrenza {slug}")
    headers = {"Authorization": f"Bearer {token}"}
    client.get(f"/leagues/{league_id}/rosa", headers=headers)
    grouped = _seed_roster_athletes(db_session, id_offset=id_offset)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    return {
        "league_id": league_id,
        "headers": headers,
        "grouped": grouped,
        "athletes": athletes,
    }


def _open_round(
    db_session: Session, league: dict, competition_ids: list[str], *, cutoff: datetime, offset: int
) -> FantasyRound:
    # La lega può avere già un turno 1 generato da sola: si prende il primo numero libero.
    last_number = db_session.scalar(
        select(func.max(FantasyRound.number)).where(
            FantasyRound.league_id == UUID(league["league_id"])
        )
    )
    fantasy_round, clubs = _create_open_round(
        db_session,
        league["league_id"],
        cutoff=cutoff,
        id_offset=offset,
        competition_ids=competition_ids,
        number=(last_number or 0) + 1,
    )
    league["round"] = fantasy_round
    league["clubs"] = clubs
    league["url"] = f"/leagues/{league['league_id']}/turni/{fantasy_round.id}/formazione"
    return fantasy_round


def _share_fixture(db_session: Session, league: dict, fixture: Fixture) -> None:
    """La stessa partita reale anche nel turno di un'altra lega (come in produzione)."""
    db_session.add(
        FantasyRoundFixture(
            round_id=league["round"].id,
            league_id=UUID(league["league_id"]),
            fixture_id=fixture.id,
            observed_kickoff_at=fixture.kickoff_at,
        )
    )
    db_session.commit()


def _waiting_on_fixture_lock(engine: Engine) -> bool:
    """Una sessione aspetta il blocco sulle partite (il salvataggio fermo sullo scheduler)."""
    with engine.connect() as connection:
        waiting = connection.execute(
            text(
                "SELECT count(*) FROM pg_stat_activity "
                "WHERE datname = current_database() AND wait_event_type = 'Lock' "
                "AND query ILIKE '%FROM fixtures%FOR %'"
            )
        ).scalar_one()
    return waiting > 0


def test_save_in_another_league_does_not_wait_for_a_save_holding_the_same_fixtures(
    client: TestClient,
    db_session: Session,
    db_url: str,
    competition_ids: list[str],
) -> None:
    """Un salvataggio in corso in una lega non ferma quello di un'altra lega sulle stesse partite.

    Prima (blocco esclusivo) il secondo salvataggio restava fermo finché il primo non faceva
    commit: con molti utenti insieme i salvataggi di tutte le leghe si mettevano in fila.
    """
    first = _league_with_roster(
        client, db_session, competition_ids, slug="holder", id_offset=12_100_000
    )
    second = _league_with_roster(
        client, db_session, competition_ids, slug="other", id_offset=12_200_000
    )
    cutoff = datetime.now(UTC) + timedelta(hours=6)
    first_round = _open_round(db_session, first, competition_ids, cutoff=cutoff, offset=12_110_000)
    _open_round(db_session, second, competition_ids, cutoff=cutoff, offset=12_210_000)
    shared = _round_fixtures(db_session, first_round.id)[0]
    _share_fixture(db_session, second, shared)

    # Salvataggio della prima lega rimasto a metà: ha letto le partite (con il blocco del
    # salvataggio) e non ha ancora fatto commit.
    holder_engine = create_engine_for_url(db_url)
    holder = create_session_factory(holder_engine)()
    try:
        holder.execute(text("SET lock_timeout = '5s'"))
        FantasyLineupService(holder)._athlete_kickoffs(
            round_id=first_round.id,
            season_year=2026,
            athlete_ids=[athlete.id for athlete in first["athletes"]],
            for_update=True,
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                client.put,
                second["url"],
                headers=second["headers"],
                json=_lineup_payload(second["athletes"], "4-3-3"),
            )
            try:
                response = future.result(timeout=SAVE_TIMEOUT_SECONDS)
            finally:
                # Anche se il salvataggio fosse rimasto fermo: si libera la partita, così il
                # thread finisce e il test fallisce invece di restare appeso.
                holder.commit()
        assert response.status_code == 200, response.text[:300]
        assert response.json()["lineup"]["revision"] == 1
    finally:
        holder.close()
        holder_engine.dispose()


def test_scheduler_write_still_waits_for_the_save_and_the_save_reads_its_new_value(
    client: TestClient,
    db_session: Session,
    db_url: str,
    competition_ids: list[str],
) -> None:
    """EP12 B5 con il blocco condiviso, nei due versi.

    1. Lo scheduler che cambia la partita aspetta il salvataggio che l'ha letta.
    2. Il salvataggio che arriva mentre lo scheduler la sta cambiando aspetta il commit e decide
       sul valore nuovo: la partita è iniziata, il portiere titolare non si può più togliere.
       Il valore nuovo arriva anche se la partita era già stata letta prima nella stessa
       richiesta (ricalcolo del blocco del turno, senza blocco).
    """
    league = _league_with_roster(
        client, db_session, competition_ids, slug="scheduler", id_offset=12_300_000
    )
    fantasy_round = _open_round(
        db_session,
        league,
        competition_ids,
        cutoff=datetime.now(UTC) + timedelta(hours=2),
        offset=12_310_000,
    )
    grouped = league["grouped"]
    starting_gk = grouped["P"][0]
    _set_athlete_club(db_session, starting_gk, league["clubs"][0])
    payload = _lineup_payload(league["athletes"], "4-3-3")
    saved = client.put(league["url"], headers=league["headers"], json=payload)
    assert saved.status_code == 200
    fixture_id = next(
        item.id
        for item in _round_fixtures(db_session, fantasy_round.id)
        if item.home_club_id == league["clubs"][0].id
    )
    db_session.commit()

    writer_engine = create_engine_for_url(db_url)
    writer = create_session_factory(writer_engine)()
    probe_engine = create_engine_for_url(db_url)
    try:
        # 1. Salvataggio a metà (blocco preso, niente commit): lo scheduler deve aspettare.
        athlete_kickoffs(
            db_session,
            round_id=fantasy_round.id,
            season_year=2026,
            athlete_ids=[starting_gk.id],
            for_update=True,
        )
        writer.execute(text("SET lock_timeout = '300ms'"))
        fixture = writer.get(Fixture, fixture_id)
        assert fixture is not None
        fixture.status_short = "1H"
        with pytest.raises(OperationalError, match="lock timeout"):
            writer.commit()
        writer.rollback()
        db_session.commit()

        # 2. Lo scheduler segna la partita come iniziata e non ha ancora fatto commit.
        writer.execute(text("SET lock_timeout = '30s'"))
        fixture = writer.get(Fixture, fixture_id)
        assert fixture is not None
        fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
        fixture.status_short = "1H"
        writer.flush()

        promoted = list(payload["starterAthleteIds"])
        promoted[0] = str(grouped["P"][1].id)
        bench = [item for item in payload["benchAthleteIds"] if item != str(grouped["P"][1].id)]
        bench.insert(0, str(starting_gk.id))
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                client.put,
                league["url"],
                headers=league["headers"],
                json={"module": "4-3-3", "starterAthleteIds": promoted, "benchAthleteIds": bench},
            )
            try:
                deadline = time.monotonic() + SAVE_TIMEOUT_SECONDS
                while not _waiting_on_fixture_lock(probe_engine):
                    assert not future.done(), "il salvataggio non ha aspettato lo scheduler"
                    assert time.monotonic() < deadline, "il salvataggio non arriva al blocco"
                    time.sleep(0.05)
                assert not future.done()
            finally:
                writer.commit()
            rejected = future.result(timeout=SAVE_TIMEOUT_SECONDS)
    finally:
        writer.close()
        writer_engine.dispose()
        probe_engine.dispose()

    assert rejected.status_code == 400, rejected.text[:300]
    assert rejected.json()["code"] == "athlete_kickoff_locked"


def test_concurrent_saves_in_leagues_sharing_fixtures_keep_one_lineup_per_team(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Salvataggi di più leghe insieme, sulle stesse partite: niente formazioni perse o doppie.

    Ogni squadra manda due volte, insieme alle altre, lo stesso cambio di modulo: una sola nuova
    revisione per squadra, un solo evento di salvataggio, nessun calciatore ripetuto.
    """
    cutoff = datetime.now(UTC) + timedelta(hours=6)
    leagues = [
        _league_with_roster(
            client,
            db_session,
            competition_ids,
            slug=f"many{index}",
            id_offset=12_400_000 + index * 100_000,
        )
        for index in range(3)
    ]
    for index, league in enumerate(leagues):
        _open_round(
            db_session,
            league,
            competition_ids,
            cutoff=cutoff,
            offset=12_450_000 + index * 100_000,
        )
    shared = _round_fixtures(db_session, leagues[0]["round"].id)[0]
    for league in leagues[1:]:
        _share_fixture(db_session, league, shared)
    for league in leagues:
        first = client.put(
            league["url"],
            headers=league["headers"],
            json=_lineup_payload(league["athletes"], "4-3-3"),
        )
        assert first.status_code == 200
        assert first.json()["lineup"]["revision"] == 1

    requests = [league for league in leagues for _ in range(2)]

    def _save(league: dict) -> int:
        return client.put(
            league["url"],
            headers=league["headers"],
            json=_lineup_payload(league["athletes"], "3-5-2"),
        ).status_code

    with ThreadPoolExecutor(max_workers=len(requests)) as pool:
        statuses = list(pool.map(_save, requests))
    assert statuses == [200] * len(requests)

    db_session.expire_all()
    for league in leagues:
        team = db_session.scalars(
            select(FantasyTeam).where(FantasyTeam.league_id == UUID(league["league_id"]))
        ).one()
        submissions = db_session.scalars(
            select(LineupSubmission).where(
                LineupSubmission.round_id == league["round"].id,
                LineupSubmission.fantasy_team_id == team.id,
            )
        ).all()
        assert len(submissions) == 1
        assert submissions[0].revision == 2
        assert submissions[0].module.value == "3-5-2"
        players = db_session.scalars(
            select(LineupPlayer.athlete_id).where(LineupPlayer.submission_id == submissions[0].id)
        ).all()
        assert len(players) == len(set(players)) == 35
        saved_events = db_session.scalar(
            select(func.count(LeagueAuditEvent.id)).where(
                LeagueAuditEvent.league_id == UUID(league["league_id"]),
                LeagueAuditEvent.action == LeagueAuditAction.FANTASY_LINEUP_SAVED,
            )
        )
        assert saved_events == 2


def test_save_loads_the_roster_athletes_in_bulk(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """La squadra bloccata per il salvataggio arriva con i calciatori, non uno per slot.

    Prima: una query sui calciatori per ognuno dei 35 slot, a turno e squadra bloccati.
    """
    league = _league_with_roster(
        client, db_session, competition_ids, slug="bulk", id_offset=12_800_000
    )
    _open_round(
        db_session,
        league,
        competition_ids,
        cutoff=datetime.now(UTC) + timedelta(hours=6),
        offset=12_810_000,
    )
    payload = _lineup_payload(league["athletes"], "4-3-3")
    assert client.put(league["url"], headers=league["headers"], json=payload).status_code == 200

    engine = auth_dependencies._engine
    assert engine is not None
    athlete_queries = 0

    def _count(_conn, _cursor, statement: str, *_args: object) -> None:
        nonlocal athlete_queries
        if re.search(r"\bFROM athletes\b", statement):
            athlete_queries += 1

    event.listen(engine, "before_cursor_execute", _count)
    try:
        response = client.put(
            league["url"],
            headers=league["headers"],
            json=_lineup_payload(league["athletes"], "3-5-2"),
        )
    finally:
        event.remove(engine, "before_cursor_execute", _count)
    assert response.status_code == 200
    assert len(response.json()["roster"]) == 35
    # Poche letture fisse (rosa, formazione salvata, risposta), qualunque sia la rosa.
    assert athlete_queries <= 6
