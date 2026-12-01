"""«Ricalcola turno» (1.6): servizio, reversibilità, atomicità e registro."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from uuid import UUID

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.leagues.test_scoring_service import (
    _build_two_team_round,
    _make_user,
    _seed_catalog,
    _sync_match,
)

from auth.exceptions import ValidationAuthError
from database.enums import FantasyRoundHomologationStatus
from database.session import create_session_factory
from fantasy_lineups.models import EffectiveLineup
from fantasy_ratings.config import UnknownFormulaError
from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.round_formula import formula_version_for_round
from fantasy_ratings.round_scores import compute_round_athlete_scores
from fantasy_ratings.service import compute_fixture_ratings
from fantasy_turns.homologation_service import apply_round_correction
from fantasy_turns.models import FantasyRound
from fantasy_turns.round_calculation_service import calculate_league_round
from fantasy_turns.round_formula_recalc_service import (
    list_recalc_log,
    list_recalc_rounds,
    recalc_rounds_formula,
)
from leagues.models.league_calendar import LeagueCalendar, LeagueCalendarSlot
from leagues.models.league_standing import LeagueStanding
from notifications.models import Notification
from notifications.recipients import user_ids_for_league
from sports_data.fixtures.models import Fixture

V1 = "beta-v0.1"
V2 = "beta-v0.2"
ERROR_KEYS = {"leagueName", "roundNumber", "message"}


@pytest.fixture()
def db_session(db_url: str, migrated_engine: object) -> Iterator[Session]:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _fixture(db_session: Session) -> Fixture:
    """La partita vera (una volta per modulo) con i voti globali di beta-v0.1."""
    found = db_session.execute(
        select(Fixture).where(Fixture.provider_id == 1035055)
    ).scalar_one_or_none()
    if found is not None:
        return found
    _seed_catalog(db_session)
    db_session.commit()
    fixture = _sync_match(db_session)
    db_session.commit()
    compute_fixture_ratings(db_session, fixture_id=fixture.id)
    db_session.commit()
    return fixture


def _calculated_round(db_session: Session) -> FantasyRound:
    """Un turno di lega calcolato e omologato come oggi (formula attuale)."""
    fixture = _fixture(db_session)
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


def _operator(db_session: Session) -> UUID:
    user = _make_user(db_session)
    db_session.commit()
    return user.id


def _slot_state(db_session: Session, league_id: UUID) -> tuple:
    calendar = db_session.scalars(
        select(LeagueCalendar).where(LeagueCalendar.league_id == league_id)
    ).one()
    slot = db_session.scalars(
        select(LeagueCalendarSlot).where(LeagueCalendarSlot.calendar_id == calendar.id)
    ).one()
    db_session.refresh(slot)
    return (
        slot.home_score,
        slot.away_score,
        slot.home_fantasy_goals,
        slot.away_fantasy_goals,
        slot.outcome,
        slot.result_final,
    )


def _standings(db_session: Session, league_id: UUID) -> dict:
    return {
        row.fantasy_team_id: (
            row.played,
            row.won,
            row.drawn,
            row.lost,
            row.fantasy_goals_for,
            row.fantasy_goals_against,
            row.fantasy_points_for,
            row.fantasy_points_against,
            row.points,
            row.position,
        )
        for row in db_session.scalars(
            select(LeagueStanding).where(LeagueStanding.league_id == league_id)
        ).all()
    }


def _ratings(db_session: Session, league_id: UUID, version: str) -> dict:
    return {
        (row.fixture_id, row.athlete_provider_id): (
            row.display,
            row.raw,
            row.fantasy_score,
            row.eligible,
            row.updated_at,
        )
        for row in db_session.scalars(
            select(PlayerMatchRating).where(
                PlayerMatchRating.league_id == league_id,
                PlayerMatchRating.formula_version == version,
            )
        ).all()
    }


def _notification_count(db_session: Session, league_id: UUID) -> int:
    user_ids = [user_id for _team, user_id in user_ids_for_league(db_session, league_id)]
    return db_session.scalar(
        select(func.count()).select_from(Notification).where(Notification.user_id.in_(user_ids))
    )


def _state(db_session: Session, round_id: UUID) -> FantasyRound:
    db_session.expire_all()
    fantasy_round = db_session.get(FantasyRound, round_id)
    assert fantasy_round is not None
    return fantasy_round


@contextmanager
def _fixture_status(db_session: Session, status: str) -> Iterator[None]:
    """La partita vera finisce in un altro stato per un test e poi torna com'era."""
    fixture = _fixture(db_session)
    original = fixture.status_short
    fixture.status_short = status
    db_session.commit()
    try:
        yield
    finally:
        db_session.expire_all()
        fixture = _fixture(db_session)
        fixture.status_short = original
        db_session.commit()


