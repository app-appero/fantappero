"""Unit tests for sports data quality detection rules (EP04-07)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from sports_data.quality.rules import (
    FixtureQualitySnapshot,
    build_fingerprint,
    detect_all,
    detect_conflicts,
    detect_corrections,
    detect_delays,
    detect_missing,
    validate_retry_target,
)
from sports_data.quality.types import QualityIssueCode, QualityIssueKind


def _snap(**kwargs) -> FixtureQualitySnapshot:
    base = dict(
        fixture_id=uuid4(),
        fixture_provider_id=1035055,
        status_short="FT",
        kickoff_at=datetime(2024, 1, 1, 15, 0, tzinfo=UTC),
        active_event_count=5,
        lineup_count=2,
        stats_count=20,
    )
    base.update(kwargs)
    return FixtureQualitySnapshot(**base)


def test_fingerprint_stable_for_idempotency() -> None:
    a = build_fingerprint(code=QualityIssueCode.MISSING_EVENTS, fixture_provider_id=1035055)
    b = build_fingerprint(code=QualityIssueCode.MISSING_EVENTS, fixture_provider_id=1035055)
    assert a == b
    assert a == "missing_events:1035055:fixture"


def test_detect_missing_on_finished_fixture() -> None:
    findings = detect_missing(
        _snap(active_event_count=0, lineup_count=0, stats_count=0),
    )
    codes = {f.code for f in findings}
    assert codes == {
        QualityIssueCode.MISSING_EVENTS,
        QualityIssueCode.MISSING_LINEUPS,
        QualityIssueCode.MISSING_STATS,
    }
    assert all(f.kind == QualityIssueKind.MISSING for f in findings)


def test_detect_missing_skips_non_finished() -> None:
    assert detect_missing(_snap(status_short="NS", active_event_count=0)) == []


def test_detect_postponed_and_overdue() -> None:
    now = datetime(2024, 1, 2, tzinfo=UTC)
    postponed = detect_delays(_snap(status_short="PST"), now=now)
    assert len(postponed) == 1
    assert postponed[0].code == QualityIssueCode.POSTPONED

    overdue = detect_delays(
        _snap(
            status_short="NS",
            kickoff_at=now - timedelta(hours=2),
            active_event_count=0,
            lineup_count=0,
            stats_count=0,
        ),
        now=now,
    )
    assert any(f.code == QualityIssueCode.KICKOFF_OVERDUE for f in overdue)


def test_detect_conflicts_and_corrections() -> None:
    snap = _snap(
        conflict_events=(("events|1|primary", ("goal_count_mismatch",), "anomaly"),),
        retracted_events=(("events|2|primary", datetime(2024, 1, 1, tzinfo=UTC)),),
    )
    conflicts = detect_conflicts(snap)
    assert len(conflicts) == 1
    assert conflicts[0].kind == QualityIssueKind.CONFLICT
    assert "events|1|primary" in conflicts[0].fingerprint

    corrections = detect_corrections(snap)
    assert len(corrections) == 1
    assert corrections[0].code == QualityIssueCode.EVENT_RETRACTED


def test_detect_all_combines_rules() -> None:
    findings = detect_all(
        _snap(status_short="PST", active_event_count=0, lineup_count=0, stats_count=0),
        now=datetime(2024, 1, 2, tzinfo=UTC),
    )
    kinds = {f.kind for f in findings}
    assert QualityIssueKind.DELAY in kinds
    # PST is not finished → no missing
    assert QualityIssueKind.MISSING not in kinds


def test_validate_retry_target() -> None:
    validate_retry_target(fixture_provider_id=1035055)
    with pytest.raises(ValueError):
        validate_retry_target(fixture_provider_id=0)
    with pytest.raises(ValueError):
        validate_retry_target(fixture_provider_id=None)  # type: ignore[arg-type]


# --- gol della cronologia diversi dal risultato (10/12) -----------------------------------


def _goal(minute: str, side: str | None, *, player: bool = True, kind: str = "goal"):
    from sports_data.quality.rules import EventGoal

    return EventGoal(minute_label=minute, side=side, scoring_kind=kind, has_player=player)


def test_goal_mismatch_flags_a_scorerless_extra_goal() -> None:
    """Barcelona–Celta 4-1 con un gol senza marcatore al 5': la cronologia arriva a «5-1»."""
    from sports_data.quality.rules import detect_goal_mismatch

    now = datetime(2026, 12, 10, 8, 0, tzinfo=UTC)
    goals = (
        _goal("5'", "home", player=False),
        _goal("42'", "home"),
        _goal("57'", "home"),
        _goal("68'", "home"),
        _goal("81'", "home"),
        _goal("89'", "away"),
    )
    snap = _snap(kickoff_at=now - timedelta(days=5), final_score=(4, 1), event_goals=goals)
    (finding,) = detect_goal_mismatch(snap, now=now)
    assert finding.code == QualityIssueCode.GOAL_SCORE_MISMATCH
    assert finding.kind == QualityIssueKind.CONFLICT
    assert finding.details["finalScore"] == "4-1"
    assert finding.details["eventsScore"] == "5-1"
    assert finding.details["eventGoals"][0] == {
        "minute": "5'",
        "side": "home",
        "kind": "goal",
        "hasPlayer": False,
    }


