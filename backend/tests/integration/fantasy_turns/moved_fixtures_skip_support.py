"""Scenario dei test «Salta il turno» (partite spostate): il turno 21 in piccolo, con il calendario.

Parte dal mondo di ``moved_fixtures_support.build_world`` (una lega con un admin e un membro, un
turno con due partite spostate fuori finestra) e gli costruisce intorno una stagione di turni
veri (finestre weekend/infrasettimanali consecutive, come in produzione) e un Calendario
fantallenatori **ancorato** (``league_calendar_round_windows``), generato dal motore vero
(``plan_calendar``) sulle finestre che esistevano allora:

- ``played`` turni già giocati e omologati, con le loro giornate e i loro risultati;
- il turno con le partite spostate (numero ``played + 1``), poi ``after`` turni da giocare;
- ``spare`` turni in più **creati dopo** il calendario: sono le finestre libere in fondo alla
  stagione dove può scalare l'ultima giornata. Senza (``spare=0``) l'ultima giornata non trova
  una finestra e «Salta il turno» non è disponibile.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from tests.integration.fantasy_turns.moved_fixtures_support import World, build_world

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueCalendarStatus,
)
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from fantasy_turns.rules import midweek_window, weekend_window
from leagues.calendar_planning import plan_calendar
from leagues.calendar_service import LeagueCalendarService
from leagues.models.league import League
from leagues.models.league_calendar import (
    LeagueCalendar,
    LeagueCalendarRoundWindow,
    LeagueCalendarSlot,
)
from leagues.models.league_membership import LeagueMembership
from sports_data.fixtures.models import Fixture


@dataclass
class CalendarWorld:
    world: World
    #: Numero del turno → id del turno (tutti i turni della lega).
    rounds: dict[int, UUID]
    #: Numero della giornata (prima dello spostamento) → id dello scontro (slot).
    slot_ids: dict[int, UUID]
    membership_ids: list[UUID]
    calendar_id: UUID | None
    #: Numero del turno con le partite spostate.
    turn_number: int
    extra: dict[str, object] = field(default_factory=dict)


def _sequential_windows(first_start: datetime, count: int, *, kind: FantasyTurnKind):
    """``count`` finestre consecutive da ``first_start`` (weekend e infrasettimanali alternati)."""
    windows = []
    cursor_kind = kind
    anchor = first_start.astimezone(UTC).date()
    for _ in range(count):
        window = (
            weekend_window(anchor)
            if cursor_kind == FantasyTurnKind.WEEKEND
            else midweek_window(anchor)
        )
        windows.append(window)
        anchor = (window.end_at.astimezone(UTC) + timedelta(hours=2)).date()
        cursor_kind = (
            FantasyTurnKind.MIDWEEK
            if cursor_kind == FantasyTurnKind.WEEKEND
            else FantasyTurnKind.WEEKEND
        )
    return windows


def _align_turn_to_a_real_window(db_session: Session, world: World):
    """Il turno del mondo di prova sta su una vera finestra weekend (venerdì-martedì)."""
    window = weekend_window(world.window_start.date())
    fantasy_round = db_session.get(FantasyRound, world.round_id)
    assert fantasy_round is not None
    fantasy_round.window_start_at = window.start_at
    fantasy_round.window_end_at = window.end_at
    first_inside = window.start_at + timedelta(hours=14)
    for index, fixture_id in enumerate(world.inside_fixture_ids):
        fixture = db_session.get(Fixture, fixture_id)
        assert fixture is not None
        fixture.kickoff_at = first_inside + timedelta(minutes=30 * index)
        link = db_session.scalars(
            select(FantasyRoundFixture).where(
                FantasyRoundFixture.round_id == world.round_id,
                FantasyRoundFixture.fixture_id == fixture_id,
            )
        ).one()
        link.observed_kickoff_at = fixture.kickoff_at
    world.window_start = window.start_at
    world.window_end = window.end_at
    world.first_inside_kickoff = first_inside
    db_session.flush()
    return window


def build_calendar_world(
    client: TestClient,
    db_session: Session,
    *,
    played: int = 2,
    after: int = 2,
    spare: int = 1,
    anchored: bool = True,
    with_calendar: bool = True,
    status: FantasyTurnStatus = FantasyTurnStatus.SCHEDULED,
) -> CalendarWorld:
    world = build_world(client, db_session, status=status)
    turn_window = _align_turn_to_a_real_window(db_session, world)
    league = db_session.get(League, world.league_id)
    assert league is not None
    league.created_at = datetime.now(UTC) - timedelta(days=400)
    turn_number = played + 1

    turn = db_session.get(FantasyRound, world.round_id)
    assert turn is not None
    turn.number = turn_number
    db_session.flush()

    # Turni già giocati: finestre precedenti, concluse e omologate.
    rounds: dict[int, UUID] = {turn_number: turn.id}
    past_start = turn_window.start_at - timedelta(days=7 * played + 14)
    now = datetime.now(UTC)
    for index, window in enumerate(
        _sequential_windows(past_start, played, kind=FantasyTurnKind.WEEKEND)
    ):
        fantasy_round = FantasyRound(
            league_id=world.league_id,
            number=index + 1,
            kind=(FantasyTurnKind.WEEKEND if index % 2 == 0 else FantasyTurnKind.MIDWEEK),
            window_start_at=window.start_at,
            window_end_at=window.end_at,
            cutoff_at=window.start_at + timedelta(hours=10),
            status=FantasyTurnStatus.LOCKED,
            generated_at=now,
            homologation_status=FantasyRoundHomologationStatus.HOMOLOGATED,
            homologated_at=now,
        )
        db_session.add(fantasy_round)
        db_session.flush()
        rounds[fantasy_round.number] = fantasy_round.id

    # Turni da giocare dopo quello con le partite spostate (e le finestre libere in fondo).
    later_windows = _sequential_windows(
        turn_window.end_at + timedelta(days=1),
        after + spare,
        kind=FantasyTurnKind.MIDWEEK,
    )
    later_ids: list[UUID] = []
    for index, window in enumerate(later_windows):
        number = turn_number + 1 + index
        fantasy_round = FantasyRound(
            league_id=world.league_id,
            number=number,
            kind=(FantasyTurnKind.MIDWEEK if index % 2 == 0 else FantasyTurnKind.WEEKEND),
            window_start_at=window.start_at,
            window_end_at=window.end_at,
            cutoff_at=window.start_at + timedelta(hours=10),
            status=FantasyTurnStatus.SCHEDULED,
            generated_at=now,
        )
        db_session.add(fantasy_round)
        db_session.flush()
        rounds[number] = fantasy_round.id
        later_ids.append(fantasy_round.id)
    db_session.commit()

    memberships = list(
        db_session.scalars(
            select(LeagueMembership)
            .where(LeagueMembership.league_id == world.league_id)
            .order_by(LeagueMembership.created_at.asc(), LeagueMembership.id.asc())
        ).all()
    )
    membership_ids = [row.id for row in memberships]
    existing = db_session.scalars(
        select(LeagueCalendar).where(LeagueCalendar.league_id == world.league_id)
    ).first()
    if existing is not None:
        db_session.delete(existing)
        db_session.commit()
    if not with_calendar:
        return CalendarWorld(world, rounds, {}, membership_ids, None, turn_number)

    # Il calendario viene generato quando i turni «in fondo» (``spare``) non esistevano ancora:
    # come la ``generate`` vera, ogni finestra valida diventa una giornata (1:1).
    spare_ids = later_ids[len(later_ids) - spare :] if spare else []
    for fantasy_round_id in spare_ids:
        spare_round = db_session.get(FantasyRound, fantasy_round_id)
        assert spare_round is not None
        spare_round.status = FantasyTurnStatus.SKIPPED
    db_session.flush()
    service = LeagueCalendarService(db_session)
    windows = service.build_windows(league)
    plan = plan_calendar(membership_ids, windows)
    number_by_window = {
        (row.window_start_at, row.window_end_at): row.number
        for row in service._european_rounds(league)
    }
    calendar = LeagueCalendar(
        league_id=world.league_id,
        status=LeagueCalendarStatus.CONFIRMED,
        algorithm_version=plan.algorithm_version,
        participant_fingerprint="0" * 64,
        participant_count=4,
        round_count=plan.round_count,
        matchup_count=plan.matchup_count,
        bye_count=plan.bye_count,
        cycle_length=plan.cycle_length,
        cycle_count=plan.cycle_count,
        windows_fingerprint=plan.windows_fingerprint,
        generated_at=now,
        confirmed_at=now,
    )
    db_session.add(calendar)
    db_session.flush()
    local_to_absolute = {
        planned.round_number: number_by_window[(planned.window_start_at, planned.window_end_at)]
        for planned in plan.rounds
    }
    for slot in plan.slots:
        number = local_to_absolute[slot.round_number]
        played_round = number <= played
        db_session.add(
            LeagueCalendarSlot(
                calendar_id=calendar.id,
                round_number=number,
                slot_index=slot.slot_index,
                is_bye=slot.is_bye,
                home_membership_id=slot.home_membership_id,
                away_membership_id=slot.away_membership_id,
                home_score=61.5 if played_round and not slot.is_bye else None,
                away_score=58.0 if played_round and not slot.is_bye else None,
                home_fantasy_goals=2 if played_round and not slot.is_bye else None,
                away_fantasy_goals=1 if played_round and not slot.is_bye else None,
                outcome="home" if played_round and not slot.is_bye else None,
                result_final=played_round and not slot.is_bye,
                result_computed_at=now if played_round and not slot.is_bye else None,
            )
        )
    if anchored:
        for planned in plan.rounds:
            db_session.add(
                LeagueCalendarRoundWindow(
                    calendar_id=calendar.id,
                    round_number=local_to_absolute[planned.round_number],
                    cycle_number=planned.cycle_number,
                    cycle_round_number=planned.cycle_round_number,
                    window_start_at=planned.window_start_at,
                    window_end_at=planned.window_end_at,
                    window_kind=planned.window_kind.value,
                )
            )
    # Ora esistono anche i turni in fondo alla stagione, non ancora nel calendario.
    for fantasy_round_id in spare_ids:
        spare_round = db_session.get(FantasyRound, fantasy_round_id)
        assert spare_round is not None
        spare_round.status = FantasyTurnStatus.SCHEDULED
    db_session.commit()

    slot_ids = {
        slot.round_number: slot.id
        for slot in db_session.scalars(
            select(LeagueCalendarSlot).where(
                LeagueCalendarSlot.calendar_id == calendar.id,
                LeagueCalendarSlot.is_bye.is_(False),
            )
        ).all()
    }
    return CalendarWorld(world, rounds, slot_ids, membership_ids, calendar.id, turn_number)


def calendar_snapshot(db_session: Session, calendar_id: UUID) -> dict[str, object]:
    """Tutto ciò che «Salta il turno» potrebbe toccare del calendario, per i confronti."""
    db_session.expire_all()
    windows = db_session.scalars(
        select(LeagueCalendarRoundWindow)
        .where(LeagueCalendarRoundWindow.calendar_id == calendar_id)
        .order_by(LeagueCalendarRoundWindow.round_number)
    ).all()
    slots = db_session.scalars(
        select(LeagueCalendarSlot)
        .where(LeagueCalendarSlot.calendar_id == calendar_id)
        .order_by(LeagueCalendarSlot.round_number, LeagueCalendarSlot.slot_index)
    ).all()
    calendar = db_session.get(LeagueCalendar, calendar_id)
    assert calendar is not None
    return {
        "windows": [
            (
                row.round_number,
                row.cycle_number,
                row.cycle_round_number,
                row.window_start_at,
                row.window_end_at,
                row.window_kind,
            )
            for row in windows
        ],
        "slots": [
            (
                row.round_number,
                row.slot_index,
                row.id,
                row.home_membership_id,
                row.away_membership_id,
                row.home_score,
                row.away_score,
                row.outcome,
                row.result_final,
                row.result_computed_at,
            )
            for row in slots
        ],
        "fingerprint": calendar.windows_fingerprint,
        "round_count": calendar.round_count,
        "matchup_count": calendar.matchup_count,
        "updated_at": calendar.updated_at,
    }
