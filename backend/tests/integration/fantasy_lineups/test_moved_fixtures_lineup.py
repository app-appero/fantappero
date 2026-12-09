# ruff: noqa: F811
"""Formazione e partite spostate fuori dal turno (2/12/2026).

Una partita agganciata al turno viene spostata dal fornitore fuori dalle date del turno: i
calciatori dei due club non hanno più una partita nel turno, non si possono schierare e la
risposta di Formazione lo dice con il motivo ``fixture_moved``. Chi era già in formazione resta
(come per ogni calciatore senza partita) e la formazione si può salvare ancora.

La regola voluta (scelta «Escludi quei giocatori»): l'indisponibilità segue il **club reale
attuale** del calciatore (``moved_out_athlete_ids`` / ``club_by_athlete``: listone, poi rosa reale),
non chi lo possiede nel fantacalcio. Se cambia club e va dove si gioca nel turno torna
disponibile; se va in un club con la partita spostata e nessun'altra nel turno resta
indisponibile; uno scambio fra fantallenatori non cambia niente; e la copertura sotto il 75%
non toglie validità al turno.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session
from tests.integration.fantasy_lineups.test_lineup_turn_start_autofill import (
    _payload,
    _save,
    _url,
)
from tests.integration.fantasy_lineups.test_trade_overflow_lineup import (  # noqa: F401
    _headers,
    _trade,
    _trade_league,
    competition_ids,
    db_session,
)

from database.enums import FantasyTurnStatus
from fantasy_lineups.availability import MOVED_FIXTURE_NOTE
from fantasy_turns.models import FantasyRound, FantasyRoundFixture, MovedFixtureCase
from fantasy_turns.rules import DEFAULT_LEAGUE_TZ, TimeWindow
from fantasy_turns.service import FantasyTurnService
from leagues.models.league import League
from notifications.lock_reminder_service import LineupLockReminderService
from notifications.models import Notification
from sports_data.fixtures.models import Fixture
from sports_data.listone.models import RoleAssignment
from sports_data.roster.models import SquadMembership


def _first_fixture_of_round(db_session: Session, setup: dict) -> Fixture:
    db_session.expire_all()
    fixture = db_session.scalars(
        select(Fixture)
        .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == Fixture.id)
        .where(FantasyRoundFixture.round_id == UUID(setup["round_id"]))
        .order_by(Fixture.provider_id.asc())
    ).first()
    assert fixture is not None
    return fixture


def _move_fixture_out(db_session: Session, setup: dict) -> tuple[Fixture, set[UUID]]:
    """Il fornitore sposta la prima partita a fra 3 ore: fuori dalle date del turno."""
    fixture = _first_fixture_of_round(db_session, setup)
    clubs = {fixture.home_club_id, fixture.away_club_id}
    fixture.kickoff_at = datetime.now(UTC) + timedelta(hours=3)
    db_session.commit()
    athletes = set(
        db_session.scalars(
            select(RoleAssignment.athlete_id).where(RoleAssignment.club_id.in_(clubs))
        ).all()
    )
    return fixture, athletes


def _get(client: TestClient, setup: dict, team: str = "a") -> dict:
    response = client.get(_url(setup), headers=_headers(setup[f"token_{team}"]))
    assert response.status_code == 200, response.json()
    return response.json()


def _fixtures_of_round(db_session: Session, setup: dict) -> list[Fixture]:
    """Le partite del turno, nell'ordine di creazione del mondo di prova (una per campionato)."""
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Fixture)
            .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == Fixture.id)
            .where(FantasyRoundFixture.round_id == UUID(setup["round_id"]))
            .order_by(Fixture.provider_id.asc())
        ).all()
    )


def _move_fixtures_out(db_session: Session, setup: dict, count: int) -> list[Fixture]:
    """Il fornitore sposta le prime ``count`` partite a poche ore da ora, fuori dal turno."""
    moved = _fixtures_of_round(db_session, setup)[:count]
    for index, fixture in enumerate(moved):
        fixture.kickoff_at = datetime.now(UTC) + timedelta(hours=3 + index)
    db_session.commit()
    return moved


def _athletes_of_team(setup: dict, team: str = "a") -> list[UUID]:
    return [athlete_id for ids in setup[f"roles_{team}"].values() for athlete_id in ids]


def _role_assignment(db_session: Session, athlete_id: UUID) -> RoleAssignment:
    db_session.expire_all()
    return db_session.scalars(
        select(RoleAssignment).where(
            RoleAssignment.athlete_id == athlete_id, RoleAssignment.season_year == 2026
        )
    ).one()


