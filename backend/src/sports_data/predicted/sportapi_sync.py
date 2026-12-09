"""Sync delle formazioni da SportAPI7: collegamenti, controlli a scadenza, salvataggio.

Risparmia quota: ogni partita si controlla solo a certi punti prima del calcio d'inizio
(``CHECKPOINTS_MINUTES``), mai dopo l'inizio, e si smette dopo la formazione ufficiale.
Il legame partita↔evento e giocatore↔id Sofascore si salva e non si rifà a ogni giro.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Iterable
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from leagues.models.competition import Competition
from observability.logging import get_logger
from sports_data.catalog.models import SportSeason
from sports_data.fixtures.models import Fixture
from sports_data.predicted.models import (
    PredictedLineupPlayer,
    PredictedLineupSnapshot,
    SportapiFixtureLink,
    SportapiPlayerLink,
)
from sports_data.predicted.sportapi_client import SportApiClient, SportApiError
from sports_data.predicted.sportapi_match import (
    PlayerMatch,
    SquadEntry,
    match_event,
    match_player,
    unmatched_reason,
)
from sports_data.predicted.sportapi_parse import (
    SportApiAbsence,
    SportApiEvent,
    SportApiLineup,
    SportApiPlayer,
    SportApiSide,
    absence_type_and_label,
    parse_events_payload,
    parse_lineup_payload,
)
from sports_data.predicted.validate import (
    RELIABILITY_PARTIAL,
    RELIABILITY_REJECTED,
    RELIABILITY_UNVERIFIED,
    RELIABILITY_VALIDATED,
    USABLE_RELIABILITY,
    blocks_selection,
)
from sports_data.roster.models import SquadMembership

if TYPE_CHECKING:
    from sports_data.predicted.sync import PredictedSyncSummary

logger = get_logger(__name__)

SOURCE = "sportapi7"
#: Minuti prima del calcio d'inizio a cui si controlla: ~48h, 24h, 3h, 90, 60, 45, 30 minuti.
CHECKPOINTS_MINUTES: tuple[int, ...] = (2880, 1440, 180, 90, 60, 45, 30)
#: Dopo un abbinamento fallito si riprova non prima di questo tempo.
LINK_RETRY_AFTER = timedelta(hours=3)
#: Per quanto si riusa l'id stagione Sofascore già salvato prima di richiederlo.
SEASON_ID_REUSE = timedelta(days=120)
#: Solo partite ancora da giocare (rinviate e sospese non si controllano).
_CHECKABLE_STATUSES = ("NS", "TBD")
_MIN_LINK_CONFIDENCE = 0.8
_ABORT_STATUSES = {401, 403, 429}
_MAX_CONSECUTIVE_ERRORS = 3


def due_checkpoint(kickoff: datetime, now: datetime, last_checked_at: datetime | None) -> bool:
    """True se è passato un punto di controllo e dopo di esso non si è ancora controllato."""
    if now >= kickoff:
        return False
    passed = [m for m in CHECKPOINTS_MINUTES if kickoff - timedelta(minutes=m) <= now]
    if not passed:
        return False
    latest = kickoff - timedelta(minutes=min(passed))
    return last_checked_at is None or last_checked_at < latest


class _Budget:
    def __init__(self, remaining: int) -> None:
        self.remaining = remaining

    def take(self) -> bool:
        if self.remaining <= 0:
            return False
        self.remaining -= 1
        return True


class _Abort(Exception):
    """Quota finita, accesso rifiutato o troppi errori: il giro SportAPI7 si ferma."""


def sync_sportapi_lineups(
    session: Session,
    client: SportApiClient,
    fixtures: Iterable[Fixture],
    summary: PredictedSyncSummary,
    *,
    now: datetime,
    tournament_map: dict[int, int],
    max_calls: int = 30,
    force: bool = False,
) -> set[UUID]:
    """Controlla le partite in scadenza. Ritorna le partite con formazione salvata in questo giro.

    Non solleva: un errore del fornitore ferma il giro e le altre fonti coprono il resto.
    """
    candidates = [
        fixture
        for fixture in fixtures
        if fixture.kickoff_at is not None
        and fixture.kickoff_at > now
        and fixture.status_short in _CHECKABLE_STATUSES
        and fixture.kickoff_at - now <= timedelta(minutes=max(CHECKPOINTS_MINUTES))
    ]
    summary.bump("sportapi_considered", len(candidates))
    covered: set[UUID] = set()
    if not candidates:
        return covered
    links = {
        link.fixture_id: link
        for link in session.scalars(
            select(SportapiFixtureLink).where(
                SportapiFixtureLink.fixture_id.in_([fixture.id for fixture in candidates])
            )
        ).all()
    }
    tournaments = _tournament_by_season(session, {f.sport_season_id for f in candidates})
    due: list[Fixture] = []
    for fixture in candidates:
        link = links.get(fixture.id)
        if link is not None and link.confirmed_at is not None and not force:
            summary.bump("sportapi_already_confirmed")
            continue
        if tournaments.get(fixture.sport_season_id) is None:
            summary.bump("sportapi_league_without_sofascore_id")
            continue
        if not force and not due_checkpoint(
            fixture.kickoff_at, now, None if link is None else link.last_checked_at
        ):
            continue
        due.append(fixture)
    due.sort(key=lambda fixture: fixture.kickoff_at)
    summary.bump("sportapi_due", len(due))
    if not due:
        return covered

    budget = _Budget(max_calls)
    errors = 0
    source = _EventSource(session, client, budget, summary, now)
    try:
        for fixture in due:
            link = links.get(fixture.id)
            if link is None or link.sportapi_event_id is None:
                try:
                    link = _link_fixture(
                        session,
                        fixture,
                        link,
                        tournaments[fixture.sport_season_id] or 0,
                        tournament_map,
                        source,
                        summary,
                        now,
                    )
                except SportApiError as exc:
                    errors = _handle_error(exc, errors, summary)
                    continue
                if link is not None:
                    links[fixture.id] = link
            if link is None or link.sportapi_event_id is None:
                continue
            if not budget.take():
                summary.bump("sportapi_budget_exhausted")
                raise _Abort
            try:
                payload = client.lineups(link.sportapi_event_id)
            except SportApiError as exc:
                link.last_checked_at = now
                link.last_status = "error"
                errors = _handle_error(exc, errors, summary)
                continue
            errors = 0
            link.last_checked_at = now
            link.checks_count += 1
            if payload is None:
                link.last_status = "not_available"
                summary.bump("sportapi_404")
                continue
            lineup = parse_lineup_payload(payload)
            if lineup is None:
                link.last_status = "error"
                summary.bump("sportapi_bad_payload")
                continue
            link.last_status = "ok"
            stored = _store_snapshot(session, fixture, lineup, summary, now)
            if lineup.confirmed and lineup.has_starters:
                link.confirmed_at = now
            if stored:
                covered.add(fixture.id)
    except _Abort:
        pass
    summary.bump("sportapi_requests", client.requests_made)
    session.flush()
    logger.info(
        "sportapi_lineups_synced",
        extra={
            "considered": len(candidates),
            "due": len(due),
            "covered": len(covered),
            "requests": client.requests_made,
        },
    )
    return covered


def _handle_error(exc: SportApiError, errors: int, summary: PredictedSyncSummary) -> int:
    summary.warnings += 1
    summary.bump(f"sportapi_error_status_{exc.status}")
    logger.warning("sportapi_request_failed", extra={"status": exc.status})
    if exc.status in _ABORT_STATUSES:
        summary.message = "SportAPI7 non disponibile (quota o accesso): si usano le altre fonti."
        raise _Abort
    errors += 1
    if errors >= _MAX_CONSECUTIVE_ERRORS:
        raise _Abort
    return errors


def _tournament_by_season(session: Session, season_ids: Collection[UUID]) -> dict[UUID, int | None]:
    """Stagione → provider id della lega nostra (None se la lega non è stata trovata)."""
    rows = session.execute(
        select(SportSeason.id, Competition.provider_id)
        .join(Competition, Competition.id == SportSeason.competition_id)
        .where(SportSeason.id.in_(season_ids))
    ).all()
    return dict(rows)


class _EventSource:
    """Partite future di un campionato (``events/next``), una chiamata per campionato e giro.

    L'id della stagione Sofascore si ricava una volta (``seasons``) e si riusa dai legami già
    salvati ``SEASON_ID_REUSE_DAYS`` giorni: una chiamata in più solo a inizio stagione.
    """

    def __init__(
        self,
        session: Session,
        client: SportApiClient,
        budget: _Budget,
        summary: PredictedSyncSummary,
        now: datetime,
    ) -> None:
        self._session = session
        self._client = client
        self._budget = budget
        self._summary = summary
        self._now = now
        self._events: dict[int, list[SportApiEvent]] = {}
        self._seasons: dict[tuple[int, int], int | None] = {}

    def _call(self, fn: Callable[..., Any], *args: Any) -> Any:
        if not self._budget.take():
            self._summary.bump("sportapi_budget_exhausted")
            raise _Abort
        return fn(*args)

    def season_id(self, tournament: int, our_year: int) -> int | None:
        key = (tournament, our_year)
        if key in self._seasons:
            return self._seasons[key]
        cached = self._session.scalar(
            select(SportapiFixtureLink.sportapi_season_id)
            .where(
                SportapiFixtureLink.tournament_id == tournament,
                SportapiFixtureLink.sportapi_season_id.is_not(None),
                SportapiFixtureLink.event_start_at >= self._now - SEASON_ID_REUSE,
            )
            .order_by(SportapiFixtureLink.event_start_at.desc())
            .limit(1)
        )
        if cached is None:
            payload = self._call(self._client.tournament_seasons, tournament)
            cached = pick_season_id(payload, our_year)
        self._seasons[key] = cached
        return cached

    def events(self, tournament: int, our_year: int) -> tuple[list[SportApiEvent], int | None]:
        season = self.season_id(tournament, our_year)
        if season is None:
            return [], None
        if tournament not in self._events:
            payload = self._call(self._client.tournament_events, tournament, season)
            self._events[tournament] = parse_events_payload(payload)
        return self._events[tournament], season


def _link_fixture(
    session: Session,
    fixture: Fixture,
    link: SportapiFixtureLink | None,
    league_provider_id: int,
    tournament_map: dict[int, int],
    source: _EventSource,
    summary: PredictedSyncSummary,
    now: datetime,
) -> SportapiFixtureLink | None:
    assert fixture.kickoff_at is not None
    sofa_tournament = tournament_map.get(league_provider_id)
    if sofa_tournament is None:
        summary.bump("sportapi_league_without_sofascore_id")
        return link
    if (
        link is not None
        and link.last_link_attempt_at is not None
        and now - link.last_link_attempt_at < LINK_RETRY_AFTER
    ):
        summary.bump("sportapi_link_retry_wait")
        return link
    events, season_id = source.events(sofa_tournament, fixture.sport_season.year)
    found = match_event(
        fixture.home_club.name,
        fixture.away_club.name,
        fixture.kickoff_at.astimezone(UTC),
        [event for event in events if event.tournament_id in (None, sofa_tournament)],
    )
    if link is None:
        link = SportapiFixtureLink(fixture_id=fixture.id, checks_count=0)
        session.add(link)
    link.last_link_attempt_at = now
    if found is None:
        summary.bump("sportapi_link_not_found")
        session.flush()
        return link
    taken = session.scalar(
        select(SportapiFixtureLink).where(
            SportapiFixtureLink.sportapi_event_id == found.event.event_id,
            SportapiFixtureLink.fixture_id != fixture.id,
        )
    )
    if taken is not None:
        summary.bump("sportapi_link_event_already_used")
        session.flush()
        return link
    link.sportapi_event_id = found.event.event_id
    link.tournament_id = sofa_tournament
    link.sportapi_season_id = season_id
    link.event_start_at = found.event.start_at
    link.matched_by = found.reason
    link.home_name = found.event.home_name[:160]
    link.away_name = found.event.away_name[:160]
    summary.matches_linked += 1
    summary.bump("sportapi_linked_new")
    session.flush()
    return link


def pick_season_id(payload: Any, our_year: int) -> int | None:
    """Stagione Sofascore di un anno nostro (2026 = «26/27»); se non c'è, la più recente."""
    seasons = payload.get("seasons") if isinstance(payload, dict) else None
    if not isinstance(seasons, list):
        return None
    wanted = f"{our_year % 100:02d}/{(our_year + 1) % 100:02d}"
    for season in seasons:
        if isinstance(season, dict) and season.get("year") == wanted:
            value = season.get("id")
            return value if isinstance(value, int) else None
    first = seasons[0] if seasons and isinstance(seasons[0], dict) else {}
    value = first.get("id")
    return value if isinstance(value, int) else None