def test_recalc_with_v02_then_back_to_v01_restores_exactly_points_and_results(
    db_session: Session,
) -> None:
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)

    base_round = _state(db_session, fantasy_round.id)
    assert base_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert base_round.homologation_formula_version == V1
    assert formula_version_for_round(db_session, base_round) == V1
    base_slot = _slot_state(db_session, league_id)
    base_standings = _standings(db_session, league_id)
    base_v1_ratings = _ratings(db_session, league_id, V1)
    base_scores = compute_round_athlete_scores(db_session, fantasy_round.id, league_id=league_id)
    base_effective = db_session.scalars(
        select(EffectiveLineup.effective_starter_ids).where(
            EffectiveLineup.round_id == fantasy_round.id
        )
    ).all()
    notifications_before = _notification_count(db_session, league_id)
    assert base_v1_ratings and base_slot[5] is True

    # --- Con la nuova formula voti, punti e risultati cambiano: il turno si richiude con beta-v0.2.
    result = recalc_rounds_formula(
        db_session,
        round_ids=[fantasy_round.id],
        formula_version=V2,
        actor_id=actor,
        reason="Prova della variante C",
    )
    assert result.rounds_considered == 1 and result.rounds_recalculated == 1
    assert result.rounds_failed == 0 and result.errors == [] and result.leagues == 1

    v2_round = _state(db_session, fantasy_round.id)
    assert v2_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert v2_round.homologation_formula_version == V2
    assert formula_version_for_round(db_session, v2_round) == V2
    v2_ratings = _ratings(db_session, league_id, V2)
    assert v2_ratings and set(v2_ratings) == set(base_v1_ratings)
    # I voti di beta-v0.1 restano com'erano (anche updated_at): né riscritti né cancellati.
    assert _ratings(db_session, league_id, V1) == base_v1_ratings
    v2_slot = _slot_state(db_session, league_id)
    assert (v2_slot[0], v2_slot[1]) != (base_slot[0], base_slot[1])
    assert v2_slot[5] is True
    # Il punteggio del turno mostrato (formazioni, scontri) legge la formula del turno.
    v2_scores = compute_round_athlete_scores(db_session, fantasy_round.id, league_id=league_id)
    assert {a: s.fantasy_score for a, s in v2_scores.items()} != {
        a: s.fantasy_score for a, s in base_scores.items()
    }
    # La classifica segue i nuovi punti.
    assert _standings(db_session, league_id) != base_standings or v2_slot[:4] != base_slot[:4]

    # --- Si torna indietro: stessi punti e stessi risultati di prima, al decimale.
    back = recalc_rounds_formula(
        db_session,
        round_ids=[fantasy_round.id],
        formula_version=V1,
        actor_id=actor,
        reason="Si torna alla formula attuale",
    )
    assert back.rounds_recalculated == 1 and back.rounds_failed == 0
    back_round = _state(db_session, fantasy_round.id)
    assert back_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert back_round.homologation_formula_version == V1
    assert _slot_state(db_session, league_id) == base_slot
    assert _standings(db_session, league_id) == base_standings
    assert _ratings(db_session, league_id, V1) == base_v1_ratings
    assert (
        db_session.scalars(
            select(EffectiveLineup.effective_starter_ids).where(
                EffectiveLineup.round_id == fantasy_round.id
            )
        ).all()
        == base_effective
    )
    back_scores = compute_round_athlete_scores(db_session, fantasy_round.id, league_id=league_id)
    assert {a: s.fantasy_score for a, s in back_scores.items()} == {
        a: s.fantasy_score for a, s in base_scores.items()
    }
    # I voti della nuova formula restano salvati: si può rifare il passo avanti.
    assert _ratings(db_session, league_id, V2) == v2_ratings

    # --- Nessuna notifica, né in andata né in ritorno.
    assert _notification_count(db_session, league_id) == notifications_before

    # --- Registro: una riga per turno di lega e per ricalcolo, con il turno e le due formule.
    log = list_recalc_log(db_session, league_id=league_id)
    assert [(row.from_version, row.to_version, row.status) for row in reversed(log)] == [
        (V1, V2, "ok"),
        (V2, V1, "ok"),
    ]
    assert all(row.round_id == fantasy_round.id and row.round_number == 1 for row in log)
    assert [row.reason for row in reversed(log)] == [
        "Prova della variante C",
        "Si torna alla formula attuale",
    ]
    assert all(row.league_name == "Lega Scontro Diretto" for row in log)
    assert {row.actor_name for row in log} != {""}


