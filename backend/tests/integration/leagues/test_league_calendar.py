"""Integration coverage for EP03-06 H2H calendar."""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_turns.test_fantasy_turns import (
    _seed_weekend_fixtures,
    _set_min_fixtures,
)

from database.enums import LeagueAuditAction, LeagueCalendarStatus, LeagueState
from database.session import create_session_factory
from fantasy_turns.rules import weekend_window
from leagues.calendar_service import LeagueCalendarService
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_calendar import LeagueCalendar
from mail.capture import get_captured_emails


def _register_and_login(client: TestClient, email: str) -> tuple[str, UUID]:
    client.post(
        "/auth/register",
        json={"email": email, "password": "Password123!", "displayName": email.split("@")[0]},
    )
    match = re.search(r"token=([A-Za-z0-9_-]+)", get_captured_emails()[-1].message.text_body)
    assert match
    client.post("/auth/verify-email", json={"token": match.group(1)})
    login = client.post(
        "/auth/login",
        json={"email": email, "password": "Password123!"},
    )
    assert login.status_code == 200
    return login.json()["accessToken"], UUID(login.json()["user"]["id"])


@pytest.fixture
def db_session(db_url: str) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


@pytest.fixture
def competition_ids(db_session: Session) -> list[str]:
    rows = db_session.scalars(select(Competition).order_by(Competition.name.asc())).all()
    assert len(rows) >= 3
    return [str(row.id) for row in rows[:3]]


def _standard_rules_payload(participant_count: int) -> dict[str, object]:
    return {
        "presetName": "standard",
        "participantCount": participant_count,
        "roster": {
            "rosterSize": 35,
            "goalkeepers": 3,
            "defenders": 11,
            "midfielders": 11,
            "forwards": 10,
        },
        "totalCredits": 1000,
        "options": {"allowTrades": True, "allowManualInvites": True},
    }


def _create_league_with_members(
    client: TestClient,
    competition_ids: list[str],
    *,
    size: int,
    prefix: str,
) -> tuple[str, str, list[str]]:
    owner_token, _ = _register_and_login(client, f"{prefix}.owner@example.com")
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "name": f"Lega Calendario {prefix}",
            "seasonYear": 2026,
            "competitionIds": competition_ids,
        },
    )
    assert created.status_code == 201
    league_id = created.json()["id"]

    rules = client.put(
        f"/leagues/{league_id}/amministrazione/regolamento",
        headers={"Authorization": f"Bearer {owner_token}"},
        json=_standard_rules_payload(size),
    )
    assert rules.status_code == 200

    invite = client.post(
        f"/leagues/{league_id}/amministrazione/inviti",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"expiresInDays": 7},
    )
    assert invite.status_code == 201
    member_tokens: list[str] = []
    for index in range(size - 1):
        token, _ = _register_and_login(client, f"{prefix}.member{index}@example.com")
        accepted = client.post(
            "/leagues/inviti/accetta",
            headers={"Authorization": f"Bearer {token}"},
            json={"token": invite.json()["token"]},
        )
        assert accepted.status_code == 200
        member_tokens.append(token)

    configuring = client.post(
        f"/leagues/{league_id}/amministrazione/stato",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"targetState": "configuring"},
    )
    assert configuring.status_code == 200
    return league_id, owner_token, member_tokens


def _seed_turns(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    *,
    league_id: str,
    token: str,
    anchors: list[date],
    id_offset: int,
) -> None:
    """Semina le partite e genera i Turni Europei per quelle finestre.

    Il Calendario fantallenatori si genera **dai** Turni Europei: senza turni
    non c'è niente da cui derivare le giornate, quindi ogni test che genera un
    calendario deve prima far esistere i turni.
    """
    for index, anchor in enumerate(anchors):
        kickoff = datetime(anchor.year, anchor.month, anchor.day, 15, 0, tzinfo=UTC)
        _seed_weekend_fixtures(
            db_session,
            competition_ids,
            count=10,
            kickoff=kickoff,
            id_offset=id_offset + index * 1_000,
            clubs_offset=770_000,
            league_id=league_id,
        )
        created = client.post(
            f"/leagues/{league_id}/turni",
            headers={"Authorization": f"Bearer {token}"},
            json={"kind": "weekend", "anchorDate": anchor.isoformat()},
        )
        assert created.status_code == 201, created.text


