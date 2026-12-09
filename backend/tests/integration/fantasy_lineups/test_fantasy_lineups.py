"""Integration tests for lineup modules, validation and cutoff (EP06-02)."""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url

import auth.dependencies as auth_dependencies
from database.enums import (
    FantasyRole,
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueAuditAction,
    LeagueState,
    RosterCompositionStatus,
)
from database.session import create_session_factory
from fantasy_lineups.models import LineupPlayer, LineupSubmission
from fantasy_lineups.rules import remaining_roster_for_bench
from fantasy_ratings.config import DEFAULT_FORMULA_VERSION
from fantasy_ratings.models import PlayerMatchRating
from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from mail.capture import get_captured_emails
from sports_data.catalog.models import Club, CompetitionSeasonClub, SportSeason
from sports_data.fixtures.models import Fixture
from sports_data.listone.models import LeagueRoleOverride, RoleAssignment
from sports_data.roster.models import Athlete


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


def _create_league(client: TestClient, token: str, competition_ids: list[str], name: str) -> str:
    response = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "name": name,
            "seasonYear": 2026,
            "competitionIds": competition_ids,
            # Voti della formula classica (`beta-v0.1`): dal 5/12/2026 la formula di un turno non
            # omologato è quella della variante della lega.
            "ratingVariantCode": "formula_attuale",
        },
    )
    assert response.status_code == 201
    return response.json()["id"]


def _seed_roster_athletes(db_session: Session, *, id_offset: int) -> dict[str, list[Athlete]]:
    grouped: dict[str, list[Athlete]] = {"P": [], "D": [], "C": [], "A": []}
    counts = {FantasyRole.P: 3, FantasyRole.D: 11, FantasyRole.C: 11, FantasyRole.A: 10}
    provider_id = id_offset
    for role, count in counts.items():
        for index in range(count):
            athlete = Athlete(
                provider_id=provider_id,
                canonical_name=f"{role.value} {index + 1}",
            )
            provider_id += 1
            db_session.add(athlete)
            db_session.flush()
            db_session.add(
                RoleAssignment(
                    athlete_id=athlete.id,
                    season_year=2026,
                    role=role,
                    mapping_version="v1.0.0",
                    provider_position_raw=role.value,
                )
            )
            grouped[role.value].append(athlete)
    db_session.commit()
    return grouped


def _fill_validated_roster(
    db_session: Session,
    league_id: str,
    grouped: dict[str, list[Athlete]],
) -> list[Athlete]:
    team = db_session.scalars(
        select(FantasyTeam).where(FantasyTeam.league_id == UUID(league_id))
    ).one()
    slots = db_session.scalars(
        select(FantasyRosterSlot)
        .where(FantasyRosterSlot.fantasy_team_id == team.id)
        .order_by(FantasyRosterSlot.slot_index.asc())
    ).all()
    ordered = [*grouped["P"], *grouped["D"], *grouped["C"], *grouped["A"]]
    assert len(slots) >= len(ordered)
    for slot, athlete in zip(slots, ordered, strict=False):
        slot.athlete_id = athlete.id
        slot.purchase_credits = 1
    team.composition_status = RosterCompositionStatus.VALIDATED
    team.validated_at = datetime.now(UTC)
    db_session.commit()
    return ordered


def _create_open_round(
    db_session: Session,
    league_id: str,
    *,
    cutoff: datetime,
    extra_kickoff: datetime | None = None,
    status: FantasyTurnStatus = FantasyTurnStatus.OPEN,
    id_offset: int,
    competition_ids: list[str],
    number: int = 1,
    map_unmapped: bool = True,
) -> tuple[FantasyRound, list[Club]]:
    now = datetime.now(UTC)
    fantasy_round = FantasyRound(
        league_id=UUID(league_id),
        number=number,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=cutoff - timedelta(days=1),
        window_end_at=cutoff + timedelta(days=3),
        cutoff_at=cutoff,
        status=status,
        generated_at=now,
        opens_at=now if status == FantasyTurnStatus.OPEN else None,
    )
    db_session.add(fantasy_round)
    db_session.flush()

    kickoffs = [cutoff]
    if extra_kickoff is not None:
        kickoffs.append(extra_kickoff)
    clubs: list[Club] = []
    for i in range(len(kickoffs) * 2):
        club = Club(provider_id=id_offset + i, name=f"Club LU {id_offset}-{i}")
        db_session.add(club)
        clubs.append(club)
    db_session.flush()

    competition_id = UUID(competition_ids[0])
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

    for i, kickoff in enumerate(kickoffs):
        fixture = Fixture(
            provider_id=id_offset + 50_000 + i,
            sport_season_id=season.id,
            home_club_id=clubs[i * 2].id,
            away_club_id=clubs[i * 2 + 1].id,
            kickoff_at=kickoff,
            status_short="NS",
        )
        db_session.add(fixture)
        db_session.flush()
        db_session.add(
            FantasyRoundFixture(
                round_id=fantasy_round.id,
                league_id=UUID(league_id),
                fixture_id=fixture.id,
                observed_kickoff_at=kickoff,
            )
        )
    # Chi non è assegnato a un club di prova gioca comunque nell'ultima partita del turno:
    # il server non accetta titolari senza partita, e questi test non riguardano quella regola.
    for assignment in (
        db_session.scalars(
            select(RoleAssignment).where(
                RoleAssignment.season_year == 2026, RoleAssignment.club_id.is_(None)
            )
        ).all()
        if map_unmapped
        else []
    ):
        assignment.club_id = clubs[-1].id
    db_session.commit()
    db_session.refresh(fantasy_round)
    return fantasy_round, clubs


def _lineup_payload(
    athletes: list[Athlete],
    module: str = "4-3-3",
    *,
    roles: dict[UUID, str] | None = None,
) -> dict:
    # `roles` sostituisce il ruolo letto dal nome (es. un override di ruolo della lega).
    by_role: dict[str, list[str]] = {"P": [], "D": [], "C": [], "A": []}
    for athlete in athletes:
        prefix = (roles or {}).get(athlete.id, athlete.canonical_name[0])
        by_role[prefix].append(str(athlete.id))
    if module == "4-3-3":
        starters = [
            *by_role["P"][:1],
            *by_role["D"][:4],
            *by_role["C"][:3],
            *by_role["A"][:3],
        ]
    else:
        starters = [
            *by_role["P"][:1],
            *by_role["D"][:3],
            *by_role["C"][:5],
            *by_role["A"][:2],
        ]
    roster_ids = [str(athlete.id) for athlete in athletes]
    remaining_set = set(remaining_roster_for_bench(roster_ids, starters))
    # Panchina attiva valida (1P-3D-3C-3A nei primi 10, v. fantasy_lineups.rules):
    # by_role è già in ordine di rosa per prefisso — qui basta filtrare ai soli
    # id rimasti in panchina e intercalare le quote invece di accodare un
    # ruolo per volta (altrimenti i primi 10 sarebbero tutti P poi D...).
    by_remaining_role = {
        prefix: [item for item in ids if item in remaining_set] for prefix, ids in by_role.items()
    }
    quota = {"P": 1, "D": 3, "C": 3, "A": 3}
    bench = [
        athlete_id
        for prefix in ("P", "D", "C", "A")
        for athlete_id in by_remaining_role[prefix][: quota[prefix]]
    ]
    bench += [
        athlete_id
        for prefix in ("P", "D", "C", "A")
        for athlete_id in by_remaining_role[prefix][quota[prefix] :]
    ]
    return {
        "module": module,
        "starterAthleteIds": starters,
        "benchAthleteIds": bench,
    }


def _register_club_in_competitions(
    db_session: Session, club: Club, competition_ids: list[str]
) -> None:
    """Il club gioca in tutti i campionati della lega (2026).

    Così una rosa tutta su quel club è convalidata davvero (regola dei 3 campionati), come
    lo stato salvato che i test scrivono a mano: le letture della rosa riallineano uno stato
    salvato che la valutazione non conferma (fonte unica dello stato, QA 20/11).
    """
    for raw_competition_id in competition_ids:
        competition_id = UUID(raw_competition_id)
        season = db_session.scalars(
            select(SportSeason).where(
                SportSeason.competition_id == competition_id, SportSeason.year == 2026
            )
        ).first()
        if season is None:
            season = SportSeason(competition_id=competition_id, year=2026, is_current=True)
            db_session.add(season)
            db_session.flush()
        db_session.add(CompetitionSeasonClub(sport_season_id=season.id, club_id=club.id))
    db_session.commit()


def _count_request_queries(call) -> tuple[object, int]:
    engine = auth_dependencies._engine
    assert engine is not None
    count = 0

    def _before_cursor_execute(*_args: object) -> None:
        nonlocal count
        count += 1

    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        response = call()
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)
    return response, count


