"""Idempotent sync of fixtures, events, lineups and player stats (EP04-05)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

import database.models  # noqa: F401 — register ORM mappers
from app.text_folding import repair_provider_text
from leagues.models.competition import Competition
from observability.logging import get_logger
from observability.metrics import Timer, get_metrics
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import (
    Fixture,
    MatchEvent,
    OfficialLineup,
    OfficialLineupEntry,
    PlayerMatchStat,
)
from sports_data.normalization.disallowed import (
    VAR_WINDOW_MINUTES,
    goal_cancelled_by_var_of_player,
    goal_disallowed_reason,
    without_disallowed_goals,
)
from sports_data.normalization.events import normalize_scoring_events
from sports_data.normalization.keys import same_goal_minute, total_minute
from sports_data.normalization.types import ScoringEventKind
from sports_data.provider.client import ApiFootballClient
from sports_data.provider.constants import MVP_LEAGUE_IDS, PROVIDER_NAME
from sports_data.provider.mapping import (
    map_fixtures,
    map_match_events,
    map_official_lineups,
    map_player_match_stats,
)
from sports_data.provider.snapshots import store_provider_snapshot
from sports_data.provider.types import (
    MappedFixture,
    MappedMatchEvent,
    MappedOfficialLineup,
    MappedPlayerMatchStat,
    ProviderEnvelope,
)
from sports_data.roster.models import Athlete

logger = get_logger(__name__)

FIXTURE_SYNC_RUNS_TOTAL = "fixture_sync_runs_total"
FIXTURE_SYNC_ENTITIES_TOTAL = "fixture_sync_entities_total"
FIXTURE_SYNC_DURATION_SECONDS = "fixture_sync_duration_seconds"

UpsertResult = str  # created | updated | unchanged | corrected | retracted | skipped_*


@dataclass
class FixtureSyncCounters:
    fixtures_created: int = 0
    fixtures_updated: int = 0
    fixtures_unchanged: int = 0
    fixtures_skipped_missing_club: int = 0
    fixtures_skipped_missing_season: int = 0
    events_created: int = 0
    events_updated: int = 0
    events_unchanged: int = 0
    events_corrected: int = 0
    events_retracted: int = 0
    lineups_created: int = 0
    lineups_updated: int = 0
    lineups_unchanged: int = 0
    lineup_entries_created: int = 0
    lineup_entries_updated: int = 0
    lineup_entries_unchanged: int = 0
    lineup_entries_removed: int = 0
    stats_created: int = 0
    stats_updated: int = 0
    stats_unchanged: int = 0
    stats_corrected: int = 0
    athletes_created: int = 0
    athletes_unchanged: int = 0
    seasons_created: int = 0
    snapshots_stored: int = 0
    snapshots_deduped: int = 0

    def incr_entity(self, entity: str, result: UpsertResult) -> None:
        attr = f"{entity}_{result}"
        if hasattr(self, attr):
            setattr(self, attr, getattr(self, attr) + 1)
        get_metrics().incr(
            FIXTURE_SYNC_ENTITIES_TOTAL,
            labels={"provider": PROVIDER_NAME, "entity": entity, "result": result},
        )


@dataclass
class FixtureSyncResult:
    counters: FixtureSyncCounters = field(default_factory=FixtureSyncCounters)


@dataclass(frozen=True)
class FixtureDetailBatch:
    """Optional detail envelopes for one fixture (events / lineups / players)."""

    fixture_provider_id: int
    events_envelope: ProviderEnvelope | None = None
    lineups_envelope: ProviderEnvelope | None = None
    players_envelope: ProviderEnvelope | None = None


def _touch_updated_at(row: Any) -> None:
    if hasattr(row, "updated_at"):
        row.updated_at = datetime.now(UTC)


def _maybe_store_snapshot(
    session: Session,
    envelope: ProviderEnvelope,
    counters: FixtureSyncCounters,
    *,
    store_snapshots: bool,
) -> None:
    if not store_snapshots:
        return
    stored, created = store_provider_snapshot(session, envelope)
    if created:
        counters.snapshots_stored += 1
    else:
        counters.snapshots_deduped += 1
    _ = stored


def _resolve_club(session: Session, provider_id: int | None) -> Club | None:
    if provider_id is None:
        return None
    return session.execute(
        select(Club).where(Club.provider_id == provider_id),
    ).scalar_one_or_none()


def _resolve_or_create_sport_season(
    session: Session,
    *,
    competition_provider_id: int,
    season_year: int,
    counters: FixtureSyncCounters,
    create_if_missing: bool = True,
) -> SportSeason | None:
    competition = session.execute(
        select(Competition).where(Competition.provider_id == competition_provider_id),
    ).scalar_one_or_none()
    if competition is None:
        return None
    row = session.execute(
        select(SportSeason).where(
            SportSeason.competition_id == competition.id,
            SportSeason.year == season_year,
        ),
    ).scalar_one_or_none()
    if row is not None:
        return row
    if not create_if_missing:
        return None
    row = SportSeason(
        competition_id=competition.id,
        year=season_year,
        is_current=False,
    )
    session.add(row)
    session.flush()
    counters.incr_entity("seasons", "created")
    return row


def _ensure_athlete(
    session: Session,
    *,
    provider_id: int | None,
    canonical_name: str | None,
    counters: FixtureSyncCounters,
) -> Athlete | None:
    if provider_id is None:
        return None
    row = session.execute(
        select(Athlete).where(Athlete.provider_id == provider_id),
    ).scalar_one_or_none()
    if row is not None:
        return row
    name = (canonical_name or f"athlete:{provider_id}").strip() or f"athlete:{provider_id}"
    # Stessa riparazione dei nomi della sincronizzazione delle rose: codifica rovinata
    # (QA 20-21/11) e riferimenti dell'HTML come "&apos;" (QA 21/11).
    row = Athlete(provider_id=provider_id, canonical_name=repair_provider_text(name)[:160])
    session.add(row)
    session.flush()
    counters.incr_entity("athletes", "created")
    return row


def upsert_fixture(
    session: Session,
    mapped: MappedFixture,
    counters: FixtureSyncCounters,
    *,
    create_missing_season: bool = True,
) -> Fixture | None:
    home = _resolve_club(session, mapped.home_club_provider_id)
    away = _resolve_club(session, mapped.away_club_provider_id)
    if home is None or away is None:
        counters.incr_entity("fixtures", "skipped_missing_club")
        return None
    season = _resolve_or_create_sport_season(
        session,
        competition_provider_id=mapped.competition_provider_id,
        season_year=mapped.season_year,
        counters=counters,
        create_if_missing=create_missing_season,
    )
    if season is None:
        counters.incr_entity("fixtures", "skipped_missing_season")
        return None

    row = session.execute(
        select(Fixture).where(Fixture.provider_id == mapped.provider_id),
    ).scalar_one_or_none()
    if row is None:
        row = Fixture(
            provider_id=mapped.provider_id,
            sport_season_id=season.id,
            home_club_id=home.id,
            away_club_id=away.id,
            kickoff_at=mapped.kickoff_at,
            status_short=mapped.status_short,
            status_elapsed=mapped.status_elapsed,
            home_goals=mapped.home_goals,
            away_goals=mapped.away_goals,
            round_label=mapped.round_label,
            venue_name=mapped.venue_name,
            venue_city=mapped.venue_city,
            referee=mapped.referee,
        )
        session.add(row)
        session.flush()
        counters.incr_entity("fixtures", "created")
        return row

    fields = {
        "sport_season_id": season.id,
        "home_club_id": home.id,
        "away_club_id": away.id,
        "kickoff_at": mapped.kickoff_at,
        "status_short": mapped.status_short,
        "status_elapsed": mapped.status_elapsed,
        "home_goals": mapped.home_goals,
        "away_goals": mapped.away_goals,
        "round_label": mapped.round_label,
        "venue_name": mapped.venue_name,
        "venue_city": mapped.venue_city,
        "referee": mapped.referee,
    }
    changed = False
    for key, value in fields.items():
        if getattr(row, key) != value:
            setattr(row, key, value)
            changed = True
    if changed:
        _touch_updated_at(row)
        counters.incr_entity("fixtures", "updated")
    else:
        counters.incr_entity("fixtures", "unchanged")
    return row


def _apply_event_fields(row: MatchEvent, values: dict[str, Any]) -> bool:
    changed = False
    for key, value in values.items():
        current = getattr(row, key)
        if current != value:
            setattr(row, key, value)
            changed = True
    return changed


def upsert_match_event(
    session: Session,
    *,
    fixture: Fixture,
    mapped: MappedMatchEvent,
    counters: FixtureSyncCounters,
    scoring_kind: str | None = None,
    status: str = "timeline",
    sources: list[str] | None = None,
    anomaly_codes: list[str] | None = None,
) -> MatchEvent:
    athlete = _ensure_athlete(
        session,
        provider_id=mapped.athlete_provider_id,
        canonical_name=None,
        counters=counters,
    )
    related = _ensure_athlete(
        session,
        provider_id=mapped.related_athlete_provider_id,
        canonical_name=None,
        counters=counters,
    )
    club = _resolve_club(session, mapped.club_provider_id)
    values = {
        "fixture_id": fixture.id,
        "athlete_id": athlete.id if athlete else None,
        "related_athlete_id": related.id if related else None,
        "club_id": club.id if club else None,
        "athlete_provider_id": mapped.athlete_provider_id,
        "related_athlete_provider_id": mapped.related_athlete_provider_id,
        "club_provider_id": mapped.club_provider_id,
        "event_type": mapped.event_type,
        "event_detail": mapped.event_detail,
        "scoring_kind": scoring_kind,
        "status": status,
        "minute_elapsed": mapped.minute_elapsed,
        "minute_extra": mapped.minute_extra,
        "comments": mapped.comments,
        "sources": sources or ["events"],
        "anomaly_codes": anomaly_codes or [],
        "is_active": True,
        "retracted_at": None,
    }

    row = session.execute(
        select(MatchEvent).where(MatchEvent.provider_event_key == mapped.provider_event_key),
    ).scalar_one_or_none()
    if row is None:
        row = MatchEvent(provider_event_key=mapped.provider_event_key, **values)
        session.add(row)
        session.flush()
        counters.incr_entity("events", "created")
        from notifications.match_events import notify_match_event

        notify_match_event(session, event=row, fixture_status=fixture.status_short)
        return row

    was_retracted = not row.is_active
    changed = _apply_event_fields(row, values)
    if was_retracted or changed:
        _touch_updated_at(row)
        counters.incr_entity("events", "corrected")
    else:
        counters.incr_entity("events", "unchanged")
    return row


def upsert_normalized_scoring_event(
    session: Session,
    *,
    fixture: Fixture,
    provider_event_key: str,
    event_type: str,
    event_detail: str | None,
    athlete_provider_id: int | None,
    related_athlete_provider_id: int | None,
    club_provider_id: int | None,
    minute_elapsed: int | None,
    minute_extra: int | None,
    scoring_kind: str,
    status: str,
    sources: list[str],
    anomaly_codes: list[str],
    counters: FixtureSyncCounters,
) -> MatchEvent:
    mapped = MappedMatchEvent(
        provider_event_key=provider_event_key,
        fixture_provider_id=fixture.provider_id,
        event_type=event_type,
        event_detail=event_detail,
        athlete_provider_id=athlete_provider_id,
        related_athlete_provider_id=related_athlete_provider_id,
        club_provider_id=club_provider_id,
        minute_elapsed=minute_elapsed,
        minute_extra=minute_extra,
        comments=None,
    )
    return upsert_match_event(
        session,
        fixture=fixture,
        mapped=mapped,
        counters=counters,
        scoring_kind=scoring_kind,
        status=status,
        sources=sources,
        anomaly_codes=anomaly_codes,
    )


def retract_missing_events(
    session: Session,
    *,
    fixture_id: UUID,
    seen_keys: set[str],
    counters: FixtureSyncCounters,
    source_prefix: str = "events",
) -> None:
    """Mark active timeline events absent from the latest payload as retracted."""
    rows = (
        session.execute(
            select(MatchEvent).where(
                MatchEvent.fixture_id == fixture_id,
                MatchEvent.is_active.is_(True),
            ),
        )
        .scalars()
        .all()
    )
    now = datetime.now(UTC)
    for row in rows:
        sources = row.sources if isinstance(row.sources, list) else []
        if source_prefix not in sources and not any(
            isinstance(s, str) and s.startswith(source_prefix) for s in sources
        ):
            continue
        if row.provider_event_key in seen_keys:
            continue
        # Solo le righe di cronologia (``|primary``): gli eventi di punteggio derivati
        # (gol, assist, rigori...) li ritira ``retract_missing_scoring_events``.
        if not row.provider_event_key.endswith("|primary"):
            continue
        _retract(row, now=now, counters=counters)


def _retract(row: MatchEvent, *, now: datetime, counters: FixtureSyncCounters) -> None:
    row.is_active = False
    row.retracted_at = now
    _touch_updated_at(row)
    counters.incr_entity("events", "retracted")


#: Gol e rigori segnati: gli eventi di punteggio che hanno una notifica «Gol di…» da annullare.
_NOTIFIED_GOAL_KINDS = frozenset(
    {ScoringEventKind.GOAL.value, ScoringEventKind.PENALTY_SCORED.value}
)


#: Righe che contano come «un gol» di un calciatore per il ripiego del Var per squadra.
_GOAL_ROW_KINDS = frozenset({*_NOTIFIED_GOAL_KINDS, ScoringEventKind.OWN_GOAL.value})
_GOAL_ROW_DETAILS = frozenset({"normal goal", "penalty", "own goal"})


@dataclass(frozen=True)
class FreshGoal:
    """Un gol che il fornitore dà adesso: chi, con quale assist, a che minuto. Serve a
    riconoscere un gol solo ricodificato dal fornitore (minuto o assist corretti, quindi chiave
    nuova) da un gol davvero annullato. ``FreshGoal`` per i gol comparsi (o tornati attivi) in
    questa sincronizzazione; i gol già attivi di prima passano dalla stessa classe."""

    scorer_provider_id: int | None
    assist_provider_id: int | None
    minute: int | None
    provider_event_key: str | None = None


def _total_minute(elapsed: int | None, extra: int | None) -> int | None:
    return total_minute(elapsed, extra)


def _take_fresh_goal(row: MatchEvent, fresh_goals: list[FreshGoal]) -> FreshGoal | None:
    """Toglie da ``fresh_goals`` e restituisce il gol nuovo, comparso in questo giro, che
    prende il posto di ``row``: stesso marcatore, a non più di ``VAR_WINDOW_MINUTES`` di
    distanza (minuto sconosciuto = vicino)."""
    if row.athlete_provider_id is None:
        return None
    minute = _total_minute(row.minute_elapsed, row.minute_extra)
    for index, fresh in enumerate(fresh_goals):
        if fresh.scorer_provider_id != row.athlete_provider_id:
            continue
        if (
            minute is not None
            and fresh.minute is not None
            and abs(fresh.minute - minute) > VAR_WINDOW_MINUTES
        ):
            continue
        return fresh_goals.pop(index)
    return None


def _take_recoded_goal(row: MatchEvent, active_goals: list[FreshGoal]) -> FreshGoal | None:
    """Toglie da ``active_goals`` e restituisce il gol GIÀ ATTIVO (comparso in un giro
    precedente, e che il fornitore dà ancora adesso) che è lo stesso gol di ``row`` ricodificato:
    stesso marcatore, a non più di ``GOAL_RECODE_WINDOW_MINUTES`` minuti totali.

    È il caso del fornitore che per un giro dà sia la riga vecchia sia quella ricodificata
    (assist o minuto corretti) e solo al giro dopo toglie la vecchia: il gol nuovo non è «nuovo»
    in questo giro, ma il gol c'è ancora e non è annullato. Più cauta di ``_take_fresh_goal``
    (stessa finestra stretta del «Gol di…» doppio, minuto sconosciuto = non è lo stesso gol):
    qui il segnale è più debole, e una doppietta vera dello stesso giocatore a 3-5 minuti non
    deve far sparire l'avviso di annullamento del primo gol."""
    if row.athlete_provider_id is None:
        return None
    minute = _total_minute(row.minute_elapsed, row.minute_extra)
    for index, active in enumerate(active_goals):
        if active.scorer_provider_id == row.athlete_provider_id and same_goal_minute(
            minute, active.minute
        ):
            return active_goals.pop(index)
    return None