def test_goal_mismatch_flags_a_missing_goal_and_unknown_sides() -> None:
    from sports_data.quality.rules import detect_goal_mismatch

    now = datetime(2026, 12, 10, 8, 0, tzinfo=UTC)
    missing = _snap(
        kickoff_at=now - timedelta(days=6),
        final_score=(2, 2),
        event_goals=(_goal("11'", "home"), _goal("43'", "away"), _goal("76'", "away")),
    )
    assert detect_goal_mismatch(missing, now=now)[0].details["eventsScore"] == "1-2"
    # stesso conteggio ma un gol senza squadra riconosciuta: va guardato lo stesso
    unknown = _snap(
        kickoff_at=now - timedelta(days=1),
        final_score=(1, 0),
        event_goals=(_goal("10'", "home"), _goal("20'", None)),
    )
    assert len(detect_goal_mismatch(unknown, now=now)) == 1


def test_goal_mismatch_stays_quiet_when_it_should() -> None:
    from sports_data.quality.rules import detect_goal_mismatch

    now = datetime(2026, 12, 10, 8, 0, tzinfo=UTC)
    good = (_goal("10'", "home"), _goal("80'", "away"))
    recent = now - timedelta(days=1)
    assert (
        detect_goal_mismatch(
            _snap(kickoff_at=recent, final_score=(1, 1), event_goals=good), now=now
        )
        == []
    )
    # partita non finita, ai rigori, senza risultato, o troppo vecchia: niente
    for snap in (
        _snap(status_short="2H", kickoff_at=recent, final_score=(0, 1), event_goals=good),
        _snap(status_short="PEN", kickoff_at=recent, final_score=(0, 1), event_goals=good),
        _snap(kickoff_at=recent, final_score=None, event_goals=good),
        _snap(kickoff_at=now - timedelta(days=20), final_score=(0, 1), event_goals=good),
    ):
        assert detect_goal_mismatch(snap, now=now) == []


def test_predicted_players_missing_from_roster_are_flagged_before_kickoff() -> None:
    from sports_data.quality.rules import UnlinkedPredictedPlayer, detect_predicted_not_in_roster
    from sports_data.quality.types import QualitySeverity

    missing = (
        UnlinkedPredictedPlayer("Ebosse", "away", "Udinese", 25, "panchina"),
        UnlinkedPredictedPlayer("Vušković", "home", "Hamburger SV", 44, "titolare"),
    )
    [finding] = detect_predicted_not_in_roster(_snap(status_short="NS", unlinked_predicted=missing))
    assert finding.code == QualityIssueCode.PREDICTED_PLAYER_NOT_IN_ROSTER
    assert finding.kind == QualityIssueKind.MISSING
    assert finding.severity == QualitySeverity.WARNING  # c'è un titolare
    assert [p["name"] for p in finding.details["players"]] == ["Ebosse", "Vušković"]
    assert finding.details["players"][1] == {
        "name": "Vušković",
        "side": "home",
        "club": "Hamburger SV",
        "shirt": 44,
        "role": "titolare",
    }

    bench_only = detect_predicted_not_in_roster(
        _snap(status_short="NS", unlinked_predicted=missing[:1])
    )
    assert bench_only[0].severity == QualitySeverity.INFO

    # dopo il calcio d'inizio, o senza mancanti, niente
    assert (
        detect_predicted_not_in_roster(_snap(status_short="1H", unlinked_predicted=missing)) == []
    )
    assert detect_predicted_not_in_roster(_snap(status_short="NS")) == []
