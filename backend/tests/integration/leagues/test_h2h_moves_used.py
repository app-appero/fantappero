"""Mosse tattiche usate da ogni allenatore negli scontri H2H (richiesta di Rosario, 30/11).

Due letture lo mostrano: l'elenco degli scontri del turno (``/calendario/h2h``: ``homeMovesUsed``,
``awayMovesUsed``, ``maxMoves`` su ogni scontro) e lo Scontro diretto
(``/calendario/scontri/{slotId}``: ``home.movesUsed``/``home.maxMoves`` e lo stesso per ``away``).
Le mosse sono le righe di ``tactical_moves`` della formazione salvata della squadra in quel turno;
i campi sono null finché il turno non è aperto (programmato, saltato), per i riposi e per chi non
ha una squadra.
"""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url

from auth.models.user import User
from database.enums import (
    FantasyModule,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueCalendarStatus,
    LeagueMemberRole,
    LeagueState,
    LineupAutoResolutionSource,
    PlatformRole,
    TacticalMoveStatus,
)
from database.session import create_session_factory
from fantasy_lineups.models import LineupSubmission, TacticalMove
from fantasy_lineups.rules import MAX_TACTICAL_MOVES
from fantasy_teams.models import FantasyTeam
from fantasy_turns.models import FantasyRound
from leagues.h2h_matchday_service import get_h2h_calendar, get_h2h_matchup_detail
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_calendar import LeagueCalendar, LeagueCalendarSlot
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from mail.capture import get_captured_emails

NOW = datetime.now(UTC)


@pytest.fixture()
def db_session(db_url: str, migrated_engine: object) -> Session:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


# ---------------------------------------------------------------------------
# Costruzione dei dati (direttamente sul database, come gli altri test H2H)
# ---------------------------------------------------------------------------


class Coach:
    """Un allenatore: utente, iscrizione e (se serve) squadra fantasy."""

    def __init__(self, user: User, membership: LeagueMembership, team: FantasyTeam | None) -> None:
        self.user = user
        self.membership = membership
        self.team = team


def _make_user(session: Session, label: str) -> User:
    user = User(
        email=f"{label}-{uuid4()}@example.com",
        password_hash="x",
        platform_role=PlatformRole.USER,
        email_verified_at=datetime.now(UTC),
    )
    session.add(user)
    session.flush()
    return user


def _make_league(session: Session, name: str) -> League:
    league = League(name=name, season_year=2026, state=LeagueState.ACTIVE)
    session.add(league)
    session.flush()
    session.add(LeagueRules(league_id=league.id))
    session.flush()
    return league


def _make_coach(session: Session, league: League, label: str, *, with_team: bool = True) -> Coach:
    user = _make_user(session, label)
    membership = LeagueMembership(
        league_id=league.id, user_id=user.id, role=LeagueMemberRole.MEMBER
    )
    session.add(membership)
    session.flush()
    team = None
    if with_team:
        team = FantasyTeam(league_id=league.id, membership_id=membership.id, name=f"{label} FC")
        session.add(team)
        session.flush()
    return Coach(user, membership, team)


def _make_round(
    session: Session,
    league: League,
    number: int,
    status: FantasyTurnStatus,
    *,
    cutoff_in: timedelta = timedelta(hours=-2),
) -> FantasyRound:
    """Turno europeo; con ``cutoff_in`` negativo la chiusura è già passata (turno iniziato)."""
    start = NOW + timedelta(days=7 * number)
    fantasy_round = FantasyRound(
        league_id=league.id,
        number=number,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=start,
        window_end_at=start + timedelta(days=3),
        status=status,
        cutoff_at=NOW + cutoff_in,
        skip_reason="Soglia non raggiunta" if status == FantasyTurnStatus.SKIPPED else None,
        generated_at=NOW,
    )
    session.add(fantasy_round)
    session.flush()
    return fantasy_round