def _notify_retracted_goal(
    session: Session,
    row: MatchEvent,
    *,
    fixture: Fixture,
    raw_events: Sequence[Any],
    fresh_goals: list[FreshGoal],
    active_goals: list[FreshGoal],
) -> None:
    """«Gol annullato» / «Assist annullato» per un gol appena ritirato (mai bloccante).

    Un gol solo ricodificato dal fornitore (c'è un gol sostituto: nuovo di questo giro o già
    attivo) non è annullato, e non è annullato nemmeno il suo assist: se è cambiato
    l'assistente, chi aveva il vecchio non riceve «Assist annullato» (il nuovo riceve il suo
    «Assist di…» alla comparsa della riga nuova). Mai un sostituto per un gol che un Var del
    fornitore annulla davvero (stesso calciatore): l'avviso parte anche se lo stesso giocatore
    segna un altro gol subito dopo."""
    try:
        from notifications.match_events import notify_match_event_retracted

        minute = _total_minute(row.minute_elapsed, row.minute_extra)
        replacement = None
        if not goal_cancelled_by_var_of_player(
            raw_events, player_provider_id=row.athlete_provider_id, minute=minute
        ):
            replacement = _take_fresh_goal(row, fresh_goals) or _take_recoded_goal(
                row, active_goals
            )
        reason = goal_disallowed_reason(
            raw_events,
            player_provider_id=row.athlete_provider_id,
            club_provider_id=row.club_provider_id,
            minute=minute,
        )
        notify_match_event_retracted(
            session,
            event=row,
            fixture=fixture,
            reason=reason,
            goal_still_valid=replacement is not None,
            assist_still_valid=replacement is not None,
        )
    except Exception:
        logger.warning("retracted_goal_notification_failed", exc_info=True)