def test_full_roster_and_lineup_query_counts_are_bounded(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Guard against reintroducing per-player listone/override queries."""
    token, _ = _register_and_login(client, "lineup.query-budget@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Query Budget")
    grouped = _seed_roster_athletes(db_session, id_offset=2_390_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=4),
        id_offset=2_395_000,
        competition_ids=competition_ids,
    )
    # Rosa convalidata davvero: con una convalidata solo a mano (0 campionati) GET /rosa la
    # riallineerebbe e il conteggio misurerebbe la riparazione, non la lettura normale.
    _register_club_in_competitions(db_session, clubs[-1], competition_ids)
    headers = {"Authorization": f"Bearer {token}"}
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers=headers,
        json=_lineup_payload(athletes),
    )
    assert saved.status_code == 200

    roster, roster_queries = _count_request_queries(
        lambda: client.get(f"/leagues/{league_id}/rosa", headers=headers)
    )
    lineup, lineup_queries = _count_request_queries(
        lambda: client.get(
            f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
            headers=headers,
        )
    )

    assert roster.status_code == 200
    assert roster.json()["filledSlots"] == 35
    assert roster_queries <= 25
    assert lineup.status_code == 200
    assert len(lineup.json()["roster"]) == 35
    # Budget alzato di un pugno di query bulk (non per-giocatore) per
    # `compute_round_athlete_scores` (EP-formazione-voti) e per il badge
    # "sostituito" (`_substitution_minutes_for_fixtures`, stessa funzione):
    # stesso numero costante di query indipendentemente dalla dimensione
    # della rosa, non per-giocatore.
    # +1: controllo della sessione sul token (logout immediato, 18/11).
    # +1: avviso di chi è uscito dalla rosa (audit della pulizia all'uscita,
    # fantasy_lineups.departures): una query costante, solo a turno programmato o aperto.
    # +1: lettura della variante del calcolo voti della lega (5/12/2026,
    # `fantasy_ratings.variant_catalog.league_formula_version`): una query costante.
    # 55: +2 query fisse (stima dall'ultima partita, infortuni ufficiali), mai per calciatore.
    assert lineup_queries <= 55


def test_roster_exposes_athlete_photo_url_when_available(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """La foto del calciatore (Athlete.photo_url) arriva fino al roster della formazione."""
    token, _ = _register_and_login(client, "lineup.photo@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Foto Calciatori")
    grouped = _seed_roster_athletes(db_session, id_offset=2_420_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    photographed = grouped["P"][0]
    photographed.photo_url = "https://cdn.example.com/athletes/photo.jpg"
    db_session.commit()

    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=4),
        id_offset=2_425_000,
        competition_ids=competition_ids,
    )
    headers = {"Authorization": f"Bearer {token}"}
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers=headers,
        json=_lineup_payload(athletes),
    )
    assert saved.status_code == 200

    context = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers=headers,
    )
    assert context.status_code == 200
    roster_by_id = {row["athleteId"]: row for row in context.json()["roster"]}
    assert (
        roster_by_id[str(photographed.id)]["photoUrl"]
        == "https://cdn.example.com/athletes/photo.jpg"
    )


def test_broken_stored_names_come_back_repaired_from_listone_rosa_and_lineup(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """QA 21/11: i nomi salvati come li manda il fornitore («D. O&apos;Shea», codifica rovinata,
    controllo C1 rimasto) escono riparati da listone, rosa e formazione, anche se la riga nel
    database non è ancora stata riparata."""
    token, _ = _register_and_login(client, "lineup.names.repaired@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Nomi Riparati")
    grouped = _seed_roster_athletes(db_session, id_offset=2_440_000)
    # La prima lettera resta quella del ruolo: `_lineup_payload` la usa per schierarli.
    broken = {
        grouped["D"][0].id: ("D. O&apos;Shea", "D. O'Shea"),
        grouped["C"][0].id: ("C. JovanoviÄ\x87", "C. Jovanović"),
        grouped["A"][0].id: ("A. Pejičić\x87", "A. Pejičić"),
    }
    for athlete in (grouped["D"][0], grouped["C"][0], grouped["A"][0]):
        athlete.canonical_name = broken[athlete.id][0]
    db_session.commit()
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    expected = {str(athlete_id): fixed for athlete_id, (_, fixed) in broken.items()}

    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=4),
        id_offset=2_445_000,
        competition_ids=competition_ids,
    )
    # Il club dei calciatori gioca nei campionati della lega: così sono nel suo listone.
    _register_club_in_competitions(db_session, clubs[-1], competition_ids)
    headers = {"Authorization": f"Bearer {token}"}
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers=headers,
        json=_lineup_payload(athletes),
    )
    assert saved.status_code == 200, saved.text

    listone = client.get(f"/leagues/{league_id}/listone", headers=headers)
    assert listone.status_code == 200, listone.text
    listone_names = {row["athleteId"]: row["canonicalName"] for row in listone.json()}
    assert {key: listone_names[key] for key in expected} == expected

    rosa = client.get(f"/leagues/{league_id}/rosa", headers=headers)
    assert rosa.status_code == 200, rosa.text
    rosa_names = {slot["athleteId"]: slot["athleteName"] for slot in rosa.json()["slots"]}
    assert {key: rosa_names[key] for key in expected} == expected

    context = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione", headers=headers
    )
    assert context.status_code == 200, context.text
    body = context.json()
    roster_names = {row["athleteId"]: row["athleteName"] for row in body["roster"]}
    assert {key: roster_names[key] for key in expected} == expected
    starter_names = {row["athleteId"]: row["athleteName"] for row in body["lineup"]["starters"]}
    assert {key: starter_names[key] for key in expected} == expected

    # Riparati solo in uscita: la riga salvata resta com'era.
    db_session.expire_all()
    stored = db_session.get(Athlete, grouped["D"][0].id)
    assert stored is not None
    assert stored.canonical_name == "D. O&apos;Shea"


def test_roster_exposes_fantasy_score_for_a_concluded_fixture(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Il voto di un turno concluso arriva sulla rosa di Formazione (EP-formazione-voti),
    non solo su Turni — stesso dato, stesso `compute_round_athlete_scores`."""
    token, _ = _register_and_login(client, "lineup.voti@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Voti Formazione")
    grouped = _seed_roster_athletes(db_session, id_offset=2_430_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=4),
        id_offset=2_435_000,
        competition_ids=competition_ids,
    )
    headers = {"Authorization": f"Bearer {token}"}
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers=headers,
        json=_lineup_payload(athletes),
    )
    assert saved.status_code == 200

    # Il turno "finisce" solo dopo il salvataggio: altrimenti il calciatore
    # risulterebbe già bloccato al momento di schierarlo per la prima volta
    # (`athlete_kickoff_locked`), come farebbe un salvataggio manuale reale.
    fixture = db_session.scalars(
        select(Fixture)
        .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == Fixture.id)
        .where(FantasyRoundFixture.round_id == fantasy_round.id)
    ).first()
    assert fixture is not None
    fixture.status_short = "FT"

    scored_athlete = grouped["A"][0]
    db_session.add(
        PlayerMatchRating(
            fixture_id=fixture.id,
            league_id=UUID(league_id),
            athlete_id=scored_athlete.id,
            athlete_provider_id=scored_athlete.provider_id,
            formula_version=DEFAULT_FORMULA_VERSION,
            role=FantasyRole.A,
            minutes=90,
            eligible=True,
            eligibility_reason="played",
            base=6.0,
            raw_before_clamp=7.5,
            raw=7.5,
            display=7.5,
            fantasy_score=7.5,
            stats_hash=f"hash-{fixture.id}",
        )
    )
    db_session.commit()

    context = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers=headers,
    )
    assert context.status_code == 200
    roster_by_id = {row["athleteId"]: row for row in context.json()["roster"]}
    scored_row = roster_by_id[str(scored_athlete.id)]
    assert scored_row["fantasyScore"] == 7.5

    unscored_row = roster_by_id[str(grouped["A"][1].id)]
    assert unscored_row["fantasyScore"] is None
    other = grouped["P"][1]
    assert roster_by_id[str(other.id)]["photoUrl"] is None


def test_save_valid_module_and_reject_incompatible(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.ok@example.com")
    outsider, _ = _register_and_login(client, "lineup.out@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Formazione")
    rosa = client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    assert rosa.status_code == 200

    grouped = _seed_roster_athletes(db_session, id_offset=2_400_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    cutoff = datetime.now(UTC) + timedelta(hours=4)
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=cutoff,
        extra_kickoff=cutoff,
        id_offset=2_410_000,
        competition_ids=competition_ids,
    )

    forbidden = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {outsider}"},
    )
    assert forbidden.status_code == 403

    empty = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert empty.status_code == 200
    body = empty.json()
    assert body["lineup"] is None
    assert body["draft"] is None
    assert body["previousLineup"] is None
    assert body["copyAvailable"] is False
    assert body["modificationAllowed"] is True
    assert body["maxAutomaticSubstitutions"] == 5
    assert body["maxTacticalMoves"] == 3
    assert body["tacticalMovesUsed"] == 0
    assert body["tacticalMovesRemaining"] == 3
    assert len(body["modules"]) == 7

    payload_433 = _lineup_payload(athletes, "4-3-3")
    invalid = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={**payload_433, "module": "3-5-2"},
    )
    assert invalid.status_code == 400
    assert invalid.json()["code"] == "module_role_mismatch"
    assert "3-5-2" in invalid.json()["message"]

    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload_433,
    )
    assert saved.status_code == 200
    saved_body = saved.json()
    assert saved_body["lineup"]["module"] == "4-3-3"
    assert saved_body["lineup"]["revision"] == 1
    assert len(saved_body["lineup"]["starters"]) == 11
    assert len(saved_body["lineup"]["bench"]) == 24
    assert saved_body["issues"] == []

    audit = db_session.scalars(
        select(LeagueAuditEvent).where(
            LeagueAuditEvent.league_id == UUID(league_id),
            LeagueAuditEvent.action == LeagueAuditAction.FANTASY_LINEUP_SAVED,
        )
    ).all()
    assert len(audit) == 1


def _set_athlete_club(
    db_session: Session,
    athlete: Athlete,
    club: Club,
    *,
    season_year: int = 2026,
) -> None:
    assignment = db_session.scalars(
        select(RoleAssignment).where(
            RoleAssignment.athlete_id == athlete.id,
            RoleAssignment.season_year == season_year,
        )
    ).one()
    assignment.club_id = club.id
    db_session.commit()


def _round_fixtures(db_session: Session, round_id: UUID) -> list[Fixture]:
    links = db_session.scalars(
        select(FantasyRoundFixture)
        .where(FantasyRoundFixture.round_id == round_id)
        .order_by(FantasyRoundFixture.created_at.asc())
    ).all()
    fixtures: list[Fixture] = []
    for link in links:
        fixture = db_session.get(Fixture, link.fixture_id)
        assert fixture is not None
        fixtures.append(fixture)
    return fixtures