def _make_calendar(
    session: Session,
    league: League,
    matchups: list[tuple[int, int, Coach, Coach | None]],
) -> dict[tuple[int, int], LeagueCalendarSlot]:
    """Calendario confermato da ``(giornata, indice, casa, trasferta)``; trasferta None = riposo."""
    rounds = {row[0] for row in matchups}
    calendar = LeagueCalendar(
        league_id=league.id,
        status=LeagueCalendarStatus.CONFIRMED,
        algorithm_version="circle_rr_v1",
        participant_fingerprint=f"moves-{uuid4()}",
        participant_count=4,
        round_count=len(rounds),
        matchup_count=len(matchups),
        bye_count=sum(1 for row in matchups if row[3] is None),
        generated_at=NOW,
        confirmed_at=NOW,
    )
    session.add(calendar)
    session.flush()
    slots: dict[tuple[int, int], LeagueCalendarSlot] = {}
    for round_number, index, home, away in matchups:
        slot = LeagueCalendarSlot(
            calendar_id=calendar.id,
            round_number=round_number,
            slot_index=index,
            is_bye=away is None,
            home_membership_id=home.membership.id,
            away_membership_id=None if away is None else away.membership.id,
        )
        session.add(slot)
        slots[(round_number, index)] = slot
    session.flush()
    return slots


def _save_lineup(
    session: Session,
    league: League,
    fantasy_round: FantasyRound,
    coach: Coach,
    *,
    moves: int,
    auto: bool = False,
) -> LineupSubmission:
    """Formazione salvata della squadra nel turno, con ``moves`` mosse tattiche registrate."""
    assert coach.team is not None
    submission = LineupSubmission(
        league_id=league.id,
        round_id=fantasy_round.id,
        fantasy_team_id=coach.team.id,
        module=FantasyModule.M433,
        submitted_at=NOW,
        submitted_by_user_id=coach.user.id,
        auto_resolution_source=LineupAutoResolutionSource.PREVIOUS_ROUND if auto else None,
    )
    session.add(submission)
    session.flush()
    for sequence in range(1, moves + 1):
        session.add(
            TacticalMove(
                submission_id=submission.id,
                sequence=sequence,
                status=TacticalMoveStatus.APPLIED,
                from_payload={"module": "4-3-3"},
                to_payload={"module": "4-4-2"},
                used_at=NOW,
                used_by_user_id=coach.user.id,
            )
        )
    session.flush()
    return submission


def _calendar_matchups(db_session: Session, league: League) -> dict[tuple[int, int], dict]:
    """Elenco degli scontri come lo vede l'app: ``(giornata, indice)`` -> JSON con i nomi veri."""
    payload = get_h2h_calendar(db_session, league_id=league.id)
    assert payload is not None
    dumped = payload.model_dump(by_alias=True)
    return {
        (round_row["roundNumber"], matchup["slotIndex"]): matchup
        for round_row in dumped["rounds"]
        for matchup in round_row["matchups"]
    }


def _detail(db_session: Session, league: League, slot: LeagueCalendarSlot) -> dict:
    return get_h2h_matchup_detail(db_session, league_id=league.id, slot_id=slot.id).model_dump(
        by_alias=True
    )


# ---------------------------------------------------------------------------
# Valori: 0, 2, 3, due lati diversi, elenco e Scontro diretto coerenti
# ---------------------------------------------------------------------------


def test_each_coach_gets_his_own_count_and_list_and_detail_agree(db_session: Session) -> None:
    league = _make_league(db_session, "Lega Mosse Valori")
    a, b, c, d = (_make_coach(db_session, league, label) for label in "abcd")
    locked = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    slots = _make_calendar(db_session, league, [(1, 0, a, b), (1, 1, c, d)])
    _save_lineup(db_session, league, locked, a, moves=2)
    _save_lineup(db_session, league, locked, b, moves=0)
    _save_lineup(db_session, league, locked, c, moves=3)
    _save_lineup(db_session, league, locked, d, moves=1)
    db_session.commit()

    listed = _calendar_matchups(db_session, league)
    # I due lati dello stesso scontro hanno valori diversi, ciascuno col suo.
    assert listed[(1, 0)]["homeMovesUsed"] == 2
    assert listed[(1, 0)]["awayMovesUsed"] == 0
    assert listed[(1, 0)]["maxMoves"] == MAX_TACTICAL_MOVES == 3
    assert listed[(1, 1)]["homeMovesUsed"] == 3
    assert listed[(1, 1)]["awayMovesUsed"] == 1
    assert listed[(1, 1)]["maxMoves"] == 3

    first = _detail(db_session, league, slots[(1, 0)])
    assert (first["home"]["movesUsed"], first["away"]["movesUsed"]) == (2, 0)
    assert first["home"]["maxMoves"] == first["away"]["maxMoves"] == 3
    second = _detail(db_session, league, slots[(1, 1)])
    assert (second["home"]["movesUsed"], second["away"]["movesUsed"]) == (3, 1)

    # Elenco e Scontro diretto dicono lo stesso numero, per ogni scontro e per ogni lato.
    for key, slot in slots.items():
        detail = _detail(db_session, league, slot)
        assert detail["home"]["movesUsed"] == listed[key]["homeMovesUsed"]
        assert detail["away"]["movesUsed"] == listed[key]["awayMovesUsed"]
        assert detail["home"]["maxMoves"] == listed[key]["maxMoves"]