def _goal_scorer_provider_ids(session: Session, fixture_id: UUID) -> frozenset[int]:
    """Provider id dei calciatori che hanno (avuto) una riga gol in questa partita, attiva o
    ritirata: righe di punteggio (gol, rigore segnato, autogol) e righe di cronologia «Goal»
    con un gol vero (non il rigore sbagliato)."""
    return frozenset(
        session.scalars(
            select(MatchEvent.athlete_provider_id)
            .where(
                MatchEvent.fixture_id == fixture_id,
                MatchEvent.athlete_provider_id.is_not(None),
                or_(
                    MatchEvent.scoring_kind.in_(_GOAL_ROW_KINDS),
                    and_(
                        MatchEvent.event_type == "Goal",
                        func.lower(MatchEvent.event_detail).in_(_GOAL_ROW_DETAILS),
                    ),
                ),
            )
            .distinct()
        ).all()
    )


def _active_scoring_keys(session: Session, fixture_id: UUID) -> set[str]:
    return set(
        session.scalars(
            select(MatchEvent.provider_event_key).where(
                MatchEvent.fixture_id == fixture_id,
                MatchEvent.is_active.is_(True),
                MatchEvent.scoring_kind.is_not(None),
                MatchEvent.provider_event_key.startswith("events|"),
            )
        ).all()
    )


