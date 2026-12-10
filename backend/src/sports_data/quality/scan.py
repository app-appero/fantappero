"""Scan qualità dati: costruzione snapshot e persistenza idempotente (EP04-07)."""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fantasy_turns.live_view import RawTimelineEvent, build_timeline, minute_label
from observability.logging import get_logger
from observability.metrics import Timer, get_metrics
from sports_data.fixtures.models import (
    Fixture,
    MatchEvent,
    OfficialLineup,
    PlayerMatchStat,
)
from sports_data.predicted.models import (
    PredictedLineupPlayer,
    PredictedLineupSnapshot,
    SportapiFixtureLink,
)
from sports_data.predicted.sportapi_client import SportApiClient, SportApiError
from sports_data.predicted.sportapi_parse import parse_incident_goals
from sports_data.provider.constants import PROVIDER_NAME
from sports_data.quality.models import SportsDataQualityIssue
from sports_data.quality.rules import (
    EventGoal,
    FixtureQualitySnapshot,
    QualityFinding,
    UnlinkedPredictedPlayer,
    detect_all,
)
from sports_data.quality.types import PRE_STATUSES, QualityIssueCode, QualityIssueStatus

logger = get_logger(__name__)

QUALITY_SCAN_RUNS_TOTAL = "sports_data_quality_scan_runs_total"
QUALITY_SCAN_ISSUES_TOTAL = "sports_data_quality_scan_issues_total"
QUALITY_SCAN_DURATION_SECONDS = "sports_data_quality_scan_duration_seconds"
QUALITY_OPEN_ISSUES = "sports_data_quality_open_issues"

CONFLICT_EVENT_STATUSES = frozenset({"anomaly", "provisional", "insufficient"})


@dataclass
class QualityScanCounters:
    fixtures_scanned: int = 0
    findings: int = 0
    issues_created: int = 0
    issues_updated: int = 0
    issues_resolved: int = 0


@dataclass
class QualityScanResult:
    counters: QualityScanCounters = field(default_factory=QualityScanCounters)
    findings: list[QualityFinding] = field(default_factory=list)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def build_fixture_snapshot(session: Session, fixture: Fixture) -> FixtureQualitySnapshot:
    """Carica conteggi e segnali di conflitto/correzione per una fixture."""
    active_events = session.execute(
        select(func.count())
        .select_from(MatchEvent)
        .where(MatchEvent.fixture_id == fixture.id, MatchEvent.is_active.is_(True)),
    ).scalar_one()
    lineup_count = session.execute(
        select(func.count())
        .select_from(OfficialLineup)
        .where(OfficialLineup.fixture_id == fixture.id),
    ).scalar_one()
    stats_count = session.execute(
        select(func.count())
        .select_from(PlayerMatchStat)
        .where(PlayerMatchStat.fixture_id == fixture.id),
    ).scalar_one()

    active_rows = list(
        session.execute(
            select(MatchEvent).where(
                MatchEvent.fixture_id == fixture.id,
                MatchEvent.is_active.is_(True),
            ),
        ).scalars()
    )
    conflict_events: list[tuple[str, tuple[str, ...], str]] = []
    for row in active_rows:
        codes = tuple(str(c) for c in (row.anomaly_codes or []))
        status = (row.status or "").strip().lower()
        if codes or status in CONFLICT_EVENT_STATUSES:
            conflict_events.append((row.provider_event_key, codes, status))

    retracted_rows = session.execute(
        select(MatchEvent).where(
            MatchEvent.fixture_id == fixture.id,
            MatchEvent.is_active.is_(False),
        ),
    ).scalars()
    retracted_events = tuple(
        (row.provider_event_key, _as_utc(row.retracted_at)) for row in retracted_rows
    )

    final_score = (
        (fixture.home_goals, fixture.away_goals)
        if fixture.home_goals is not None and fixture.away_goals is not None
        else None
    )

    return FixtureQualitySnapshot(
        fixture_id=fixture.id,
        fixture_provider_id=fixture.provider_id,
        status_short=fixture.status_short,
        kickoff_at=_as_utc(fixture.kickoff_at),
        active_event_count=int(active_events),
        lineup_count=int(lineup_count),
        stats_count=int(stats_count),
        conflict_events=tuple(conflict_events),
        retracted_events=retracted_events,
        final_score=final_score,
        event_goals=_event_goals(fixture, active_rows),
        unlinked_predicted=_unlinked_predicted(session, fixture),
    )