def test_team_without_lineup_and_untouched_auto_lineup_count_zero(db_session: Session) -> None:
    league = _make_league(db_session, "Lega Mosse Zero")
    a, b, c, d = (_make_coach(db_session, league, label) for label in "abcd")
    locked = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    slots = _make_calendar(db_session, league, [(1, 0, a, b), (1, 1, c, d)])
    # a: nessuna formazione salvata; b: formazione automatica mai rielaborata dall'allenatore;
    # c e d: formazioni normali senza mosse.
    _save_lineup(db_session, league, locked, b, moves=0, auto=True)
    _save_lineup(db_session, league, locked, c, moves=0)
    _save_lineup(db_session, league, locked, d, moves=0)
    db_session.commit()

    listed = _calendar_matchups(db_session, league)
    assert listed[(1, 0)]["homeMovesUsed"] == 0
    assert listed[(1, 0)]["awayMovesUsed"] == 0
    assert listed[(1, 1)]["homeMovesUsed"] == 0
    assert listed[(1, 1)]["maxMoves"] == 3
    detail = _detail(db_session, league, slots[(1, 0)])
    assert detail["home"]["lineupSource"] == "none"
    assert detail["home"]["movesUsed"] == 0
    assert detail["home"]["maxMoves"] == 3
    assert detail["away"]["movesUsed"] == 0


def test_all_three_moves_used_shows_three_of_three(db_session: Session) -> None:
    """Il database ferma a 3 righe per formazione: il valore non supera mai il massimo."""
    league = _make_league(db_session, "Lega Mosse Massimo")
    a, b = (_make_coach(db_session, league, label) for label in "ab")
    locked = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    _make_calendar(db_session, league, [(1, 0, a, b)])
    _save_lineup(db_session, league, locked, a, moves=MAX_TACTICAL_MOVES)
    _save_lineup(db_session, league, locked, b, moves=1)
    db_session.commit()

    row = _calendar_matchups(db_session, league)[(1, 0)]
    assert row["homeMovesUsed"] == 3
    assert row["homeMovesUsed"] <= row["maxMoves"]
    assert row["awayMovesUsed"] == 1


# ---------------------------------------------------------------------------
# Null: riposo, turno non iniziato o saltato, squadra assente
# ---------------------------------------------------------------------------


def test_bye_slot_has_no_moves_fields(db_session: Session) -> None:
    league = _make_league(db_session, "Lega Mosse Riposo")
    a, b, rest = (_make_coach(db_session, league, label) for label in ("a", "b", "rest"))
    locked = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    slots = _make_calendar(db_session, league, [(1, 0, a, b), (1, 1, rest, None)])
    _save_lineup(db_session, league, locked, a, moves=2)
    _save_lineup(db_session, league, locked, rest, moves=3)
    db_session.commit()

    listed = _calendar_matchups(db_session, league)
    assert listed[(1, 0)]["homeMovesUsed"] == 2
    bye = listed[(1, 1)]
    assert bye["isBye"] is True
    assert bye["homeMovesUsed"] is None
    assert bye["awayMovesUsed"] is None
    assert bye["maxMoves"] is None

    detail = _detail(db_session, league, slots[(1, 1)])
    assert detail["isBye"] is True
    assert detail["away"] is None
    assert detail["home"]["movesUsed"] is None
    assert detail["home"]["maxMoves"] is None


@pytest.mark.parametrize(
    "status",
    [FantasyTurnStatus.SCHEDULED, FantasyTurnStatus.SKIPPED],
)
def test_turn_not_open_or_skipped_hides_the_moves(
    db_session: Session, status: FantasyTurnStatus
) -> None:
    league = _make_league(db_session, f"Lega Mosse {status.value}")
    a, b = (_make_coach(db_session, league, label) for label in "ab")
    fantasy_round = _make_round(db_session, league, 1, status, cutoff_in=timedelta(days=5))
    slots = _make_calendar(db_session, league, [(1, 0, a, b)])
    # Anche con una riga fuori posto, un turno programmato o saltato non mostra nulla.
    _save_lineup(db_session, league, fantasy_round, a, moves=1)
    db_session.commit()

    row = _calendar_matchups(db_session, league)[(1, 0)]
    assert row["homeMovesUsed"] is None
    assert row["awayMovesUsed"] is None
    assert row["maxMoves"] is None
    detail = _detail(db_session, league, slots[(1, 0)])
    assert detail["home"]["movesUsed"] is None
    assert detail["away"]["movesUsed"] is None
    assert detail["home"]["maxMoves"] is None