def retract_missing_scoring_events(
    session: Session,
    *,
    fixture_id: UUID,
    seen_keys: set[str],
    counters: FixtureSyncCounters,
    include_penalty_outcomes: bool,
    fixture: Fixture | None = None,
    raw_events: Sequence[Any] = (),
    fresh_goals: Sequence[FreshGoal] = (),
) -> None:
    """Ritira gli eventi di punteggio ricavati dagli eventi che l'ultima normalizzazione
    non ha più prodotto (QA 28/11: gol annullato, l'assist restava a punteggio).

    Tocca solo le chiavi ``events|…`` con ``scoring_kind``: quelle ``players|…`` (rigori
    parati dedotti dalle statistiche) dipendono dal feed giocatori. L'esito di un rigore
    sbagliato (``|outcome=saved`` / ``off_target``) dipende anche da quel feed, quindi si
    ritira solo quando è arrivato (``include_penalty_outcomes``). Idempotente; un evento
    che ricompare torna attivo con ``upsert_match_event``.

    Con ``fixture`` ogni gol o rigore segnato ritirato manda «Gol annullato» (e «Assist
    annullato») a chi aveva ricevuto l'originale (``notifications.match_events``).
    ``raw_events`` (gli eventi del fornitore) dà il motivo del VAR, ``fresh_goals`` i gol
    comparsi in questo stesso giro: un gol solo ricodificato dal fornitore non è annullato.
    Non lo è nemmeno quando il gol sostituto era già attivo da un giro precedente (il fornitore
    ha dato per un po' sia la riga vecchia sia quella ricodificata): ``_take_recoded_goal``.
    """
    rows = (
        session.execute(
            select(MatchEvent).where(
                MatchEvent.fixture_id == fixture_id,
                MatchEvent.is_active.is_(True),
                MatchEvent.scoring_kind.is_not(None),
                MatchEvent.provider_event_key.startswith("events|"),
            ),
        )
        .scalars()
        .all()
    )
    now = datetime.now(UTC)
    fresh = list(fresh_goals)
    # I gol già attivi di prima che il fornitore dà ancora (non quelli nuovi di questo giro, già
    # in ``fresh``): possibili sostituti di un gol ricodificato apparso in un giro precedente.
    fresh_keys = {goal.provider_event_key for goal in fresh}
    active_goals = [
        FreshGoal(
            scorer_provider_id=row.athlete_provider_id,
            assist_provider_id=row.related_athlete_provider_id,
            minute=_total_minute(row.minute_elapsed, row.minute_extra),
            provider_event_key=row.provider_event_key,
        )
        for row in rows
        if row.provider_event_key in seen_keys
        and row.provider_event_key not in fresh_keys
        and row.scoring_kind in _NOTIFIED_GOAL_KINDS
        and row.athlete_provider_id is not None
    ]
    for row in rows:
        if row.provider_event_key in seen_keys:
            continue
        if "|outcome=" in row.provider_event_key and not include_penalty_outcomes:
            continue
        _retract(row, now=now, counters=counters)
        if fixture is not None and row.scoring_kind in _NOTIFIED_GOAL_KINDS:
            _notify_retracted_goal(
                session,
                row,
                fixture=fixture,
                raw_events=raw_events,
                fresh_goals=fresh,
                active_goals=active_goals,
            )


