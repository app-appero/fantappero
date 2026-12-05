"""Variante del calcolo voti di una lega (5/12/2026): quale formula vale, cambio e ricalcolo."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session
from tests.integration.database.helpers import create_engine_for_url
from tests.integration.fantasy_turns.test_round_formula_recalc import (
    V1,
    V2,
    _fixture,
    _operator,
    _ratings,
    _slot_state,
    _standings,
    _state,
)
from tests.integration.leagues.test_scoring_service import _build_two_team_round

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
)
from database.session import create_session_factory
from fantasy_ratings.models import PlayerMatchRating
from fantasy_ratings.round_formula import formula_version_for_round, formula_versions_for_fixtures
from fantasy_ratings.service import compute_fixture_ratings
from fantasy_turns import tasks as turn_tasks
from fantasy_turns.models import FantasyRound
from fantasy_turns.round_calculation_service import calculate_league_round
from fantasy_turns.round_formula_recalc_progress import (
    acquire_lock,
    load_progress,
    release_lock,
)
from fantasy_turns.round_formula_recalc_service import recalc_rounds_formula
from leagues.models.league import League
from leagues.rating_variant_service import RatingVariantHttpError, change_rating_variant
from leagues.schemas import UpdateRatingVariantRequest

CLASSIC = "formula_attuale"
VARIANT_C = "variante_c"


@pytest.fixture()
def db_session(db_url: str, migrated_engine: object) -> Iterator[Session]:
    engine = create_engine_for_url(db_url)
    session = create_session_factory(engine)()
    try:
        yield session
    finally:
        session.close()
        engine.dispose()


def _league_round(db_session: Session, variant: str) -> FantasyRound:
    """Un turno di lega calcolato e omologato con la variante scelta dalla lega."""
    fixture = _fixture(db_session)
    fantasy_round, _teams = _build_two_team_round(db_session, fixture, rating_variant_code=variant)
    calculate_league_round(
        db_session,
        round_id=fantasy_round.id,
        league_id=fantasy_round.league_id,
        actor_id=None,
        automatic=False,
    )
    db_session.commit()
    return fantasy_round


def _access(league_id: UUID, user_id: UUID) -> SimpleNamespace:
    return SimpleNamespace(league=SimpleNamespace(id=league_id), user=SimpleNamespace(id=user_id))


def _change(db_session: Session, league_id: UUID, user_id: UUID, code: str, mode: str):  # noqa: ANN202
    return change_rating_variant(
        db_session,
        _access(league_id, user_id),
        UpdateRatingVariantRequest(ratingVariantCode=code, recalcMode=mode),
    )


@pytest.fixture()
def run_recalc_inline(monkeypatch: pytest.MonkeyPatch, db_session: Session) -> list[dict]:
    """Il lavoro Celery gira subito, sulla stessa sessione, e libera il blocco come il vero."""
    calls: list[dict] = []

    def fake_delay(**kwargs: object) -> None:
        calls.append(dict(kwargs))
        try:
            recalc_rounds_formula(
                db_session,
                round_ids=[UUID(item) for item in kwargs["round_ids"]],  # type: ignore[index]
                formula_version=str(kwargs["formula_version"]),
                actor_id=UUID(str(kwargs["actor_id"])),
                reason=str(kwargs["reason"]),
            )
        finally:
            release_lock(str(kwargs["job_id"]))

    monkeypatch.setattr(turn_tasks.recalc_rounds_formula_task, "delay", fake_delay)
    return calls


def test_the_league_variant_decides_the_formula_of_rounds_not_yet_closed(
    db_session: Session,
) -> None:
    fixture = _fixture(db_session)
    fantasy_round, _teams = _build_two_team_round(
        db_session, fixture, rating_variant_code=VARIANT_C
    )
    league = db_session.get(League, fantasy_round.league_id)
    assert league.rating_variant_code == VARIANT_C  # le leghe nuove partono dalla variante C
    # Un turno ancora da giocare: la formula è quella della variante della lega.
    upcoming = FantasyRound(
        league_id=league.id,
        number=2,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=datetime.now(UTC) + timedelta(days=7),
        window_end_at=datetime.now(UTC) + timedelta(days=10),
        status=FantasyTurnStatus.SCHEDULED,
        generated_at=datetime.now(UTC),
    )
    db_session.add(upcoming)
    db_session.commit()
    assert formula_version_for_round(db_session, upcoming) == V2

    league.rating_variant_code = CLASSIC
    db_session.commit()
    assert formula_version_for_round(db_session, upcoming) == V1
    # La scheda calciatore segue la stessa regola per le partite del turno non omologato.
    assert formula_versions_for_fixtures(db_session, league.id, [fixture.id]) == {fixture.id: V1}


def test_new_ratings_of_a_league_use_its_variant(db_session: Session) -> None:
    fixture = _fixture(db_session)
    fantasy_round, _teams = _build_two_team_round(
        db_session, fixture, rating_variant_code=VARIANT_C
    )
    league_id = fantasy_round.league_id
    # Variante C: i voti della lega si scrivono con beta-v0.2.
    compute_fixture_ratings(db_session, fixture_id=fixture.id, league_id=league_id)
    db_session.commit()
    assert _ratings(db_session, league_id, V2)
    assert not _ratings(db_session, league_id, V1)

    # Formula classica: beta-v0.1.
    league = db_session.get(League, league_id)
    league.rating_variant_code = CLASSIC
    db_session.commit()
    compute_fixture_ratings(db_session, fixture_id=fixture.id, league_id=league_id)
    db_session.commit()
    assert _ratings(db_session, league_id, V1)


def test_change_from_next_leaves_closed_rounds_as_they_were(db_session: Session) -> None:
    fantasy_round = _league_round(db_session, CLASSIC)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)
    base = _state(db_session, fantasy_round.id)
    assert base.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert base.homologation_formula_version == V1
    base_slot = _slot_state(db_session, league_id)
    base_standings = _standings(db_session, league_id)

    response = _change(db_session, league_id, actor, VARIANT_C, "from_next")

    assert response.rating_variant.code == VARIANT_C
    assert response.rounds_to_recalc == 0 and response.job_id is None
    league = db_session.get(League, league_id)
    db_session.refresh(league)
    assert league.rating_variant_code == VARIANT_C
    # Il turno già concluso resta com'era: stessa formula, stessi punti, stessa classifica.
    after = _state(db_session, fantasy_round.id)
    assert after.homologation_formula_version == V1
    assert formula_version_for_round(db_session, after) == V1
    assert _slot_state(db_session, league_id) == base_slot
    assert _standings(db_session, league_id) == base_standings
    assert not _ratings(db_session, league_id, V2)


def test_change_all_recalculates_closed_rounds_and_going_back_restores_them(
    db_session: Session, run_recalc_inline: list[dict]
) -> None:
    fantasy_round = _league_round(db_session, CLASSIC)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)
    base_slot = _slot_state(db_session, league_id)
    base_standings = _standings(db_session, league_id)
    base_v1 = _ratings(db_session, league_id, V1)
    assert base_v1

    # --- Tutti i turni già finiti si ricalcolano con la variante C.
    response = _change(db_session, league_id, actor, VARIANT_C, "all")
    assert response.rounds_to_recalc == 1 and response.job_id is not None
    assert len(run_recalc_inline) == 1
    job = run_recalc_inline[0]
    assert job["round_ids"] == [str(fantasy_round.id)]
    assert job["formula_version"] == V2
    assert "Voti severi" in job["reason"]
    assert load_progress(response.job_id) is not None

    closed = _state(db_session, fantasy_round.id)
    assert closed.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    assert closed.homologation_formula_version == V2
    assert _ratings(db_session, league_id, V2)
    assert _slot_state(db_session, league_id)[:2] != base_slot[:2]
    # I voti della variante di prima restano com'erano (anche updated_at).
    assert _ratings(db_session, league_id, V1) == base_v1

    # --- Un secondo «tutti» con la stessa variante non ha niente da rifare.
    again = _change(db_session, league_id, actor, VARIANT_C, "all")
    assert again.rounds_to_recalc == 0 and again.job_id is None
    assert len(run_recalc_inline) == 1

    # --- Si torna alla variante di prima: punti, risultati e classifica esattamente come prima.
    back = _change(db_session, league_id, actor, CLASSIC, "all")
    assert back.rounds_to_recalc == 1
    restored = _state(db_session, fantasy_round.id)
    assert restored.homologation_formula_version == V1
    assert _slot_state(db_session, league_id) == base_slot
    assert _standings(db_session, league_id) == base_standings
    assert _ratings(db_session, league_id, V1) == base_v1
    league = db_session.get(League, league_id)
    db_session.refresh(league)
    assert league.rating_variant_code == CLASSIC


def test_the_job_keeps_the_league_and_the_counts_in_its_progress(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Il lavoro vero tiene la lega e i turni fatti/totali fino alla fine."""
    fantasy_round = _league_round(db_session, CLASSIC)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)
    queued: list[dict] = []
    monkeypatch.setattr(
        turn_tasks.recalc_rounds_formula_task, "delay", lambda **kwargs: queued.append(kwargs)
    )

    response = _change(db_session, league_id, actor, VARIANT_C, "all")

    assert response.job_id is not None and len(queued) == 1
    waiting = load_progress(response.job_id)
    assert waiting is not None and waiting.status == "queued"
    assert waiting.league_ids == [str(league_id)] and waiting.rounds_total == 1

    turn_tasks.recalc_rounds_formula_task.run(**queued[0])

    done = load_progress(response.job_id)
    assert done is not None and done.status == "completed" and done.percent == 100
    assert done.league_ids == [str(league_id)]
    assert (done.rounds_done, done.rounds_total) == (1, 1)