def _complete_league_rosters(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    *,
    league_id: str,
    owner_token: str,
    id_offset: int,
) -> None:
    """Completa le rose di tutti i partecipanti (35: 3P-11D-11C-10A, >=3 campionati).

    Dal punto EP13-P04, generare/confermare il calendario H2H richiede rose
    complete di tutti i partecipanti, non più uno stato lega specifico:
    `_seed_turns`/`_stock_rosters_for_window` assegna solo gli 11 titolari
    che coprono la soglia di un Turno Europeo, qui si completano gli slot
    restanti fino alla distribuzione esatta del regolamento standard.
    Scrive via ORM diretto sugli slot già creati da `ensure_team_for_membership`
    (via l'endpoint "assicura squadre"): l'endpoint "rosa random" è riservato
    ai soli fantallenatori IA, quindi non è utilizzabile qui per squadre umane.
    """
    from database.enums import FantasyRole
    from fantasy_teams.composition_service import resolve_effective_athlete_roles
    from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
    from sports_data.catalog.models import Club, CompetitionSeasonClub, SportSeason
    from sports_data.listone.models import RoleAssignment
    from sports_data.roster.models import Athlete

    ensured = client.post(
        f"/leagues/{league_id}/amministrazione/squadre",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert ensured.status_code == 200, ensured.text

    quotas: list[tuple[object, int]] = [
        (FantasyRole.P, 3),
        (FantasyRole.D, 11),
        (FantasyRole.C, 11),
        (FantasyRole.A, 10),
    ]
    comp_uuids = [UUID(cid) for cid in competition_ids[:3]]
    clubs: list[Club] = []
    for index, competition_id in enumerate(comp_uuids):
        season = db_session.scalars(
            select(SportSeason).where(
                SportSeason.competition_id == competition_id,
                SportSeason.year == 2026,
            )
        ).first()
        if season is None:
            season = SportSeason(competition_id=competition_id, year=2026, is_current=True)
            db_session.add(season)
            db_session.flush()
        club = Club(provider_id=id_offset + index, name=f"Rosa Completa {id_offset}-{index}")
        db_session.add(club)
        db_session.flush()
        db_session.add(CompetitionSeasonClub(sport_season_id=season.id, club_id=club.id))
        clubs.append(club)
    db_session.flush()

    teams = db_session.scalars(
        select(FantasyTeam).where(FantasyTeam.league_id == UUID(league_id))
    ).all()
    provider_id = id_offset + 1_000
    for team in teams:
        slots = list(
            db_session.scalars(
                select(FantasyRosterSlot)
                .where(FantasyRosterSlot.fantasy_team_id == team.id)
                .order_by(FantasyRosterSlot.slot_index.asc())
            ).all()
        )
        athlete_ids = [slot.athlete_id for slot in slots if slot.athlete_id is not None]
        resolved = resolve_effective_athlete_roles(
            db_session,
            league_id=UUID(league_id),
            athlete_ids=athlete_ids,
            season_year=2026,
        )
        filled_by_role: dict[object, int] = {role: 0 for role, _ in quotas}
        for athlete_id in athlete_ids:
            item = resolved.get(athlete_id)
            if item is not None:
                filled_by_role[item.role] += 1

        empty_slots = [slot for slot in slots if slot.athlete_id is None]
        cursor = 0
        for role, quota in quotas:
            needed = max(0, quota - filled_by_role[role])
            for _ in range(needed):
                if cursor >= len(empty_slots):
                    break
                club = clubs[provider_id % len(clubs)]
                athlete = Athlete(provider_id=provider_id, canonical_name=f"Rosa {provider_id}")
                db_session.add(athlete)
                db_session.flush()
                db_session.add(
                    RoleAssignment(
                        athlete_id=athlete.id,
                        season_year=2026,
                        role=role,
                        club_id=club.id,
                        mapping_version="v1.0.0",
                        provider_position_raw=role.value,
                    )
                )
                empty_slots[cursor].athlete_id = athlete.id
                provider_id += 1
                cursor += 1
    db_session.commit()


def _next_fridays(count: int, *, offset_days: int = 0) -> list[date]:
    """Venerdì futuri a partire da oggi: le date fisse del passato rendevano i turni «prima della
    creazione della lega» e il calendario aveva meno giornate (test rotto il 5/12)."""
    today = datetime.now(UTC).date()
    first = today + timedelta(days=(4 - today.weekday()) % 7 + 7 + offset_days)
    return [first + timedelta(days=7 * index) for index in range(count)]


def test_generate_confirm_calendar_is_audited_and_clears_blocker(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    league_id, owner_token, member_tokens = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.ok",
    )
    _set_min_fixtures(db_session, league_id, 10)
    _seed_turns(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        token=owner_token,
        anchors=_next_fridays(3),
        id_offset=960_000,
    )
    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=700_000,
    )

    empty = client.get(
        f"/leagues/{league_id}/amministrazione/calendario",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert empty.status_code == 200
    assert empty.json() is None

    forbidden = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {member_tokens[0]}"},
    )
    assert forbidden.status_code == 403

    generated = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert generated.status_code == 200
    body = generated.json()
    assert body["status"] == "draft"
    assert body["format"] == "single_round_robin"
    assert body["participantCount"] == 4
    assert body["roundCount"] == 3
    assert body["matchupCount"] == 6
    assert body["byeCount"] == 0
    assert len(body["rounds"]) == 3

    public_before = client.get(
        f"/leagues/{league_id}/calendario",
        headers={"Authorization": f"Bearer {member_tokens[0]}"},
    )
    assert public_before.status_code == 200
    assert public_before.json() is None

    confirmed = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/conferma",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == "confirmed"

    noop = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/conferma",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert noop.status_code == 200
    assert noop.json()["status"] == "confirmed"

    public_after = client.get(
        f"/leagues/{league_id}/calendario",
        headers={"Authorization": f"Bearer {member_tokens[0]}"},
    )
    assert public_after.status_code == 200
    assert public_after.json()["status"] == "confirmed"

    # Rose complete + calendario confermato → avvio stagione automatico.
    panel = client.get(
        f"/leagues/{league_id}/amministrazione",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert panel.status_code == 200
    assert panel.json()["lifecycle"]["state"] == "active"
    blockers = {row["code"] for row in panel.json()["lifecycle"]["blockers"]}
    assert "calendar_not_configured" not in blockers
    assert "fantasy_teams_not_configured" not in blockers

    db_session.expire_all()
    league = db_session.get(League, UUID(league_id))
    assert league is not None
    assert league.state == LeagueState.ACTIVE
    calendar = db_session.scalars(
        select(LeagueCalendar).where(LeagueCalendar.league_id == UUID(league_id))
    ).first()
    assert calendar is not None
    assert calendar.status == LeagueCalendarStatus.CONFIRMED
    audits = db_session.scalars(
        select(LeagueAuditEvent)
        .where(LeagueAuditEvent.league_id == UUID(league_id))
        .order_by(LeagueAuditEvent.created_at.asc())
    ).all()
    actions = [audit.action for audit in audits]
    assert LeagueAuditAction.LEAGUE_CALENDAR_GENERATED in actions
    assert LeagueAuditAction.LEAGUE_CALENDAR_CONFIRMED in actions
    assert actions.count(LeagueAuditAction.LEAGUE_CALENDAR_CONFIRMED) == 1
    assert LeagueAuditAction.LEAGUE_STATE_CHANGED in actions
    state_audits = [
        audit.details for audit in audits if audit.action == LeagueAuditAction.LEAGUE_STATE_CHANGED
    ]
    assert {
        "before": "configuring",
        "after": "active",
        "source": "auto_season_start",
    } in state_audits


def test_calendar_generation_requires_exact_participant_count(
    client: TestClient,
    competition_ids: list[str],
) -> None:
    owner_token, _ = _register_and_login(client, "cal.mismatch.owner@example.com")
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "name": "Lega Calendario Mismatch",
            "seasonYear": 2026,
            "competitionIds": competition_ids,
        },
    )
    assert created.status_code == 201
    league_id = created.json()["id"]
    assert (
        client.post(
            f"/leagues/{league_id}/amministrazione/stato",
            headers={"Authorization": f"Bearer {owner_token}"},
            json={"targetState": "configuring"},
        ).status_code
        == 200
    )

    response = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "participant_count_mismatch"