def _notify_official_lineups(session: Session, fixture: Fixture) -> None:
    """«Formazioni ufficiali» a chi ha in rosa calciatori della partita (mai bloccante)."""
    try:
        from notifications.match_events import notify_official_lineups

        notify_official_lineups(session, fixture=fixture)
    except Exception:
        logger.warning("official_lineups_notification_failed", exc_info=True)


def upsert_official_lineup(
    session: Session,
    *,
    fixture: Fixture,
    mapped: MappedOfficialLineup,
    counters: FixtureSyncCounters,
) -> OfficialLineup | None:
    club = _resolve_club(session, mapped.club_provider_id)
    if club is None:
        return None

    row = session.execute(
        select(OfficialLineup).where(
            OfficialLineup.fixture_id == fixture.id,
            OfficialLineup.club_id == club.id,
        ),
    ).scalar_one_or_none()
    # Istante di acquisizione: prova che il dato esisteva prima di una
    # decisione automatica (ADR-0005). Impostato una sola volta alla prima
    # comparsa della distinta, così una ri-sincronizzazione non lo "ringiovanisce".
    fetched_at = datetime.now(UTC)

    if row is None:
        row = OfficialLineup(
            fixture_id=fixture.id,
            club_id=club.id,
            formation=mapped.formation,
            coach_name=mapped.coach_name,
            fetched_at=fetched_at,
        )
        session.add(row)
        session.flush()
        counters.incr_entity("lineups", "created")
    else:
        if row.fetched_at is None:
            row.fetched_at = fetched_at
        changed = False
        if row.formation != mapped.formation:
            row.formation = mapped.formation
            changed = True
        if row.coach_name != mapped.coach_name:
            row.coach_name = mapped.coach_name
            changed = True
        if changed:
            _touch_updated_at(row)
            counters.incr_entity("lineups", "updated")
        else:
            counters.incr_entity("lineups", "unchanged")

    seen_provider_ids: set[int] = set()
    for entry in mapped.entries:
        seen_provider_ids.add(entry.athlete_provider_id)
        athlete = _ensure_athlete(
            session,
            provider_id=entry.athlete_provider_id,
            canonical_name=entry.athlete_name,
            counters=counters,
        )
        existing = session.execute(
            select(OfficialLineupEntry).where(
                OfficialLineupEntry.lineup_id == row.id,
                OfficialLineupEntry.athlete_provider_id == entry.athlete_provider_id,
            ),
        ).scalar_one_or_none()
        fields = {
            "athlete_id": athlete.id if athlete else None,
            "is_starter": entry.is_starter,
            "shirt_number": entry.shirt_number,
            "position_raw": entry.position_raw,
            "grid": entry.grid,
            "sort_order": entry.sort_order,
        }
        if existing is None:
            session.add(
                OfficialLineupEntry(
                    lineup_id=row.id,
                    athlete_provider_id=entry.athlete_provider_id,
                    **fields,
                )
            )
            counters.incr_entity("lineup_entries", "created")
        else:
            changed = False
            for key, value in fields.items():
                if getattr(existing, key) != value:
                    setattr(existing, key, value)
                    changed = True
            if changed:
                _touch_updated_at(existing)
                counters.incr_entity("lineup_entries", "updated")
            else:
                counters.incr_entity("lineup_entries", "unchanged")

    stale = (
        session.execute(
            select(OfficialLineupEntry).where(
                OfficialLineupEntry.lineup_id == row.id,
                OfficialLineupEntry.athlete_provider_id.not_in(seen_provider_ids or {-1}),
            ),
        )
        .scalars()
        .all()
    )
    for entry_row in stale:
        session.delete(entry_row)
        counters.incr_entity("lineup_entries", "removed")
    session.flush()
    return row