def test_change_all_is_refused_while_another_recalc_runs_and_variant_stays(
    db_session: Session, run_recalc_inline: list[dict]
) -> None:
    fantasy_round = _league_round(db_session, CLASSIC)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)
    assert acquire_lock("altro-ricalcolo")
    try:
        with pytest.raises(RatingVariantHttpError) as raised:
            _change(db_session, league_id, actor, VARIANT_C, "all")
    finally:
        release_lock("altro-ricalcolo")
    assert raised.value.status_code == 409
    assert raised.value.code == "round_recalc_already_running"
    assert run_recalc_inline == []
    league = db_session.get(League, league_id)
    db_session.refresh(league)
    assert league.rating_variant_code == CLASSIC
    assert _state(db_session, fantasy_round.id).homologation_formula_version == V1


def test_change_to_unknown_or_inactive_variant_is_refused(db_session: Session) -> None:
    from auth.exceptions import ValidationAuthError
    from fantasy_ratings.models import RatingVariant

    fantasy_round = _league_round(db_session, CLASSIC)
    actor = _operator(db_session)
    with pytest.raises(ValidationAuthError) as unknown:
        _change(db_session, fantasy_round.league_id, actor, "non_esiste", "from_next")
    assert unknown.value.code == "rating_variant_invalid"

    variant = db_session.get(RatingVariant, VARIANT_C)
    variant.is_active = False
    db_session.commit()
    try:
        with pytest.raises(ValidationAuthError):
            _change(db_session, fantasy_round.league_id, actor, VARIANT_C, "from_next")
    finally:
        variant.is_active = True
        db_session.commit()
    ratings = db_session.scalars(
        select(PlayerMatchRating).where(PlayerMatchRating.league_id == fantasy_round.league_id)
    ).all()
    assert all(row.formula_version == V1 for row in ratings)


def test_change_all_ignores_rounds_finished_before_the_league_was_created(
    db_session: Session, run_recalc_inline: list[dict]
) -> None:
    """«Ricalcolo avviato per 11 turni» su una lega nuova (QA 5/12): i turni finiti prima della
    creazione della lega non si ricalcolano né si contano."""
    from datetime import timedelta

    fantasy_round = _league_round(db_session, CLASSIC)
    league = db_session.get(League, fantasy_round.league_id)
    assert league is not None
    league.created_at = fantasy_round.window_end_at + timedelta(days=10)
    db_session.flush()
    response = _change(db_session, fantasy_round.league_id, _operator(db_session), VARIANT_C, "all")
    assert response.rounds_to_recalc == 0
    assert response.job_id is None
    assert run_recalc_inline == []