def _unlinked_predicted(session: Session, fixture: Fixture) -> tuple[UnlinkedPredictedPlayer, ...]:
    """Giocatori senza calciatore collegato nell'ultima formazione probabile (solo prima
    del calcio d'inizio)."""
    if fixture.status_short not in PRE_STATUSES:
        return ()
    latest = session.execute(
        select(PredictedLineupSnapshot.id)
        .where(PredictedLineupSnapshot.fixture_id == fixture.id)
        .order_by(PredictedLineupSnapshot.fetched_at.desc())
        .limit(1)
    ).scalar_one_or_none()
    if latest is None:
        return ()
    rows = session.execute(
        select(PredictedLineupPlayer).where(
            PredictedLineupPlayer.snapshot_id == latest,
            PredictedLineupPlayer.athlete_id.is_(None),
        )
    ).scalars()
    clubs = {
        fixture.home_club_id: ("home", getattr(fixture.home_club, "name", None)),
        fixture.away_club_id: ("away", getattr(fixture.away_club, "name", None)),
    }
    out: list[UnlinkedPredictedPlayer] = []
    for row in rows:
        side, club = clubs.get(row.club_id, (None, None))
        if side is None and row.side in ("home", "away"):
            side = row.side
            club = clubs.get(
                fixture.home_club_id if side == "home" else fixture.away_club_id, (None, None)
            )[1]
        role = "assente" if row.is_unavailable else "titolare" if row.is_starter else "panchina"
        out.append(
            UnlinkedPredictedPlayer(
                name=row.display_name,
                side=side,
                club=club,
                shirt_number=row.shirt_number,
                role=role,
            )
        )
    return tuple(out)


def _event_goals(fixture: Fixture, rows: list[MatchEvent]) -> tuple[EventGoal, ...]:
    """Gol della cronologia come la mostra il sito: stessa scelta delle righe
    (``build_timeline``: niente ritirati né doppioni normalizzati) e stesso conteggio
    (``timelineGoalSide``: tipo ``Goal`` non sbagliato, dal lato del club dell'evento;
    l'autogol arriva già dal lato di chi ne beneficia)."""
    timeline = build_timeline(
        RawTimelineEvent(
            id=str(row.id),
            minute_elapsed=row.minute_elapsed,
            minute_extra=row.minute_extra,
            event_type=row.event_type,
            event_detail=row.event_detail,
            scoring_kind=row.scoring_kind,
            club_id=None if row.club_id is None else str(row.club_id),
            club_name=None,
            athlete_id=None if row.athlete_id is None else str(row.athlete_id),
            athlete_name=None,
            related_athlete_id=None,
            related_athlete_name=None,
            comments=None,
            is_active=row.is_active,
            retracted_at=row.retracted_at,
            sources=tuple(row.sources) if isinstance(row.sources, list) else (),
        )
        for row in rows
    )
    home_id, away_id = str(fixture.home_club_id), str(fixture.away_club_id)
    goals: list[EventGoal] = []
    for event in timeline:
        detail = (event.event_detail or "").lower()
        if (event.event_type or "").lower() != "goal":
            continue
        if event.scoring_kind == "penalty_missed" or "missed" in detail:
            continue
        side = "home" if event.club_id == home_id else "away" if event.club_id == away_id else None
        goals.append(
            EventGoal(
                minute_label=minute_label(event.minute_elapsed, event.minute_extra),
                side=side,
                scoring_kind=event.scoring_kind or event.event_detail,
                has_player=event.athlete_id is not None,
            )
        )
    return tuple(goals)


@dataclass
class _CallBudget:
    remaining: int