def _squad_entries(session: Session, club_id: UUID, season_id: UUID) -> list[SquadEntry]:
    rows = session.scalars(
        select(SquadMembership)
        .where(
            SquadMembership.club_id == club_id,
            SquadMembership.sport_season_id == season_id,
            SquadMembership.is_active.is_(True),
        )
        .options(selectinload(SquadMembership.athlete))
    ).all()
    return [
        SquadEntry(
            athlete_id=row.athlete_id,
            canonical_name=row.athlete.canonical_name,
            first_name=row.athlete.first_name,
            last_name=row.athlete.last_name,
            shirt_number=row.shirt_number,
            birth_date=row.athlete.birth_date,
        )
        for row in rows
        if row.athlete is not None
    ]


class _PlayerResolver:
    """Id Sofascore → nostro atleta: prima i legami salvati, poi l'abbinamento nella rosa."""

    def __init__(self, session: Session, lineup: SportApiLineup) -> None:
        self._session = session
        ids = {
            p.sofa_id
            for side in (lineup.home, lineup.away)
            for p in (*side.players, *side.absences)
        }
        self._known: dict[int, UUID] = dict(
            session.execute(
                select(SportapiPlayerLink.sportapi_player_id, SportapiPlayerLink.athlete_id).where(
                    SportapiPlayerLink.sportapi_player_id.in_(ids)
                )
            ).all()
        )
        self.new_links = 0
        self.unmatched = 0

    def resolve(
        self,
        person: SportApiPlayer | SportApiAbsence,
        squad: list[SquadEntry],
        club_label: str = "",
    ) -> UUID | None:
        known = self._known.get(person.sofa_id)
        if known is not None:
            return known
        result = match_player(
            name=person.name,
            short_name=person.short_name,
            shirt_number=person.shirt_number,
            birth_date=person.birth_date,
            squad=squad,
            club_name=club_label or None,
        )
        if result is None:
            self.unmatched += 1
            logger.info(
                "sportapi_player_unmapped name=%r short=%r club=%r birth=%s shirt=%s motivo=%s",
                person.name,
                person.short_name,
                club_label,
                person.birth_date,
                person.shirt_number,
                unmatched_reason(
                    name=person.name,
                    birth_date=person.birth_date,
                    squad=squad,
                    shirt_number=person.shirt_number,
                ),
            )
            return None
        if result.confidence >= _MIN_LINK_CONFIDENCE and self._save_link(person, result):
            self.new_links += 1
        return result.athlete_id

    def _save_link(self, person: SportApiPlayer | SportApiAbsence, result: PlayerMatch) -> bool:
        athlete_has_link = self._session.scalar(
            select(SportapiPlayerLink.id).where(SportapiPlayerLink.athlete_id == result.athlete_id)
        )
        if athlete_has_link is not None:
            # Il giocatore ha già un altro id Sofascore (magari corretto a mano): non si tocca.
            return False
        self._session.add(
            SportapiPlayerLink(
                athlete_id=result.athlete_id,
                sportapi_player_id=person.sofa_id,
                source=result.method,
                confidence=result.confidence,
                name=person.name[:160],
            )
        )
        self._session.flush()
        self._known[person.sofa_id] = result.athlete_id
        return True