def test_round_without_a_mapped_turn_has_no_moves(db_session: Session) -> None:
    league = _make_league(db_session, "Lega Mosse Senza Turno")
    a, b = (_make_coach(db_session, league, label) for label in "ab")
    slots = _make_calendar(db_session, league, [(1, 0, a, b)])
    db_session.commit()

    row = _calendar_matchups(db_session, league)[(1, 0)]
    assert row["homeMovesUsed"] is None
    assert row["maxMoves"] is None
    detail = _detail(db_session, league, slots[(1, 0)])
    assert detail["home"]["movesUsed"] is None
    assert detail["away"]["maxMoves"] is None


def test_open_turn_before_the_cutoff_shows_zero_and_registered_moves(db_session: Session) -> None:
    """Turno aperto: il badge c'è. Il blocco dei calciatori scatta prima della chiusura del turno
    (margine di blocco della lega), quindi qui una mossa può già esistere e non va nascosta."""
    league = _make_league(db_session, "Lega Mosse Aperto")
    a, b = (_make_coach(db_session, league, label) for label in "ab")
    open_round = _make_round(
        db_session, league, 1, FantasyTurnStatus.OPEN, cutoff_in=timedelta(minutes=3)
    )
    slots = _make_calendar(db_session, league, [(1, 0, a, b)])
    _save_lineup(db_session, league, open_round, a, moves=1)
    db_session.commit()

    row = _calendar_matchups(db_session, league)[(1, 0)]
    assert (row["homeMovesUsed"], row["awayMovesUsed"], row["maxMoves"]) == (1, 0, 3)
    detail = _detail(db_session, league, slots[(1, 0)])
    # Con il margine di blocco della lega il turno aperto può risultare già «locked»: il badge c'è
    # in entrambi i casi (nella suite completa lo stato effettivo dipende dall'orario e dal
    # contesto, il 30/11 un test lo ha visto «locked»). Quello che conta sono i valori.
    assert detail["europeanTurnStatus"] in {"open", "locked"}
    assert (detail["home"]["movesUsed"], detail["away"]["movesUsed"]) == (1, 0)


def test_coach_without_a_team_gets_null_while_the_other_side_keeps_its_value(
    db_session: Session,
) -> None:
    league = _make_league(db_session, "Lega Mosse Assente")
    a = _make_coach(db_session, league, "a")
    ghost = _make_coach(db_session, league, "ghost", with_team=False)
    locked = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    slots = _make_calendar(db_session, league, [(1, 0, a, ghost)])
    _save_lineup(db_session, league, locked, a, moves=2)
    db_session.commit()

    row = _calendar_matchups(db_session, league)[(1, 0)]
    assert row["homeMovesUsed"] == 2
    assert row["awayMovesUsed"] is None
    assert row["maxMoves"] == 3
    detail = _detail(db_session, league, slots[(1, 0)])
    assert detail["home"]["movesUsed"] == 2
    assert detail["away"]["movesUsed"] is None
    assert detail["away"]["maxMoves"] is None


def test_moves_of_one_turn_do_not_leak_into_another(db_session: Session) -> None:
    """La formazione è per turno: le mosse del turno 1 non compaiono nel turno 2 e viceversa."""
    league = _make_league(db_session, "Lega Mosse Turni")
    a, b = (_make_coach(db_session, league, label) for label in "ab")
    first = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    second = _make_round(db_session, league, 2, FantasyTurnStatus.LOCKED)
    slots = _make_calendar(db_session, league, [(1, 0, a, b), (2, 0, b, a)])
    _save_lineup(db_session, league, first, a, moves=3)
    _save_lineup(db_session, league, first, b, moves=1)
    _save_lineup(db_session, league, second, a, moves=0)
    _save_lineup(db_session, league, second, b, moves=2)
    db_session.commit()

    listed = _calendar_matchups(db_session, league)
    assert (listed[(1, 0)]["homeMovesUsed"], listed[(1, 0)]["awayMovesUsed"]) == (3, 1)
    # Giornata 2: casa = b, trasferta = a.
    assert (listed[(2, 0)]["homeMovesUsed"], listed[(2, 0)]["awayMovesUsed"]) == (2, 0)
    detail = _detail(db_session, league, slots[(2, 0)])
    assert (detail["home"]["movesUsed"], detail["away"]["movesUsed"]) == (2, 0)