def _with_sportapi_opinion(
    session: Session,
    finding: QualityFinding,
    sportapi: SportApiClient | None,
    budget: _CallBudget,
) -> QualityFinding:
    """Secondo parere di SportAPI7 sui gol (una chiamata per partita, poi resta nell'issue)."""
    existing = session.execute(
        select(SportsDataQualityIssue.details).where(
            SportsDataQualityIssue.fingerprint == finding.fingerprint,
        ),
    ).scalar_one_or_none()
    if isinstance(existing, dict) and "sportapi" in existing:
        return replace(finding, details={**finding.details, "sportapi": existing["sportapi"]})
    if sportapi is None or budget.remaining <= 0:
        return finding
    event_id = session.execute(
        select(SportapiFixtureLink.sportapi_event_id).where(
            SportapiFixtureLink.fixture_id == finding.fixture_id,
        ),
    ).scalar_one_or_none()
    if event_id is None:
        return finding
    budget.remaining -= 1
    try:
        goals = parse_incident_goals(sportapi.incidents(event_id))
    except SportApiError as exc:
        logger.warning("quality_sportapi_incidents_failed", extra={"status": exc.status})
        return finding
    if goals is None:
        return finding
    home = sum(1 for goal in goals if goal.side == "home")
    away = sum(1 for goal in goals if goal.side == "away")
    opinion = {
        "eventId": event_id,
        "score": f"{home}-{away}",
        "agreesWithFinal": f"{home}-{away}" == finding.details.get("finalScore"),
        "goals": [
            {
                "minute": goal.minute_label,
                "side": goal.side,
                "kind": goal.kind,
                "player": goal.player,
            }
            for goal in goals
        ],
    }
    return replace(finding, details={**finding.details, "sportapi": opinion})


def _upsert_finding(
    session: Session,
    finding: QualityFinding,
    *,
    now: datetime,
    counters: QualityScanCounters,
) -> SportsDataQualityIssue:
    row = session.execute(
        select(SportsDataQualityIssue).where(
            SportsDataQualityIssue.fingerprint == finding.fingerprint,
        ),
    ).scalar_one_or_none()
    if row is None:
        row = SportsDataQualityIssue(
            fingerprint=finding.fingerprint,
            kind=finding.kind.value,
            code=finding.code.value,
            severity=finding.severity.value,
            status=QualityIssueStatus.OPEN.value,
            title=finding.title,
            message=finding.message,
            fixture_id=finding.fixture_id,
            fixture_provider_id=finding.fixture_provider_id,
            details=finding.details,
            detected_at=now,
            last_seen_at=now,
        )
        session.add(row)
        counters.issues_created += 1
        get_metrics().incr(
            QUALITY_SCAN_ISSUES_TOTAL,
            labels={"provider": PROVIDER_NAME, "result": "created", "kind": finding.kind.value},
        )
        return row

    changed = (
        row.status != QualityIssueStatus.OPEN.value
        or row.title != finding.title
        or row.message != finding.message
        or row.details != finding.details
        or row.severity != finding.severity.value
    )
    row.kind = finding.kind.value
    row.code = finding.code.value
    row.severity = finding.severity.value
    row.title = finding.title
    row.message = finding.message
    row.fixture_id = finding.fixture_id
    row.fixture_provider_id = finding.fixture_provider_id
    row.details = finding.details
    row.last_seen_at = now
    if row.status != QualityIssueStatus.OPEN.value:
        row.status = QualityIssueStatus.OPEN.value
        row.resolved_at = None
        row.detected_at = now
    if changed:
        counters.issues_updated += 1
        get_metrics().incr(
            QUALITY_SCAN_ISSUES_TOTAL,
            labels={"provider": PROVIDER_NAME, "result": "updated", "kind": finding.kind.value},
        )
    else:
        get_metrics().incr(
            QUALITY_SCAN_ISSUES_TOTAL,
            labels={"provider": PROVIDER_NAME, "result": "unchanged", "kind": finding.kind.value},
        )
    return row