def test_correction_without_notification_is_silent_but_the_default_still_notifies(
    db_session: Session,
) -> None:
    """«Ricalcola storico» e le correzioni puntuali non cambiano: restano con le notifiche."""
    actor = _operator(db_session)
    silent_round = _calculated_round(db_session)
    before = _notification_count(db_session, silent_round.league_id)
    apply_round_correction(
        db_session, round_id=silent_round.id, actor_id=actor, reason="Prova", notify=False
    )
    db_session.commit()
    assert _notification_count(db_session, silent_round.league_id) == before

    loud_round = _calculated_round(db_session)
    before = _notification_count(db_session, loud_round.league_id)
    apply_round_correction(db_session, round_id=loud_round.id, actor_id=actor, reason="Prova")
    db_session.commit()
    assert _notification_count(db_session, loud_round.league_id) > before


def test_round_with_unfinished_matches_is_refused_and_left_untouched(db_session: Session) -> None:
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)
    base_slot = _slot_state(db_session, league_id)
    log_before = len(list_recalc_log(db_session, league_id=league_id))

    with _fixture_status(db_session, "2H"):
        rows = [row for row in list_recalc_rounds(db_session, league_id=league_id)]
        assert len(rows) == 1
        assert rows[0].can_recalc is False
        assert rows[0].status == "homologated"
        assert rows[0].blocked_reason == (
            "Ci sono partite in corso o ancora da giocare: si ricalcolano solo i turni finiti."
        )
        result = recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version=V2,
            actor_id=actor,
            reason="Non si può",
        )

    assert result.rounds_considered == 1 and result.rounds_recalculated == 0
    assert result.rounds_failed == 1
    assert len(result.errors) == 1
    assert set(result.errors[0]) == ERROR_KEYS
    assert result.errors[0]["leagueName"] == "Lega Scontro Diretto"
    assert result.errors[0]["roundNumber"] == "1"
    assert "partite in corso" in result.errors[0]["message"]

    untouched = _state(db_session, fantasy_round.id)
    assert untouched.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert untouched.homologation_formula_version == V1
    assert _slot_state(db_session, league_id) == base_slot
    assert _ratings(db_session, league_id, V2) == {}
    log = list_recalc_log(db_session, league_id=league_id)
    assert len(log) == log_before + 1
    assert (log[0].status, log[0].from_version, log[0].to_version) == ("failed", V1, V2)
    assert "partite in corso" in (log[0].message or "")