def upsert_player_match_stat(
    session: Session,
    *,
    fixture: Fixture,
    mapped: MappedPlayerMatchStat,
    counters: FixtureSyncCounters,
) -> PlayerMatchStat:
    athlete = _ensure_athlete(
        session,
        provider_id=mapped.athlete_provider_id,
        canonical_name=mapped.athlete_name,
        counters=counters,
    )
    club = _resolve_club(session, mapped.club_provider_id)
    row = session.execute(
        select(PlayerMatchStat).where(
            PlayerMatchStat.fixture_id == fixture.id,
            PlayerMatchStat.athlete_provider_id == mapped.athlete_provider_id,
        ),
    ).scalar_one_or_none()
    fields = {
        "athlete_id": athlete.id if athlete else None,
        "club_id": club.id if club else None,
        "minutes": mapped.minutes,
        "position_raw": mapped.position_raw,
        "is_substitute": mapped.is_substitute,
        "provider_rating": mapped.provider_rating,
        "stats_json": mapped.stats,
        "stats_hash": mapped.stats_hash,
    }
    if row is None:
        row = PlayerMatchStat(
            fixture_id=fixture.id,
            athlete_provider_id=mapped.athlete_provider_id,
            **fields,
        )
        session.add(row)
        session.flush()
        counters.incr_entity("stats", "created")
        return row

    hash_changed = row.stats_hash != mapped.stats_hash
    changed = False
    for key, value in fields.items():
        if getattr(row, key) != value:
            setattr(row, key, value)
            changed = True
    if changed:
        _touch_updated_at(row)
        counters.incr_entity("stats", "corrected" if hash_changed else "updated")
    else:
        counters.incr_entity("stats", "unchanged")
    return row


_FINISHED_FOR_VAR_CHECK = frozenset({"FT", "AET", "PEN"})


def _team_goals(fixture: Fixture) -> dict[int, int]:
    """Gol per squadra (provider id) nel risultato della partita, solo a partita finita.

    In diretta l'annullamento del Var vale subito (notifica «Gol annullato»); a partita finita
    il risultato finale decide: un Var non toglie un gol che il risultato conta ancora."""
    if fixture.status_short not in _FINISHED_FOR_VAR_CHECK:
        return {}
    out: dict[int, int] = {}
    for club, goals in (
        (fixture.home_club, fixture.home_goals),
        (fixture.away_club, fixture.away_goals),
    ):
        provider_id = getattr(club, "provider_id", None)
        if provider_id is not None and goals is not None:
            out[int(provider_id)] = int(goals)
    return out