def test_odd_participant_calendar_uses_explicit_byes(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=5,
        prefix="cal.odd",
    )
    _set_min_fixtures(db_session, league_id, 10)
    _seed_turns(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        token=owner_token,
        anchors=[
            date(2027, 1, 8),
            date(2027, 1, 15),
            date(2027, 1, 22),
            date(2027, 1, 29),
            date(2027, 2, 5),
        ],
        id_offset=965_000,
    )
    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=701_000,
    )
    generated = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert generated.status_code == 200
    body = generated.json()
    assert body["participantCount"] == 5
    assert body["roundCount"] == 5
    assert body["matchupCount"] == 10
    assert body["byeCount"] == 5
    bye_rounds = [
        matchup
        for round_row in body["rounds"]
        for matchup in round_row["matchups"]
        if matchup["isBye"]
    ]
    assert len(bye_rounds) == 5
    assert all(matchup["awayUserId"] is None for matchup in bye_rounds)


def test_build_windows_excludes_windows_already_started_before_league_creation(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """A league created mid-season must not retroactively claim already-elapsed
    windows as its "Turno 1" (EP-turni-numerazione §1/§3)."""
    owner_token, _ = _register_and_login(client, "cal.created.owner@example.com")
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "name": "Lega Data Creazione",
            "seasonYear": 2026,
            "competitionIds": competition_ids,
        },
    )
    assert created.status_code == 201
    league_id = created.json()["id"]
    _set_min_fixtures(db_session, league_id, 10)

    before_creation = datetime(2026, 8, 15, 15, 0, tzinfo=UTC)
    after_creation = datetime(2026, 9, 5, 15, 0, tzinfo=UTC)
    _seed_weekend_fixtures(
        db_session,
        competition_ids,
        count=10,
        kickoff=before_creation,
        id_offset=990_000,
        clubs_offset=770_000,
        league_id=league_id,
    )
    _seed_weekend_fixtures(
        db_session,
        competition_ids,
        count=10,
        kickoff=after_creation,
        id_offset=991_000,
        clubs_offset=770_000,
        league_id=league_id,
    )

    league = db_session.get(League, UUID(league_id))
    assert league is not None
    # Simulate a league that was actually created once the August window had
    # already started (fixtures for it existed before the league did).
    league.created_at = datetime(2026, 9, 1, 0, 0, tzinfo=UTC)
    db_session.commit()
    db_session.expire(league)

    # I Turni Europei coprono l'intera stagione, quindi entrambe le finestre
    # esistono come turni; è l'eleggibilità a distinguerle.
    for anchor in (date(2026, 8, 15), date(2026, 9, 5)):
        created = client.post(
            f"/leagues/{league_id}/turni",
            headers={"Authorization": f"Bearer {owner_token}"},
            json={"kind": "weekend", "anchorDate": anchor.isoformat()},
        )
        assert created.status_code == 201, created.text

    windows = LeagueCalendarService(db_session).build_windows(league)
    eligible_bounds = {(window.start_at, window.end_at) for window in windows if window.eligible}

    excluded_window = weekend_window(date(2026, 8, 15))
    included_window = weekend_window(date(2026, 9, 5))
    # La finestra di agosto è iniziata prima della lega: resta come turno
    # (segnaposto) ma non può ospitare una giornata H2H.
    assert (excluded_window.start_at, excluded_window.end_at) not in eligible_bounds
    assert (included_window.start_at, included_window.end_at) in eligible_bounds