def test_server_rejects_scheduled_turn_unmapped_players_stay_editable(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.late@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Cutoff")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=2_500_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    rome = ZoneInfo("Europe/Rome")
    past_local = datetime.now(rome) - timedelta(hours=1)
    past_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=past_local,
        extra_kickoff=past_local,
        id_offset=2_510_000,
        competition_ids=competition_ids,
        map_unmapped=False,
    )
    # Senza club non c'è partita nel turno: chi non gioca non può essere titolare.
    late = client.put(
        f"/leagues/{league_id}/turni/{past_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=_lineup_payload(athletes),
    )
    assert late.status_code == 400
    assert late.json()["code"] == "player_unavailable"

    scheduled = FantasyRound(
        league_id=UUID(league_id),
        number=2,
        kind=FantasyTurnKind.MIDWEEK,
        window_start_at=datetime.now(UTC) + timedelta(days=2),
        window_end_at=datetime.now(UTC) + timedelta(days=5),
        cutoff_at=datetime.now(UTC) + timedelta(days=3),
        status=FantasyTurnStatus.SCHEDULED,
        generated_at=datetime.now(UTC),
    )
    db_session.add(scheduled)
    db_session.commit()
    db_session.refresh(scheduled)
    too_early = client.put(
        f"/leagues/{league_id}/turni/{scheduled.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=_lineup_payload(athletes),
    )
    assert too_early.status_code == 400
    assert too_early.json()["code"] == "turn_not_open"


def test_progressive_kickoff_lock_future_players_remain_editable(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.lock@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Lock Progressivo")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=2_700_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    rome = ZoneInfo("Europe/Rome")
    first_kickoff = datetime.now(UTC) + timedelta(hours=2)
    later_kickoff = datetime.now(rome) + timedelta(hours=5)
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=first_kickoff,
        extra_kickoff=later_kickoff,
        id_offset=2_710_000,
        competition_ids=competition_ids,
    )
    assert len(clubs) >= 4
    locked_gk = grouped["P"][0]
    future_mid = grouped["C"][0]
    bench_mid = grouped["C"][3]
    _set_athlete_club(db_session, locked_gk, clubs[0])
    _set_athlete_club(db_session, future_mid, clubs[2])
    _set_athlete_club(db_session, bench_mid, clubs[2])

    payload = _lineup_payload(athletes, "4-3-3")
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert saved.status_code == 200

    fixtures = _round_fixtures(db_session, fantasy_round.id)
    assert len(fixtures) == 2
    first_fixture = next(item for item in fixtures if item.home_club_id == clubs[0].id)
    later_fixture = next(item for item in fixtures if item.home_club_id == clubs[2].id)
    first_fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    first_fixture.status_short = "1H"
    db_session.commit()

    context = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert context.status_code == 200
    body = context.json()
    assert body["modificationAllowed"] is True
    assert "serverNow" in body
    roster_by_id = {row["athleteId"]: row for row in body["roster"]}
    assert roster_by_id[str(locked_gk.id)]["locked"] is True
    assert roster_by_id[str(future_mid.id)]["locked"] is False

    moved_locked = list(payload["starterAthleteIds"])
    moved_locked[0] = str(grouped["P"][1].id)
    # Stesso posto del P promosso (non in coda): qui si testa il rifiuto per
    # kickoff bloccato, non la regola "panchina attiva" — appendere in coda
    # toglierebbe il portiere dai primi 10 della panchina.
    locked_bench = [item for item in payload["benchAthleteIds"] if item != str(grouped["P"][1].id)]
    locked_bench.insert(0, str(locked_gk.id))
    rejected = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": moved_locked,
            "benchAthleteIds": locked_bench,
        },
    )
    assert rejected.status_code == 400
    assert rejected.json()["code"] == "athlete_kickoff_locked"

    swapped_starters = list(payload["starterAthleteIds"])
    c_index = swapped_starters.index(str(future_mid.id))
    swapped_starters[c_index] = str(bench_mid.id)
    # Stesso posto del centrocampista promosso (non in coda): la panchina
    # resta con 3 centrocampisti nei primi 10 ("panchina attiva").
    swapped_bench = list(payload["benchAthleteIds"])
    swapped_bench[swapped_bench.index(str(bench_mid.id))] = str(future_mid.id)
    allowed = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": swapped_starters,
            "benchAthleteIds": swapped_bench,
        },
    )
    assert allowed.status_code == 200
    assert allowed.json()["lineup"]["revision"] == 2
    assert allowed.json()["tacticalMovesUsed"] == 1
    assert allowed.json()["tacticalMovesRemaining"] == 2

    # Simultaneous kickoff: the remaining future fixture locks at the same instant.
    later_fixture.kickoff_at = first_fixture.kickoff_at
    later_fixture.status_short = "NS"
    db_session.commit()
    simultaneous = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert simultaneous.status_code == 400
    assert simultaneous.json()["code"] == "athlete_kickoff_locked"


def test_ordered_bench_persists_and_locked_order_is_rejected(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.bench@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Panchina")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=2_800_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    rome = ZoneInfo("Europe/Rome")
    first_kickoff = datetime.now(UTC) + timedelta(hours=2)
    later_kickoff = datetime.now(rome) + timedelta(hours=5)
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=first_kickoff,
        extra_kickoff=later_kickoff,
        id_offset=2_810_000,
        competition_ids=competition_ids,
    )
    payload = _lineup_payload(athletes, "4-3-3")
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert saved.status_code == 200
    original_ids = [row["athleteId"] for row in saved.json()["lineup"]["bench"]]
    saved_orders = [row["sortOrder"] for row in saved.json()["lineup"]["bench"]]
    assert saved_orders == list(range(len(original_ids)))
    assert len(original_ids) >= 2

    reordered = list(original_ids)
    reordered[0], reordered[1] = reordered[1], reordered[0]
    allowed = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": payload["starterAthleteIds"],
            "benchAthleteIds": reordered,
        },
    )
    assert allowed.status_code == 200
    saved_rows = sorted(allowed.json()["lineup"]["bench"], key=lambda row: row["sortOrder"])
    saved_bench = [row["athleteId"] for row in saved_rows]
    assert saved_bench == reordered
    assert allowed.json()["maxAutomaticSubstitutions"] == 5

    locked_bench_player = grouped["P"][1]
    future_bench_player = grouped["P"][2]
    _set_athlete_club(db_session, locked_bench_player, clubs[0])
    _set_athlete_club(db_session, future_bench_player, clubs[2])
    fixtures = _round_fixtures(db_session, fantasy_round.id)
    first_fixture = next(item for item in fixtures if item.home_club_id == clubs[0].id)
    later_fixture = next(item for item in fixtures if item.home_club_id == clubs[2].id)
    first_fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    first_fixture.status_short = "1H"
    db_session.commit()

    locked_id = str(locked_bench_player.id)
    future_id = str(future_bench_player.id)
    crossed = list(reordered)
    locked_index = crossed.index(locked_id)
    future_index = crossed.index(future_id)
    crossed[locked_index], crossed[future_index] = crossed[future_index], crossed[locked_index]
    rejected = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": payload["starterAthleteIds"],
            "benchAthleteIds": crossed,
        },
    )
    assert rejected.status_code == 400
    assert rejected.json()["code"] == "bench_order_locked"

    # Simultaneous kickoffs lock both remaining bench keepers together.
    later_fixture.kickoff_at = first_fixture.kickoff_at
    later_fixture.status_short = "NS"
    db_session.commit()
    simultaneous = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": payload["starterAthleteIds"],
            "benchAthleteIds": crossed,
        },
    )
    assert simultaneous.status_code == 400
    assert simultaneous.json()["code"] == "bench_order_locked"


def test_unvalidated_roster_is_rejected(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.rosa@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Rosa Invalida")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    cutoff = datetime.now(UTC) + timedelta(hours=3)
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=cutoff,
        id_offset=2_610_000,
        competition_ids=competition_ids,
    )
    response = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={"module": "4-3-3", "starterAthleteIds": [], "benchAthleteIds": []},
    )
    assert response.status_code == 400
    assert response.json()["code"] == "roster_not_validated"


def _swap_starter_with_bench(payload: dict, starter_id: str, bench_id: str) -> dict:
    starters = list(payload["starterAthleteIds"])
    bench = list(payload["benchAthleteIds"])
    starters[starters.index(starter_id)] = bench_id
    # Stesso posto del panchinaro promosso (non in coda): non deve rompere
    # la quota per ruolo nei primi 10 della panchina ("panchina attiva").
    bench[bench.index(bench_id)] = starter_id
    return {
        "module": payload["module"],
        "starterAthleteIds": starters,
        "benchAthleteIds": bench,
    }


def test_fourth_tactical_move_is_rejected_and_locked_players_stay_frozen(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.moves@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Mosse")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=2_900_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    rome = ZoneInfo("Europe/Rome")
    first_kickoff = datetime.now(UTC) + timedelta(hours=2)
    later_kickoff = datetime.now(rome) + timedelta(hours=5)
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=first_kickoff,
        extra_kickoff=later_kickoff,
        id_offset=2_910_000,
        competition_ids=competition_ids,
    )
    locked_gk = grouped["P"][0]
    starter_mid = grouped["C"][0]
    bench_mids = grouped["C"][3:7]
    _set_athlete_club(db_session, locked_gk, clubs[0])
    _set_athlete_club(db_session, starter_mid, clubs[2])
    for mid in bench_mids:
        _set_athlete_club(db_session, mid, clubs[2])

    payload = _lineup_payload(athletes, "4-3-3")
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert saved.status_code == 200
    assert saved.json()["tacticalMovesUsed"] == 0

    fixtures = _round_fixtures(db_session, fantasy_round.id)
    first_fixture = next(item for item in fixtures if item.home_club_id == clubs[0].id)
    later_fixture = next(item for item in fixtures if item.home_club_id == clubs[2].id)
    first_fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    first_fixture.status_short = "1H"
    db_session.commit()

    moved_locked = list(payload["starterAthleteIds"])
    moved_locked[0] = str(grouped["P"][1].id)
    locked_bench = list(payload["benchAthleteIds"])
    locked_bench[locked_bench.index(str(grouped["P"][1].id))] = str(locked_gk.id)
    rejected_lock = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": moved_locked,
            "benchAthleteIds": locked_bench,
        },
    )
    assert rejected_lock.status_code == 400
    assert rejected_lock.json()["code"] == "athlete_kickoff_locked"

    current = {
        "module": "4-3-3",
        "starterAthleteIds": list(payload["starterAthleteIds"]),
        "benchAthleteIds": list(payload["benchAthleteIds"]),
    }
    current_starter = str(starter_mid.id)
    for index, bench_mid in enumerate(bench_mids[:3]):
        nxt = _swap_starter_with_bench(current, current_starter, str(bench_mid.id))
        response = client.put(
            f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
            headers={"Authorization": f"Bearer {token}"},
            json=nxt,
        )
        assert response.status_code == 200
        assert response.json()["tacticalMovesUsed"] == index + 1
        assert response.json()["tacticalMovesRemaining"] == 3 - (index + 1)
        current_starter = str(bench_mid.id)
        current = nxt

    fourth = _swap_starter_with_bench(current, current_starter, str(bench_mids[3].id))
    exhausted = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=fourth,
    )
    assert exhausted.status_code == 400
    assert exhausted.json()["code"] == "tactical_moves_exhausted"

    later_fixture.kickoff_at = first_fixture.kickoff_at
    later_fixture.status_short = "NS"
    db_session.commit()
    simultaneous = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=fourth,
    )
    assert simultaneous.status_code == 400
    assert simultaneous.json()["code"] in {"tactical_moves_exhausted", "athlete_kickoff_locked"}

    context = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert context.status_code == 200
    body = context.json()
    assert body["tacticalMovesUsed"] == 3
    assert body["tacticalMovesRemaining"] == 0
    assert len(body["tacticalMoves"]) == 3
    assert body["lineup"]["revision"] == 4

    audit = db_session.scalars(
        select(LeagueAuditEvent).where(
            LeagueAuditEvent.league_id == UUID(league_id),
            LeagueAuditEvent.action == LeagueAuditAction.FANTASY_TACTICAL_MOVE_APPLIED,
        )
    ).all()
    assert len(audit) == 3