# ---------------------------------------------------------------------------
# Prestazioni: nessuna query in più al crescere di scontri e turni
# ---------------------------------------------------------------------------


def _count_statements(session: Session, call) -> tuple[object, list[str]]:
    engine = session.get_bind()
    statements: list[str] = []

    def _before_cursor_execute(_conn, _cursor, statement, *_rest) -> None:
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", _before_cursor_execute)
    try:
        result = call()
    finally:
        event.remove(engine, "before_cursor_execute", _before_cursor_execute)
    return result, statements


def _league_with_matchups(db_session: Session, name: str, matchup_count: int) -> League:
    """Un turno chiuso con ``matchup_count`` scontri, tutti con formazioni e 0-3 mosse."""
    league = _make_league(db_session, name)
    locked = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    pairs = []
    for index in range(matchup_count):
        home = _make_coach(db_session, league, f"h{index}")
        away = _make_coach(db_session, league, f"w{index}")
        _save_lineup(db_session, league, locked, home, moves=index % 4)
        _save_lineup(db_session, league, locked, away, moves=(index + 1) % 4)
        pairs.append((1, index, home, away))
    _make_calendar(db_session, league, pairs)
    db_session.commit()
    return league


def test_list_query_count_does_not_grow_with_the_number_of_matchups(db_session: Session) -> None:
    small = _league_with_matchups(db_session, "Lega Mosse Query 2", 2)
    large = _league_with_matchups(db_session, "Lega Mosse Query 6", 6)

    small_payload, small_queries = _count_statements(
        db_session, lambda: get_h2h_calendar(db_session, league_id=small.id)
    )
    large_payload, large_queries = _count_statements(
        db_session, lambda: get_h2h_calendar(db_session, league_id=large.id)
    )

    # Il numero c'è davvero (altrimenti il confronto sulle query non dimostra nulla).
    assert small_payload is not None and large_payload is not None
    values = [m.home_moves_used for m in large_payload.rounds[0].matchups]
    assert values == [index % 4 for index in range(6)]
    assert len(large_payload.rounds[0].matchups) == 6
    assert len(small_queries) == len(large_queries)


def test_list_reads_the_moves_of_all_turns_with_a_single_query(db_session: Session) -> None:
    league = _make_league(db_session, "Lega Mosse Tre Turni")
    coaches = [_make_coach(db_session, league, f"c{index}") for index in range(4)]
    statuses = [FantasyTurnStatus.LOCKED, FantasyTurnStatus.LOCKED, FantasyTurnStatus.OPEN]
    matchups = []
    for number, status in enumerate(statuses, start=1):
        fantasy_round = _make_round(
            db_session,
            league,
            number,
            status,
            cutoff_in=timedelta(days=1)
            if status == FantasyTurnStatus.OPEN
            else timedelta(hours=-1),
        )
        for coach in coaches:
            _save_lineup(db_session, league, fantasy_round, coach, moves=number - 1)
        matchups += [
            (number, 0, coaches[0], coaches[1]),
            (number, 1, coaches[2], coaches[3]),
        ]
    _make_calendar(db_session, league, matchups)
    db_session.commit()

    payload, statements = _count_statements(
        db_session, lambda: get_h2h_calendar(db_session, league_id=league.id)
    )

    assert payload is not None
    assert [[m.home_moves_used for m in round_row.matchups] for round_row in payload.rounds] == [
        [0, 0],
        [1, 1],
        [2, 2],
    ]
    reads_of_moves = [text for text in statements if "tactical_moves" in text]
    assert len(reads_of_moves) == 1


# ---------------------------------------------------------------------------
# Permessi: stessi di prima, nessuna fuga di dati
# ---------------------------------------------------------------------------