def test_h2h_round_numbers_match_absolute_european_turn_numbers(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Turno 1 del Calendario fantallenatori deve coincidere con il Turno 1
    dei Turni Europei; se la lega è creata dopo, i turni precedenti diventano
    segnaposto "Lega creata dopo questo turno" invece di essere rinumerati."""
    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.align",
    )
    _set_min_fixtures(db_session, league_id, 10)

    # Turno europeo "storico": materializzato prima della creazione della lega
    # (come farebbe il backfill stagionale di Turni Europei).
    historical_kickoff = datetime(2026, 8, 15, 15, 0, tzinfo=UTC)
    _seed_weekend_fixtures(
        db_session,
        competition_ids,
        count=10,
        kickoff=historical_kickoff,
        id_offset=992_000,
        clubs_offset=770_000,
        league_id=league_id,
    )
    historical = client.post(
        f"/leagues/{league_id}/turni",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"kind": "weekend", "anchorDate": "2026-08-15"},
    )
    assert historical.status_code == 201
    assert historical.json()["number"] == 1

    # La lega viene creata dopo quel turno.
    league = db_session.get(League, UUID(league_id))
    assert league is not None
    league.created_at = datetime(2026, 8, 20, 0, 0, tzinfo=UTC)
    db_session.commit()
    db_session.expire(league)

    # 4 partecipanti → cycle_length 3: tre finestre successive alla
    # creazione bastano per un girone completo.
    for offset, id_offset in ((0, 993_000), (7, 994_000), (14, 995_000)):
        anchor = date(2026, 8, 22) + timedelta(days=offset)
        kickoff = datetime(anchor.year, anchor.month, anchor.day, 15, 0, tzinfo=UTC)
        _seed_weekend_fixtures(
            db_session,
            competition_ids,
            count=10,
            kickoff=kickoff,
            id_offset=id_offset,
            clubs_offset=770_000,
            league_id=league_id,
        )
        # Il calendario H2H deriva dai Turni Europei: vanno creati prima.
        turn = client.post(
            f"/leagues/{league_id}/turni",
            headers={"Authorization": f"Bearer {owner_token}"},
            json={"kind": "weekend", "anchorDate": anchor.isoformat()},
        )
        assert turn.status_code == 201, turn.text

    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=702_000,
    )
    generated = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert generated.status_code == 200
    assert generated.json()["roundCount"] == 3

    confirmed = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/conferma",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert confirmed.status_code == 200

    h2h = client.get(
        f"/leagues/{league_id}/calendario/h2h",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert h2h.status_code == 200
    body = h2h.json()
    rounds = body["rounds"]

    # Turno 1 (storico, 15 agosto) compare come segnaposto, non come giornata H2H.
    placeholder = next(row for row in rounds if row["roundNumber"] == 1)
    assert placeholder["beforeLeagueCreation"] is True
    assert placeholder["matchups"] == []

    # Le tre giornate H2H reali portano i numeri assoluti 2, 3, 4 — non 1, 2, 3.
    real_rounds = [row for row in rounds if not row["beforeLeagueCreation"]]
    assert sorted(row["roundNumber"] for row in real_rounds) == [2, 3, 4]
    assert all(len(row["matchups"]) > 0 for row in real_rounds)
    # Ogni giornata porta il numero vero del turno europeo e la fine della sua finestra.
    assert placeholder["europeanTurnNumber"] == 1
    assert [row["europeanTurnNumber"] for row in real_rounds] == [2, 3, 4]
    assert all(row["windowEndAt"] is not None for row in real_rounds)


def test_a_window_that_is_not_a_valid_turn_produces_no_h2h_round(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Una finestra che non diventa Turno Europeo non genera giornata H2H.

    Prima una finestra sotto soglia diventava un turno "Non disputato"
    numerato, e nel calendario H2H compariva con l'etichetta sbagliata dei
    turni davvero storici. Ora non nasce alcun turno, quindi la garanzia e'
    piu' forte: le giornate H2H sono esattamente i Turni Europei, e i soli
    segnaposto sono i turni precedenti alla creazione della lega.
    """
    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.threshold",
    )
    _set_min_fixtures(db_session, league_id, 10)

    # Date scelte in una settimana non usata da nessun altro test del file:
    # `_seed_weekend_fixtures` aggiunge fixture condivise dalle stesse 3
    # competizioni/stagione per ogni test in questo modulo, quindi una data
    # riusata accumulerebbe le fixture di piu' test nella stessa finestra
    # reale, falsando la soglia.
    _seed_weekend_fixtures(
        db_session,
        competition_ids,
        count=10,
        kickoff=datetime(2026, 11, 7, 15, 0, tzinfo=UTC),
        id_offset=996_000,
        clubs_offset=770_000,
        league_id=league_id,
    )
    historical = client.post(
        f"/leagues/{league_id}/turni",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"kind": "weekend", "anchorDate": "2026-11-07"},
    )
    assert historical.status_code == 201

    league = db_session.get(League, UUID(league_id))
    assert league is not None
    league.created_at = datetime(2026, 11, 12, 0, 0, tzinfo=UTC)
    db_session.commit()
    db_session.expire(league)

    # Finestra successiva alla creazione ma con troppe poche partite: non
    # supera la soglia, quindi non diventa un turno affatto.
    # Niente `league_id`: seminare le rose anche qui darebbe ai fantallenatori
    # 11 giocatori proprio nei pochi club di questa finestra, cioe' copertura
    # piena — l'opposto di quello che il test vuole verificare.
    _seed_weekend_fixtures(
        db_session,
        competition_ids,
        count=2,
        kickoff=datetime(2026, 11, 14, 15, 0, tzinfo=UTC),
        id_offset=997_000,
        clubs_offset=770_000,
    )
    rejected = client.post(
        f"/leagues/{league_id}/turni",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"kind": "weekend", "anchorDate": "2026-11-14"},
    )
    assert rejected.status_code == 400

    for offset, id_offset in ((0, 998_000), (7, 999_000), (14, 999_500)):
        anchor = date(2026, 11, 21) + timedelta(days=offset)
        _seed_weekend_fixtures(
            db_session,
            competition_ids,
            count=10,
            kickoff=datetime(anchor.year, anchor.month, anchor.day, 15, 0, tzinfo=UTC),
            id_offset=id_offset,
            clubs_offset=770_000,
            league_id=league_id,
        )
        turn = client.post(
            f"/leagues/{league_id}/turni",
            headers={"Authorization": f"Bearer {owner_token}"},
            json={"kind": "weekend", "anchorDate": anchor.isoformat()},
        )
        assert turn.status_code == 201, turn.text

    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=703_000,
    )
    generated = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert generated.status_code == 200
    confirmed = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/conferma",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert confirmed.status_code == 200

    h2h = client.get(
        f"/leagues/{league_id}/calendario/h2h",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert h2h.status_code == 200
    rounds = h2h.json()["rounds"]

    # Le giornate mostrate sono esattamente i Turni Europei della lega.
    turns = client.get(
        f"/leagues/{league_id}/turni",
        headers={"Authorization": f"Bearer {owner_token}"},
    ).json()
    assert {row["roundNumber"] for row in rounds} == {row["number"] for row in turns}

    # L'unico segnaposto e' il turno precedente alla creazione della lega.
    placeholders = [row["roundNumber"] for row in rounds if row["beforeLeagueCreation"]]
    assert placeholders == [historical.json()["number"]]


def test_materialize_full_season_creates_turns_with_empty_rosters(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """EP13-P04: a rose vuote la pianificazione stagionale crea comunque i turni."""
    from fantasy_turns.models import FantasyRound
    from fantasy_turns.service import FantasyTurnService

    owner_token, _ = _register_and_login(client, "cal.bootstrap.owner@example.com")
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "name": "Lega Bootstrap Turni",
            "seasonYear": 2026,
            "competitionIds": competition_ids,
        },
    )
    assert created.status_code == 201
    league_id = created.json()["id"]
    _set_min_fixtures(db_session, league_id, 10)

    # Fixture senza stock rose: copertura non valutabile, ma i turni devono nascere.
    for index, anchor in enumerate((date(2026, 10, 3), date(2026, 10, 10), date(2026, 10, 17))):
        _seed_weekend_fixtures(
            db_session,
            competition_ids,
            count=10,
            kickoff=datetime(anchor.year, anchor.month, anchor.day, 15, 0, tzinfo=UTC),
            id_offset=710_000 + index * 1_000,
            clubs_offset=771_000,
        )

    league = db_session.get(League, UUID(league_id))
    assert league is not None
    result = FantasyTurnService(db_session).materialize_full_season(
        league,
        auto_open=False,
    )
    db_session.commit()
    assert result.created >= 3
    assert result.opened == 0

    numbers = db_session.scalars(
        select(FantasyRound.number)
        .where(FantasyRound.league_id == UUID(league_id))
        .order_by(FantasyRound.number.asc())
    ).all()
    assert numbers[:3] == [1, 2, 3]

    # Idempotenza: rieseguire non crea duplicati né sposta i numeri.
    again = FantasyTurnService(db_session).materialize_full_season(league, auto_open=False)
    db_session.commit()
    assert again.created == 0
    numbers_after = db_session.scalars(
        select(FantasyRound.number)
        .where(FantasyRound.league_id == UUID(league_id))
        .order_by(FantasyRound.number.asc())
    ).all()
    assert numbers_after == numbers


