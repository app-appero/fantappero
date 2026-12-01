"""Elenco dei turni di «Ricalcola turno» (1.6): per lega e raggruppato per finestra reale."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.leagues.test_scoring_service import (
    _build_two_team_round,
    _make_user,
    _seed_catalog,
    _sync_match,
)

from database.enums import FantasyTurnKind, FantasyTurnStatus, LeagueState
from database.session import create_session_factory
from fantasy_ratings.service import compute_fixture_ratings
from fantasy_turns.models import FantasyRound
from fantasy_turns.round_calculation_service import calculate_league_round
from fantasy_turns.round_formula_recalc_service import list_recalc_rounds, recalc_rounds_formula
from leagues.models.league import League
from sports_data.fixtures.models import Fixture

V1 = "beta-v0.1"
V2 = "beta-v0.2"


@pytest.fixture()
def db_session(db_url: str, migrated_engine: object) -> Iterator[Session]:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _calculated_round(db_session: Session) -> FantasyRound:
    fixture = db_session.execute(
        select(Fixture).where(Fixture.provider_id == 1035055)
    ).scalar_one_or_none()
    if fixture is None:
        _seed_catalog(db_session)
        db_session.commit()
        fixture = _sync_match(db_session)
        db_session.commit()
        compute_fixture_ratings(db_session, fixture_id=fixture.id)
        db_session.commit()
    fantasy_round, _teams = _build_two_team_round(db_session, fixture)
    calculate_league_round(
        db_session,
        round_id=fantasy_round.id,
        league_id=fantasy_round.league_id,
        actor_id=None,
        automatic=False,
    )
    db_session.commit()
    return fantasy_round


def _league(db_session: Session, league_id: UUID) -> League:
    db_session.expire_all()
    league = db_session.get(League, league_id)
    assert league is not None
    return league


def _reactivate(db_session: Session, *league_ids: UUID) -> None:
    """Richiudere il turno conclude la lega (stagione finita): per la prova la si riattiva."""
    db_session.expire_all()
    for league_id in league_ids:
        league = db_session.get(League, league_id)
        assert league is not None
        league.state = LeagueState.ACTIVE
    db_session.commit()


def _skipped_round(db_session: Session, league_id: UUID) -> FantasyRound:
    now = datetime.now(UTC)
    skipped = FantasyRound(
        league_id=league_id,
        number=2,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=now + timedelta(days=10),
        window_end_at=now + timedelta(days=13),
        status=FantasyTurnStatus.SKIPPED,
        generated_at=now,
    )
    db_session.add(skipped)
    db_session.commit()
    return skipped


def test_with_a_league_there_is_one_row_per_round_and_without_leagues_rows_are_grouped_by_window(
    db_session: Session,
) -> None:
    first = _calculated_round(db_session)
    second = _calculated_round(db_session)
    skipped = _skipped_round(db_session, first.league_id)
    actor = _make_user(db_session).id
    db_session.commit()

    # Con l'unico turno omologato le due leghe di prova si sono concluse da sole: senza `leagueId`
    # l'elenco guarda solo le leghe ATTIVE, quindi non le vede; con `leagueId` sì.
    assert not any(first.id in row.round_ids for row in list_recalc_rounds(db_session))
    for league_id in (first.league_id, second.league_id):
        assert _league(db_session, league_id).state == LeagueState.CONCLUDED
    _reactivate(db_session, first.league_id, second.league_id)

    # Una lega: una riga per turno (anche il turno saltato, grigio con il motivo).
    own = list_recalc_rounds(db_session, league_id=first.league_id)
    assert {tuple(row.round_ids) for row in own} == {(first.id,), (skipped.id,)}
    by_round = {row.round_ids[0]: row for row in own}
    assert by_round[first.id].key == f"round:{first.id}"
    assert by_round[first.id].label == "Turno 1" and by_round[first.id].round_number == 1
    assert by_round[first.id].status == "homologated"
    assert by_round[first.id].can_recalc is True and by_round[first.id].blocked_reason is None
    assert by_round[first.id].formula_version == V1
    assert by_round[first.id].calculated_at is not None
    assert by_round[first.id].leagues_count == 1
    assert by_round[skipped.id].status == "skipped"
    assert by_round[skipped.id].can_recalc is False
    assert by_round[skipped.id].blocked_reason == "Turno saltato: non ha partite da ricalcolare."
    assert by_round[skipped.id].formula_version is None
    # Prima il turno ricalcolabile, poi quello grigio (anche se il grigio è più recente).
    assert by_round[skipped.id].window_start > by_round[first.id].window_start
    assert [row.round_ids[0] for row in own] == [first.id, skipped.id]

    # Tutte le leghe attive: lo stesso turno reale (stesse partite) è UNA riga con i due turni.
    grouped = list_recalc_rounds(db_session)
    real_turn = next(row for row in grouped if first.id in row.round_ids)
    assert set(real_turn.round_ids) == {first.id, second.id}
    assert set(real_turn.league_ids) == {first.league_id, second.league_id}
    assert real_turn.leagues_count == 2
    assert real_turn.label == "Turno 1" and real_turn.round_number == 1
    assert real_turn.key.startswith("window:")
    assert real_turn.formula_version == V1 and real_turn.status == "homologated"
    assert real_turn.window_start <= real_turn.window_end
    assert any(skipped.id in row.round_ids for row in grouped)
    # Ordine: prima TUTTI i ricalcolabili, poi gli altri; ognuno dei due gruppi dal più recente.
    flags = [row.can_recalc for row in grouped]
    assert flags == sorted(flags, reverse=True) and True in flags and False in flags
    for recalculable in (True, False):
        starts = [row.window_start for row in grouped if row.can_recalc is recalculable]
        assert starts == sorted(starts, reverse=True)
    skipped_row = next(row for row in grouped if skipped.id in row.round_ids)
    assert skipped_row.window_start > real_turn.window_start
    assert grouped.index(real_turn) < grouped.index(skipped_row)
    # Una riga sola per finestra: nessun turno compare due volte.
    all_ids = [round_id for row in grouped for round_id in row.round_ids]
    assert len(all_ids) == len(set(all_ids))

    # Una lega passa alla nuova formula, l'altra no: la riga dice «formule diverse».
    result = recalc_rounds_formula(
        db_session,
        round_ids=[second.id],
        formula_version=V2,
        actor_id=actor,
        reason="Solo una lega",
    )
    assert result.rounds_recalculated == 1, result.errors
    _reactivate(db_session, first.league_id, second.league_id)
    mixed = next(row for row in list_recalc_rounds(db_session) if first.id in row.round_ids)
    assert mixed.formula_version == "mixed"
    assert mixed.calculated_at is not None
    own_second = list_recalc_rounds(db_session, league_id=second.league_id)
    assert own_second[0].formula_version == V2
    own_first = list_recalc_rounds(db_session, league_id=first.league_id)
    assert {row.round_ids[0]: row.formula_version for row in own_first}[first.id] == V1

    # Anche l'altra: ora tutte e due sono sulla nuova formula.
    recalc_rounds_formula(
        db_session,
        round_ids=[first.id],
        formula_version=V2,
        actor_id=actor,
        reason="Anche l'altra",
    )
    _reactivate(db_session, first.league_id, second.league_id)
    same = next(row for row in list_recalc_rounds(db_session) if first.id in row.round_ids)
    assert same.formula_version == V2
