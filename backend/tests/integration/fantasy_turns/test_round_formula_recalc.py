"""«Ricalcola turno» (1.6): servizio, reversibilità, atomicità e registro."""

from __future__ import annotations

import copy
import hashlib
import inspect
import json
from collections.abc import Iterator
from contextlib import contextmanager
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, func, select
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
from fantasy_ratings.service import compute_fixture_ratings, fixtures_with_saved_ratings
from fantasy_turns import round_formula_recalc_service as recalc_service
from fantasy_turns.homologation_service import apply_round_correction
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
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
from sports_data.fixtures.models import Fixture, PlayerMatchStat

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


# ---------------------------------------------------------------------------
# Il ritorno riusa i voti già salvati (1.6, prova sul dev: turno 12 della lega QA)
# ---------------------------------------------------------------------------

#: Difensore del West Ham (titolare): 4 contrasti nella partita vera.
TACKLER = 2284
EXTRA_TACKLES = 10
#: Difensore del West Ham che resta in campo solo 5 minuti: sotto la soglia di lega (15), senza
#: voto, e il suo posto passa al panchinaro.
SHORT_PLAYER = 1231


@contextmanager
def _statistics_changed(db_session: Session) -> Iterator[None]:
    """Dopo l'omologazione le statistiche della partita cambiano (come in prova sul dev).

    Tutti quelli che hanno giocato fanno 10 contrasti in più e un titolare del West Ham risulta
    in campo solo 5 minuti: se i voti si rifacessero dalle statistiche di adesso, quelli di
    `beta-v0.1` (e le formazioni effettive) cambierebbero. A fine prova torna tutto com'era.
    """
    fixture = _fixture(db_session)
    stats = list(
        db_session.scalars(select(PlayerMatchStat).where(PlayerMatchStat.fixture_id == fixture.id))
    )
    original = {
        stat.id: (stat.minutes, copy.deepcopy(stat.stats_json), stat.stats_hash) for stat in stats
    }
    for stat in stats:
        if (stat.minutes or 0) < 15:
            continue
        changed = copy.deepcopy(stat.stats_json)
        tackles = dict(changed.get("tackles") or {})
        tackles["total"] = int(tackles.get("total") or 0) + EXTRA_TACKLES
        changed["tackles"] = tackles
        stat.stats_json = changed
        if stat.athlete_provider_id == SHORT_PLAYER:
            stat.minutes = 5
        stat.stats_hash = hashlib.sha256(
            json.dumps(changed, sort_keys=True).encode() + str(stat.minutes).encode()
        ).hexdigest()
    db_session.commit()
    try:
        yield
    finally:
        db_session.rollback()
        for stat in db_session.scalars(
            select(PlayerMatchStat).where(PlayerMatchStat.fixture_id == fixture.id)
        ):
            stat.minutes, stat.stats_json, stat.stats_hash = original[stat.id]
        db_session.commit()


def _effective(db_session: Session, round_id: UUID) -> list:
    db_session.expire_all()
    return sorted(
        (str(row.fantasy_team_id), row.effective_starter_ids, row.substitutions_json)
        for row in db_session.scalars(
            select(EffectiveLineup).where(EffectiveLineup.round_id == round_id)
        )
    )


def _scores(db_session: Session, fantasy_round: FantasyRound) -> dict:
    return {
        athlete_id: (score.fantasy_score, score.base_score)
        for athlete_id, score in compute_round_athlete_scores(
            db_session, fantasy_round.id, league_id=fantasy_round.league_id
        ).items()
    }


def _rating_statistics(db_session: Session, league_id: UUID, version: str, athlete: int) -> dict:
    db_session.expire_all()
    row = db_session.scalars(
        select(PlayerMatchRating).where(
            PlayerMatchRating.league_id == league_id,
            PlayerMatchRating.formula_version == version,
            PlayerMatchRating.athlete_provider_id == athlete,
        )
    ).one()
    return row.input_json["statistics"]