def test_ensure_upcoming_backfills_partial_calendar_without_renumbering(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Calendario parziale: ensure recupera le finestre mancanti senza shift."""
    from fantasy_turns.models import FantasyRound
    from fantasy_turns.service import FantasyTurnService

    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.partial",
    )
    _set_min_fixtures(db_session, league_id, 10)

    first_anchor = date(2026, 10, 24)
    _seed_weekend_fixtures(
        db_session,
        competition_ids,
        count=10,
        kickoff=datetime(2026, 10, 24, 15, 0, tzinfo=UTC),
        id_offset=720_000,
        clubs_offset=772_000,
        league_id=league_id,
    )
    first = client.post(
        f"/leagues/{league_id}/turni",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"kind": "weekend", "anchorDate": first_anchor.isoformat()},
    )
    assert first.status_code == 201
    assert first.json()["number"] == 1
    first_id = first.json()["id"]

    # Fixture successive pubblicate dopo: il calendario è parziale.
    for index, anchor in enumerate((date(2026, 10, 31), date(2026, 11, 7))):
        _seed_weekend_fixtures(
            db_session,
            competition_ids,
            count=10,
            kickoff=datetime(anchor.year, anchor.month, anchor.day, 15, 0, tzinfo=UTC),
            id_offset=721_000 + index * 1_000,
            clubs_offset=772_000,
            league_id=league_id,
        )

    league = db_session.get(League, UUID(league_id))
    assert league is not None
    summary = FantasyTurnService(db_session).ensure_upcoming_for_league(
        league,
        auto_open=False,
    )
    assert summary.created >= 2

    rounds = db_session.scalars(
        select(FantasyRound)
        .where(FantasyRound.league_id == UUID(league_id))
        .order_by(FantasyRound.number.asc())
    ).all()
    assert len(rounds) >= 3
    assert str(rounds[0].id) == first_id
    assert rounds[0].number == 1


def test_calendar_generation_requires_complete_rosters_even_in_active(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Rose incomplete bloccano genera/conferma; rose complete sbloccano anche in ACTIVE."""
    from database.enums import LeagueState

    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.rosters",
    )
    _set_min_fixtures(db_session, league_id, 10)
    _seed_turns(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        token=owner_token,
        anchors=_next_fridays(3, offset_days=1),
        id_offset=730_000,
    )

    locked = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert locked.status_code == 400
    assert locked.json()["code"] == "league_rosters_invalid"
    assert len(locked.json()["teams"]) == 4
    assert all(
        any(issue.startswith("Rosa incompleta") for issue in team["issues"])
        and team["lineupBlocked"] is True
        for team in locked.json()["teams"]
    )

    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=731_000,
    )

    # Simula lega già attiva: il prerequisito sono le rose, non lo stato asta.
    league = db_session.get(League, UUID(league_id))
    assert league is not None
    league.state = LeagueState.ACTIVE
    db_session.commit()

    generated = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert generated.status_code == 200
    assert generated.json()["status"] == "draft"

    confirmed = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/conferma",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert confirmed.status_code == 200
    assert confirmed.json()["status"] == "confirmed"