def _store_snapshot(
    session: Session,
    fixture: Fixture,
    lineup: SportApiLineup,
    summary: PredictedSyncSummary,
    now: datetime,
) -> bool:
    """Salva lo snapshot. True se ha titolari (utile alle altre fonti: non vanno richieste)."""
    from sports_data.predicted.sync import _notify_new_injuries

    resolver = _PlayerResolver(session, lineup)
    squads = {
        "home": _squad_entries(session, fixture.home_club_id, fixture.sport_season_id),
        "away": _squad_entries(session, fixture.away_club_id, fixture.sport_season_id),
    }
    sides = {"home": lineup.home, "away": lineup.away}
    club_labels = {"home": fixture.home_club.name, "away": fixture.away_club.name}
    resolved: dict[str, dict[int, UUID | None]] = {"home": {}, "away": {}}
    for side_name, side in sides.items():
        for person in (*side.players, *side.absences):
            resolved[side_name][person.sofa_id] = resolver.resolve(
                person, squads[side_name], club_labels[side_name]
            )

    starters_total = sum(len(side.starters) for side in sides.values())
    starters_mapped = sum(
        1
        for side_name, side in sides.items()
        for p in side.starters
        if resolved[side_name][p.sofa_id] is not None
    )
    warnings: list[str] = []
    if starters_total == 0:
        reliability = RELIABILITY_REJECTED
        warnings.append("sportapi_absences_only")
        summary.bump("sportapi_absences_only")
    else:
        if starters_total - starters_mapped:
            warnings.append(f"sportapi_unmapped_starters:{starters_total - starters_mapped}")
        if starters_mapped == starters_total:
            reliability = RELIABILITY_VALIDATED
        elif starters_mapped > 0:
            reliability = RELIABILITY_PARTIAL
        else:
            reliability = RELIABILITY_UNVERIFIED
        counts = [len(side.starters) for side in sides.values()]
        if any(count != 11 for count in counts):
            warnings.append("sportapi_starters_not_11")
            if reliability == RELIABILITY_VALIDATED:
                reliability = RELIABILITY_PARTIAL
    codes = sorted(
        {
            a.reason_code
            for side in sides.values()
            for a in side.absences
            if a.reason_code is not None
        }
    )
    warnings.extend(f"sportapi_reason:{code}" for code in codes)

    snapshot = PredictedLineupSnapshot(
        fixture_id=fixture.id,
        fotmob_match_id=None,
        lineup_type="confirmed" if lineup.confirmed else "predicted",
        source=SOURCE,
        reliability=reliability,
        warning_codes=warnings,
        home_formation=lineup.home.formation,
        away_formation=lineup.away.formation,
        home_coach=None,
        away_coach=None,
        fetched_at=now,
    )
    session.add(snapshot)
    session.flush()
    for side_name, side in sides.items():
        club_id = fixture.home_club_id if side_name == "home" else fixture.away_club_id
        _add_side_players(
            session,
            snapshot,
            side,
            side_name,
            club_id,
            resolved[side_name],
            fixture.kickoff_at,
        )
    if starters_total:
        _notify_new_injuries(session, snapshot, now)
        summary.snapshots_saved += 1
        summary.bump("sportapi_snapshots")
    summary.bump("sportapi_players_unmapped", resolver.unmatched)
    summary.bump("sportapi_player_links_new", resolver.new_links)
    summary.warnings += len(warnings) if starters_total else 0
    return starters_total > 0