def test_copy_previous_lineup_revalidates_roster_and_rejects_out_of_time(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.copy@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Copia")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=3_000_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    rome = ZoneInfo("Europe/Rome")
    cutoff = datetime.now(UTC) + timedelta(hours=6)
    round_one, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=cutoff,
        extra_kickoff=cutoff,
        id_offset=3_010_000,
        competition_ids=competition_ids,
        number=1,
    )
    payload = _lineup_payload(athletes, "4-3-3")
    saved = client.put(
        f"/leagues/{league_id}/turni/{round_one.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert saved.status_code == 200

    missing = client.post(
        f"/leagues/{league_id}/turni/{round_one.id}/formazione/copia",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert missing.status_code == 400
    assert missing.json()["code"] == "previous_lineup_not_found"

    later_kickoff = datetime.now(rome) + timedelta(hours=8)
    round_two, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=4),
        extra_kickoff=later_kickoff,
        id_offset=3_020_000,
        competition_ids=competition_ids,
        number=2,
    )
    copied = client.post(
        f"/leagues/{league_id}/turni/{round_two.id}/formazione/copia",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert copied.status_code == 200
    copied_body = copied.json()
    assert copied_body["lineup"] is None
    assert copied_body["draft"] is not None
    assert copied_body["draft"]["module"] == "4-3-3"
    assert copied_body["draft"]["copySourceRoundNumber"] == 1
    assert copied_body["previousLineup"]["roundNumber"] == 1
    assert copied_body["tacticalMovesUsed"] == 0
    assert copied_body["copyAvailable"] is True

    dropped_starter = payload["starterAthleteIds"][4]
    team = db_session.scalars(
        select(FantasyTeam).where(FantasyTeam.league_id == UUID(league_id))
    ).one()
    slot = db_session.scalars(
        select(FantasyRosterSlot).where(
            FantasyRosterSlot.fantasy_team_id == team.id,
            FantasyRosterSlot.athlete_id == UUID(dropped_starter),
        )
    ).one()
    replacement = Athlete(provider_id=3_030_001, canonical_name="D extra")
    db_session.add(replacement)
    db_session.flush()
    db_session.add(
        RoleAssignment(
            athlete_id=replacement.id,
            season_year=2026,
            role=FantasyRole.D,
            mapping_version="v1.0.0",
            provider_position_raw="D",
        )
    )
    slot.athlete_id = replacement.id
    db_session.commit()

    recopied = client.post(
        f"/leagues/{league_id}/turni/{round_two.id}/formazione/copia",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert recopied.status_code == 200
    recopied_body = recopied.json()
    assert any(
        issue["code"] == "copied_athlete_not_in_roster" for issue in recopied_body["copyIssues"]
    )
    assert dropped_starter not in recopied_body["draft"]["starterAthleteIds"]
    assert str(replacement.id) in recopied_body["draft"]["benchAthleteIds"]

    locked_gk = grouped["P"][0]
    _set_athlete_club(db_session, locked_gk, clubs[0])
    fixtures = _round_fixtures(db_session, round_two.id)
    first_fixture = next(item for item in fixtures if item.home_club_id == clubs[0].id)
    later_fixture = next(item for item in fixtures if item.home_club_id == clubs[2].id)
    first_fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    first_fixture.status_short = "1H"
    later_fixture.kickoff_at = first_fixture.kickoff_at
    later_fixture.status_short = "NS"
    db_session.commit()

    unavailable = client.post(
        f"/leagues/{league_id}/turni/{round_two.id}/formazione/copia",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert unavailable.status_code == 200
    unavailable_body = unavailable.json()
    # Primo blocco del turno 2 raggiunto senza formazione confermata: arriva subito quella
    # automatica, la copia del turno 1 (voce 6.7 del 28/11: non più «a zero» per il titolare
    # uscito dalla rosa). Il portiere bloccato vi è già titolare confermato, quindi la copia lo
    # tiene e non lo segnala come non disponibile. Il posto del difensore uscito resta vuoto: i
    # panchinari di questo test non hanno una partita nel turno (non prendono il voto), quindi
    # la regola di inizio turno non ha nessuno da far entrare.
    auto_lineup = unavailable_body["lineup"]
    assert auto_lineup is not None
    assert auto_lineup["autoResolutionSource"] == "previous_round"
    auto_starters = [player["athleteId"] for player in auto_lineup["starters"]]
    assert str(locked_gk.id) in auto_starters
    assert dropped_starter not in auto_starters
    assert len(auto_starters) == 10
    assert str(locked_gk.id) in unavailable_body["draft"]["starterAthleteIds"]
    assert dropped_starter not in unavailable_body["draft"]["starterAthleteIds"]
    assert not any(
        issue["code"] == "copied_athlete_unavailable" for issue in unavailable_body["copyIssues"]
    )

    confirmed = client.put(
        f"/leagues/{league_id}/turni/{round_two.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert confirmed.status_code == 400
    assert confirmed.json()["code"] in {"athlete_kickoff_locked", "athlete_not_in_roster"}

    scheduled = FantasyRound(
        league_id=UUID(league_id),
        number=3,
        kind=FantasyTurnKind.MIDWEEK,
        window_start_at=datetime.now(UTC) + timedelta(days=2),
        window_end_at=datetime.now(UTC) + timedelta(days=5),
        cutoff_at=datetime.now(UTC) + timedelta(days=3),
        status=FantasyTurnStatus.SCHEDULED,
        generated_at=datetime.now(UTC),
    )
    db_session.add(scheduled)
    db_session.commit()
    db_session.refresh(scheduled)
    too_early = client.post(
        f"/leagues/{league_id}/turni/{scheduled.id}/formazione/copia",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert too_early.status_code == 400
    assert too_early.json()["code"] == "turn_not_open"

    copy_audit = db_session.scalars(
        select(LeagueAuditEvent).where(
            LeagueAuditEvent.league_id == UUID(league_id),
            LeagueAuditEvent.action == LeagueAuditAction.FANTASY_LINEUP_COPIED,
        )
    ).all()
    assert len(copy_audit) >= 1


def test_lineup_draft_allows_incomplete_and_rejects_out_of_time(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.draft@example.com")
    outsider, _ = _register_and_login(client, "lineup.draft.out@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Bozza")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=3_100_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    cutoff = datetime.now(UTC) + timedelta(hours=5)
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=cutoff,
        id_offset=3_110_000,
        competition_ids=competition_ids,
    )
    payload = _lineup_payload(athletes, "4-3-3")
    incomplete = {
        "module": "4-3-3",
        "starterAthleteIds": [*payload["starterAthleteIds"][:4], "", "", "", "", "", "", ""],
        "benchAthleteIds": payload["benchAthleteIds"][:3],
    }
    forbidden = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione/bozza",
        headers={"Authorization": f"Bearer {outsider}"},
        json=incomplete,
    )
    assert forbidden.status_code == 403

    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione/bozza",
        headers={"Authorization": f"Bearer {token}"},
        json=incomplete,
    )
    assert saved.status_code == 200
    body = saved.json()
    assert body["lineup"] is None
    assert body["draft"]["module"] == "4-3-3"
    assert body["draft"]["starterAthleteIds"].count("") >= 7
    assert body["tacticalMovesUsed"] == 0

    empty = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione/bozza",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": [""] * 11,
            "benchAthleteIds": payload["benchAthleteIds"][:3],
        },
    )
    assert empty.status_code == 400
    assert empty.json()["code"] == "draft_empty"

    duplicate = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione/bozza",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": [payload["starterAthleteIds"][0], payload["starterAthleteIds"][0]],
            "benchAthleteIds": [],
        },
    )
    assert duplicate.status_code == 400
    assert duplicate.json()["code"] == "duplicate_athlete"

    scheduled = FantasyRound(
        league_id=UUID(league_id),
        number=2,
        kind=FantasyTurnKind.MIDWEEK,
        window_start_at=datetime.now(UTC) + timedelta(days=2),
        window_end_at=datetime.now(UTC) + timedelta(days=5),
        cutoff_at=datetime.now(UTC) + timedelta(days=3),
        status=FantasyTurnStatus.SCHEDULED,
        generated_at=datetime.now(UTC),
    )
    db_session.add(scheduled)
    db_session.commit()
    db_session.refresh(scheduled)
    too_early = client.put(
        f"/leagues/{league_id}/turni/{scheduled.id}/formazione/bozza",
        headers={"Authorization": f"Bearer {token}"},
        json=incomplete,
    )
    assert too_early.status_code == 400
    assert too_early.json()["code"] == "turn_not_open"

    # QA 18/11: nemmeno la cancellazione della bozza a turno non aperto.
    discard_too_early = client.delete(
        f"/leagues/{league_id}/turni/{scheduled.id}/formazione/bozza",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert discard_too_early.status_code == 400
    assert discard_too_early.json()["code"] == "turn_not_open"

    # QA 18/11: la bozza può essere incompleta ma non oltre i massimi.
    by_role: dict[str, list[str]] = {"P": [], "D": [], "C": [], "A": []}
    for athlete in athletes:
        by_role[athlete.canonical_name[0]].append(str(athlete.id))
    over_limits = [
        (
            [*payload["starterAthleteIds"], payload["benchAthleteIds"][0]],
            "starter_count_invalid",
        ),
        ([by_role["P"][0], by_role["P"][1], *by_role["D"][:2]], "goalkeeper_count_invalid"),
        ([by_role["P"][0], *by_role["D"][:5]], "module_role_mismatch"),
    ]
    for starters, code in over_limits:
        bench = [item for item in payload["benchAthleteIds"] if item not in starters][:3]
        rejected = client.put(
            f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione/bozza",
            headers={"Authorization": f"Bearer {token}"},
            json={"module": "4-3-3", "starterAthleteIds": starters, "benchAthleteIds": bench},
        )
        assert rejected.status_code == 400, (code, rejected.text)
        assert rejected.json()["code"] == code

    draft_audit = db_session.scalars(
        select(LeagueAuditEvent).where(
            LeagueAuditEvent.league_id == UUID(league_id),
            LeagueAuditEvent.action == LeagueAuditAction.FANTASY_LINEUP_DRAFT_SAVED,
        )
    ).all()
    assert len(draft_audit) == 1


def test_postponement_after_kickoff_keeps_lock_and_tactical_moves(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, user_id = _register_and_login(client, "lineup.postpone@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Rinvio Formazione")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=3_200_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    first_kickoff = datetime.now(UTC) + timedelta(hours=2)
    later_kickoff = datetime.now(UTC) + timedelta(hours=5)
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=first_kickoff,
        extra_kickoff=later_kickoff,
        id_offset=3_210_000,
        competition_ids=competition_ids,
    )
    locked_gk = grouped["P"][0]
    future_mid = grouped["C"][0]
    bench_mid = grouped["C"][3]
    _set_athlete_club(db_session, locked_gk, clubs[0])
    _set_athlete_club(db_session, future_mid, clubs[2])
    _set_athlete_club(db_session, bench_mid, clubs[2])

    payload = _lineup_payload(athletes, "4-3-3")
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert saved.status_code == 200

    fixtures = _round_fixtures(db_session, fantasy_round.id)
    first_fixture = next(item for item in fixtures if item.home_club_id == clubs[0].id)
    first_fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    first_fixture.status_short = "NS"
    db_session.commit()

    swapped_starters = list(payload["starterAthleteIds"])
    c_index = swapped_starters.index(str(future_mid.id))
    swapped_starters[c_index] = str(bench_mid.id)
    swapped_bench = list(payload["benchAthleteIds"])
    swapped_bench[swapped_bench.index(str(bench_mid.id))] = str(future_mid.id)
    moved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": swapped_starters,
            "benchAthleteIds": swapped_bench,
        },
    )
    assert moved.status_code == 200
    assert moved.json()["tacticalMovesUsed"] == 1

    first_fixture.kickoff_at = datetime.now(UTC) + timedelta(days=2)
    first_fixture.status_short = "PST"
    db_session.commit()

    # EP-turni-automazione: il ricalcolo cutoff è ora azione da operatore.
    from auth.models.user import User
    from database.enums import PlatformRole

    operator = db_session.get(User, user_id)
    assert operator is not None
    operator.platform_role = PlatformRole.OPERATOR
    db_session.commit()

    recalc = client.post(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/ricalcola-cutoff",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert recalc.status_code == 200

    context = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert context.status_code == 200
    body = context.json()
    roster_by_id = {row["athleteId"]: row for row in body["roster"]}
    assert roster_by_id[str(locked_gk.id)]["locked"] is True
    assert roster_by_id[str(locked_gk.id)]["lockLatched"] is True
    assert body["tacticalMovesUsed"] == 1
    assert body["tacticalMovesRemaining"] == 2

    moved_locked = list(swapped_starters)
    moved_locked[0] = str(grouped["P"][1].id)
    locked_bench = [item for item in swapped_bench if item != str(grouped["P"][1].id)]
    locked_bench.append(str(locked_gk.id))
    rejected = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "module": "4-3-3",
            "starterAthleteIds": moved_locked,
            "benchAthleteIds": locked_bench,
        },
    )
    assert rejected.status_code == 400
    assert rejected.json()["code"] == "athlete_kickoff_locked"

    after = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert after.json()["tacticalMovesUsed"] == 1