def test_calendar_regeneration_blocked_when_results_already_computed(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Storico risultati: generate rifiuta la rigenerazione da zero."""
    from leagues.models.league_calendar import LeagueCalendarSlot

    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.locked",
    )
    _set_min_fixtures(db_session, league_id, 10)
    _seed_turns(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        token=owner_token,
        anchors=[date(2027, 1, 9), date(2027, 1, 16), date(2027, 1, 23)],
        id_offset=740_000,
    )
    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=741_000,
    )
    assert (
        client.post(
            f"/leagues/{league_id}/amministrazione/calendario/genera",
            headers={"Authorization": f"Bearer {owner_token}"},
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/leagues/{league_id}/amministrazione/calendario/conferma",
            headers={"Authorization": f"Bearer {owner_token}"},
        ).status_code
        == 200
    )

    calendar = db_session.scalars(
        select(LeagueCalendar).where(LeagueCalendar.league_id == UUID(league_id))
    ).first()
    assert calendar is not None
    slot = db_session.scalars(
        select(LeagueCalendarSlot)
        .where(LeagueCalendarSlot.calendar_id == calendar.id)
        .order_by(LeagueCalendarSlot.round_number.asc())
    ).first()
    assert slot is not None
    slot.result_computed_at = datetime.now(UTC)
    db_session.commit()

    blocked = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert blocked.status_code == 400
    assert blocked.json()["code"] == "league_calendar_results_locked"


def test_calendar_generation_blocked_for_concluded_league(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    from database.enums import LeagueState

    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.ended",
    )
    _set_min_fixtures(db_session, league_id, 10)
    _seed_turns(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        token=owner_token,
        anchors=[date(2027, 2, 6), date(2027, 2, 13), date(2027, 2, 20)],
        id_offset=750_000,
    )
    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=751_000,
    )
    league = db_session.get(League, UUID(league_id))
    assert league is not None
    league.state = LeagueState.CONCLUDED
    db_session.commit()

    blocked = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert blocked.status_code == 400
    assert blocked.json()["code"] == "league_calendar_locked"


def test_create_league_enqueue_failure_does_not_rollback_league(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Se Celery non accoda, la lega resta creata (recupero via ensure)."""

    def _boom(**_kwargs: object) -> None:
        raise ConnectionError("broker unavailable")

    monkeypatch.setattr(
        "fantasy_turns.tasks.materialize_initial_fantasy_turns_task.delay",
        _boom,
    )
    owner_token, _ = _register_and_login(client, "cal.enqueue.owner@example.com")
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={
            "name": "Lega Enqueue Fail",
            "seasonYear": 2026,
            "competitionIds": competition_ids,
        },
    )
    assert created.status_code == 201
    league_id = created.json()["id"]
    assert db_session.get(League, UUID(league_id)) is not None