def _add_side_players(
    session: Session,
    snapshot: PredictedLineupSnapshot,
    side: SportApiSide,
    side_name: str,
    club_id: UUID,
    athletes: dict[int, UUID | None],
    kickoff_at: datetime | None,
) -> None:
    order = 0
    for is_starter, group in ((True, side.starters), (False, side.bench)):
        for player in group:
            order += 1
            session.add(
                PredictedLineupPlayer(
                    snapshot_id=snapshot.id,
                    club_id=club_id,
                    athlete_id=athletes.get(player.sofa_id),
                    side=side_name,
                    display_name=player.name[:160],
                    shirt_number=player.shirt_number,
                    fotmob_player_id=None,
                    is_starter=is_starter,
                    is_unavailable=False,
                    blocks_selection=False,
                    grid=None,
                    sort_order=order,
                )
            )
    for absence in side.absences:
        order += 1
        athlete_id = athletes.get(absence.sofa_id)
        kind, label = absence_type_and_label(absence)
        expected = absence.expected_end
        if expected is not None and kickoff_at is not None and kickoff_at.tzinfo is None:
            expected = None
        session.add(
            PredictedLineupPlayer(
                snapshot_id=snapshot.id,
                club_id=club_id,
                athlete_id=athlete_id,
                side=side_name,
                display_name=absence.name[:160],
                shirt_number=absence.shirt_number,
                fotmob_player_id=None,
                is_starter=False,
                is_unavailable=True,
                unavailability_type=kind,
                unavailability_label=None if label is None else label[:160],
                blocks_selection=blocks_selection(
                    mapped=athlete_id is not None,
                    unavailability_type=kind,
                    uncertain=absence.kind == "doubtful",
                    expected_return_at=expected,
                    kickoff_at=kickoff_at,
                ),
                grid=None,
                sort_order=order,
            )
        )


def fixtures_covered_by_sportapi(
    session: Session, fixture_ids: list[UUID], *, since: datetime
) -> set[UUID]:
    """Partite con uno snapshot SportAPI7 utilizzabile (con titolari) preso da ``since``.

    Contano solo i validati/parziali: «solo assenti» (``rejected``) o senza titolari collegati
    (``unverified``) non sono una formazione usabile, e quelle partite restano alle altre fonti.
    """
    if not fixture_ids:
        return set()
    return set(
        session.scalars(
            select(PredictedLineupSnapshot.fixture_id)
            .where(
                PredictedLineupSnapshot.fixture_id.in_(fixture_ids),
                PredictedLineupSnapshot.source == SOURCE,
                PredictedLineupSnapshot.reliability.in_(tuple(USABLE_RELIABILITY)),
                PredictedLineupSnapshot.fetched_at >= since,
            )
            .distinct()
        ).all()
    )