def test_postponement_before_kickoff_keeps_player_editable(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.postpone.before@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Rinvio Prima")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=2_920_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    first_kickoff = datetime.now(UTC) + timedelta(hours=3)
    later_kickoff = datetime.now(UTC) + timedelta(hours=6)
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=first_kickoff,
        extra_kickoff=later_kickoff,
        id_offset=2_930_000,
        competition_ids=competition_ids,
    )
    first_gk = grouped["P"][0]
    _set_athlete_club(db_session, first_gk, clubs[0])

    payload = _lineup_payload(athletes, "4-3-3")
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert saved.status_code == 200

    fixtures = _round_fixtures(db_session, fantasy_round.id)
    first_fixture = next(item for item in fixtures if item.home_club_id == clubs[0].id)
    first_fixture.kickoff_at = datetime.now(UTC) + timedelta(hours=8)
    first_fixture.status_short = "PST"
    db_session.commit()

    context = client.get(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert context.status_code == 200
    roster_by_id = {row["athleteId"]: row for row in context.json()["roster"]}
    assert roster_by_id[str(first_gk.id)]["locked"] is False
    assert roster_by_id[str(first_gk.id)]["lockLatched"] is False

    moved = list(payload["starterAthleteIds"])
    moved[0] = str(grouped["P"][1].id)
    bench = [item for item in payload["benchAthleteIds"] if item != str(grouped["P"][1].id)]
    bench.append(str(first_gk.id))
    allowed = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json={"module": "4-3-3", "starterAthleteIds": moved, "benchAthleteIds": bench},
    )
    assert allowed.status_code == 200
    assert allowed.json()["tacticalMovesUsed"] == 0


def test_athlete_kickoffs_for_update_locks_the_fixture_row_until_commit(
    client: TestClient,
    db_session: Session,
    db_url: str,
    competition_ids: list[str],
) -> None:
    """B5: il caso reale non è tra due save, è un kickoff che cambia mentre UN
    save è già in corso. `save_my_lineup` ora legge lo stato della partita con
    `_athlete_kickoffs(..., for_update=True)`, che blocca a riga la fixture
    coinvolta finché la richiesta non fa commit: un aggiornamento concorrente
    (es. lo scheduler dati sportivi) non può più intrufolarsi tra la lettura e
    il salvataggio, deve semplicemente attendere.

    Verifichiamo il meccanismo di blocco direttamente a livello di database:
    più affidabile che orchestrare due thread reali contro un'API HTTP, e
    prova la stessa cosa — che il lock di riga è davvero preso e mantenuto.
    """
    from sqlalchemy import text
    from sqlalchemy.exc import OperationalError

    from fantasy_lineups.service import FantasyLineupService

    token, _ = _register_and_login(client, "lineup.race.kickoff@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Corsa Kickoff")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=3_400_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)

    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=2),
        id_offset=3_410_000,
        competition_ids=competition_ids,
    )
    bench_gk = grouped["P"][1]
    _set_athlete_club(db_session, bench_gk, clubs[0])

    payload = _lineup_payload(athletes, "4-3-3")
    saved = client.put(
        f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
        headers={"Authorization": f"Bearer {token}"},
        json=payload,
    )
    assert saved.status_code == 200

    fixtures = _round_fixtures(db_session, fantasy_round.id)
    bench_gk_fixture_id = next(item.id for item in fixtures if item.home_club_id == clubs[0].id)

    # Sessione "salvataggio": legge lo stato della partita con for_update=True
    # e NON fa commit subito — imita il salvataggio rimasto a metà, con il
    # lock ancora in mano.
    service = FantasyLineupService(db_session)
    service._athlete_kickoffs(
        round_id=fantasy_round.id,
        season_year=2026,
        athlete_ids=[bench_gk.id],
        for_update=True,
    )

    # Sessione "scheduler concorrente": prova a segnare la partita come
    # iniziata mentre il salvataggio è ancora aperto. Con un lock_timeout
    # breve, deve fallire per contesa — non riuscire silenziosamente.
    writer_engine = create_engine_for_url(db_url)
    writer_session = create_session_factory(writer_engine)()
    try:
        writer_session.execute(text("SET lock_timeout = '300ms'"))
        fixture = writer_session.get(Fixture, bench_gk_fixture_id)
        assert fixture is not None
        fixture.status_short = "1H"
        with pytest.raises(OperationalError):
            writer_session.commit()
        writer_session.rollback()

        # Il "salvataggio" finisce e rilascia il lock.
        db_session.commit()

        # Ora la stessa scrittura concorrente deve poter procedere: non è un
        # deadlock permanente, solo una serializzazione corretta.
        fixture = writer_session.get(Fixture, bench_gk_fixture_id)
        assert fixture is not None
        fixture.status_short = "1H"
        writer_session.commit()
    finally:
        writer_session.close()
        writer_engine.dispose()

    db_session.expire_all()
    persisted = db_session.get(Fixture, bench_gk_fixture_id)
    assert persisted is not None
    assert persisted.status_short == "1H"