def test_rules_total_credits_above_int32_is_rejected_not_500(
    client: TestClient, competition_ids: list[str]
) -> None:
    token, _ = _register_and_login(client, "rules.credits@example.com")
    headers = {"Authorization": f"Bearer {token}"}
    created = client.post(
        "/leagues",
        headers=headers,
        json={"name": "Lega Crediti Enormi", "seasonYear": 2026, "competitionIds": competition_ids},
    )
    assert created.status_code == 201
    url = f"/leagues/{created.json()['id']}/amministrazione/regolamento"
    payload = _standard_rules_payload(4)

    too_big = client.put(url, headers=headers, json={**payload, "totalCredits": 2**31})
    assert too_big.status_code == 400
    assert too_big.json()["code"] == "invalid_total_credits"
    ok = client.put(url, headers=headers, json={**payload, "totalCredits": 2**31 - 1})
    assert ok.status_code == 200


def _push_team_over_forward_quota(db_session: Session, *, league_id: str) -> str:
    """Un difensore della prima squadra diventa attaccante nel listone (pilota 21/11).

    La rosa resta a 35 ma va a 10 difensori su 11 e 11 attaccanti su 10, come dopo
    l'«Aggiorna listone» che ha cambiato i ruoli. Ritorna il nome della squadra.
    """
    from database.enums import FantasyRole
    from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
    from sports_data.listone.models import RoleAssignment

    team = db_session.scalars(
        select(FantasyTeam)
        .where(FantasyTeam.league_id == UUID(league_id))
        .order_by(FantasyTeam.id.asc())
    ).first()
    assert team is not None
    athlete_ids = [
        slot.athlete_id
        for slot in db_session.scalars(
            select(FantasyRosterSlot).where(FantasyRosterSlot.fantasy_team_id == team.id)
        ).all()
        if slot.athlete_id is not None
    ]
    assignment = db_session.scalars(
        select(RoleAssignment).where(
            RoleAssignment.athlete_id.in_(athlete_ids),
            RoleAssignment.season_year == 2026,
            RoleAssignment.role == FantasyRole.D,
        )
    ).first()
    assert assignment is not None
    assignment.role = FantasyRole.A
    db_session.commit()
    return team.name


def _league_with_over_quota_roster(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    *,
    prefix: str,
    anchors: list[date],
    turns_offset: int,
    rosters_offset: int,
) -> tuple[str, str, list[str], str]:
    league_id, owner_token, member_tokens = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix=prefix,
    )
    _set_min_fixtures(db_session, league_id, 10)
    _seed_turns(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        token=owner_token,
        anchors=anchors,
        id_offset=turns_offset,
    )
    _complete_league_rosters(
        client,
        db_session,
        competition_ids,
        league_id=league_id,
        owner_token=owner_token,
        id_offset=rosters_offset,
    )
    team_name = _push_team_over_forward_quota(db_session, league_id=league_id)
    return league_id, owner_token, member_tokens, team_name