def _register_and_login(client: TestClient, email: str) -> tuple[str, UUID]:
    client.post(
        "/auth/register",
        json={"email": email, "password": "Password123!", "displayName": email.split("@")[0]},
    )
    match = re.search(r"token=([A-Za-z0-9_-]+)", get_captured_emails()[-1].message.text_body)
    assert match
    client.post("/auth/verify-email", json={"token": match.group(1)})
    login = client.post("/auth/login", json={"email": email, "password": "Password123!"})
    assert login.status_code == 200
    return login.json()["accessToken"], UUID(login.json()["user"]["id"])


def test_only_league_members_read_the_moves_and_outsiders_get_the_usual_refusal(
    client: TestClient, db_session: Session
) -> None:
    competition_ids = [
        str(row.id) for row in db_session.scalars(select(Competition).limit(3)).all()
    ]
    assert len(competition_ids) == 3
    owner_token, owner_id = _register_and_login(client, "moves.owner@example.com")
    member_token, member_id = _register_and_login(client, "moves.member@example.com")
    outsider_token, _ = _register_and_login(client, "moves.outsider@example.com")
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"name": "Lega Mosse Permessi", "seasonYear": 2026, "competitionIds": competition_ids},
    )
    assert created.status_code == 201
    league_id = created.json()["id"]
    invite = client.post(
        f"/leagues/{league_id}/amministrazione/inviti",
        headers={"Authorization": f"Bearer {owner_token}"},
        json={"expiresInDays": 7},
    )
    assert invite.status_code == 201
    accepted = client.post(
        "/leagues/inviti/accetta",
        headers={"Authorization": f"Bearer {member_token}"},
        json={"token": invite.json()["token"]},
    )
    assert accepted.status_code == 200

    league = db_session.get(League, UUID(league_id))
    assert league is not None
    coaches: dict[UUID, Coach] = {}
    for user_id in (owner_id, member_id):
        user = db_session.get(User, user_id)
        membership = db_session.scalars(
            select(LeagueMembership).where(
                LeagueMembership.league_id == league.id, LeagueMembership.user_id == user_id
            )
        ).one()
        team = db_session.scalars(
            select(FantasyTeam).where(FantasyTeam.membership_id == membership.id)
        ).first()
        if team is None:
            team = FantasyTeam(league_id=league.id, membership_id=membership.id, name="Squadra")
            db_session.add(team)
            db_session.flush()
        coaches[user_id] = Coach(user, membership, team)
    owner_coach, member_coach = coaches[owner_id], coaches[member_id]
    locked = _make_round(db_session, league, 1, FantasyTurnStatus.LOCKED)
    slots = _make_calendar(db_session, league, [(1, 0, owner_coach, member_coach)])
    _save_lineup(db_session, league, locked, owner_coach, moves=2)
    _save_lineup(db_session, league, locked, member_coach, moves=3)
    db_session.commit()
    slot_id = slots[(1, 0)].id

    for token in (owner_token, member_token):
        listed = client.get(
            f"/leagues/{league_id}/calendario/h2h", headers={"Authorization": f"Bearer {token}"}
        )
        assert listed.status_code == 200
        matchup = listed.json()["rounds"][0]["matchups"][0]
        assert (matchup["homeMovesUsed"], matchup["awayMovesUsed"], matchup["maxMoves"]) == (
            2,
            3,
            3,
        )
        detail = client.get(
            f"/leagues/{league_id}/calendario/scontri/{slot_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert detail.status_code == 200
        body = detail.json()
        assert (body["home"]["movesUsed"], body["away"]["movesUsed"]) == (2, 3)
        assert body["home"]["maxMoves"] == body["away"]["maxMoves"] == 3

    # Chi non è della lega riceve lo stesso rifiuto che già riceveva (identico a quello di un'altra
    # lettura della lega) e nel corpo non c'è traccia dei nuovi campi.
    reference = client.get(
        f"/leagues/{league_id}/calendario", headers={"Authorization": f"Bearer {outsider_token}"}
    )
    assert reference.status_code in {403, 404}
    for path in ("calendario/h2h", f"calendario/scontri/{slot_id}"):
        denied = client.get(
            f"/leagues/{league_id}/{path}", headers={"Authorization": f"Bearer {outsider_token}"}
        )
        assert denied.status_code == reference.status_code
        assert "MovesUsed" not in denied.text
        assert "movesUsed" not in denied.text
        assert "maxMoves" not in denied.text
    # Senza accesso (nessun token) nemmeno si arriva ai dati.
    anonymous = client.get(f"/leagues/{league_id}/calendario/h2h")
    assert anonymous.status_code == 401