def test_concurrent_identical_lineup_saves_produce_single_revision(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """EP12-02: N richieste concorrenti che salvano la STESSA formazione per la
    stessa squadra/turno devono produrre un solo submission con revision=1 e un
    solo evento di audit, senza righe LineupPlayer duplicate. Il lock a riga su
    FantasyRound/FantasyTeam (``_load_round``/``_lock_team_for_membership``)
    serializza le richieste; la seconda in poi trova già salvata la stessa
    formazione (stessa signature) e ritorna senza incrementare la revision.
    """
    token, _ = _register_and_login(client, "lineup.conc@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Concorrenza Formazione")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=2_950_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    # Le partite lasciate dai test precedenti nei campionati della lega possono far generare
    # da sola, alla creazione, un turno 1: il turno del test prende il numero successivo.
    last_number = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    cutoff = datetime.now(UTC) + timedelta(hours=4)
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=cutoff,
        id_offset=2_960_000,
        competition_ids=competition_ids,
        number=(last_number or 0) + 1,
    )
    payload = _lineup_payload(athletes, "4-3-3")

    def _save(_index: int) -> int:
        response = client.put(
            f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione",
            headers={"Authorization": f"Bearer {token}"},
            json=payload,
        )
        return response.status_code

    with ThreadPoolExecutor(max_workers=6) as pool:
        statuses = list(pool.map(_save, range(6)))

    assert statuses.count(200) == 6

    team = db_session.scalars(
        select(FantasyTeam).where(FantasyTeam.league_id == UUID(league_id))
    ).one()
    submissions = db_session.scalars(
        select(LineupSubmission).where(
            LineupSubmission.round_id == fantasy_round.id,
            LineupSubmission.fantasy_team_id == team.id,
        )
    ).all()
    assert len(submissions) == 1
    submission = submissions[0]
    assert submission.revision == 1

    player_athlete_ids = db_session.scalars(
        select(LineupPlayer.athlete_id).where(LineupPlayer.submission_id == submission.id)
    ).all()
    assert len(player_athlete_ids) == len(set(player_athlete_ids)) == 35

    saved_count = db_session.scalar(
        select(func.count(LeagueAuditEvent.id)).where(
            LeagueAuditEvent.league_id == UUID(league_id),
            LeagueAuditEvent.action == LeagueAuditAction.FANTASY_LINEUP_SAVED,
        )
    )
    assert saved_count == 1


def test_saving_the_lineup_discards_the_older_draft(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.draft.discard@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Bozza Scartata")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=9_700_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    # Quando gira insieme agli altri, la lega può avere già il turno 1 (creato in
    # automatico): si usa il primo numero libero invece di un turno 1 duplicato.
    last_number = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=9_710_000,
        competition_ids=competition_ids,
        number=(last_number or 0) + 1,
    )
    payload = _lineup_payload(athletes, "4-3-3")
    headers = {"Authorization": f"Bearer {token}"}
    base = f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione"

    draft = client.put(
        f"{base}/bozza",
        headers=headers,
        json={
            "module": "4-3-3",
            "starterAthleteIds": [*payload["starterAthleteIds"][:4], *[""] * 7],
            "benchAthleteIds": payload["benchAthleteIds"][:3],
        },
    )
    assert draft.status_code == 200
    assert draft.json()["draft"] is not None

    saved = client.put(base, headers=headers, json=payload)
    assert saved.status_code == 200
    assert saved.json()["draft"] is None
    assert client.get(base, headers=headers).json()["draft"] is None


def test_starter_bench_swap_with_a_locked_player_lower_on_the_bench_counts_one_move(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Caso reale del pilota: scambio attaccante titolare <-> attaccante in panchina mentre
    più in basso c'è un panchinaro la cui partita è già iniziata. Prima veniva rifiutato
    (`bench_order_locked`); ora passa e consuma una mossa, anche per l'operatore."""
    token, user_id = _register_and_login(client, "lineup.swap.locked@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Scambio Bloccati")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=9_720_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    # Con il DB condiviso la lega può avere già turni generati dalle partite di altri test.
    existing_rounds = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=2),
        extra_kickoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=9_730_000,
        competition_ids=competition_ids,
        number=(existing_rounds or 0) + 1,
    )
    headers = {"Authorization": f"Bearer {token}"}
    base = f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione"
    payload = _lineup_payload(athletes, "4-3-3")
    by_id = {str(athlete.id): athlete for athlete in athletes}

    starter_forward = payload["starterAthleteIds"][-1]
    bench_forwards = [
        item for item in payload["benchAthleteIds"] if by_id[item].canonical_name.startswith("A")
    ]
    locked_tail = next(
        by_id[item]
        for item in reversed(payload["benchAthleteIds"])
        if not by_id[item].canonical_name.startswith("A")
    )
    assert payload["benchAthleteIds"].index(str(locked_tail.id)) > payload["benchAthleteIds"].index(
        bench_forwards[0]
    )
    _set_athlete_club(db_session, locked_tail, clubs[0])
    for item in [starter_forward, *bench_forwards]:
        _set_athlete_club(db_session, by_id[item], clubs[2])

    saved = client.put(base, headers=headers, json=payload)
    assert saved.status_code == 200
    assert saved.json()["tacticalMovesUsed"] == 0

    first_fixture = next(
        item
        for item in _round_fixtures(db_session, fantasy_round.id)
        if item.home_club_id == clubs[0].id
    )
    first_fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    first_fixture.status_short = "1H"
    db_session.commit()

    swapped = _swap_starter_with_bench(payload, starter_forward, bench_forwards[0])
    response = client.put(base, headers=headers, json=swapped)
    assert response.status_code == 200, response.json()
    assert response.json()["tacticalMovesUsed"] == 1

    from auth.models.user import User
    from database.enums import PlatformRole

    operator = db_session.get(User, UUID(user_id) if isinstance(user_id, str) else user_id)
    assert operator is not None
    operator.platform_role = PlatformRole.OPERATOR
    db_session.commit()

    again = _swap_starter_with_bench(swapped, bench_forwards[0], bench_forwards[1])
    as_operator = client.put(base, headers=headers, json=again)
    assert as_operator.status_code == 200, as_operator.json()
    assert as_operator.json()["tacticalMovesUsed"] == 2

    # Anche con «Schiera per» (teamId esplicito) le mosse valgono per la squadra: terza ok,
    # quarta rifiutata anche all'operatore.
    team_id = as_operator.json()["fantasyTeamId"]
    third = _swap_starter_with_bench(again, bench_forwards[1], bench_forwards[2])
    third_response = client.put(f"{base}?teamId={team_id}", headers=headers, json=third)
    assert third_response.status_code == 200, third_response.json()
    assert third_response.json()["tacticalMovesUsed"] == 3
    fourth = _swap_starter_with_bench(third, bench_forwards[2], starter_forward)
    exhausted = client.put(f"{base}?teamId={team_id}", headers=headers, json=fourth)
    assert exhausted.status_code == 400
    assert exhausted.json()["code"] == "tactical_moves_exhausted"


def test_discarding_the_draft_restores_the_confirmed_lineup(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.draft.reset@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Ripristino")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=9_740_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    existing_rounds = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=9_750_000,
        competition_ids=competition_ids,
        number=(existing_rounds or 0) + 1,
    )
    headers = {"Authorization": f"Bearer {token}"}
    base = f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione"
    payload = _lineup_payload(athletes, "4-3-3")
    assert client.put(base, headers=headers, json=payload).status_code == 200
    draft = client.put(
        f"{base}/bozza",
        headers=headers,
        json={
            "module": "4-4-2",
            "starterAthleteIds": [*payload["starterAthleteIds"][:4], *[""] * 7],
            "benchAthleteIds": payload["benchAthleteIds"][:3],
        },
    )
    assert draft.status_code == 200
    assert draft.json()["draft"] is not None

    reset = client.delete(f"{base}/bozza", headers=headers)
    assert reset.status_code == 200
    body = reset.json()
    assert body["draft"] is None
    assert body["lineup"]["module"] == "4-3-3"
    assert client.get(base, headers=headers).json()["draft"] is None


def test_discarding_the_draft_on_a_closed_turn_is_refused(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """QA 5->6/12: su un turno chiuso il DELETE rispondeva 200 senza fare niente."""
    token, _ = _register_and_login(client, "lineup.draft.closed@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Turno Chiuso")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=7_930_000)
    _fill_validated_roster(db_session, league_id, grouped)
    existing_rounds = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    headers = {"Authorization": f"Bearer {token}"}

    # Turno iniziato per tutti (calcio d'inizio passato, stato chiuso).
    finished, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) - timedelta(hours=5),
        status=FantasyTurnStatus.LOCKED,
        id_offset=7_940_000,
        competition_ids=competition_ids,
        number=(existing_rounds or 0) + 1,
    )
    url = f"/leagues/{league_id}/turni/{finished.id}/formazione/bozza"
    refused = client.delete(url, headers=headers)
    assert refused.status_code == 409, refused.json()
    assert refused.json()["code"] == "turn_closed"
    assert refused.json()["message"] == "Il turno è chiuso: la bozza non si può eliminare."

    # Turno omologato: chiuso anche se lo stato memorizzato è ancora aperto.
    homologated, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=7_950_000,
        competition_ids=competition_ids,
        number=(existing_rounds or 0) + 2,
    )
    homologated.homologation_status = FantasyRoundHomologationStatus.HOMOLOGATED
    db_session.commit()
    again = client.delete(
        f"/leagues/{league_id}/turni/{homologated.id}/formazione/bozza", headers=headers
    )
    assert again.status_code == 409
    assert again.json()["code"] == "turn_closed"