def scan_quality(
    session: Session,
    *,
    fixture_ids: list[UUID] | None = None,
    now: datetime | None = None,
    sportapi: SportApiClient | None = None,
    sportapi_max_calls: int = 10,
) -> QualityScanResult:
    """Scansiona le fixture e aggiorna le issue in modo idempotente.

    ``sportapi``: se c'è, i gol diversi dal risultato ricevono il secondo parere di SportAPI7
    (al massimo ``sportapi_max_calls`` chiamate per scan; il parere resta salvato nell'issue).
    """
    clock = now or datetime.now(UTC)
    if clock.tzinfo is None:
        clock = clock.replace(tzinfo=UTC)

    metrics = get_metrics()
    labels = {"provider": PROVIDER_NAME}
    counters = QualityScanCounters()
    result = QualityScanResult(counters=counters)

    try:
        with Timer(metrics, QUALITY_SCAN_DURATION_SECONDS, labels=labels):
            query = select(Fixture)
            if fixture_ids is not None:
                if not fixture_ids:
                    metrics.incr(QUALITY_SCAN_RUNS_TOTAL, labels={**labels, "status": "ok"})
                    return result
                query = query.where(Fixture.id.in_(fixture_ids))
            fixtures = session.execute(query).scalars().all()

            seen_fingerprints: set[str] = set()
            budget = _CallBudget(max(0, sportapi_max_calls))
            for fixture in fixtures:
                counters.fixtures_scanned += 1
                snapshot = build_fixture_snapshot(session, fixture)
                findings = detect_all(snapshot, now=clock)
                for finding in findings:
                    if finding.code == QualityIssueCode.GOAL_SCORE_MISMATCH:
                        finding = _with_sportapi_opinion(session, finding, sportapi, budget)
                    seen_fingerprints.add(finding.fingerprint)
                    result.findings.append(finding)
                    counters.findings += 1
                    _upsert_finding(session, finding, now=clock, counters=counters)

            # Risolvi issue aperte non più rilevate (scope scan).
            open_q = select(SportsDataQualityIssue).where(
                SportsDataQualityIssue.status == QualityIssueStatus.OPEN.value,
            )
            if fixture_ids is not None:
                open_q = open_q.where(SportsDataQualityIssue.fixture_id.in_(fixture_ids))
            for open_issue in session.execute(open_q).scalars():
                if open_issue.fingerprint in seen_fingerprints:
                    continue
                if open_issue.status == QualityIssueStatus.DISMISSED.value:
                    continue
                open_issue.status = QualityIssueStatus.RESOLVED.value
                open_issue.resolved_at = clock
                counters.issues_resolved += 1
                get_metrics().incr(
                    QUALITY_SCAN_ISSUES_TOTAL,
                    labels={
                        "provider": PROVIDER_NAME,
                        "result": "resolved",
                        "kind": open_issue.kind,
                    },
                )

            open_count = session.execute(
                select(func.count())
                .select_from(SportsDataQualityIssue)
                .where(SportsDataQualityIssue.status == QualityIssueStatus.OPEN.value),
            ).scalar_one()
            metrics.set_gauge(QUALITY_OPEN_ISSUES, float(open_count), labels=labels)

        metrics.incr(QUALITY_SCAN_RUNS_TOTAL, labels={**labels, "status": "ok"})
        logger.info(
            "sports_data_quality_scan_ok",
            extra={
                "provider": PROVIDER_NAME,
                "fixtures_scanned": counters.fixtures_scanned,
                "findings": counters.findings,
                "issues_created": counters.issues_created,
                "issues_resolved": counters.issues_resolved,
            },
        )
    except Exception:
        metrics.incr(QUALITY_SCAN_RUNS_TOTAL, labels={**labels, "status": "error"})
        logger.exception("sports_data_quality_scan_failed", extra={"provider": PROVIDER_NAME})
        raise
    return result


def quality_summary(session: Session) -> dict[str, Any]:
    """Aggregati per il pannello operatore."""
    rows = session.execute(
        select(
            SportsDataQualityIssue.kind,
            SportsDataQualityIssue.severity,
            SportsDataQualityIssue.status,
            func.count(),
        ).group_by(
            SportsDataQualityIssue.kind,
            SportsDataQualityIssue.severity,
            SportsDataQualityIssue.status,
        ),
    ).all()
    by_kind: dict[str, int] = {}
    by_severity: dict[str, int] = {}
    by_status: dict[str, int] = {}
    open_total = 0
    for kind, severity, status, count in rows:
        by_kind[kind] = by_kind.get(kind, 0) + int(count)
        by_severity[severity] = by_severity.get(severity, 0) + int(count)
        by_status[status] = by_status.get(status, 0) + int(count)
        if status == QualityIssueStatus.OPEN.value:
            open_total += int(count)
    return {
        "open_total": open_total,
        "by_kind": by_kind,
        "by_severity": by_severity,
        "by_status": by_status,
    }