def test_going_back_reuses_the_saved_ratings_even_if_the_statistics_changed_in_the_meantime(
    db_session: Session,
) -> None:
    """Il difetto della prova sul dev: al ritorno i voti `beta-v0.1` venivano rifatti dalle
    statistiche di adesso e punti e classifica non erano più quelli di prima."""
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)

    base_ratings = _ratings(db_session, league_id, V1)
    base_slot = _slot_state(db_session, league_id)
    base_standings = _standings(db_session, league_id)
    base_effective = _effective(db_session, fantasy_round.id)
    base_scores = _scores(db_session, fantasy_round)
    assert base_ratings and base_slot[5] is True and base_standings
    assert _rating_statistics(db_session, league_id, V1, TACKLER)["tackles"]["total"] == 4

    with _statistics_changed(db_session):
        # Andata: i voti nuovi (`beta-v0.2`) si calcolano dalle statistiche di adesso.
        forward = recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version=V2,
            actor_id=actor,
            reason="Prova della variante C",
        )
        assert forward.rounds_recalculated == 1 and forward.errors == []
        assert _rating_statistics(db_session, league_id, V2, TACKLER)["tackles"]["total"] == 14
        v2_ratings = _ratings(db_session, league_id, V2)
        assert v2_ratings and _ratings(db_session, league_id, V1) == base_ratings
        assert _slot_state(db_session, league_id)[:2] != base_slot[:2]

        # Ritorno: i voti `beta-v0.1` salvati sono IDENTICI (valori e `updated_at`)...
        back = recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version=V1,
            actor_id=actor,
            reason="Si torna alla formula attuale",
        )
        assert back.rounds_recalculated == 1 and back.errors == []
        assert _ratings(db_session, league_id, V1) == base_ratings
        assert _rating_statistics(db_session, league_id, V1, TACKLER)["tackles"]["total"] == 4
        # ...e con loro punti, risultati, classifica e formazioni effettive.
        assert _slot_state(db_session, league_id) == base_slot
        assert _standings(db_session, league_id) == base_standings
        assert _effective(db_session, fantasy_round.id) == base_effective
        assert _scores(db_session, fantasy_round) == base_scores
        # I voti della formula appena lasciata restano salvati, com'erano.
        assert _ratings(db_session, league_id, V2) == v2_ratings

    # Il registro dice che il ritorno ha riusato i voti, senza calcolare nessuna partita.
    last = list_recalc_log(db_session, league_id=league_id)[0]
    assert (last.from_version, last.to_version, last.status) == (V2, V1, "ok")
    assert "Voti: 0 partite calcolate, 1 riusata." in (last.message or "")


def test_refresh_ratings_recalculates_the_saved_ratings_from_the_current_statistics(
    db_session: Session,
) -> None:
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)
    fixture = _fixture(db_session)
    base_ratings = _ratings(db_session, league_id, V1)
    base_slot = _slot_state(db_session, league_id)

    with _statistics_changed(db_session):
        # Senza `refresh_ratings` (predefinito) i voti salvati restano com'erano.
        plain = recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version=V1,
            actor_id=actor,
            reason="Stessa formula, voti riusati",
        )
        assert plain.rounds_recalculated == 1
        assert _ratings(db_session, league_id, V1) == base_ratings
        assert _slot_state(db_session, league_id) == base_slot

        # Con `refresh_ratings=True` si ricalcolano sempre dalle statistiche di adesso.
        fresh = recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version=V1,
            actor_id=actor,
            reason="Voti rifatti dalle statistiche di adesso",
            refresh_ratings=True,
        )
        assert fresh.rounds_recalculated == 1 and fresh.errors == []
        refreshed = _ratings(db_session, league_id, V1)
        assert set(refreshed) == set(base_ratings) and refreshed != base_ratings
        assert _rating_statistics(db_session, league_id, V1, TACKLER)["tackles"]["total"] == 14
        # Il difensore con 10 contrasti in più ha un voto diverso.
        assert refreshed[(fixture.id, TACKLER)][0] != base_ratings[(fixture.id, TACKLER)][0]
        assert _slot_state(db_session, league_id)[:2] != base_slot[:2]

    last = list_recalc_log(db_session, league_id=league_id)[0]
    assert "Voti: 1 partita calcolata, 0 riusate." in (last.message or "")


def test_refresh_ratings_is_internal_only_and_off_by_default() -> None:
    from admin.round_recalc_schemas import RoundRecalcRequest
    from fantasy_turns.tasks import recalc_rounds_formula_task

    for function in (recalc_service.recalc_rounds_formula, recalc_service.recalc_round_formula):
        assert inspect.signature(function).parameters["refresh_ratings"].default is False
    assert "refresh_ratings" not in inspect.signature(recalc_rounds_formula_task.run).parameters
    assert not any("refresh" in name.lower() for name in RoundRecalcRequest.model_fields)
    assert not any(
        "refresh" in str(field.alias).lower() for field in RoundRecalcRequest.model_fields.values()
    )