def test_module_change_after_kickoff_keeps_locked_players_in_place(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """4-3-3 -> 4-4-2 a turno iniziato: un difensore titolare, un attaccante in panchina e un
    centrocampista in tribuna sono bloccati e restano dove sono. Sale un centrocampista dalla
    tribuna e l'attaccante che esce ne prende il posto: il server accetta e conta una mossa."""
    token, _ = _register_and_login(client, "lineup.module.locked@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Modulo Bloccati")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=9_760_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    existing_rounds = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=2),
        extra_kickoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=9_770_000,
        competition_ids=competition_ids,
        number=(existing_rounds or 0) + 1,
    )
    headers = {"Authorization": f"Bearer {token}"}
    base = f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione"
    payload = _lineup_payload(athletes, "4-3-3")
    by_id = {str(athlete.id): athlete for athlete in athletes}
    role = {key: athlete.canonical_name[0] for key, athlete in by_id.items()}
    bench = list(payload["benchAthleteIds"])
    starters = list(payload["starterAthleteIds"])

    locked_defender = next(item for item in starters if role[item] == "D")
    locked_bench_forward = next(item for item in bench[:10] if role[item] == "A")
    tribuna_mids = [item for item in bench[10:] if role[item] == "C"]
    assert len(tribuna_mids) >= 2
    locked_tribuna_mid, promoted_mid = tribuna_mids[0], tribuna_mids[-1]
    for item in by_id:
        club = (
            clubs[0]
            if item in {locked_defender, locked_bench_forward, locked_tribuna_mid}
            else clubs[2]
        )
        _set_athlete_club(db_session, by_id[item], club)

    assert client.put(base, headers=headers, json=payload).status_code == 200
    first_fixture = next(
        item
        for item in _round_fixtures(db_session, fantasy_round.id)
        if item.home_club_id == clubs[0].id
    )
    first_fixture.kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    first_fixture.status_short = "1H"
    db_session.commit()

    demoted_forward = [item for item in starters if role[item] == "A"][-1]
    new_starters = [
        *[item for item in starters if role[item] in {"P", "D"}],
        *[item for item in starters if role[item] == "C"],
        promoted_mid,
        *[item for item in starters if role[item] == "A" and item != demoted_forward],
    ]
    new_bench = [demoted_forward if item == promoted_mid else item for item in bench]
    assert new_bench.index(locked_bench_forward) == bench.index(locked_bench_forward)

    response = client.put(
        base,
        headers=headers,
        json={"module": "4-4-2", "starterAthleteIds": new_starters, "benchAthleteIds": new_bench},
    )
    assert response.status_code == 200, response.json()
    assert response.json()["lineup"]["module"] == "4-4-2"
    assert response.json()["tacticalMovesUsed"] == 1


def _started_round_setup(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    *,
    email: str,
    league_name: str,
    id_offset: int,
    save_lineup: bool = True,
) -> dict:
    """Lega con rosa convalidata, turno con due partite; la prima (clubs[0]) è iniziata.

    Tutti i calciatori giocano la seconda partita (clubs[2]) tranne il portiere titolare e
    l'ultimo panchinaro, che giocano la prima e sono quindi bloccati.
    """
    token, user_id = _register_and_login(client, email)
    league_id = _create_league(client, token, competition_ids, league_name)
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=id_offset)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    existing_rounds = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    fantasy_round, clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=2),
        extra_kickoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=id_offset + 10_000,
        competition_ids=competition_ids,
        number=(existing_rounds or 0) + 1,
    )
    headers = {"Authorization": f"Bearer {token}"}
    base = f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione"
    payload = _lineup_payload(athletes, "4-3-3")
    by_id = {str(athlete.id): athlete for athlete in athletes}
    early = {payload["starterAthleteIds"][0], payload["benchAthleteIds"][-1]}
    for key, athlete in by_id.items():
        _set_athlete_club(db_session, athlete, clubs[0] if key in early else clubs[2])
    if save_lineup:
        assert client.put(base, headers=headers, json=payload).status_code == 200
    first_fixture = next(
        item
        for item in _round_fixtures(db_session, fantasy_round.id)
        if item.home_club_id == clubs[0].id
    )
    return {
        "token": token,
        "user_id": user_id,
        "league_id": league_id,
        "round": fantasy_round,
        "clubs": clubs,
        "headers": headers,
        "base": base,
        "payload": payload,
        "by_id": by_id,
        "first_fixture": first_fixture,
    }


def _start_first_fixture(db_session: Session, setup: dict) -> None:
    setup["first_fixture"].kickoff_at = datetime.now(UTC) - timedelta(minutes=5)
    setup["first_fixture"].status_short = "1H"
    db_session.commit()