def test_calendar_blocked_without_force_lists_roster_issues(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Rose oltre quota: senza force la generazione si ferma e dice quali squadre e cosa."""
    league_id, owner_token, member_tokens, team_name = _league_with_over_quota_roster(
        client,
        db_session,
        competition_ids,
        prefix="cal.quota.block",
        anchors=[date(2027, 3, 6), date(2027, 3, 13), date(2027, 3, 20)],
        turns_offset=780_000,
        rosters_offset=785_000,
    )
    headers = {"Authorization": f"Bearer {owner_token}"}

    check = client.get(f"/leagues/{league_id}/amministrazione/calendario/rose", headers=headers)
    assert check.status_code == 200, check.text
    teams = check.json()["teams"]
    assert check.json()["valid"] is False
    assert teams == [
        {
            "teamId": teams[0]["teamId"],
            "teamName": team_name,
            "issues": ["Difensori 10 su 11", "Attaccanti 11 su 10"],
            "lineupBlocked": False,
        }
    ]
    member_check = client.get(
        f"/leagues/{league_id}/amministrazione/calendario/rose",
        headers={"Authorization": f"Bearer {member_tokens[0]}"},
    )
    assert member_check.status_code == 403

    for body in (None, {"force": False}):
        blocked = client.post(
            f"/leagues/{league_id}/amministrazione/calendario/genera",
            headers=headers,
            json=body,
        )
        assert blocked.status_code == 400
        payload = blocked.json()
        assert payload["code"] == "league_rosters_invalid"
        assert f"{team_name}: Difensori 10 su 11, Attaccanti 11 su 10" in payload["message"]
        assert payload["teams"] == teams

    assert (
        db_session.scalars(
            select(LeagueCalendar).where(LeagueCalendar.league_id == UUID(league_id))
        ).first()
        is None
    )


def test_calendar_generated_and_confirmed_with_force_is_audited(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Con force l'amministratore genera e conferma comunque; l'audit tiene i problemi."""
    league_id, owner_token, _, team_name = _league_with_over_quota_roster(
        client,
        db_session,
        competition_ids,
        prefix="cal.quota.force",
        anchors=[date(2027, 4, 3), date(2027, 4, 10), date(2027, 4, 17)],
        turns_offset=800_000,
        rosters_offset=805_000,
    )
    headers = {"Authorization": f"Bearer {owner_token}"}

    generated = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers=headers,
        json={"force": True},
    )
    assert generated.status_code == 200, generated.text
    assert generated.json()["status"] == "draft"
    assert generated.json()["roundCount"] == 3

    # La conferma ha lo stesso prerequisito: senza force si ferma, con force passa.
    not_confirmed = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/conferma",
        headers=headers,
    )
    assert not_confirmed.status_code == 400
    assert not_confirmed.json()["code"] == "league_rosters_invalid"
    confirmed = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/conferma",
        headers=headers,
        json={"force": True},
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["status"] == "confirmed"

    db_session.expire_all()
    audits = {
        audit.action: audit.details
        for audit in db_session.scalars(
            select(LeagueAuditEvent).where(LeagueAuditEvent.league_id == UUID(league_id))
        ).all()
    }
    generated_audit = audits[LeagueAuditAction.LEAGUE_CALENDAR_GENERATED]
    expected_issues = [
        {
            "teamId": generated_audit["rosterIssues"][0]["teamId"],
            "teamName": team_name,
            "issues": ["Difensori 10 su 11", "Attaccanti 11 su 10"],
            "lineupBlocked": False,
        }
    ]
    for action in (
        LeagueAuditAction.LEAGUE_CALENDAR_GENERATED,
        LeagueAuditAction.LEAGUE_CALENDAR_CONFIRMED,
    ):
        assert audits[action]["forced"] is True
        assert audits[action]["forcedByOperator"] is False
        assert audits[action]["rosterIssues"] == expected_issues


def test_calendar_force_does_not_bypass_participant_count(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Force salta solo le rose: una lega non al completo resta bloccata."""
    from leagues.models.league_rules import LeagueRules

    league_id, owner_token, _ = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.quota.notfull",
    )
    rules = db_session.scalars(
        select(LeagueRules).where(LeagueRules.league_id == UUID(league_id))
    ).one()
    rules.participant_count = 5
    db_session.commit()

    response = client.post(
        f"/leagues/{league_id}/amministrazione/calendario/genera",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"force": True},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "participant_count_mismatch"
    assert (
        db_session.scalars(
            select(LeagueCalendar).where(LeagueCalendar.league_id == UUID(league_id))
        ).first()
        is None
    )


def test_calendar_force_forbidden_for_league_member(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    league_id, _owner_token, member_tokens = _create_league_with_members(
        client,
        competition_ids,
        size=4,
        prefix="cal.quota.member",
    )
    for path in ("genera", "conferma"):
        response = client.post(
            f"/leagues/{league_id}/amministrazione/calendario/{path}",
            headers={"Authorization": f"Bearer {member_tokens[0]}"},
            json={"force": True},
        )
        assert response.status_code == 403
    assert (
        db_session.scalars(
            select(LeagueCalendar).where(LeagueCalendar.league_id == UUID(league_id))
        ).first()
        is None
    )
