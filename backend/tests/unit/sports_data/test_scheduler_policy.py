"""Unit tests for sports scheduler windows, quota, locks and policy (EP04-06)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from sports_data.provider.constants import MVP_LEAGUE_IDS
from sports_data.provider.types import ProviderRateLimit
from sports_data.scheduler.locks import InMemoryJobLock, hold_job_lock
from sports_data.scheduler.policy import (
    beat_schedule_entries,
    effective_interval_seconds,
    policy_for,
)
from sports_data.scheduler.quota import (
    QuotaMode,
    allow_criticality,
    max_fixtures_for_mode,
    resolve_quota_mode,
)
from sports_data.scheduler.runner import competition_calendar_queries
from sports_data.scheduler.windows import PollWindow, classify_fixture_window, stale_result_rank


def test_classify_pre_live_post_late() -> None:
    now = datetime(2023, 8, 20, 15, 0, tzinfo=UTC)
    kickoff = now + timedelta(hours=2)
    assert (
        classify_fixture_window(status_short="NS", kickoff_at=kickoff, now=now)
        == PollWindow.PRE_MATCH
    )
    assert (
        classify_fixture_window(status_short="1H", kickoff_at=now - timedelta(minutes=20), now=now)
        == PollWindow.LIVE
    )
    assert (
        classify_fixture_window(
            status_short="FT",
            kickoff_at=now - timedelta(hours=2),
            now=now,
        )
        == PollWindow.POST_MATCH
    )
    assert (
        classify_fixture_window(
            status_short="FT",
            kickoff_at=now - timedelta(hours=10),
            now=now,
        )
        == PollWindow.LATE_CORRECTIONS
    )
    assert (
        classify_fixture_window(
            status_short="FT",
            kickoff_at=now - timedelta(days=5),
            now=now,
        )
        is None
    )
    assert classify_fixture_window(status_short="CANC", kickoff_at=kickoff, now=now) is None


def test_overdue_ns_treated_as_live() -> None:
    now = datetime(2023, 8, 20, 15, 0, tzinfo=UTC)
    kickoff = now - timedelta(minutes=5)
    assert (
        classify_fixture_window(status_short="NS", kickoff_at=kickoff, now=now) == PollWindow.LIVE
    )


def test_stale_not_started_ranks_ahead_of_finished() -> None:
    now = datetime(2026, 10, 14, 12, 0, tzinfo=UTC)
    overdue = stale_result_rank("NS", now - timedelta(days=3), now)
    live = stale_result_rank("2H", now - timedelta(minutes=40), now)
    finished = stale_result_rank("FT", now - timedelta(days=1), now)
    upcoming = stale_result_rank("NS", now + timedelta(hours=5), now)
    assert overdue < live < finished < upcoming


def test_post_match_calendar_queries_cover_every_league() -> None:
    seasons = {league_id: 2026 for league_id in MVP_LEAGUE_IDS}
    queries = competition_calendar_queries(MVP_LEAGUE_IDS, seasons)
    assert [query["league"] for query in queries] == list(MVP_LEAGUE_IDS)
    assert all(query["season"] == 2026 for query in queries)


def test_quota_mode_thresholds() -> None:
    assert resolve_quota_mode(ProviderRateLimit(limit=100, remaining=50)) == QuotaMode.OK
    assert resolve_quota_mode(ProviderRateLimit(limit=100, remaining=20)) == QuotaMode.WARN
    assert resolve_quota_mode(ProviderRateLimit(limit=100, remaining=10)) == QuotaMode.DEGRADE
    assert resolve_quota_mode(ProviderRateLimit(limit=100, remaining=3)) == QuotaMode.CRITICAL_ONLY
    assert resolve_quota_mode(None) == QuotaMode.OK


def test_degraded_interval_and_criticality_drop() -> None:
    live = policy_for(PollWindow.LIVE)
    assert live.fetch_events is True
    assert live.fetch_players is True
    assert live.players_criticality == "critical"
    assert effective_interval_seconds(PollWindow.LIVE, QuotaMode.OK) == live.base_interval_seconds
    degraded = effective_interval_seconds(PollWindow.LIVE, QuotaMode.DEGRADE)
    assert degraded == live.base_interval_seconds * 2.5
    assert allow_criticality("low", QuotaMode.DEGRADE) is False
    assert allow_criticality("critical", QuotaMode.CRITICAL_ONLY) is True
    assert allow_criticality("medium", QuotaMode.CRITICAL_ONLY) is False
    assert max_fixtures_for_mode(40, QuotaMode.DEGRADE) == 20


def test_in_memory_lock_prevents_concurrent() -> None:
    lock = InMemoryJobLock()
    first = lock.try_acquire("live", ttl_seconds=30)
    assert first is not None
    assert lock.try_acquire("live", ttl_seconds=30) is None
    assert lock.release("live", first) is True
    second = lock.try_acquire("live", ttl_seconds=30)
    assert second is not None
    lock.release("live", second)


def test_hold_job_lock_context() -> None:
    lock = InMemoryJobLock()
    with hold_job_lock(lock, "post_match", ttl_seconds=10) as token:
        assert token is not None
        with hold_job_lock(lock, "post_match", ttl_seconds=10) as busy:
            assert busy is None
    again = lock.try_acquire("post_match", ttl_seconds=10)
    assert again is not None


def test_beat_schedule_respects_enabled_flag() -> None:
    assert beat_schedule_entries(enabled=False) == {}
    schedule = beat_schedule_entries(enabled=True, live_interval=30)
    assert "sports-poll-live" in schedule
    assert schedule["sports-poll-live"]["task"] == "sports_data.poll_live_window"
    assert schedule["sports-poll-live"]["schedule"] == 30.0
    assert "sports-poll-pre" in schedule
    assert "sports-poll-post" in schedule
    assert "sports-poll-late" in schedule


def test_interrupted_match_for_days_is_polled_hourly_not_every_minute() -> None:
    """Bug pilota 4/12: una partita INT/SUSP di ottobre restava nel giro «live» per sempre
    (~2.880 chiamate al giorno). Dopo 24 ore passa alle correzioni tardive (ogni ora); può
    comunque riprendere, e il suo stato non cambia."""
    now = datetime(2026, 12, 5, 9, 0, tzinfo=UTC)
    old = now - timedelta(days=55)
    assert (
        classify_fixture_window(status_short="INT", kickoff_at=old, now=now)
        is PollWindow.LATE_CORRECTIONS
    )
    assert (
        classify_fixture_window(status_short="SUSP", kickoff_at=old, now=now)
        is PollWindow.LATE_CORRECTIONS
    )
    # Appena interrotta (o con calcio d'inizio di oggi): resta nel giro live.
    recent = now - timedelta(hours=3)
    assert (
        classify_fixture_window(status_short="INT", kickoff_at=recent, now=now) is PollWindow.LIVE
    )
    # Senza data non si può dire che è vecchia: resta live.
    assert classify_fixture_window(status_short="INT", kickoff_at=None, now=now) is PollWindow.LIVE