@contextmanager
def _second_match(db_session: Session, fantasy_round: FantasyRound) -> Iterator[Fixture]:
    """Una seconda partita nel turno (copia della prima, senza nessun voto di lega).

    Serve a vedere il caso misto: una partita con i voti già salvati e una senza. A fine prova la
    partita copiata sparisce.
    """
    original = _fixture(db_session)
    clone = Fixture(
        provider_id=original.provider_id + 900_000_000,
        sport_season_id=original.sport_season_id,
        home_club_id=original.home_club_id,
        away_club_id=original.away_club_id,
        kickoff_at=original.kickoff_at,
        status_short=original.status_short,
        status_elapsed=original.status_elapsed,
        home_goals=original.home_goals,
        away_goals=original.away_goals,
        round_label=original.round_label,
    )
    db_session.add(clone)
    db_session.flush()
    for stat in db_session.scalars(
        select(PlayerMatchStat).where(PlayerMatchStat.fixture_id == original.id)
    ).all():
        db_session.add(
            PlayerMatchStat(
                fixture_id=clone.id,
                athlete_id=stat.athlete_id,
                athlete_provider_id=stat.athlete_provider_id,
                club_id=stat.club_id,
                minutes=stat.minutes,
                position_raw=stat.position_raw,
                is_substitute=stat.is_substitute,
                provider_rating=stat.provider_rating,
                stats_json=copy.deepcopy(stat.stats_json),
                stats_hash=stat.stats_hash,
            )
        )
    db_session.add(
        FantasyRoundFixture(
            round_id=fantasy_round.id, league_id=fantasy_round.league_id, fixture_id=clone.id
        )
    )
    db_session.commit()
    clone_id = clone.id
    try:
        yield clone
    finally:
        db_session.rollback()
        db_session.execute(
            delete(FantasyRoundFixture).where(FantasyRoundFixture.fixture_id == clone_id)
        )
        db_session.execute(delete(Fixture).where(Fixture.id == clone_id))
        db_session.commit()


def test_only_the_matches_without_ratings_of_the_chosen_formula_are_calculated(
    db_session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    fantasy_round = _calculated_round(db_session)
    league_id = fantasy_round.league_id
    actor = _operator(db_session)
    first = _fixture(db_session)
    base_slot = _slot_state(db_session, league_id)

    calls: list[UUID] = []
    real = recalc_service.compute_fixture_ratings

    def spy(session: Session, *, fixture_id: UUID, **kwargs: object):
        calls.append(fixture_id)
        return real(session, fixture_id=fixture_id, **kwargs)

    monkeypatch.setattr(recalc_service, "compute_fixture_ratings", spy)

    def recalc(version: str, reason: str) -> None:
        calls.clear()
        result = recalc_rounds_formula(
            db_session,
            round_ids=[fantasy_round.id],
            formula_version=version,
            actor_id=actor,
            reason=reason,
        )
        assert result.rounds_recalculated == 1 and result.errors == []

    with _second_match(db_session, fantasy_round) as second:
        both = [first.id, second.id]
        # Chi ha già i voti salvati: solo le righe di QUELLA lega e di QUELLA formula contano.
        assert fixtures_with_saved_ratings(
            db_session, fixture_ids=both, formula_version=V1, league_id=league_id
        ) == {first.id}
        for version, league in ((V2, league_id), (V1, uuid4())):
            assert (
                fixtures_with_saved_ratings(
                    db_session, fixture_ids=both, formula_version=version, league_id=league
                )
                == set()
            )
        # I voti globali (senza lega) sono un altro insieme: esistono per la prima partita.
        assert fixtures_with_saved_ratings(
            db_session, fixture_ids=both, formula_version=V1, league_id=None
        ) == {first.id}
        assert (
            fixtures_with_saved_ratings(
                db_session, fixture_ids=[], formula_version=V1, league_id=league_id
            )
            == set()
        )
        first_v1 = {
            key: value
            for key, value in _ratings(db_session, league_id, V1).items()
            if key[0] == first.id
        }
        assert first_v1

        # Prima andata con la formula nuova: nessuna partita ha i suoi voti, si calcolano tutte.
        recalc(V2, "Prima andata")
        assert sorted(calls) == sorted(both)
        v2_ratings = _ratings(db_session, league_id, V2)
        assert {key[0] for key in v2_ratings} == set(both)

        # Ritorno: la prima partita ha già i voti `beta-v0.1` e resta com'è; la seconda no, e si
        # calcola (prima volta con questa formula per quella partita).
        recalc(V1, "Ritorno")
        assert calls == [second.id]
        v1_after = _ratings(db_session, league_id, V1)
        assert {key: v1_after[key] for key in first_v1} == first_v1
        assert {key[0] for key in v1_after} == set(both)
        last = list_recalc_log(db_session, league_id=league_id)[0]
        assert "Voti: 1 partita calcolata, 1 riusata." in (last.message or "")

        # Di nuovo avanti: ora tutte e due le partite hanno i voti `beta-v0.2`, niente da calcolare.
        recalc(V2, "Di nuovo avanti")
        assert calls == []
        assert _ratings(db_session, league_id, V2) == v2_ratings
        # Le due partite sono la stessa partita: i punti non cambiano né si raddoppiano.
        recalc(V1, "Ancora indietro")
        assert calls == []
        assert _slot_state(db_session, league_id) == base_slot