def test_player_without_a_match_cannot_enter_the_starters_once_the_round_has_started(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    setup = _started_round_setup(
        client,
        db_session,
        competition_ids,
        email="lineup.novote@example.com",
        league_name="Lega Senza Voto",
        id_offset=9_880_000,
    )
    payload = setup["payload"]
    by_id = setup["by_id"]
    # Un attaccante in panchina viene tolto da ogni partita del turno: non prenderà il voto.
    no_match = next(
        item for item in payload["benchAthleteIds"] if by_id[item].canonical_name.startswith("A")
    )
    assignment = db_session.scalars(
        select(RoleAssignment).where(RoleAssignment.athlete_id == UUID(no_match))
    ).one()
    assignment.club_id = None
    db_session.commit()
    _start_first_fixture(db_session, setup)

    context = client.get(setup["base"], headers=setup["headers"]).json()
    row = next(item for item in context["roster"] if item["athleteId"] == no_match)
    assert row["selectionBlocked"] is True
    assert row["probableNote"] == "Nessuna partita in questo turno"

    starter_forward = next(
        item for item in payload["starterAthleteIds"] if by_id[item].canonical_name.startswith("A")
    )
    swapped = _swap_starter_with_bench(payload, starter_forward, no_match)
    response = client.put(setup["base"], headers=setup["headers"], json=swapped)
    assert response.status_code == 400
    assert response.json()["code"] == "player_unavailable"

    # Nemmeno in bozza.
    draft = client.put(f"{setup['base']}/bozza", headers=setup["headers"], json=swapped)
    assert draft.status_code == 400
    assert draft.json()["code"] == "player_unavailable"


def test_team_without_a_confirmed_lineup_gets_the_automatic_one_at_the_first_lock(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    setup = _started_round_setup(
        client,
        db_session,
        competition_ids,
        email="lineup.firstlock@example.com",
        league_name="Lega Primo Blocco",
        id_offset=9_890_000,
        save_lineup=False,
    )
    payload = setup["payload"]
    headers = setup["headers"]
    base = setup["base"]
    # Solo una bozza completa prima dell'inizio, mai confermata.
    assert client.put(f"{base}/bozza", headers=headers, json=payload).status_code == 200
    assert client.get(base, headers=headers).json()["lineup"] is None
    _start_first_fixture(db_session, setup)

    context = client.get(base, headers=headers).json()
    assert context["lineup"] is not None
    assert context["lineup"]["starters"][0]["athleteId"] == payload["starterAthleteIds"][0]
    assert context["tacticalMovesUsed"] == 0

    # Da qui la bozza non cambia più la formazione e ogni cambio confermato costa una mossa.
    by_id = setup["by_id"]
    starter_forward = next(
        item for item in payload["starterAthleteIds"] if by_id[item].canonical_name.startswith("A")
    )
    bench_forward = next(
        item for item in payload["benchAthleteIds"] if by_id[item].canonical_name.startswith("A")
    )
    swapped = _swap_starter_with_bench(payload, starter_forward, bench_forward)
    assert client.put(f"{base}/bozza", headers=headers, json=swapped).status_code == 200
    assert (
        client.get(base, headers=headers).json()["lineup"]["revision"]
        == context["lineup"]["revision"]
    )
    confirmed = client.put(base, headers=headers, json=swapped)
    assert confirmed.status_code == 200, confirmed.json()
    assert confirmed.json()["tacticalMovesUsed"] == 1


def test_locked_player_missing_from_the_automatic_lineup_cannot_enter_the_active_bench(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    setup = _started_round_setup(
        client,
        db_session,
        competition_ids,
        email="lineup.zerofallback@example.com",
        league_name="Lega Formazione Vuota",
        id_offset=9_900_000,
        save_lineup=False,
    )
    _start_first_fixture(db_session, setup)
    # Nessuna bozza né turno precedente: la formazione automatica è vuota.
    context = client.get(setup["base"], headers=setup["headers"]).json()
    assert context["lineup"] is not None
    assert context["lineup"]["starters"] == []

    original = setup["payload"]
    by_id = setup["by_id"]
    # Il portiere titolare ha la partita iniziata: con una formazione automatica vuota non può
    # entrare tra i titolari, quindi va in tribuna e gioca il portiere che era in panchina.
    locked_goalkeeper = original["starterAthleteIds"][0]
    bench = list(original["benchAthleteIds"])
    goalkeepers = [item for item in bench if by_id[item].canonical_name.startswith("P")]
    active_goalkeeper, tribuna_goalkeeper = goalkeepers[0], goalkeepers[-1]
    bench[bench.index(active_goalkeeper)] = tribuna_goalkeeper
    bench[bench.index(tribuna_goalkeeper, 10)] = locked_goalkeeper
    payload = {
        **original,
        "starterAthleteIds": [active_goalkeeper, *original["starterAthleteIds"][1:]],
        "benchAthleteIds": bench,
    }
    bench = list(bench)
    locked_bench = bench[-1]
    role = setup["by_id"][locked_bench].canonical_name[0]
    same_role_active = next(
        index
        for index, item in enumerate(bench[:10])
        if setup["by_id"][item].canonical_name[0] == role
    )
    bench[-1], bench[same_role_active] = bench[same_role_active], locked_bench
    rejected = client.put(
        setup["base"], headers=setup["headers"], json={**payload, "benchAthleteIds": bench}
    )
    assert rejected.status_code == 400
    assert rejected.json()["code"] == "bench_order_locked"
    in_tribuna = client.put(setup["base"], headers=setup["headers"], json=payload)
    assert in_tribuna.status_code == 200, in_tribuna.json()


def test_operator_follows_the_kickoff_locks_on_their_own_team(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    setup = _started_round_setup(
        client,
        db_session,
        competition_ids,
        email="lineup.operator.own@example.com",
        league_name="Lega Operatore Proprio",
        id_offset=9_910_000,
    )
    from auth.models.user import User
    from database.enums import PlatformRole

    user_id = setup["user_id"]
    operator = db_session.get(User, UUID(user_id) if isinstance(user_id, str) else user_id)
    assert operator is not None
    operator.platform_role = PlatformRole.OPERATOR
    db_session.commit()
    _start_first_fixture(db_session, setup)

    payload = setup["payload"]
    locked_goalkeeper = payload["starterAthleteIds"][0]
    bench_goalkeeper = next(
        item
        for item in payload["benchAthleteIds"]
        if setup["by_id"][item].canonical_name.startswith("P")
    )
    moved = _swap_starter_with_bench(payload, locked_goalkeeper, bench_goalkeeper)
    response = client.put(setup["base"], headers=setup["headers"], json=moved)
    assert response.status_code == 400
    assert response.json()["code"] == "athlete_kickoff_locked"


def test_market_and_trades_are_closed_while_a_round_is_in_progress(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """Dal primo blocco all'omologazione niente svincoli, acquisti né scambi: un giocatore che
    cambia squadra a metà turno conterebbe per due squadre."""
    setup = _started_round_setup(
        client,
        db_session,
        competition_ids,
        email="lineup.market.freeze@example.com",
        league_name="Lega Mercato Chiuso",
        id_offset=9_920_000,
    )
    league = db_session.get(League, UUID(setup["league_id"]))
    assert league is not None
    league.market_open = True
    db_session.commit()
    team_id = client.get(setup["base"], headers=setup["headers"]).json()["fantasyTeamId"]
    _start_first_fixture(db_session, setup)

    release = client.delete(
        f"/leagues/{setup['league_id']}/amministrazione/squadre/{team_id}/slot/0",
        headers=setup["headers"],
    )
    assert release.status_code == 400
    assert release.json()["code"] == "market_round_in_progress"

    trade = client.post(
        f"/leagues/{setup['league_id']}/mercato/scambi/proposte",
        headers=setup["headers"],
        json={"recipientTeamId": team_id, "requestedCredits": 1},
    )
    assert trade.status_code == 400
    assert trade.json()["code"] == "market_round_in_progress"

    # Omologato il turno, il mercato riapre (lo svincolo torna possibile).
    setup["round"].homologated_at = datetime.now(UTC)
    db_session.commit()
    reopened = client.delete(
        f"/leagues/{setup['league_id']}/amministrazione/squadre/{team_id}/slot/0",
        headers=setup["headers"],
    )
    assert reopened.status_code == 200, reopened.json()


def test_identical_lineup_discards_draft_and_oversized_lists_are_rejected(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    token, _ = _register_and_login(client, "lineup.identical@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Formazione Identica")
    client.get(f"/leagues/{league_id}/rosa", headers={"Authorization": f"Bearer {token}"})
    grouped = _seed_roster_athletes(db_session, id_offset=9_800_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=9_810_000,
        competition_ids=competition_ids,
        number=99,  # in suite la lega ha già il turno 1 generato in automatico
    )
    payload = _lineup_payload(athletes, "4-3-3")
    headers = {"Authorization": f"Bearer {token}"}
    base = f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione"

    first = client.put(base, headers=headers, json=payload)
    assert first.status_code == 200
    revision = first.json()["lineup"]["revision"]
    draft = client.put(
        f"{base}/bozza",
        headers=headers,
        json={
            "module": "4-3-3",
            "starterAthleteIds": payload["starterAthleteIds"][:4],
            "benchAthleteIds": payload["benchAthleteIds"][:3],
        },
    )
    assert draft.status_code == 200
    assert draft.json()["draft"] is not None

    same = client.put(base, headers=headers, json=payload)
    assert same.status_code == 200
    assert same.json()["draft"] is None
    assert same.json()["lineup"]["revision"] == revision
    assert client.get(base, headers=headers).json()["draft"] is None

    too_many = ["x"] * 41
    for url, body in (
        (base, {**payload, "starterAthleteIds": [payload["starterAthleteIds"][0]] * 41}),
        (
            f"{base}/bozza",
            {"module": "4-3-3", "starterAthleteIds": too_many, "benchAthleteIds": []},
        ),
    ):
        response = client.put(url, headers=headers, json=body)
        assert response.status_code == 422, response.text
        assert response.json()["code"] == "validation_error"


def test_role_override_applies_to_the_lineup_from_its_effective_round(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """N1: un override D→C deciso a lega avviata vale in formazione dal suo turno in poi."""
    token, user_id = _register_and_login(client, "lineup.override@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Override Ruolo")
    headers = {"Authorization": f"Bearer {token}"}
    client.get(f"/leagues/{league_id}/rosa", headers=headers)
    grouped = _seed_roster_athletes(db_session, id_offset=3_600_000)
    athletes = _fill_validated_roster(db_session, league_id, grouped)
    # Turno N >= 12, oltre a quelli che la lega può aver già generato in automatico.
    existing = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    round_number = max(12, (existing or 0) + 1)
    fantasy_round, _clubs = _create_open_round(
        db_session,
        league_id,
        cutoff=datetime.now(UTC) + timedelta(hours=5),
        id_offset=3_610_000,
        competition_ids=competition_ids,
        number=round_number,
    )

    promoted = grouped["D"][-1]  # override effettivo da questo turno: centrocampista
    pending = grouped["D"][-2]  # override effettivo dal turno dopo: resta difensore
    for athlete, effective_from in ((promoted, round_number), (pending, round_number + 1)):
        db_session.add(
            LeagueRoleOverride(
                league_id=UUID(league_id),
                athlete_id=athlete.id,
                role=FantasyRole.C,
                effective_from_round=effective_from,
                actor_id=user_id,
            )
        )
    db_session.commit()

    base = f"/leagues/{league_id}/turni/{fantasy_round.id}/formazione"
    context = client.get(base, headers=headers)
    assert context.status_code == 200, context.text
    roster_roles = {row["athleteId"]: row["role"] for row in context.json()["roster"]}
    assert roster_roles[str(promoted.id)] == "C"
    assert roster_roles[str(pending.id)] == "D"

    # 4-3-3 con il difensore promosso tra i tre centrocampisti titolari.
    ordered = [promoted, *(athlete for athlete in athletes if athlete.id != promoted.id)]
    payload = _lineup_payload(ordered, "4-3-3", roles={promoted.id: "C"})
    assert str(promoted.id) in payload["starterAthleteIds"]
    saved = client.put(base, headers=headers, json=payload)
    assert saved.status_code == 200, saved.text
    starter_roles = {row["athleteId"]: row["role"] for row in saved.json()["lineup"]["starters"]}
    assert starter_roles[str(promoted.id)] == "C"
    assert list(starter_roles.values()).count("C") == 3
    assert list(starter_roles.values()).count("D") == 4


def test_role_override_without_current_round_starts_after_the_latest_open_or_locked_turn(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
) -> None:
    """QA 20-21/11 (D1): senza `currentRound` (o con 0) l'override a lega avviata valeva dal
    turno 1, e la formazione dei turni già bloccati o aperti mostrava subito il ruolo nuovo.

    Il turno corrente lo calcola il server: l'override vale dal turno dopo il più alto già
    aperto, bloccato o in corso. Dal 6/12 i turni si aprono uno alla volta, ma due turni aperti
    insieme restano possibili (apertura forzata dell'operatore, correzione di un turno omologato):
    allora vale dopo il secondo, così non cambia una formazione che si può già schierare.
    Il `currentRound` del client conta solo se è più avanti."""
    token, _ = _register_and_login(client, "lineup.override.server.round@example.com")
    league_id = _create_league(client, token, competition_ids, "Lega Override Turno Server")
    headers = {"Authorization": f"Bearer {token}"}
    client.get(f"/leagues/{league_id}/rosa", headers=headers)
    grouped = _seed_roster_athletes(db_session, id_offset=3_620_000)
    _fill_validated_roster(db_session, league_id, grouped)
    league = db_session.get(League, UUID(league_id))
    assert league is not None
    league.state = LeagueState.ACTIVE
    db_session.commit()

    existing = db_session.scalar(
        select(func.max(FantasyRound.number)).where(FantasyRound.league_id == UUID(league_id))
    )
    locked_number = max(11, (existing or 0) + 1)
    now = datetime.now(UTC)
    rounds: dict[int, FantasyRound] = {}
    for offset, (status, cutoff) in enumerate(
        (
            (FantasyTurnStatus.LOCKED, now - timedelta(hours=3)),
            (FantasyTurnStatus.OPEN, now + timedelta(days=2)),
            (FantasyTurnStatus.OPEN, now + timedelta(days=5)),
            (FantasyTurnStatus.SCHEDULED, now + timedelta(days=9)),
        )
    ):
        rounds[locked_number + offset], clubs = _create_open_round(
            db_session,
            league_id,
            cutoff=cutoff,
            status=status,
            id_offset=3_630_000 + offset * 100,
            competition_ids=competition_ids,
            number=locked_number + offset,
        )
        if offset == 0:
            # La rosa gioca nel club del primo turno: deve stare nei campionati della lega,
            # se no il calciatore non è nel listone della lega.
            _register_club_in_competitions(db_session, clubs[-1], competition_ids)
    last_open = locked_number + 2

    moved = grouped["D"][-1]
    url = f"/leagues/{league_id}/amministrazione/listone/{moved.id}/ruolo"
    for body in (
        {"role": "C", "reason": "Senza turno"},
        {"role": "C", "reason": "Turno zero", "currentRound": 0},
        {"role": "C", "reason": "Turno indietro", "currentRound": locked_number + 1},
    ):
        response = client.put(url, headers=headers, json=body)
        assert response.status_code == 200, response.text
        override = response.json()["override"]
        assert override["effectiveFromRound"] == last_open + 1, body
        assert override["pending"] is True

    # Turno bloccato e turni aperti: il calciatore resta difensore.
    for number in (locked_number, locked_number + 1, last_open):
        context = client.get(
            f"/leagues/{league_id}/turni/{rounds[number].id}/formazione", headers=headers
        )
        assert context.status_code == 200, context.text
        roster_roles = {row["athleteId"]: row["role"] for row in context.json()["roster"]}
        assert roster_roles[str(moved.id)] == "D", number

    # Un turno del client più avanti del server rimanda ancora l'override.
    later = client.put(url, headers=headers, json={"role": "C", "currentRound": last_open + 3})
    assert later.status_code == 200, later.text
    assert later.json()["override"]["effectiveFromRound"] == last_open + 4