def test_a_failing_round_is_rolled_back_and_does_not_stop_the_others(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    broken = _calculated_round(db_session)
    healthy = _calculated_round(db_session)
    actor = _operator(db_session)
    broken_slot = _slot_state(db_session, broken.league_id)
    healthy_slot = _slot_state(db_session, healthy.league_id)

    from fantasy_turns import round_formula_recalc_service as service

    real = service.compute_round_results

    def explode_for_the_broken_one(session: Session, *, round_id: UUID, **kwargs: object):
        # Il turno è già stato riaperto e i voti nuovi scritti: il guasto arriva a metà.
        if round_id == broken.id:
            raise RuntimeError("guasto simulato")
        return real(session, round_id=round_id, **kwargs)

    monkeypatch.setattr(service, "compute_round_results", explode_for_the_broken_one)
    result = recalc_rounds_formula(
        db_session,
        round_ids=[broken.id, healthy.id],
        formula_version=V2,
        actor_id=actor,
        reason="Prova con un guasto",
    )
    monkeypatch.undo()

    assert result.rounds_considered == 2
    assert result.rounds_recalculated == 1 and result.rounds_failed == 1
    assert result.leagues == 2
    assert len(result.errors) == 1 and set(result.errors[0]) == ERROR_KEYS
    assert result.errors[0]["roundNumber"] == "1"
    # Il testo per l'operatore non rivela i dettagli interni.
    assert "guasto simulato" not in result.errors[0]["message"]

    # Il turno guasto è com'era: omologato con la formula attuale, voti nuovi mai scritti.
    after_broken = _state(db_session, broken.id)
    assert after_broken.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert after_broken.homologation_formula_version == V1
    assert after_broken.homologated_at is not None
    assert _slot_state(db_session, broken.league_id) == broken_slot
    assert _ratings(db_session, broken.league_id, V2) == {}
    # L'altro turno è passato alla nuova formula.
    after_healthy = _state(db_session, healthy.id)
    assert after_healthy.homologation_formula_version == V2
    assert _slot_state(db_session, healthy.league_id) != healthy_slot
    # Il registro ha una riga per turno di lega, ok o fallita.
    assert [row.status for row in list_recalc_log(db_session, league_id=broken.league_id)] == [
        "failed"
    ]
    assert [row.status for row in list_recalc_log(db_session, league_id=healthy.league_id)] == [
        "ok"
    ]


def test_an_unknown_formula_and_an_empty_reason_are_refused_before_touching_anything(
    db_session: Session,
) -> None:
    fantasy_round = _calculated_round(db_session)
    actor = _operator(db_session)
    with pytest.raises(UnknownFormulaError):
        recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version="beta-v9.9",
            actor_id=actor,
            reason="Formula che non esiste",
        )
    with pytest.raises(ValidationAuthError):
        recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version=V2,
            actor_id=actor,
            reason="   ",
        )
    assert _state(db_session, fantasy_round.id).homologation_formula_version == V1
    assert list_recalc_log(db_session, league_id=fantasy_round.league_id) == []
    assert _ratings(db_session, fantasy_round.league_id, V2) == {}


def test_a_finished_round_never_homologated_can_be_recalculated(db_session: Session) -> None:
    fixture = _fixture(db_session)
    fantasy_round, _teams = _build_two_team_round(db_session, fixture)
    actor = _operator(db_session)
    assert fantasy_round.homologation_status == FantasyRoundHomologationStatus.PROVISIONAL

    rows = list_recalc_rounds(db_session, league_id=fantasy_round.league_id)
    assert rows[0].status == "provisional" and rows[0].formula_version is None
    assert rows[0].can_recalc is True

    result = recalc_rounds_formula(
        db_session,
        round_ids=[fantasy_round.id],
        formula_version=V2,
        actor_id=actor,
        reason="Turno mai chiuso",
    )
    assert result.rounds_recalculated == 1, result.errors
    done = _state(db_session, fantasy_round.id)
    assert done.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert done.homologation_formula_version == V2
    (entry,) = list_recalc_log(db_session, league_id=fantasy_round.league_id)
    assert (entry.from_version, entry.to_version) == (None, V2)