def sync_fixture_details(
    session: Session,
    *,
    fixture: Fixture,
    events_envelope: ProviderEnvelope | None = None,
    lineups_envelope: ProviderEnvelope | None = None,
    players_envelope: ProviderEnvelope | None = None,
    store_snapshots: bool = True,
    counters: FixtureSyncCounters | None = None,
) -> FixtureSyncResult:
    """Sync events, lineups and player stats for one fixture."""
    result = FixtureSyncResult(counters=counters or FixtureSyncCounters())
    c = result.counters
    events_payload: dict[str, Any] | None = None
    players_payload: dict[str, Any] | None = None
    # Chi ha (avuto) un gol in questa partita nelle righe già salvate, prima di scrivere altro: il
    # Var che nomina uno di loro parla del suo gol, anche se non è più negli eventi, e non deve
    # annullare il gol di un altro calciatore della squadra (Inter–Genoa, 29/11).
    known_scorer_ids = (
        _goal_scorer_provider_ids(session, fixture.id)
        if events_envelope is not None
        else frozenset()
    )

    # Il risultato del fornitore: un Var non toglie un gol che il risultato conta ancora.
    team_goals = _team_goals(fixture)

    if events_envelope is not None:
        _maybe_store_snapshot(session, events_envelope, c, store_snapshots=store_snapshots)
        events_payload = events_envelope.raw or {
            "response": events_envelope.response,
            "parameters": events_envelope.parameters,
        }
        seen: set[str] = set()
        # Un gol annullato dal VAR che il fornitore lascia ancora negli eventi non resta
        # attivo in cronologia: non va scritto, e se c'era già si ritira qui sotto.
        timeline_envelope = replace(
            events_envelope,
            response=without_disallowed_goals(
                events_envelope.response,
                known_scorer_ids=known_scorer_ids,
                team_goals=team_goals,
            ),
        )
        for mapped in map_match_events(
            timeline_envelope,
            fixture_provider_id=fixture.provider_id,
        ):
            seen.add(mapped.provider_event_key)
            upsert_match_event(session, fixture=fixture, mapped=mapped, counters=c)
        retract_missing_events(
            session,
            fixture_id=fixture.id,
            seen_keys=seen,
            counters=c,
        )

    if lineups_envelope is not None:
        _maybe_store_snapshot(session, lineups_envelope, c, store_snapshots=store_snapshots)
        lineups_created_before = c.lineups_created
        for mapped in map_official_lineups(
            lineups_envelope,
            fixture_provider_id=fixture.provider_id,
        ):
            upsert_official_lineup(session, fixture=fixture, mapped=mapped, counters=c)
        # «Formazioni ufficiali»: solo alla comparsa di una formazione, non a ogni giro che la
        # rilegge (e una correzione del fornitore, che non crea righe, non rimanda nulla).
        if c.lineups_created > lineups_created_before:
            _notify_official_lineups(session, fixture)

    if players_envelope is not None:
        _maybe_store_snapshot(session, players_envelope, c, store_snapshots=store_snapshots)
        players_payload = players_envelope.raw or {
            "response": players_envelope.response,
            "parameters": players_envelope.parameters,
        }
        for mapped in map_player_match_stats(
            players_envelope,
            fixture_provider_id=fixture.provider_id,
        ):
            upsert_player_match_stat(session, fixture=fixture, mapped=mapped, counters=c)

    if events_payload is not None or players_payload is not None:
        normalized = normalize_scoring_events(
            fixture_id=fixture.provider_id,
            events_payload=events_payload,
            players_payload=players_payload,
            known_scorer_ids=known_scorer_ids,
            team_goals=team_goals,
        )
        scoring_seen: set[str] = set()
        active_before = _active_scoring_keys(session, fixture.id)
        fresh_goals: list[FreshGoal] = []
        for event in normalized.events:
            scoring_seen.add(event.provider_event_key)
            if (
                event.kind.value in _NOTIFIED_GOAL_KINDS
                and event.provider_event_key not in active_before
            ):
                fresh_goals.append(
                    FreshGoal(
                        scorer_provider_id=event.player_id,
                        assist_provider_id=event.related_player_id,
                        minute=_total_minute(event.minute_elapsed, event.minute_extra),
                        provider_event_key=event.provider_event_key,
                    )
                )
            upsert_normalized_scoring_event(
                session,
                fixture=fixture,
                provider_event_key=event.provider_event_key,
                event_type=event.raw_type or event.kind.value,
                event_detail=event.raw_detail,
                athlete_provider_id=event.player_id,
                related_athlete_provider_id=event.related_player_id,
                club_provider_id=event.team_id,
                minute_elapsed=event.minute_elapsed,
                minute_extra=event.minute_extra,
                scoring_kind=event.kind.value,
                status=event.status.value,
                sources=list(event.sources),
                anomaly_codes=[code.value for code in event.anomaly_codes],
                counters=c,
            )
        # Solo con gli eventi in mano, e non vuoti: una risposta vuota (errore o buco
        # del fornitore) non deve cancellare i gol di una partita.
        if events_envelope is not None and events_envelope.response:
            retract_missing_scoring_events(
                session,
                fixture_id=fixture.id,
                seen_keys=scoring_seen,
                counters=c,
                include_penalty_outcomes=players_payload is not None,
                fixture=fixture,
                raw_events=events_envelope.response,
                fresh_goals=fresh_goals,
            )
    return result