def _athlete_of_club(
    db_session: Session, athlete_ids: list[UUID], clubs: set[UUID | None], *, inside: bool
) -> UUID:
    """Un calciatore tra ``athlete_ids`` il cui club (listone) è, o non è, in ``clubs``."""
    for athlete_id in athlete_ids:
        if (_role_assignment(db_session, athlete_id).club_id in clubs) is inside:
            return athlete_id
    raise AssertionError("nessun calciatore adatto nella rosa")


def test_players_of_the_moved_clubs_are_unavailable_with_the_reason(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl1", id_offset=8_100_000)
    _, moved_athletes = _move_fixture_out(db_session, setup)

    context = _get(client, setup)

    roster = {item["athleteId"]: item for item in context["roster"]}
    mine_moved = {str(a) for a in moved_athletes} & roster.keys()
    assert mine_moved  # la rosa ha giocatori di quei club
    for athlete_id in mine_moved:
        player = roster[athlete_id]
        assert player["selectionBlocked"] is True
        assert player["probableHint"] == "unavailable"
        assert player["probableNote"] == MOVED_FIXTURE_NOTE
        assert player["locked"] is False
    others = roster.keys() - mine_moved
    assert others
    for athlete_id in others:
        assert roster[athlete_id]["selectionBlocked"] is False
    assert set(context["unavailableReasons"]) == mine_moved
    assert set(context["unavailableReasons"].values()) == {"fixture_moved"}
    assert set(context["unavailableAthleteIds"]) == mine_moved
    # Il caso è in attesa e il blocco del turno non cade oggi.
    case = db_session.get(MovedFixtureCase, UUID(setup["round_id"]))
    assert case is not None and case.status == "pending"
    assert context["status"] == "open"
    assert datetime.fromisoformat(context["cutoffAt"]) > datetime.now(UTC) + timedelta(days=1)


def test_a_normal_turn_has_no_unavailable_reasons(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl2", id_offset=8_200_000)

    context = _get(client, setup)

    assert context["unavailableReasons"] == {}
    assert context["unavailableAthleteIds"] == []


def test_a_moved_player_cannot_enter_the_starters(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl3", id_offset=8_300_000)
    _, moved_athletes = _move_fixture_out(db_session, setup)
    payload = _payload(setup)
    role_of = setup["role_of"]
    starters = list(payload["starterAthleteIds"])
    bench = list(payload["benchAthleteIds"])
    # Scambio di posto fra un panchinaro spostato e un titolare dello stesso ruolo che gioca.
    swap = next(
        (bench_index, starter_index)
        for bench_index, bench_id in enumerate(bench)
        if UUID(bench_id) in moved_athletes
        for starter_index, starter_id in enumerate(starters)
        if UUID(starter_id) not in moved_athletes
        and role_of[UUID(starter_id)] == role_of[UUID(bench_id)]
    )
    bench_index, starter_index = swap
    starters[starter_index], bench[bench_index] = bench[bench_index], starters[starter_index]

    response = client.put(
        _url(setup),
        headers=_headers(setup["token_a"]),
        json={**payload, "starterAthleteIds": starters, "benchAthleteIds": bench},
    )

    assert response.status_code == 400
    assert response.json()["code"] == "player_unavailable"
    assert "spostata fuori da questo turno" in response.json()["message"]


def test_a_lineup_saved_before_the_move_keeps_its_players_and_can_be_saved_again(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl4", id_offset=8_400_000)
    payload = _payload(setup)
    _save(client, setup, payload)
    _, moved_athletes = _move_fixture_out(db_session, setup)
    starters = {UUID(item) for item in payload["starterAthleteIds"]}
    assert starters & moved_athletes  # il caso vero: titolari che non hanno più la partita

    context = _get(client, setup)

    saved_starters = {item["athleteId"] for item in context["lineup"]["starters"]}
    assert saved_starters == {str(item) for item in starters}
    assert saved_starters & set(context["unavailableReasons"])
    # Salvare di nuovo la stessa formazione resta possibile: nessun titolare nuovo.
    _save(client, setup, payload)


def test_the_decision_does_not_change_who_can_be_fielded(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """«Escludi quei giocatori» (anche a scadenza): gli stessi calciatori restano non inseribili."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl5", id_offset=8_500_000)
    _, moved_athletes = _move_fixture_out(db_session, setup)
    before = _get(client, setup)

    response = client.post(
        f"/leagues/{setup['league_id']}/partite-spostate/{setup['round_id']}/decisione",
        headers=_headers(setup["token_a"]),
        json={"policy": "exclude_players"},
    )
    assert response.status_code == 200, response.json()
    after = _get(client, setup)

    assert after["unavailableReasons"] == before["unavailableReasons"]
    assert set(after["unavailableReasons"]) <= {str(item) for item in moved_athletes}
    assert after["unavailableReasons"]


def test_no_lock_notice_for_a_fixture_moved_out_of_the_turn(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """«Blocco formazione in arrivo» non parte per una partita spostata fuori dal turno."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl6", id_offset=8_600_000)
    fixture = _first_fixture_of_round(db_session, setup)
    # La partita spostata comincia fra 20 minuti: il suo blocco (15 minuti prima) sarebbe imminente.
    fixture.kickoff_at = datetime.now(UTC) + timedelta(minutes=20)
    db_session.commit()
    _get(client, setup)  # la lettura di Formazione riconcilia il turno e tiene fuori la partita

    LineupLockReminderService(db_session).send_due_reminders(
        now=datetime.now(UTC), window_minutes=120
    )
    notes = db_session.scalars(
        select(Notification).where(
            Notification.dedup_key.startswith(f"lineup_lock_reminder:{setup['round_id']}")
        )
    ).all()

    assert notes == []


# --- «Escludi quei giocatori»: l'indisponibilità segue il CLUB REALE ATTUALE del calciatore ---


def test_a_player_who_moves_to_a_club_that_plays_in_the_turn_is_available_again(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """Il calciatore cambia club reale (listone) e va in un club che gioca nel turno: si schiera."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl7", id_offset=8_700_000)
    moved_fixtures = _move_fixtures_out(db_session, setup, 1)
    moved_clubs = {moved_fixtures[0].home_club_id, moved_fixtures[0].away_club_id}
    playing_club = _fixtures_of_round(db_session, setup)[1].home_club_id
    assert playing_club not in moved_clubs
    mover = _athlete_of_club(db_session, _athletes_of_team(setup), moved_clubs, inside=True)
    stays = next(
        athlete_id
        for athlete_id in _athletes_of_team(setup)
        if athlete_id != mover and _role_assignment(db_session, athlete_id).club_id in moved_clubs
    )
    before = _get(client, setup)
    assert str(mover) in before["unavailableReasons"]
    assert str(stays) in before["unavailableReasons"]

    # Il calciatore passa a un altro club reale, che gioca nel turno.
    _role_assignment(db_session, mover).club_id = playing_club
    db_session.commit()
    after = _get(client, setup)

    assert str(mover) not in after["unavailableReasons"]
    assert str(mover) not in after["unavailableAthleteIds"]
    player = next(item for item in after["roster"] if item["athleteId"] == str(mover))
    assert player["selectionBlocked"] is False
    assert player["probableHint"] != "unavailable"
    # Gli altri del club con la partita spostata restano indisponibili.
    assert str(stays) in after["unavailableReasons"]
    assert set(after["unavailableReasons"]) == set(before["unavailableReasons"]) - {str(mover)}


def test_the_same_follows_the_squad_when_the_club_comes_from_the_real_squad(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """Senza il club nel listone vale la rosa attiva del club reale: anche così si segue il club."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl8", id_offset=8_800_000)
    moved_fixtures = _move_fixtures_out(db_session, setup, 1)
    moved_clubs = {moved_fixtures[0].home_club_id, moved_fixtures[0].away_club_id}
    playing_fixture = _fixtures_of_round(db_session, setup)[1]
    mover = _athlete_of_club(db_session, _athletes_of_team(setup), moved_clubs, inside=True)
    old_club = _role_assignment(db_session, mover).club_id
    assert old_club is not None
    assert str(mover) in _get(client, setup)["unavailableReasons"]

    # Il listone non ha più il club; la rosa reale dice: lasciato il vecchio, preso il nuovo.
    _role_assignment(db_session, mover).club_id = None
    db_session.add_all(
        [
            SquadMembership(
                athlete_id=mover,
                club_id=old_club,
                sport_season_id=playing_fixture.sport_season_id,
                is_active=False,
                ended_at=datetime.now(UTC).date(),
            ),
            SquadMembership(
                athlete_id=mover,
                club_id=playing_fixture.home_club_id,
                sport_season_id=playing_fixture.sport_season_id,
                is_active=True,
            ),
        ]
    )
    db_session.commit()

    after = _get(client, setup)

    assert str(mover) not in after["unavailableReasons"]
    player = next(item for item in after["roster"] if item["athleteId"] == str(mover))
    assert player["selectionBlocked"] is False


def test_a_player_who_moves_to_another_club_with_a_moved_fixture_stays_unavailable(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """Due partite spostate: il calciatore va dal primo club al secondo, nessun'altra partita."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl9", id_offset=8_900_000)
    first, second = _move_fixtures_out(db_session, setup, 2)
    first_clubs = {first.home_club_id, first.away_club_id}
    mover = _athlete_of_club(db_session, _athletes_of_team(setup), first_clubs, inside=True)
    assert str(mover) in _get(client, setup)["unavailableReasons"]
    # Chi invece va in un club che gioca (la terza partita non è spostata) torna disponibile.
    playing_club = _fixtures_of_round(db_session, setup)[2].home_club_id
    lucky = _athlete_of_club(
        db_session,
        [item for item in _athletes_of_team(setup) if item != mover],
        first_clubs,
        inside=True,
    )

    _role_assignment(db_session, mover).club_id = second.home_club_id
    _role_assignment(db_session, lucky).club_id = playing_club
    db_session.commit()
    after = _get(client, setup)

    # Il club nuovo ha la partita spostata fuori dal turno e nessun'altra: resta indisponibile.
    assert after["unavailableReasons"][str(mover)] == "fixture_moved"
    assert str(mover) in after["unavailableAthleteIds"]
    player = next(item for item in after["roster"] if item["athleteId"] == str(mover))
    assert player["selectionBlocked"] is True
    assert player["probableNote"] == MOVED_FIXTURE_NOTE
    assert str(lucky) not in after["unavailableReasons"]


def test_only_the_coach_changes_the_player_stays_unavailable(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """Scambio fra fantallenatori: cambia chi lo possiede, non il club. Resta indisponibile."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl10", id_offset=9_000_000)
    moved_fixtures = _move_fixtures_out(db_session, setup, 1)
    moved_clubs = {moved_fixtures[0].home_club_id, moved_fixtures[0].away_club_id}
    role_of = setup["role_of"]
    mine = _athlete_of_club(db_session, _athletes_of_team(setup, "a"), moved_clubs, inside=True)
    theirs = next(
        athlete_id
        for athlete_id in _athletes_of_team(setup, "b")
        if role_of[athlete_id] == role_of[mine]
        and _role_assignment(db_session, athlete_id).club_id not in moved_clubs
    )
    assert str(mine) in _get(client, setup, "a")["unavailableReasons"]
    assert str(theirs) not in _get(client, setup, "b")["unavailableReasons"]

    _trade(client, setup, offered=[mine], requested=[theirs])

    # Ora `mine` è nella rosa di B, `theirs` in quella di A: il club reale è lo stesso di prima.
    context_b = _get(client, setup, "b")
    assert {item["athleteId"] for item in context_b["roster"]} >= {str(mine)}
    assert context_b["unavailableReasons"][str(mine)] == "fixture_moved"
    player = next(item for item in context_b["roster"] if item["athleteId"] == str(mine))
    assert player["selectionBlocked"] is True
    assert player["probableNote"] == MOVED_FIXTURE_NOTE
    context_a = _get(client, setup, "a")
    assert str(mine) not in {item["athleteId"] for item in context_a["roster"]}
    assert str(theirs) not in context_a["unavailableReasons"]
    assert _role_assignment(db_session, mine).club_id in moved_clubs


def test_under_the_coverage_threshold_the_turn_stays_valid(
    client: TestClient, db_session: Session, competition_ids: list[str]
) -> None:
    """Con le partite spostate la copertura scende sotto il 75%: il turno non si ricontrolla."""
    setup = _trade_league(client, db_session, competition_ids, prefix="mvl11", id_offset=9_100_000)
    first, _second = _move_fixtures_out(db_session, setup, 2)
    third = _fixtures_of_round(db_session, setup)[2]
    # Mezza rosa gioca nei club delle partite spostate: restano 6 titolari su 11 (sotto il 75%).
    db_session.execute(
        update(RoleAssignment)
        .where(RoleAssignment.club_id == third.away_club_id)
        .values(club_id=first.home_club_id)
    )
    db_session.commit()
    _get(client, setup)  # la lettura di Formazione riconcilia il turno e tiene fuori le due partite
    league = db_session.get(League, UUID(setup["league_id"]))
    fantasy_round = db_session.get(FantasyRound, UUID(setup["round_id"]))
    assert league is not None and fantasy_round is not None
    service = FantasyTurnService(db_session)
    window = TimeWindow(
        start_at=fantasy_round.window_start_at,
        end_at=fantasy_round.window_end_at,
        kind=fantasy_round.kind,
        timezone=str(DEFAULT_LEAGUE_TZ),
    )
    # Il presupposto: sotto il 75% un turno nuovo non nascerebbe (una sola partita dentro le date).
    assert service._window_meets_coverage(league, window) is False

    removed = service._prune_invalid_rounds(league)
    reevaluated = service._reevaluate_future_rounds_threshold(
        league, now=datetime.now(UTC), actor_id=None, auto_open=False
    )
    db_session.commit()

    # Non si pota, non diventa «saltato» e resta aperto: la sua validità non si ricontrolla.
    assert removed == 0
    assert reevaluated.skipped == 0
    db_session.expire_all()
    fantasy_round = db_session.get(FantasyRound, UUID(setup["round_id"]))
    assert fantasy_round is not None
    assert fantasy_round.status == FantasyTurnStatus.OPEN
    assert fantasy_round.skip_reason is None
    context = _get(client, setup)
    assert context["status"] == "open"
    assert context["unavailableReasons"]