def sync_fixtures(
    session: Session,
    *,
    fixtures_envelopes: Sequence[ProviderEnvelope] | None = None,
    detail_batches: Sequence[FixtureDetailBatch] | None = None,
    league_ids: Sequence[int] = MVP_LEAGUE_IDS,
    store_snapshots: bool = True,
    create_missing_season: bool = True,
) -> FixtureSyncResult:
    """Atomic unit of work: calendar fixtures then optional match details."""
    metrics = get_metrics()
    labels = {"provider": PROVIDER_NAME}
    counters = FixtureSyncCounters()
    result = FixtureSyncResult(counters=counters)
    allowed = frozenset(league_ids)
    fixture_by_provider: dict[int, Fixture] = {}
    try:
        with Timer(metrics, FIXTURE_SYNC_DURATION_SECONDS, labels=labels):
            for envelope in fixtures_envelopes or ():
                _maybe_store_snapshot(session, envelope, counters, store_snapshots=store_snapshots)
                for mapped in map_fixtures(envelope):
                    if mapped.competition_provider_id not in allowed:
                        continue
                    row = upsert_fixture(
                        session,
                        mapped,
                        counters,
                        create_missing_season=create_missing_season,
                    )
                    if row is not None:
                        fixture_by_provider[mapped.provider_id] = row

            for batch in detail_batches or ():
                fixture = fixture_by_provider.get(batch.fixture_provider_id)
                if fixture is None:
                    fixture = session.execute(
                        select(Fixture).where(Fixture.provider_id == batch.fixture_provider_id),
                    ).scalar_one_or_none()
                if fixture is None:
                    continue
                sync_fixture_details(
                    session,
                    fixture=fixture,
                    events_envelope=batch.events_envelope,
                    lineups_envelope=batch.lineups_envelope,
                    players_envelope=batch.players_envelope,
                    store_snapshots=store_snapshots,
                    counters=counters,
                )

        metrics.incr(FIXTURE_SYNC_RUNS_TOTAL, labels={**labels, "status": "ok"})
        logger.info(
            "fixture_sync_ok",
            extra={
                "provider": PROVIDER_NAME,
                "fixtures_created": counters.fixtures_created,
                "events_created": counters.events_created,
                "events_retracted": counters.events_retracted,
                "stats_created": counters.stats_created,
            },
        )
    except Exception:
        metrics.incr(FIXTURE_SYNC_RUNS_TOTAL, labels={**labels, "status": "error"})
        logger.exception("fixture_sync_failed", extra={"provider": PROVIDER_NAME})
        raise
    return result


def sync_mvp_fixtures_with_client(
    session: Session,
    client: ApiFootballClient,
    *,
    league_ids: Sequence[int] = MVP_LEAGUE_IDS,
    store_snapshots: bool = True,
    include_details: bool = True,
    max_fixtures_per_league: int | None = None,
) -> FixtureSyncResult:
    """Fetch calendar (+ optional details) for current MVP competition seasons."""
    allowed = frozenset(league_ids)
    fixtures_envelopes: list[ProviderEnvelope] = []
    detail_batches: list[FixtureDetailBatch] = []

    season_rows = session.scalars(
        select(SportSeason)
        .join(Competition)
        .where(Competition.provider_id.in_(allowed), SportSeason.is_current.is_(True)),
    ).all()

    for sport_season in season_rows:
        competition = session.get(Competition, sport_season.competition_id)
        if competition is None:
            continue
        params: dict[str, Any] = {
            "league": competition.provider_id,
            "season": sport_season.year,
        }
        envelope = client.get("/fixtures", params)
        fixtures_envelopes.append(envelope)
        if not include_details:
            continue
        mapped_list = map_fixtures(envelope)
        if max_fixtures_per_league is not None:
            mapped_list = mapped_list[:max_fixtures_per_league]
        for mapped in mapped_list:
            events = client.get("/fixtures/events", {"fixture": mapped.provider_id})
            lineups = client.get("/fixtures/lineups", {"fixture": mapped.provider_id})
            players = client.get("/fixtures/players", {"fixture": mapped.provider_id})
            detail_batches.append(
                FixtureDetailBatch(
                    fixture_provider_id=mapped.provider_id,
                    events_envelope=events,
                    lineups_envelope=lineups,
                    players_envelope=players,
                ),
            )

    return sync_fixtures(
        session,
        fixtures_envelopes=fixtures_envelopes,
        detail_batches=detail_batches,
        league_ids=league_ids,
        store_snapshots=store_snapshots,
    )
