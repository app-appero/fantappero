"""European fantasy turn generation and lifecycle (EP06-01)."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from uuid import UUID

from sqlalchemy import delete, exists, func, or_, select
from sqlalchemy.orm import Session, selectinload

from auth.exceptions import ValidationAuthError
from auth.models.user import User
from authorization.context import LeagueAccess
from config.settings.loader import get_api_settings
from database.enums import (
    FantasyRoundFixtureReason,
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    LeagueAuditAction,
    LeagueCalendarStatus,
    LeagueMemberRole,
    LeagueState,
)
from fantasy_lineups.models import EffectiveLineup, LineupSubmission
from fantasy_lineups.rules import DEFAULT_LINEUP_LOCK_MARGIN_MINUTES
from fantasy_turns.coverage import (
    RosteredPlayer,
    clubs_playing_between,
    coverage_by_team,
    coverage_threshold_for,
    load_league_rosters,
    window_is_valid,
)
from fantasy_turns.live_view import (
    PROVIDER_FEED_LABELS,
    FixtureFreshness,
    fixture_feed_state,
)
from fantasy_turns.models import FantasyRound, FantasyRoundFixture, MovedFixtureCase
from fantasy_turns.moved_fixtures import MovedFixturesService
from fantasy_turns.moved_fixtures_skip import is_admin_skipped
from fantasy_turns.round_calculation_service import calculate_league_round
from fantasy_turns.rules import (
    DEFAULT_LEAGUE_TZ,
    EligibleFixtureRef,
    TimeWindow,
    aggregate_turn_status,
    apply_cutoff_recalculation,
    assert_modification_allowed,
    compute_cutoff,
    cutoff_inside_window,
    derive_effective_status,
    ensure_utc,
    evaluate_threshold,
    full_season_turn_specs,
    is_modification_allowed,
    is_stale_window,
    is_unplayed_fixture_status,
    kickoff_counts_for_cutoff,
    reconcile_fixture_kickoff_lock,
    resolve_default_turn,
    select_eligible_from_candidates,
    upcoming_turn_specs,
    window_for_kind,
)
from fantasy_turns.rules import (
    league_round_number as league_round_number_for,
)
from fantasy_turns.schemas import (
    EnsureFantasyTurnsResponse,
    ExcludeFantasyTurnFixtureRequest,
    FantasyCalendarRefreshResultResponse,
    FantasyTurnDetailResponse,
    FantasyTurnExclusionResponse,
    FantasyTurnFixtureResponse,
    FantasyTurnPreviewResponse,
    FantasyTurnSummaryResponse,
    GenerateFantasyTurnRequest,
    PendingFixtureResponse,
    RoundCalculationResponse,
)
from fantasy_turns.validators import validate_anchor_date, validate_turn_kind
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_calendar import LeagueCalendar, LeagueCalendarRoundWindow
from leagues.models.league_competition import LeagueCompetition
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from notifications.league_context import league_start_number
from notifications.league_events import notify_turn_opened
from observability.context import get_correlation_id
from observability.logging import get_logger
from observability.metrics import get_metrics
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import Fixture, OfficialLineup
from sports_data.fixtures.models import Fixture as _FixtureModel  # noqa: F401
from sports_data.fixtures.sync import (
    FixtureDetailBatch,
    FixtureSyncCounters,
    FixtureSyncResult,
    sync_fixtures,
    sync_mvp_fixtures_with_client,
)
from sports_data.provider.client import ApiFootballClient, build_client_from_settings
from sports_data.provider.errors import PROVIDER_UNAVAILABLE_USER_MESSAGE, ProviderConfigError

logger = get_logger(__name__)


def _exclusion_message(
    *,
    excluded_count: int,
    single: bool,
    recalculated: bool,
    result_final: bool,
    homologated: bool,
    error: str | None,
    subject: str | None = None,
) -> str:
    subject = subject or ("Partita esclusa" if single else f"Escluse {excluded_count} partite")
    if error:
        return f"{subject}. Il ricalcolo non è riuscito: {error}"
    if homologated:
        return f"{subject}. Giornata ricalcolata e omologata: la classifica è aggiornata."
    if result_final:
        return f"{subject}. Giornata ricalcolata e chiusa."
    if recalculated:
        return f"{subject}. Giornata ricalcolata: il risultato resta provvisorio."
    return f"{subject}."


_ = (User, Club)

#: Stati provider di una partita conclusa.
FINISHED_FIXTURE_STATUSES = ("FT", "AET", "PEN")


@dataclass(frozen=True)
class EnsureWindowResult:
    outcome: str  # created | upgraded | duplicate | waiting
    round_id: UUID | None = None
    opened: bool = False


@dataclass(frozen=True)
class FullSeasonMaterializeResult:
    """Esito del backfill stagionale completo dei Turni Europei (EP13-P04).

    Condiviso fra ``create_league`` (post-commit), la prima chiamata utile di
    ``ensure_upcoming_for_league`` e "Aggiorna calendario": stesso motore,
    stesso esito riportabile, un solo posto dove i conteggi possono
    disallinearsi.
    """

    created: int
    upgraded: int
    opened: int
    removed: int


@dataclass(frozen=True)
class ThresholdReevaluationResult:
    """Esito della rivalutazione dei turni futuri con la soglia partite attuale."""

    skipped: int = 0
    upgraded: int = 0
    opened: int = 0


def load_league_candidate_fixtures(session: Session, league: League) -> list[EligibleFixtureRef]:
    """Fixture della stagione per le competizioni scelte dalla lega.

    Condiviso con la pianificazione del calendario H2H (EP13-P03): entrambi
    devono guardare esattamente lo stesso insieme di partite, altrimenti la
    preview delle finestre e i turni realmente generati divergono.
    """
    competition_ids = session.scalars(
        select(LeagueCompetition.competition_id).where(LeagueCompetition.league_id == league.id)
    ).all()
    if not competition_ids:
        return []
    season_ids = session.scalars(
        select(SportSeason.id).where(
            SportSeason.competition_id.in_(competition_ids),
            SportSeason.year == league.season_year,
        )
    ).all()
    if not season_ids:
        return []
    rows = session.execute(
        select(Fixture.id, Fixture.kickoff_at, Fixture.status_short).where(
            Fixture.sport_season_id.in_(season_ids),
            Fixture.kickoff_at.is_not(None),
        )
    ).all()
    result: list[EligibleFixtureRef] = []
    for fixture_id, kickoff_at, status_short in rows:
        if kickoff_at is None:
            continue
        result.append(
            EligibleFixtureRef(
                fixture_id=fixture_id,
                kickoff_at=kickoff_at,
                status_short=status_short,
            )
        )
    return result


def _is_homologated(fantasy_round: FantasyRound) -> bool:
    return fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED


class FantasyTurnService:
    def __init__(self, session: Session) -> None:
        self._session = session
        # Rose per lega: il backfill stagionale valuta molte finestre di
        # seguito e la rosa non cambia durante quel ciclo.
        self._rosters_cache: dict[UUID, dict[UUID, list[RosteredPlayer]]] = {}
        # Margine di blocco per lega, per il primo blocco reale dei turni (`firstLockAt`).
        self._lock_margins: dict[UUID, int] = {}

    def list_turns(self, league_access: LeagueAccess) -> list[FantasyTurnSummaryResponse]:
        now = datetime.now(UTC)
        rounds = self._session.scalars(
            select(FantasyRound)
            .where(FantasyRound.league_id == league_access.league.id)
            .order_by(FantasyRound.number.asc())
        ).all()
        start_number = self._league_start_number(league_access.league.id)
        return [
            self._to_summary(
                row, now=now, league_start_number=start_number, league_start_known=True
            )
            for row in rounds
        ]

    def resolve_reference_round(self, league_id: UUID) -> FantasyRound | None:
        """Stessa scelta di "turno corrente" di `resolveDefaultEuropeanTurn`
        (client) e `list_turns` (sopra), ma con 2 query totali invece di
        2×N — pensata per un widget chiamato da ogni pagina (header globale),
        non per l'elenco completo con tutti i dettagli.
        """
        rounds = self._session.scalars(
            select(FantasyRound)
            .where(FantasyRound.league_id == league_id)
            .order_by(FantasyRound.number.asc())
        ).all()
        if not rounds:
            return None
        round_ids = [row.id for row in rounds]
        fixture_rows = self._session.execute(
            select(FantasyRoundFixture.round_id, Fixture.status_short, Fixture.kickoff_at)
            .join(Fixture, FantasyRoundFixture.fixture_id == Fixture.id)
            .where(
                FantasyRoundFixture.round_id.in_(round_ids),
                FantasyRoundFixture.excluded_at.is_(None),
            )
        ).all()
        by_round: dict[UUID, list[tuple[str | None, datetime | None]]] = {}
        for round_id, status_short, kickoff_at in fixture_rows:
            by_round.setdefault(round_id, []).append((status_short, kickoff_at))
        entries = [(row, aggregate_turn_status(by_round.get(row.id, []))) for row in rounds]
        now = datetime.now(UTC)
        return resolve_default_turn(
            entries,
            is_skipped=lambda row: row.status == FantasyTurnStatus.SKIPPED,
            is_stale=lambda row: is_stale_window(row.window_end_at or row.closes_at, now=now),
        )

    def list_pending_fixtures(self, league_access: LeagueAccess) -> list[PendingFixtureResponse]:
        """Fixture note (competizione/squadre/round) ma senza data/ora dal provider.

        Non possono appartenere a nessuna finestra (non hanno un kickoff da
        confrontare), quindi restano fuori dai Turni Europei finché il
        provider non pubblica una data — vengono mostrate a parte come "Da
        aggiornare" invece di sparire in silenzio.
        """
        league = league_access.league
        competition_ids = self._session.scalars(
            select(LeagueCompetition.competition_id).where(LeagueCompetition.league_id == league.id)
        ).all()
        if not competition_ids:
            return []
        season_ids = self._session.scalars(
            select(SportSeason.id).where(
                SportSeason.competition_id.in_(competition_ids),
                SportSeason.year == league.season_year,
            )
        ).all()
        if not season_ids:
            return []
        rows = self._session.scalars(
            select(Fixture)
            .where(
                Fixture.sport_season_id.in_(season_ids),
                Fixture.kickoff_at.is_(None),
            )
            .options(
                selectinload(Fixture.home_club),
                selectinload(Fixture.away_club),
                selectinload(Fixture.sport_season).selectinload(SportSeason.competition),
            )
            .order_by(Fixture.round_label.asc())
        ).all()
        result: list[PendingFixtureResponse] = []
        for fixture in rows:
            competition = None
            if fixture.sport_season and fixture.sport_season.competition:
                competition = fixture.sport_season.competition.name
            result.append(
                PendingFixtureResponse(
                    fixtureId=str(fixture.id),
                    competitionName=competition,
                    roundLabel=fixture.round_label,
                    homeClubName=fixture.home_club.name if fixture.home_club else "?",
                    awayClubName=fixture.away_club.name if fixture.away_club else "?",
                    statusShort=fixture.status_short,
                )
            )
        return result

    def get_turn(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        *,
        reconcile_cutoff: bool = True,
    ) -> FantasyTurnDetailResponse:
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=False)
        now = datetime.now(UTC)
        if reconcile_cutoff and fantasy_round.status != FantasyTurnStatus.SKIPPED:
            changed = self._reconcile_cutoff(
                fantasy_round,
                now=now,
                actor_id=league_access.user.id,
                commit=True,
            )
            if changed:
                fantasy_round = self._load_round(
                    league_access.league.id, round_id, for_update=False
                )
        return self._to_detail(fantasy_round, now=now)

    def preview(
        self,
        league_access: LeagueAccess,
        payload: GenerateFantasyTurnRequest,
    ) -> FantasyTurnPreviewResponse:
        kind = validate_turn_kind(payload.kind)
        anchor = validate_anchor_date(payload.anchor_date)
        window = window_for_kind(kind, anchor)
        rules = self._load_rules(league_access.league.id)
        min_required = rules.min_fixtures_per_round if rules is not None else 25
        candidates = self._load_candidate_fixtures(league_access.league)
        assigned = self._active_assigned_fixture_ids(league_access.league.id)
        selected = select_eligible_from_candidates(
            candidates,
            window,
            already_assigned_ids=assigned,
        )
        threshold = evaluate_threshold(len(selected), min_required)
        cutoff = compute_cutoff([row.kickoff_at for row in selected])
        fixture_payloads = [
            self._fixture_preview_row(
                row.fixture_id, kickoff=row.kickoff_at, status=row.status_short
            )
            for row in selected
        ]
        return FantasyTurnPreviewResponse(
            kind=kind.value,
            windowStartAt=window.start_at,
            windowEndAt=window.end_at,
            timezone=window.timezone,
            eligibleCount=threshold.eligible_count,
            minRequired=threshold.min_required,
            thresholdOk=threshold.ok,
            skipReason=threshold.skip_reason,
            cutoffAt=cutoff,
            fixtures=fixture_payloads,
        )

    def generate(
        self,
        league_access: LeagueAccess,
        payload: GenerateFantasyTurnRequest,
        *,
        persist_skipped: bool = True,
        auto_open: bool = False,
    ) -> FantasyTurnDetailResponse:
        league = self._lock_league(league_access.league.id)
        kind = validate_turn_kind(payload.kind)
        anchor = validate_anchor_date(payload.anchor_date)
        result = self._materialize_window(
            league,
            kind=kind,
            anchor=anchor,
            actor_id=league_access.user.id,
            persist_skipped=persist_skipped,
            auto_open=auto_open,
            raise_on_duplicate=True,
        )
        if result.outcome == "waiting":
            raise ValidationAuthError(
                "Soglia partite non raggiunta e persistenza skipped disabilitata.",
                code="turn_threshold_not_met",
            )
        if result.outcome == "empty" or result.round_id is None:
            # La finestra non permette a tutti i fantallenatori di schierare
            # la formazione (o non contiene partite): non è un turno valido.
            raise ValidationAuthError(
                "In questa finestra i fantallenatori non possono schierare una "
                "formazione valida: non è un turno disputabile.",
                code="turn_coverage_not_met",
            )
        self._session.commit()
        return self.get_turn(league_access, result.round_id, reconcile_cutoff=False)

    def ensure_upcoming_for_league(
        self,
        league: League,
        *,
        reference_date: date | None = None,
        horizon_days: int = 14,
        auto_open: bool = True,
        actor_id: UUID | None = None,
    ) -> EnsureFantasyTurnsResponse:
        """Idempotently create upcoming weekend/midweek turns from league fixtures.

        Se la lega non ha ancora Turni Europei, oppure ne ha solo un sottoinsieme
        rispetto alle fixture già note (calendario parziale / fixture pubblicate
        dopo la creazione), la materializzazione copre l'intera stagione
        corrente (stesso motore di "Aggiorna calendario") invece dell'orizzonte
        breve oggi±``horizon_days``. Quest'ultimo, usato da solo per "scoprire"
        turni mancanti a posteriori, produceva prima 1-2 turni e solo più tardi,
        con un backfill manuale, i turni storici — la cui comparsa sposta
        retroattivamente la numerazione dei turni già usati nel calendario
        H2H confermato (EP13-P04). Con stagione già completa l'orizzonte breve
        resta il comportamento giusto: intercetta solo le nuove fixture
        pubblicate dal provider nella finestra prossima.

        Con ``auto_open`` apre anche i turni già esistenti entro l'orizzonte
        (``_auto_open_due_rounds``), non solo quelli appena creati.
        """
        locked = self._lock_league(league.id)
        ref = reference_date or datetime.now(UTC).date()
        system_actor = actor_id or self._league_owner_id(locked.id)
        if system_actor is None:
            raise ValidationAuthError(
                "Impossibile generare turni: la lega non ha un owner.",
                code="league_owner_missing",
            )

        # La soglia partite può essere cambiata dopo la nascita dei turni:
        # prima di creare/aggiornare, i turni futuri non ancora aperti
        # vengono rivalutati con la soglia attuale.
        reevaluated = self._reevaluate_future_rounds_threshold(
            locked,
            now=datetime.now(UTC),
            actor_id=system_actor,
            auto_open=auto_open,
        )

        if self._season_calendar_needs_full_materialize(locked):
            full = self.materialize_full_season(
                locked,
                actor_id=system_actor,
                auto_open=auto_open,
            )
            self._reconcile_existing_rounds(
                locked.id,
                now=datetime.now(UTC),
                actor_id=system_actor,
            )
            opened_existing = (
                self._auto_open_due_rounds(locked.id, now=datetime.now(UTC), actor_id=system_actor)
                if auto_open
                else 0
            )
            self._session.commit()
            get_metrics().incr("fantasy_turn_ensure_total", labels={"result": "full_season"})
            logger.info(
                "fantasy_turns_ensured_full_season",
                extra={
                    "league_id": str(locked.id),
                    "created": full.created,
                    "opened": full.opened,
                    "upgraded": full.upgraded,
                    "removed": full.removed,
                },
            )
            return EnsureFantasyTurnsResponse(
                leagueId=str(locked.id),
                created=full.created,
                opened=full.opened + reevaluated.opened + opened_existing,
                upgraded=full.upgraded + reevaluated.upgraded,
                duplicates=0,
                waiting=0,
                horizonDays=horizon_days,
            )

        created = duplicates = waiting = 0
        opened = reevaluated.opened
        upgraded = reevaluated.upgraded
        for kind, anchor in upcoming_turn_specs(ref, horizon_days=horizon_days):
            result = self._materialize_window(
                locked,
                kind=kind,
                anchor=anchor,
                actor_id=system_actor,
                persist_skipped=False,
                auto_open=auto_open,
                raise_on_duplicate=False,
            )
            if result.outcome == "created":
                created += 1
            elif result.outcome == "upgraded":
                upgraded += 1
            elif result.outcome == "duplicate":
                duplicates += 1
            elif result.outcome == "waiting":
                waiting += 1
            if result.opened:
                opened += 1
        reconciled = self._reconcile_existing_rounds(
            locked.id,
            now=datetime.now(UTC),
            actor_id=system_actor,
        )
        if auto_open:
            opened += self._auto_open_due_rounds(
                locked.id, now=datetime.now(UTC), actor_id=system_actor
            )
        self._session.commit()
        get_metrics().incr("fantasy_turn_ensure_total", labels={"result": "ok"})
        logger.info(
            "fantasy_turns_ensured",
            extra={
                "league_id": str(locked.id),
                "created": created,
                "opened": opened,
                "upgraded": upgraded,
                "duplicates": duplicates,
                "waiting": waiting,
                "reconciled": reconciled,
                "horizon_days": horizon_days,
            },
        )
        return EnsureFantasyTurnsResponse(
            leagueId=str(locked.id),
            created=created,
            opened=opened,
            upgraded=upgraded,
            duplicates=duplicates,
            waiting=waiting,
            horizonDays=horizon_days,
        )

    def ensure_upcoming_for_active_leagues(
        self,
        *,
        reference_date: date | None = None,
        horizon_days: int = 14,
        auto_open: bool = True,
    ) -> dict[str, int]:
        leagues = list(
            self._session.scalars(
                select(League)
                .where(League.state == LeagueState.ACTIVE)
                .order_by(League.created_at.asc())
            ).all()
        )
        totals = {
            "leagues": len(leagues),
            "created": 0,
            "opened": 0,
            "upgraded": 0,
            "duplicates": 0,
            "waiting": 0,
        }
        for league in leagues:
            summary = self.ensure_upcoming_for_league(
                league,
                reference_date=reference_date,
                horizon_days=horizon_days,
                auto_open=auto_open,
                actor_id=None,
            )
            totals["created"] += summary.created
            totals["opened"] += summary.opened
            totals["upgraded"] += summary.upgraded
            totals["duplicates"] += summary.duplicates
            totals["waiting"] += summary.waiting
        return totals

    def ensure_upcoming_for_league_access(
        self,
        league_access: LeagueAccess,
        *,
        horizon_days: int = 14,
        auto_open: bool = True,
    ) -> EnsureFantasyTurnsResponse:
        return self.ensure_upcoming_for_league(
            league_access.league,
            horizon_days=horizon_days,
            auto_open=auto_open,
            actor_id=league_access.user.id,
        )

    def refresh_full_calendar_for_active_leagues(self) -> dict[str, int]:
        """Giro periodico automatico del comando "Aggiorna calendario" (§11/§26).

        Il pulsante admin resta disponibile per un aggiornamento immediato, ma
        non deve essere l'unico modo per far entrare in un turno una fixture
        che riceve la sua data definitiva lontano dall'orizzonte coperto da
        `ensure_upcoming` (oggi±N giorni). Un fallimento provider su una lega
        (rate limit, chiave assente) non deve bloccare le altre — viene
        registrato e si prosegue.
        """
        leagues = list(
            self._session.scalars(
                select(League)
                .where(League.state == LeagueState.ACTIVE)
                .order_by(League.created_at.asc())
            ).all()
        )
        totals = {
            "leagues": len(leagues),
            "refreshed": 0,
            "failed": 0,
            "fixturesCreated": 0,
            "fixturesUpdated": 0,
            "roundsRealigned": 0,
            "roundsRemoved": 0,
        }
        for league in leagues:
            try:
                result = self.refresh_full_calendar(league, actor_id=None)
            except Exception:
                totals["failed"] += 1
                logger.exception(
                    "fantasy_calendar_refresh_periodic_failed",
                    extra={"league_id": str(league.id)},
                )
                self._session.rollback()
                continue
            totals["refreshed"] += 1
            totals["fixturesCreated"] += result.fixtures_created
            totals["fixturesUpdated"] += result.fixtures_updated
            totals["roundsRealigned"] += result.rounds_realigned
            totals["roundsRemoved"] += result.rounds_removed
        logger.info("fantasy_calendar_refresh_periodic_done", extra=totals)
        return totals

    def ensure_window_number(
        self,
        league: League,
        *,
        kind: FantasyTurnKind,
        anchor: date,
        actor_id: UUID | None,
    ) -> int:
        """Numero assoluto del Turno Europeo che ospita questa finestra.

        Usato dal Calendario fantallenatori per allineare la propria
        numerazione a quella dei Turni Europei: stessa finestra reale, stesso
        numero mostrato in entrambe le sezioni. Materializza il turno se non
        esiste ancora (idempotente, stessa logica di `_materialize_window`).
        """
        result = self._materialize_window(
            league,
            kind=kind,
            anchor=anchor,
            actor_id=actor_id,
            persist_skipped=True,
            auto_open=False,
            raise_on_duplicate=False,
        )
        if result.round_id is None:
            raise ValidationAuthError(
                "Impossibile determinare il turno europeo per questa finestra.",
                code="turn_window_not_materialized",
            )
        fantasy_round = self._session.get(FantasyRound, result.round_id)
        assert fantasy_round is not None
        return fantasy_round.number

    def earliest_round_number_for_window(
        self,
        league_id: UUID,
        *,
        window_start_at: datetime,
    ) -> int | None:
        """Numero del primo Turno Europeo della lega dalla finestra data in poi.

        Usato per determinare da quale numero deve partire il Calendario
        fantallenatori quando la lega è stata creata a stagione iniziata.
        """
        return self._session.scalar(
            select(func.min(FantasyRound.number)).where(
                FantasyRound.league_id == league_id,
                FantasyRound.window_start_at >= window_start_at,
            )
        )

    def turn_numbers_before_creation(
        self, league_id: UUID, *, before_number: int, created_at: datetime
    ) -> list[int]:
        """Numeri dei Turni Europei che precedono davvero la creazione della lega.

        Usato per mostrare "Lega creata dopo questo turno" nel Calendario
        fantallenatori. Non basta `number < before_number`: un turno può
        avere un numero più basso del primo turno H2H giocabile semplicemente
        perché è "Non disputato" per soglia non raggiunta (una pausa del
        campionato), pur essendo successivo alla creazione della lega — in
        quel caso non deve comparire come segnaposto, semplicemente non è un
        turno H2H giocabile.
        """
        return list(
            self._session.scalars(
                select(FantasyRound.number)
                .where(
                    FantasyRound.league_id == league_id,
                    FantasyRound.number < before_number,
                    FantasyRound.window_start_at < created_at,
                )
                .order_by(FantasyRound.number.asc())
            ).all()
        )

    def materialize_full_season(
        self,
        league: League,
        *,
        actor_id: UUID | None = None,
        on_step: Callable[[int, int], None] | None = None,
        auto_open: bool = True,
        persist_skipped: bool = False,
    ) -> FullSeasonMaterializeResult:
        """Materializza tutti i Turni Europei della stagione corrente della lega.

        Stesso motore di "Aggiorna calendario" (`full_season_turn_specs` +
        `_materialize_window`), ma senza toccare il provider: usa solo le
        fixture già note in DB per le competizioni scelte dalla lega. Fissa
        da subito la numerazione cronologica definitiva — condiviso da
        `create_league` (post-commit) e da `ensure_upcoming_for_league` quando
        la stagione è assente o parziale, così il primo turno mai
        materializzato per una lega copre già l'intera stagione invece del
        solo orizzonte breve (causa dello shift di numerazione in EP13-P04).

        Pianificazione vs giocabilità (EP13-P04): con rose ancora vuote le
        finestre si materializzano comunque dalle fixture (struttura e
        numerazione stagionale). La soglia di copertura resta obbligatoria
        quando esistono giocatori in rosa; la generazione H2H resta bloccata
        da ``league_rosters_complete`` finché le rose non sono complete.

        Di default ``persist_skipped=False``: le finestre sotto soglia partite
        non diventano turni numerati "Non disputato" (evita di sfalsare la
        numerazione H2H). "Aggiorna calendario" può passare ``True`` per
        materializzare anche quelli nel tab Turni europei.
        """
        locked = self._lock_league(league.id)
        system_actor = actor_id or self._league_owner_id(locked.id)
        if system_actor is None:
            raise ValidationAuthError(
                "Impossibile generare turni: la lega non ha un owner.",
                code="league_owner_missing",
            )

        candidates = self._load_candidate_fixtures(locked)
        if candidates:
            kickoffs = [row.kickoff_at for row in candidates]
            season_start = min(kickoffs).date()
            season_end = max(kickoffs).date()
        else:
            # Nessuna fixture datata ancora nota: intervallo di stagione
            # europea standard come base, il prossimo refresh lo affinerà
            # quando il provider pubblica le date.
            season_start = date(locked.season_year, 7, 1)
            season_end = date(locked.season_year + 1, 6, 30)

        specs = full_season_turn_specs(season_start, season_end)
        created = upgraded = opened = 0
        total = len(specs) or 1
        for index, (kind, anchor) in enumerate(specs):
            result = self._materialize_window(
                locked,
                kind=kind,
                anchor=anchor,
                actor_id=system_actor,
                persist_skipped=persist_skipped,
                auto_open=auto_open,
                raise_on_duplicate=False,
            )
            if result.outcome == "created":
                created += 1
            elif result.outcome == "upgraded":
                upgraded += 1
            if result.opened:
                opened += 1
            if on_step is not None:
                on_step(index + 1, total)

        removed = self._prune_invalid_rounds(locked)
        if removed:
            self._renumber_league_rounds(locked.id)

        logger.info(
            "fantasy_turns_full_season_materialized",
            extra={
                "league_id": str(locked.id),
                "created": created,
                "upgraded": upgraded,
                "opened": opened,
                "removed": removed,
                "season_start": season_start.isoformat(),
                "season_end": season_end.isoformat(),
            },
        )
        return FullSeasonMaterializeResult(
            created=created,
            upgraded=upgraded,
            opened=opened,
            removed=removed,
        )

    def refresh_full_calendar(
        self,
        league: League,
        *,
        actor_id: UUID | None = None,
        client: ApiFootballClient | None = None,
        on_progress: Callable[[int, str, str], None] | None = None,
    ) -> FantasyCalendarRefreshResultResponse:
        """Comando unico "Aggiorna calendario": sync provider + backfill stagionale.

        A differenza di `ensure_upcoming_for_league` (orizzonte oggi±N
        giorni, pensato per il refresh automatico giornaliero), questo copre
        l'intera stagione dall'inizio alla fine, così un Turno Europeo già
        concluso prima che la lega/il sistema lo importasse risulta comunque
        "Turno 1 — COMPLETATO" invece di ottenere un numero più alto solo per
        essere stato importato più tardi. Il riallineamento cronologico dei
        numeri (`_renumber_league_rounds`, già invocato da
        `_materialize_window` ad ogni finestra) è anche il meccanismo di
        auto-riparazione per leghe con turni già mal numerati.
        """

        def report(percent: int, stage: str, message: str) -> None:
            if on_progress is not None:
                on_progress(max(0, min(100, percent)), stage, message)

        locked = self._lock_league(league.id)
        system_actor = actor_id or self._league_owner_id(locked.id)
        if system_actor is None:
            raise ValidationAuthError(
                "Impossibile aggiornare il calendario: la lega non ha un owner.",
                code="league_owner_missing",
            )

        before_numbers = dict(
            self._session.execute(
                select(FantasyRound.id, FantasyRound.number).where(
                    FantasyRound.league_id == locked.id
                )
            ).all()
        )

        report(2, "fixtures", "Recupero fixture dal provider…")
        sync_result = self._sync_league_fixtures_from_provider(locked, client=client)

        # Storico: risultati/stati arrivano con la sincronizzazione qui sopra,
        # ma formazioni ed eventi delle partite già concluse no — quelli lo
        # scheduler li chiede solo nella finestra di polling attorno alla
        # partita. Senza questo passaggio una partita "Finita" resta senza
        # formazione e senza cronologia per sempre.
        report(12, "dettagli", "Recupero formazioni ed eventi delle partite concluse…")
        details_backfilled = self.backfill_match_details(locked, client=client)

        report(20, "turni", "Ricostruzione turni dall'inizio della stagione…")

        def on_step(index: int, total: int) -> None:
            report(20 + int((index / total) * 70), "turni", f"Turno {index}/{total} elaborato…")

        full = self.materialize_full_season(
            locked,
            actor_id=system_actor,
            on_step=on_step,
            auto_open=True,
            persist_skipped=True,
        )
        rounds_created = full.created
        rounds_updated = full.upgraded

        report(92, "turni", "Rimozione turni non validi…")
        rounds_removed = full.removed

        after_numbers = dict(
            self._session.execute(
                select(FantasyRound.id, FantasyRound.number).where(
                    FantasyRound.league_id == locked.id
                )
            ).all()
        )
        rounds_realigned = sum(
            1
            for round_id, number in after_numbers.items()
            if round_id in before_numbers and before_numbers[round_id] != number
        )
        # Il Calendario fantallenatori porta lo stesso numero del Turno
        # Europeo: dopo una rinumerazione va riportato in asse, altrimenti
        # resta ancorato a numeri che non esistono più.
        # Ultimo anello della catena: partite reali -> Turni Europei ->
        # giornate dei fantallenatori. Un'unica azione le copre tutte, invece
        # di lasciare all'utente due pulsanti in due schermate diverse.
        report(95, "calendario", "Generazione calendario fantallenatori…")
        from leagues.calendar_service import LeagueCalendarService

        calendar_service = LeagueCalendarService(self._session)
        calendar_service.realign_round_numbers(locked)
        calendar_outcome = calendar_service.sync_with_european_turns(locked, system_actor)
        fixtures_needing_date = self._count_fixtures_needing_date(locked)
        self._session.commit()

        message = (
            f"Fixture nuove: {sync_result.counters.fixtures_created}, "
            f"aggiornate: {sync_result.counters.fixtures_updated}, "
            f"invariate: {sync_result.counters.fixtures_unchanged}, "
            f"da aggiornare: {fixtures_needing_date}. "
            f"Formazioni/eventi recuperati: {details_backfilled}. "
            f"Calendario fantallenatori: {calendar_outcome}. "
            f"Turni riallineati: {rounds_realigned}, rimossi (senza partite): {rounds_removed}."
        )
        report(100, "completed", message)
        logger.info(
            "fantasy_calendar_refreshed",
            extra={
                "league_id": str(locked.id),
                "fixtures_created": sync_result.counters.fixtures_created,
                "fixtures_updated": sync_result.counters.fixtures_updated,
                "fixtures_unchanged": sync_result.counters.fixtures_unchanged,
                "fixtures_needing_date": fixtures_needing_date,
                "details_backfilled": details_backfilled,
                "calendar_outcome": calendar_outcome,
                "rounds_created": rounds_created,
                "rounds_updated": rounds_updated,
                "rounds_realigned": rounds_realigned,
                "rounds_removed": rounds_removed,
            },
        )
        return FantasyCalendarRefreshResultResponse(
            leagueId=str(locked.id),
            fixturesCreated=sync_result.counters.fixtures_created,
            fixturesUpdated=sync_result.counters.fixtures_updated,
            fixturesUnchanged=sync_result.counters.fixtures_unchanged,
            fixturesNeedingDate=fixtures_needing_date,
            roundsCreated=rounds_created,
            roundsUpdated=rounds_updated,
            roundsRealigned=rounds_realigned,
            roundsRemoved=rounds_removed,
            message=message,
        )

    def open_turn(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
    ) -> FantasyTurnDetailResponse:
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        now = datetime.now(UTC)
        self._open_round(fantasy_round, now=now, actor_id=league_access.user.id)
        self._session.commit()
        get_metrics().incr("fantasy_turn_opened_total", labels={"result": "success"})
        return self._to_detail(fantasy_round, now=now)

    def exclude_fixture(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        payload: ExcludeFantasyTurnFixtureRequest,
    ) -> FantasyTurnExclusionResponse:
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        now = datetime.now(UTC)
        assert_modification_allowed(
            stored=fantasy_round.status,
            now=now,
            cutoff_at=fantasy_round.cutoff_at,
            homologated=_is_homologated(fantasy_round),
        )
        link = self._session.scalars(
            select(FantasyRoundFixture)
            .where(
                FantasyRoundFixture.round_id == fantasy_round.id,
                FantasyRoundFixture.fixture_id == payload.fixture_id,
            )
            .with_for_update()
        ).first()
        if link is None:
            raise ValidationAuthError(
                "Partita non presente nel turno.",
                code="fixture_not_in_turn",
            )
        if link.excluded_at is not None:
            get_metrics().incr(
                "fantasy_turn_fixture_excluded_total",
                labels={"result": "noop"},
            )
            return FantasyTurnExclusionResponse(
                turn=self._to_detail(fantasy_round, now=now),
                excludedCount=0,
                recalculated=False,
                resultFinal=False,
                homologated=False,
                message="La partita è già esclusa dal turno.",
            )

        # Il turno non può scendere sotto la soglia minima di partite della lega.
        rules = self._load_rules(league_access.league.id)
        min_required = rules.min_fixtures_per_round if rules is not None else 25
        active_after = (
            self._session.scalar(
                select(func.count(FantasyRoundFixture.id)).where(
                    FantasyRoundFixture.round_id == fantasy_round.id,
                    FantasyRoundFixture.excluded_at.is_(None),
                )
            )
            or 0
        ) - 1
        if active_after < min_required:
            raise ValidationAuthError(
                f"Non puoi escludere questa partita: il turno resterebbe con {active_after} "
                f"partite, sotto il minimo di {min_required} della lega.",
                code="turn_below_min_fixtures",
            )

        link.excluded_at = now
        link.excluded_by_user_id = league_access.user.id
        self._session.flush()
        self._reconcile_cutoff(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=False,
        )
        self._add_audit(
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            action=LeagueAuditAction.FANTASY_TURN_FIXTURE_EXCLUDED,
            details={
                "roundId": str(fantasy_round.id),
                "fixtureId": str(payload.fixture_id),
            },
        )
        get_metrics().incr(
            "fantasy_turn_fixture_excluded_total",
            labels={"result": "success"},
        )
        return self._commit_exclusion_and_recalculate(
            league_access,
            round_id,
            excluded_count=1,
            single=True,
        )

    def reinclude_fixture(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        payload: ExcludeFantasyTurnFixtureRequest,
    ) -> FantasyTurnExclusionResponse:
        """Rimette nel turno una partita esclusa in precedenza e ricalcola."""
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        now = datetime.now(UTC)
        assert_modification_allowed(
            stored=fantasy_round.status,
            now=now,
            cutoff_at=fantasy_round.cutoff_at,
            homologated=_is_homologated(fantasy_round),
        )
        link = self._session.scalars(
            select(FantasyRoundFixture)
            .where(
                FantasyRoundFixture.round_id == fantasy_round.id,
                FantasyRoundFixture.fixture_id == payload.fixture_id,
            )
            .with_for_update()
        ).first()
        if link is None:
            raise ValidationAuthError(
                "Partita non presente nel turno.",
                code="fixture_not_in_turn",
            )
        if link.excluded_at is None:
            return FantasyTurnExclusionResponse(
                turn=self._to_detail(fantasy_round, now=now),
                excludedCount=0,
                recalculated=False,
                resultFinal=False,
                homologated=False,
                message="La partita è già nel turno.",
            )
        if link.moved_out_at is not None:
            raise ValidationAuthError(
                "Questa partita è stata spostata dal fornitore fuori dalle date del turno: "
                "si decide da «Partite spostate» in Amministrazione lega.",
                code="fixture_moved_out",
            )
        link.excluded_at = None
        link.excluded_by_user_id = None
        self._session.flush()
        self._reconcile_cutoff(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=False,
        )
        self._add_audit(
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            action=LeagueAuditAction.FANTASY_TURN_FIXTURE_REINCLUDED,
            details={
                "roundId": str(fantasy_round.id),
                "fixtureId": str(payload.fixture_id),
            },
        )
        get_metrics().incr("fantasy_turn_fixture_reincluded_total", labels={"result": "success"})
        return self._commit_exclusion_and_recalculate(
            league_access,
            round_id,
            excluded_count=0,
            single=True,
            subject="Partita rimessa nel turno",
        )

    def exclude_unplayed_fixtures(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
    ) -> FantasyTurnExclusionResponse:
        """Esclude in blocco le partite rinviate o non disputate e ricalcola."""
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        now = datetime.now(UTC)
        assert_modification_allowed(
            stored=fantasy_round.status,
            now=now,
            cutoff_at=fantasy_round.cutoff_at,
            homologated=_is_homologated(fantasy_round),
        )
        links = list(
            self._session.scalars(
                select(FantasyRoundFixture)
                .where(
                    FantasyRoundFixture.round_id == fantasy_round.id,
                    FantasyRoundFixture.excluded_at.is_(None),
                )
                .with_for_update()
            ).all()
        )
        statuses = self._fixture_statuses([link.fixture_id for link in links])
        excluded_ids: list[str] = []
        for link in links:
            if not is_unplayed_fixture_status(statuses.get(link.fixture_id)):
                continue
            link.excluded_at = now
            link.excluded_by_user_id = league_access.user.id
            excluded_ids.append(str(link.fixture_id))
        if not excluded_ids:
            return FantasyTurnExclusionResponse(
                turn=self.get_turn(league_access, round_id, reconcile_cutoff=False),
                excludedCount=0,
                recalculated=False,
                resultFinal=False,
                homologated=False,
                message="Nessuna partita non disputata o rinviata da escludere.",
            )
        self._session.flush()
        self._reconcile_cutoff(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=False,
        )
        self._add_audit(
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            action=LeagueAuditAction.FANTASY_TURN_FIXTURE_EXCLUDED,
            details={
                "roundId": str(fantasy_round.id),
                "fixtureIds": excluded_ids,
                "excludedCount": len(excluded_ids),
            },
        )
        get_metrics().incr(
            "fantasy_turn_fixture_excluded_total",
            labels={"result": "bulk"},
        )
        return self._commit_exclusion_and_recalculate(
            league_access,
            round_id,
            excluded_count=len(excluded_ids),
            single=False,
        )

    def _fixture_statuses(self, fixture_ids: list[UUID]) -> dict[UUID, str | None]:
        if not fixture_ids:
            return {}
        rows = self._session.execute(
            select(Fixture.id, Fixture.status_short).where(Fixture.id.in_(fixture_ids))
        ).all()
        return {row.id: row.status_short for row in rows}

    def _commit_exclusion_and_recalculate(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        *,
        excluded_count: int,
        single: bool,
        subject: str | None = None,
    ) -> FantasyTurnExclusionResponse:
        """Persiste l'esclusione, poi ricalcola. Un ricalcolo fallito non la annulla.

        Senza calendario H2H non c'è nessuna giornata da ricalcolare: il ricalcolo non si tenta
        e l'esito non ne parla (prima diceva «Il ricalcolo non è riuscito: Calendario di lega
        non trovato.», QA 20-21/11).
        """
        self._session.commit()
        recalculated = False
        result_final = False
        homologated = False
        error: str | None = None
        has_calendar = (
            self._session.scalar(
                select(LeagueCalendar.id).where(LeagueCalendar.league_id == league_access.league.id)
            )
            is not None
        )
        try:
            if has_calendar:
                result = calculate_league_round(
                    self._session,
                    round_id=round_id,
                    league_id=league_access.league.id,
                    actor_id=league_access.user.id,
                    automatic=False,
                )
                self._session.commit()
                recalculated = True
                result_final = result.result_final
                homologated = result.homologated
        except ValidationAuthError as exc:
            self._session.rollback()
            error = exc.message
            logger.info(
                "fantasy_turn_exclusion_recalc_rejected",
                extra={"round_id": str(round_id), "result": exc.code},
            )
        except Exception:
            self._session.rollback()
            error = "Ricalcolo della giornata non riuscito."
            logger.exception(
                "fantasy_turn_exclusion_recalc_failed",
                extra={"round_id": str(round_id)},
            )
        return FantasyTurnExclusionResponse(
            turn=self.get_turn(league_access, round_id, reconcile_cutoff=False),
            excludedCount=excluded_count,
            recalculated=recalculated,
            resultFinal=result_final,
            homologated=homologated,
            recalculationSkipped=not has_calendar,
            message=_exclusion_message(
                excluded_count=excluded_count,
                single=single,
                recalculated=recalculated,
                result_final=result_final,
                homologated=homologated,
                error=error,
                subject=subject,
            ),
        )

    def recalculate_cutoff(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
    ) -> FantasyTurnDetailResponse:
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        now = datetime.now(UTC)
        if fantasy_round.status == FantasyTurnStatus.SKIPPED:
            raise ValidationAuthError(
                "Un turno saltato non ha cutoff.",
                code="turn_skipped",
            )
        changed = self._reconcile_cutoff(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=True,
            force_audit=True,
        )
        get_metrics().incr(
            "fantasy_turn_cutoff_recalculated_total",
            labels={"result": "updated" if changed else "noop"},
        )
        return self._to_detail(fantasy_round, now=now)

    def calculate_round(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
    ) -> RoundCalculationResponse:
        """Comando manuale "Calcola giornata corrente" per singola lega.

        Chiama lo stesso `calculate_league_round` usato dal job automatico
        (EP-turni-calcolo, requisito 9): nessuna logica divergente.
        """
        result = calculate_league_round(
            self._session,
            round_id=round_id,
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            automatic=False,
        )
        self._session.commit()
        get_metrics().incr(
            "fantasy_round_calculated_total",
            labels={"result": "homologated" if result.homologated else "provisional"},
        )
        fallback = result.fallback
        return RoundCalculationResponse(
            roundId=str(result.round_id),
            roundNumber=result.round_number,
            fixturesScored=result.fixtures_scored,
            fallbackResolvedFromDraft=fallback.resolved_from_draft if fallback else 0,
            fallbackResolvedFromPreviousRound=(
                fallback.resolved_from_previous_round if fallback else 0
            ),
            fallbackResolvedAsZero=fallback.resolved_as_zero if fallback else 0,
            resultFinal=result.result_final,
            homologated=result.homologated,
        )

    def _materialize_window(
        self,
        league: League,
        *,
        kind: FantasyTurnKind,
        anchor: date,
        actor_id: UUID | None,
        persist_skipped: bool,
        auto_open: bool,
        raise_on_duplicate: bool,
    ) -> EnsureWindowResult:
        window = window_for_kind(kind, anchor)
        rules = self._load_rules(league.id)
        min_required = rules.min_fixtures_per_round if rules is not None else 25
        existing = self._session.scalars(
            select(FantasyRound)
            .where(
                FantasyRound.league_id == league.id,
                FantasyRound.window_start_at == window.start_at,
                FantasyRound.window_end_at == window.end_at,
                FantasyRound.kind == kind,
            )
            .with_for_update()
        ).first()

        candidates = self._load_candidate_fixtures(league)
        already_linked = self._existing_fixture_ids(existing.id) if existing is not None else set()
        assigned = self._active_assigned_fixture_ids(league.id) - already_linked
        if existing is not None:
            # Una partita esclusa dall'admin resta agganciata al turno con
            # `excluded_at`: non è rieleggibile per lo stesso turno (vincolo
            # unico `(round_id, fixture_id)`).
            assigned |= self._excluded_fixture_ids(existing.id)
        selected = select_eligible_from_candidates(
            candidates,
            window,
            already_assigned_ids=assigned,
        )
        threshold = evaluate_threshold(len(selected), min_required)
        now = datetime.now(UTC)

        # Regola di validità del turno (EP-turni-copertura): il numero di
        # partite è solo un pre-filtro; ciò che rende un turno giocabile è
        # che ogni fantallenatore possa schierare la formazione. Una finestra
        # che non la supera non diventa un turno del tutto — niente turni
        # numerati "Non disputato" che sfalsano la numerazione.
        if not self._window_meets_coverage(league, window):
            if existing is None:
                return EnsureWindowResult(outcome="empty", round_id=None)
            if existing.status == FantasyTurnStatus.SKIPPED:
                return EnsureWindowResult(outcome="waiting", round_id=existing.id)

        if existing is None and not selected:
            # Finestra genuinamente vuota per le competizioni scelte (es. pausa
            # internazionale): non materializzare un turno-fantasma senza
            # nessuna partita reale — non c'è nulla da mostrare all'utente.
            return EnsureWindowResult(outcome="empty", round_id=None)

        if existing is not None:
            if existing.status != FantasyTurnStatus.SKIPPED:
                if raise_on_duplicate:
                    get_metrics().incr(
                        "fantasy_turn_generated_total",
                        labels={"result": "duplicate_window"},
                    )
                    raise ValidationAuthError(
                        "Esiste già un turno per questa finestra.",
                        code="turn_window_exists",
                    )
                return EnsureWindowResult(outcome="duplicate", round_id=existing.id)
            if is_admin_skipped(self._session, existing.id):
                # Saltato dall'admin («Partite spostate»): non torna in programma nemmeno se le
                # partite bastano. Le partite reali già note si agganciano comunque.
                self._link_new_fixtures(existing.id, league.id, selected, already_linked)
                return EnsureWindowResult(outcome="waiting", round_id=existing.id)
            if not threshold.ok:
                # Sotto soglia per il fantasy, ma le partite reali già note
                # devono comunque comparire nel calendario (§ "il calendario
                # con i risultati" anche per un turno "Non disputato").
                linked = self._link_new_fixtures(existing.id, league.id, selected, already_linked)
                if linked or existing.skip_reason != threshold.skip_reason:
                    existing.skip_reason = threshold.skip_reason
                    self._session.flush()
                return EnsureWindowResult(outcome="waiting", round_id=existing.id)
            cutoff = compute_cutoff([row.kickoff_at for row in selected])
            existing.status = FantasyTurnStatus.SCHEDULED
            existing.skip_reason = None
            existing.cutoff_at = cutoff
            existing.generated_at = now
            self._link_new_fixtures(existing.id, league.id, selected, already_linked)
            self._renumber_league_rounds(league.id)
            self._add_audit(
                league_id=league.id,
                actor_id=actor_id,
                action=LeagueAuditAction.FANTASY_TURN_GENERATED,
                details={
                    "roundId": str(existing.id),
                    "number": existing.number,
                    "status": FantasyTurnStatus.SCHEDULED.value,
                    "fixtureCount": len(selected),
                    "cutoffAt": cutoff.isoformat() if cutoff else None,
                    "upgradedFromSkipped": True,
                },
            )
            did_open = False
            if auto_open:
                did_open = self._try_auto_open(existing, now=now, actor_id=actor_id)
            self._session.flush()
            get_metrics().incr("fantasy_turn_generated_total", labels={"result": "upgraded"})
            return EnsureWindowResult(
                outcome="upgraded",
                round_id=existing.id,
                opened=did_open,
            )

        if not threshold.ok:
            if not persist_skipped:
                return EnsureWindowResult(outcome="waiting", round_id=None)
            placeholder_number = self._next_round_number(league.id)
            fantasy_round = FantasyRound(
                league_id=league.id,
                number=placeholder_number,
                kind=kind,
                window_start_at=window.start_at,
                window_end_at=window.end_at,
                cutoff_at=None,
                status=FantasyTurnStatus.SKIPPED,
                skip_reason=threshold.skip_reason,
                generated_at=now,
            )
            self._session.add(fantasy_round)
            self._session.flush()
            self._link_new_fixtures(fantasy_round.id, league.id, selected, set())
            self._renumber_league_rounds(league.id)
            self._add_audit(
                league_id=league.id,
                actor_id=actor_id,
                action=LeagueAuditAction.FANTASY_TURN_GENERATED,
                details={
                    "roundId": str(fantasy_round.id),
                    "number": fantasy_round.number,
                    "status": FantasyTurnStatus.SKIPPED.value,
                    "eligibleCount": threshold.eligible_count,
                    "minRequired": threshold.min_required,
                },
            )
            get_metrics().incr("fantasy_turn_generated_total", labels={"result": "skipped"})
            logger.info(
                "fantasy_turn_skipped",
                extra={
                    "league_id": str(league.id),
                    "round_number": fantasy_round.number,
                    "eligible_count": threshold.eligible_count,
                    "min_required": threshold.min_required,
                },
            )
            self._session.flush()
            return EnsureWindowResult(outcome="created", round_id=fantasy_round.id)

        cutoff = compute_cutoff([row.kickoff_at for row in selected])
        placeholder_number = self._next_round_number(league.id)
        fantasy_round = FantasyRound(
            league_id=league.id,
            number=placeholder_number,
            kind=kind,
            window_start_at=window.start_at,
            window_end_at=window.end_at,
            cutoff_at=cutoff,
            status=FantasyTurnStatus.SCHEDULED,
            skip_reason=None,
            generated_at=now,
        )
        self._session.add(fantasy_round)
        self._session.flush()
        self._link_new_fixtures(fantasy_round.id, league.id, selected, set())
        self._renumber_league_rounds(league.id)
        self._add_audit(
            league_id=league.id,
            actor_id=actor_id,
            action=LeagueAuditAction.FANTASY_TURN_GENERATED,
            details={
                "roundId": str(fantasy_round.id),
                "number": fantasy_round.number,
                "status": FantasyTurnStatus.SCHEDULED.value,
                "fixtureCount": len(selected),
                "cutoffAt": cutoff.isoformat() if cutoff else None,
            },
        )
        did_open = False
        if auto_open:
            did_open = self._try_auto_open(fantasy_round, now=now, actor_id=actor_id)
        self._session.flush()
        get_metrics().incr("fantasy_turn_generated_total", labels={"result": "success"})
        logger.info(
            "fantasy_turn_generated",
            extra={
                "league_id": str(league.id),
                "round_id": str(fantasy_round.id),
                "round_number": fantasy_round.number,
                "fixture_count": len(selected),
            },
        )
        return EnsureWindowResult(
            outcome="created",
            round_id=fantasy_round.id,
            opened=did_open,
        )

    def _reevaluate_future_rounds_threshold(
        self,
        league: League,
        *,
        now: datetime,
        actor_id: UUID | None,
        auto_open: bool,
    ) -> ThresholdReevaluationResult:
        """Rivaluta i turni futuri quando cambia ``min_fixtures_per_round``.

        Regola "Soglia" (docs/api/fantasy_turns.md): se le partite sono meno
        del minimo il turno è ``skipped`` con motivo visibile. Senza questo
        passaggio la soglia valeva solo alla nascita del turno: alzarla
        lasciava giocabili turni ormai sotto soglia, e riabbassarla non
        recuperava quelli saltati fuori dall'orizzonte breve.

        Perimetro volutamente stretto:
        - sotto soglia → ``skipped`` solo se il turno è ``scheduled``, la sua
          finestra non è ancora iniziata, non ha formazioni né omologazione e
          non è una giornata di un calendario fantallenatori **confermato**.
          Turni aperti, in corso, conclusi o già a calendario non si toccano;
        - di nuovo in soglia → un turno ``skipped`` futuro che ha già
          abbastanza partite agganciate torna ``scheduled`` con lo stesso
          percorso di ``_materialize_window`` (cutoff, audit, auto-apertura).

        Il turno non viene cancellato né rinumerato: resta visibile come
        "Non disputato" e la numerazione non si sposta.
        """
        rules = self._load_rules(league.id)
        min_required = rules.min_fixtures_per_round if rules is not None else 25
        rounds = list(
            self._session.scalars(
                select(FantasyRound)
                .where(
                    FantasyRound.league_id == league.id,
                    FantasyRound.status.in_(
                        (FantasyTurnStatus.SCHEDULED, FantasyTurnStatus.SKIPPED)
                    ),
                    FantasyRound.window_start_at > now,
                    FantasyRound.homologation_status == FantasyRoundHomologationStatus.PROVISIONAL,
                    ~exists().where(LineupSubmission.round_id == FantasyRound.id),
                    ~exists().where(EffectiveLineup.round_id == FantasyRound.id),
                )
                .order_by(FantasyRound.window_start_at.asc())
                .with_for_update()
            ).all()
        )
        if not rounds:
            return ThresholdReevaluationResult()
        active_counts: dict[UUID, int] = {
            round_id: int(count)
            for round_id, count in self._session.execute(
                select(FantasyRoundFixture.round_id, func.count(FantasyRoundFixture.id))
                .where(
                    FantasyRoundFixture.round_id.in_([row.id for row in rounds]),
                    # Le partite spostate fuori turno contano ancora: la validità del turno non
                    # si ricontrolla («Partite spostate», 2/12/2026).
                    or_(
                        FantasyRoundFixture.excluded_at.is_(None),
                        FantasyRoundFixture.moved_out_at.is_not(None),
                    ),
                )
                .group_by(FantasyRoundFixture.round_id)
            ).all()
        }
        confirmed_windows = self._confirmed_calendar_windows(league.id)

        skipped = upgraded = opened = 0
        for fantasy_round in rounds:
            count = active_counts.get(fantasy_round.id, 0)
            threshold = evaluate_threshold(count, min_required)
            if fantasy_round.status == FantasyTurnStatus.SCHEDULED:
                if threshold.ok:
                    continue
                if (
                    fantasy_round.window_start_at,
                    fantasy_round.window_end_at,
                ) in confirmed_windows:
                    continue
                fantasy_round.status = FantasyTurnStatus.SKIPPED
                fantasy_round.skip_reason = threshold.skip_reason
                fantasy_round.cutoff_at = None
                self._add_audit(
                    league_id=league.id,
                    actor_id=actor_id,
                    action=LeagueAuditAction.FANTASY_TURN_GENERATED,
                    details={
                        "roundId": str(fantasy_round.id),
                        "number": fantasy_round.number,
                        "status": FantasyTurnStatus.SKIPPED.value,
                        "eligibleCount": threshold.eligible_count,
                        "minRequired": threshold.min_required,
                        "downgradedFromScheduled": True,
                    },
                )
                get_metrics().incr("fantasy_turn_generated_total", labels={"result": "skipped"})
                logger.info(
                    "fantasy_turn_skipped",
                    extra={
                        "league_id": str(league.id),
                        "round_number": fantasy_round.number,
                        "eligible_count": threshold.eligible_count,
                        "min_required": threshold.min_required,
                    },
                )
                skipped += 1
                continue
            if not threshold.ok or is_admin_skipped(self._session, fantasy_round.id):
                continue
            result = self._materialize_window(
                league,
                kind=fantasy_round.kind,
                anchor=fantasy_round.window_start_at.astimezone(DEFAULT_LEAGUE_TZ).date(),
                actor_id=actor_id,
                persist_skipped=False,
                auto_open=auto_open,
                raise_on_duplicate=False,
            )
            if result.outcome == "upgraded":
                upgraded += 1
            if result.opened:
                opened += 1
        if skipped:
            self._session.flush()
        return ThresholdReevaluationResult(skipped=skipped, upgraded=upgraded, opened=opened)

    def _confirmed_calendar_windows(self, league_id: UUID) -> set[tuple[datetime, datetime]]:
        """Finestre già usate come giornate da un calendario H2H confermato."""
        rows = self._session.execute(
            select(
                LeagueCalendarRoundWindow.window_start_at,
                LeagueCalendarRoundWindow.window_end_at,
            )
            .join(LeagueCalendar, LeagueCalendar.id == LeagueCalendarRoundWindow.calendar_id)
            .where(
                LeagueCalendar.league_id == league_id,
                LeagueCalendar.status == LeagueCalendarStatus.CONFIRMED,
            )
        ).all()
        return {(start, end) for start, end in rows}

    def _try_auto_open(
        self,
        fantasy_round: FantasyRound,
        *,
        now: datetime,
        actor_id: UUID | None,
        trigger: str = "schedule",
    ) -> bool:
        if fantasy_round.status != FantasyTurnStatus.SCHEDULED:
            return False
        if fantasy_round.cutoff_at is not None and ensure_utc(now) >= ensure_utc(
            fantasy_round.cutoff_at
        ):
            return False
        # Un blocco fuori dalle date del turno viene da una partita spostata dal fornitore fuori
        # finestra («Partite spostate», 2/12/2026): non è il blocco vero e non apre il turno.
        if not cutoff_inside_window(
            fantasy_round.cutoff_at, fantasy_round.window_start_at, fantasy_round.window_end_at
        ):
            return False
        # Un turno con partite spostate si apre solo quando tocca a lui: nessun turno con numero
        # più alto si apre prima di uno precedente ancora da giocare (i turni già aperti restano).
        if self._has_moved_fixtures_case(fantasy_round.id) and self._has_earlier_round_to_play(
            fantasy_round, now=now
        ):
            return False
        # Un turno alla volta (decisione di Rosario, 6/12/2026, 1.6): se in lega c'è già un turno
        # aperto e non ancora omologato, il successivo non si apre, anche se le partite del primo
        # sono finite: si apre quando il precedente è omologato (`try_open_next_round`) o quando
        # il giro orario lo trova libero. Come per le partite spostate, i turni già aperti restano.
        # La sessione può non fare autoflush: si scrivono prima gli stati appena cambiati (un turno
        # aperto poco fa nello stesso giro conta come aperto).
        self._session.flush()
        if self._other_unhomologated_open_round_numbers(fantasy_round):
            return False
        if trigger == "schedule" and fantasy_round.cutoff_at is not None:
            # Il batch e "sincronizza" aprono solo i turni vicini: quelli lontani restano
            # modificabili (esclusione di partite rinviate) e si apriranno a loro tempo.
            from config.settings.loader import get_api_settings

            horizon = timedelta(days=get_api_settings().fantasy_turns_horizon_days)
            if ensure_utc(fantasy_round.cutoff_at) - ensure_utc(now) > horizon:
                return False
        fantasy_round.status = FantasyTurnStatus.OPEN
        fantasy_round.opens_at = now
        self._add_audit(
            league_id=fantasy_round.league_id,
            actor_id=actor_id,
            action=LeagueAuditAction.FANTASY_TURN_OPENED,
            details={
                "roundId": str(fantasy_round.id),
                "number": fantasy_round.number,
                "auto": True,
                "trigger": trigger,
            },
        )
        notify_turn_opened(
            self._session,
            league_id=fantasy_round.league_id,
            round_id=fantasy_round.id,
            number=fantasy_round.number,
            cutoff_at=fantasy_round.cutoff_at,
            now=now,
        )
        get_metrics().incr("fantasy_turn_opened_total", labels={"result": "auto"})
        return True

    def _other_unhomologated_open_round_numbers(self, fantasy_round: FantasyRound) -> list[int]:
        """Numeri degli altri turni della lega aperti (o chiusi dal blocco) e non omologati.

        «Aperto» è lo stato memorizzato ``open``/``locked``: anche dopo il blocco, o a partite
        finite, il turno resta in corso finché non è omologato. Non contano i turni saltati
        (``skipped``: non si giocano), quelli in programma, quelli omologati (anche un turno
        omologato mai aperto) e i turni di altre leghe. Un turno omologato che viene riaperto
        da una correzione torna non omologato: finché non si omologa di nuovo blocca i turni
        ancora chiusi, ma non chiude quelli già aperti.
        """
        return list(
            self._session.scalars(
                select(FantasyRound.number)
                .where(
                    FantasyRound.league_id == fantasy_round.league_id,
                    FantasyRound.id != fantasy_round.id,
                    FantasyRound.status.in_((FantasyTurnStatus.OPEN, FantasyTurnStatus.LOCKED)),
                    FantasyRound.homologation_status == FantasyRoundHomologationStatus.PROVISIONAL,
                )
                .order_by(FantasyRound.number.asc())
            ).all()
        )

    def _has_moved_fixtures_case(self, round_id: UUID) -> bool:
        return self._session.get(MovedFixtureCase, round_id) is not None

    def _has_earlier_round_to_play(self, fantasy_round: FantasyRound, *, now: datetime) -> bool:
        """C'è un turno precedente della lega ancora da giocare (in programma o aperto)?"""
        return bool(
            self._session.scalar(
                select(
                    exists().where(
                        FantasyRound.league_id == fantasy_round.league_id,
                        FantasyRound.number < fantasy_round.number,
                        FantasyRound.status.in_(
                            (FantasyTurnStatus.SCHEDULED, FantasyTurnStatus.OPEN)
                        ),
                        FantasyRound.homologation_status
                        == FantasyRoundHomologationStatus.PROVISIONAL,
                        or_(FantasyRound.cutoff_at.is_(None), FantasyRound.cutoff_at > now),
                    )
                )
            )
        )

    def _auto_open_due_rounds(
        self,
        league_id: UUID,
        *,
        now: datetime,
        actor_id: UUID | None,
    ) -> int:
        """Apre i turni già esistenti ``scheduled`` il cui blocco cade entro l'orizzonte.

        Regola del 16/11: un turno si apre da solo quando mancano al massimo
        ``fantasy_turns_horizon_days`` giorni (14) al calcio d'inizio, e «sincronizza»
        (come il batch ``fantasy_turns.ensure_upcoming``) crea e aggiorna. Senza questo
        passaggio si aprivano solo i turni appena creati: quelli nati prima, per esempio
        dal task iniziale della lega (``auto_open=False``) o quando erano ancora lontani,
        restavano chiusi fino all'omologazione del turno precedente (QA 19-20/11).
        Va chiamato dopo ``_reconcile_existing_rounds``, con i blocchi già aggiornati.
        """
        from config.settings.loader import get_api_settings

        horizon = timedelta(days=get_api_settings().fantasy_turns_horizon_days)
        rounds = self._session.scalars(
            select(FantasyRound)
            .where(
                FantasyRound.league_id == league_id,
                FantasyRound.status == FantasyTurnStatus.SCHEDULED,
                FantasyRound.cutoff_at.is_not(None),
                FantasyRound.cutoff_at > now,
                FantasyRound.cutoff_at <= now + horizon,
            )
            .order_by(FantasyRound.number.asc())
            .with_for_update()
        ).all()
        opened = 0
        for fantasy_round in rounds:
            if self._try_auto_open(fantasy_round, now=now, actor_id=actor_id):
                opened += 1
        if opened:
            self._session.flush()
        return opened

    def try_open_next_round(
        self,
        *,
        league_id: UUID,
        current_number: int,
        actor_id: UUID | None = None,
    ) -> bool:
        """Apre il turno successivo se è pronto (EP-turni-automazione).

        Chiamato dopo l'omologazione di un turno: la numerazione è garantita
        contigua per lega (nessun turno-fantasma numerato), quindi "il turno
        successivo" è sempre e solo ``number == current_number + 1``. Stessa
        guardia di `_try_auto_open` — apre solo se `SCHEDULED` e il cutoff non
        è già passato; un turno già aperto, saltato o inesistente è un no-op
        silenzioso (non è un errore: capita per l'ultimo turno di stagione, o
        se il successivo non è ancora stato materializzato).

        Come il giro automatico, apre solo nelle leghe attive. Dal 24/11 si omologa anche il
        turno iniziato prima della creazione della lega, e la lega può non essere ancora attiva
        (per esempio senza calendario): senza questa guardia il turno dopo si apriva con
        l'avviso «Schiera la formazione» in una lega che non può ancora giocare.
        """
        league = self._session.get(League, league_id)
        if league is None or league.state != LeagueState.ACTIVE:
            return False
        # Il «successivo» è il primo turno con numero maggiore che non sia saltato: un turno
        # «Soglia non raggiunta» non si gioca e non deve tenere chiuso quello dopo.
        later_rounds = self._session.scalars(
            select(FantasyRound)
            .where(
                FantasyRound.league_id == league_id,
                FantasyRound.number > current_number,
                FantasyRound.status != FantasyTurnStatus.SKIPPED,
            )
            .order_by(FantasyRound.number.asc())
            .limit(1)
            .with_for_update()
        ).all()
        if not later_rounds:
            return False
        return self._try_auto_open(
            later_rounds[0],
            now=datetime.now(UTC),
            actor_id=actor_id,
            trigger="homologation",
        )

    def _open_round(
        self,
        fantasy_round: FantasyRound,
        *,
        now: datetime,
        actor_id: UUID | None,
    ) -> None:
        if fantasy_round.status == FantasyTurnStatus.SKIPPED:
            raise ValidationAuthError(
                "Un turno saltato non può essere aperto.",
                code="turn_skipped",
            )
        if fantasy_round.status == FantasyTurnStatus.OPEN:
            get_metrics().incr("fantasy_turn_opened_total", labels={"result": "noop"})
            return
        if fantasy_round.status == FantasyTurnStatus.LOCKED:
            raise ValidationAuthError(
                "Il turno è già chiuso.",
                code="turn_locked",
            )
        if fantasy_round.status != FantasyTurnStatus.SCHEDULED:
            raise ValidationAuthError(
                "Solo un turno programmato può essere aperto.",
                code="invalid_turn_status",
            )
        self._reconcile_cutoff(fantasy_round, now=now, actor_id=actor_id, commit=False)
        # Apertura manuale (solo operatore di piattaforma): può forzare anche con un altro turno
        # aperto e non omologato (per esempio un turno bloccato che non si omologa mai); l'audit
        # annota quali turni erano ancora aperti.
        still_open_numbers = self._other_unhomologated_open_round_numbers(fantasy_round)
        effective = derive_effective_status(
            FantasyTurnStatus.OPEN,
            now=now,
            cutoff_at=fantasy_round.cutoff_at,
        )
        if effective == FantasyTurnStatus.LOCKED:
            raise ValidationAuthError(
                "Il cutoff è già trascorso: impossibile aprire il turno.",
                code="turn_modification_closed",
            )
        fantasy_round.status = FantasyTurnStatus.OPEN
        fantasy_round.opens_at = now
        self._add_audit(
            league_id=fantasy_round.league_id,
            actor_id=actor_id,
            action=LeagueAuditAction.FANTASY_TURN_OPENED,
            details={
                "roundId": str(fantasy_round.id),
                "number": fantasy_round.number,
                **({"forcedWithOpenRounds": still_open_numbers} if still_open_numbers else {}),
            },
        )
        notify_turn_opened(
            self._session,
            league_id=fantasy_round.league_id,
            round_id=fantasy_round.id,
            number=fantasy_round.number,
            cutoff_at=fantasy_round.cutoff_at,
            now=now,
        )

    def _reconcile_cutoff(
        self,
        fantasy_round: FantasyRound,
        *,
        now: datetime,
        actor_id: UUID | None,
        commit: bool,
        force_audit: bool = False,
    ) -> bool:
        all_links = self._load_round_fixtures(fantasy_round.id)
        # «Partite spostate» (2/12/2026): una partita il cui calcio d'inizio cade fuori dalle date
        # del turno esce dal turno prima di calcolare il blocco, così non lo sposta, non lo apre
        # e non avvisa. Idempotente; valuta anche la scadenza della scelta dell'admin.
        held = MovedFixturesService(self._session).hold(
            fantasy_round, all_links, now=now, actor_id=actor_id
        )
        active_links = [
            link
            for link in all_links
            # Una partita spostata fuori turno non conta mai per il blocco, nemmeno quando
            # «Schiera subito» la rimette nel turno: si blocca da sola al suo calcio d'inizio.
            if link.excluded_at is None and link.fixture is not None and link.moved_out_at is None
        ]
        fixture_changes: list[dict[str, object]] = []
        live_kickoffs: list[datetime] = []
        for link in active_links:
            fixture = link.fixture
            assert fixture is not None
            previous_observed = link.observed_kickoff_at
            previous_latched = link.lock_latched_at
            state = reconcile_fixture_kickoff_lock(
                now=now,
                current_kickoff_at=fixture.kickoff_at,
                status_short=fixture.status_short,
                observed_kickoff_at=link.observed_kickoff_at,
                lock_latched_at=link.lock_latched_at,
            )
            link.observed_kickoff_at = state.observed_kickoff_at
            link.lock_latched_at = state.lock_latched_at
            if kickoff_counts_for_cutoff(
                kickoff_at=fixture.kickoff_at,
                status_short=fixture.status_short,
                now=now,
            ):
                assert fixture.kickoff_at is not None
                live_kickoffs.append(fixture.kickoff_at)
            if (
                previous_observed != state.observed_kickoff_at
                or previous_latched != state.lock_latched_at
                or state.just_latched
            ):
                fixture_changes.append(
                    {
                        "fixtureId": str(link.fixture_id),
                        "statusShort": fixture.status_short,
                        "previousObservedKickoffAt": (
                            previous_observed.isoformat() if previous_observed else None
                        ),
                        "observedKickoffAt": (
                            state.observed_kickoff_at.isoformat()
                            if state.observed_kickoff_at
                            else None
                        ),
                        "lockLatchedAt": (
                            state.lock_latched_at.isoformat() if state.lock_latched_at else None
                        ),
                        "justLatched": state.just_latched,
                    }
                )

        candidate = compute_cutoff(live_kickoffs)
        previous = fantasy_round.cutoff_at
        new_cutoff = apply_cutoff_recalculation(
            previous_cutoff=previous,
            candidate_cutoff=candidate,
            now=now,
        )
        previous_utc = ensure_utc(previous) if previous is not None else None
        changed = previous_utc != new_cutoff or bool(fixture_changes)
        latched = (
            previous_utc is not None
            and new_cutoff == previous_utc
            and (candidate is None or ensure_utc(candidate) != previous_utc)
            and ensure_utc(now) >= previous_utc
        )
        if not changed and not force_audit:
            if held.changed:
                if commit:
                    self._session.commit()
                else:
                    self._session.flush()
            return held.changed
        fantasy_round.cutoff_at = new_cutoff
        if held.newly_moved:
            self._reopen_as_scheduled_if_held(
                fantasy_round,
                previous_cutoff=previous_utc,
                new_cutoff=new_cutoff,
                now=now,
                actor_id=actor_id,
            )
        if fantasy_round.status == FantasyTurnStatus.OPEN and new_cutoff is not None:
            if (
                derive_effective_status(
                    FantasyTurnStatus.OPEN,
                    now=now,
                    cutoff_at=new_cutoff,
                )
                == FantasyTurnStatus.LOCKED
            ):
                fantasy_round.status = FantasyTurnStatus.LOCKED
                if fantasy_round.closes_at is None:
                    fantasy_round.closes_at = now
        if changed or force_audit:
            self._add_audit(
                league_id=fantasy_round.league_id,
                actor_id=actor_id,
                action=LeagueAuditAction.FANTASY_TURN_CUTOFF_RECALCULATED,
                details={
                    "roundId": str(fantasy_round.id),
                    "previousCutoffAt": previous.isoformat() if previous else None,
                    "cutoffAt": new_cutoff.isoformat() if new_cutoff else None,
                    "candidateCutoffAt": candidate.isoformat() if candidate else None,
                    "latched": latched,
                    "fixtureChanges": fixture_changes,
                },
            )
            logger.info(
                "fantasy_turn_cutoff_recalculated",
                extra={
                    "round_id": str(fantasy_round.id),
                    "latched": latched,
                    "changed": changed,
                    "fixture_change_count": len(fixture_changes),
                },
            )
        if commit:
            self._session.commit()
        else:
            self._session.flush()
        return changed or held.changed

    def _reopen_as_scheduled_if_held(
        self,
        fantasy_round: FantasyRound,
        *,
        previous_cutoff: datetime | None,
        new_cutoff: datetime | None,
        now: datetime,
        actor_id: UUID | None,
    ) -> bool:
        """Turno aperto per colpa di una partita spostata fuori finestra: torna «in programma».

        Vale solo se il vecchio blocco veniva da fuori finestra (la partita spostata), il nuovo
        blocco, sulle sole partite dentro la finestra, è oltre l'orizzonte di apertura (o non c'è)
        e nessuno ha ancora salvato una formazione. Se ci sono formazioni il turno resta aperto.
        Gli avvisi partiti per quel blocco sbagliato («Turno aperto», promemoria) si ritirano:
        senza, il dedup impedirebbe l'avviso giusto quando il turno si aprirà davvero.
        """
        if fantasy_round.status != FantasyTurnStatus.OPEN or previous_cutoff is None:
            return False
        if cutoff_inside_window(
            previous_cutoff, fantasy_round.window_start_at, fantasy_round.window_end_at
        ):
            return False
        horizon = timedelta(days=get_api_settings().fantasy_turns_horizon_days)
        if new_cutoff is not None and ensure_utc(new_cutoff) - ensure_utc(now) <= horizon:
            return False
        has_lineups = self._session.scalar(
            select(
                or_(
                    exists().where(LineupSubmission.round_id == fantasy_round.id),
                    exists().where(EffectiveLineup.round_id == fantasy_round.id),
                )
            )
        )
        if has_lineups:
            return False
        fantasy_round.status = FantasyTurnStatus.SCHEDULED
        fantasy_round.opens_at = None
        fantasy_round.closes_at = None
        withdrawn = self._withdraw_open_notifications(fantasy_round.id)
        self._add_audit(
            league_id=fantasy_round.league_id,
            actor_id=actor_id,
            action=LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED,
            details={
                "roundId": str(fantasy_round.id),
                "number": fantasy_round.number,
                "revertedToScheduled": True,
                "previousCutoffAt": previous_cutoff.isoformat(),
                "cutoffAt": new_cutoff.isoformat() if new_cutoff else None,
                "withdrawnNotifications": withdrawn,
            },
        )
        get_metrics().incr("fantasy_turn_opened_total", labels={"result": "reverted_moved"})
        return True

    def _withdraw_open_notifications(self, round_id: UUID) -> int:
        """Toglie gli avvisi di apertura e di promemoria partiti per un blocco sbagliato."""
        from notifications.models import Notification

        prefixes = (
            f"turn_opened:{round_id}:",
            f"lineup_reminder:{round_id}:",
            f"lineup_lock_reminder:{round_id}:",
        )
        result = self._session.execute(
            delete(Notification).where(
                or_(*(Notification.dedup_key.startswith(prefix) for prefix in prefixes))
            )
        )
        return int(result.rowcount or 0)

    def _reconcile_existing_rounds(
        self,
        league_id: UUID,
        *,
        now: datetime,
        actor_id: UUID | None,
    ) -> int:
        """Recompute cutoff/lock for persisted turns after provider kickoff changes."""
        rounds = self._session.scalars(
            select(FantasyRound)
            .where(
                FantasyRound.league_id == league_id,
                FantasyRound.status != FantasyTurnStatus.SKIPPED,
            )
            .order_by(FantasyRound.number.asc())
            .with_for_update()
        ).all()
        updated = 0
        for fantasy_round in rounds:
            if self._reconcile_cutoff(
                fantasy_round,
                now=now,
                actor_id=actor_id,
                commit=False,
            ):
                updated += 1
        return updated

    def _load_candidate_fixtures(self, league: League) -> list[EligibleFixtureRef]:
        return load_league_candidate_fixtures(self._session, league)

    def _league_rosters_cached(self, league: League) -> dict[UUID, list[RosteredPlayer]]:
        rosters = self._rosters_cache.get(league.id)
        if rosters is None:
            rosters = load_league_rosters(self._session, league)
            self._rosters_cache[league.id] = rosters
        return rosters

    def _window_meets_coverage(self, league: League, window: TimeWindow) -> bool:
        """La finestra permette a ogni fantallenatore di schierare la formazione?

        Le rose sono lette una sola volta per lega (il backfill stagionale
        valuta decine di finestre di fila) e riusate per tutte le finestre.

        Distinzione EP13-P04 fra **pianificazione** e **giocabilità**:
        - rose ancora vuote → la copertura non è valutabile; non blocca la
          materializzazione strutturale dalle fixture (numerazione stagionale);
        - rose presenti → ogni squadra deve raggiungere la soglia, altrimenti
          la finestra non è un turno disputabile.
        La generazione/conferma H2H resta protetta da ``league_rosters_complete``.
        """
        rosters = self._league_rosters_cached(league)
        if not rosters:
            return True
        rules = self._load_rules(league.id)
        threshold = coverage_threshold_for(
            rules.turn_coverage_threshold if rules is not None else None
        )
        playing_clubs = clubs_playing_between(
            self._session,
            league,
            window_start_at=window.start_at,
            window_end_at=window.end_at,
        )
        coverages = coverage_by_team(rosters, playing_clubs)
        return window_is_valid(list(coverages.values()), threshold)

    def _season_bounds(self, league: League) -> tuple[date, date]:
        candidates = self._load_candidate_fixtures(league)
        if candidates:
            kickoffs = [row.kickoff_at for row in candidates]
            return min(kickoffs).date(), max(kickoffs).date()
        return date(league.season_year, 7, 1), date(league.season_year + 1, 6, 30)

    def _season_calendar_needs_full_materialize(self, league: League) -> bool:
        """True se manca l'intera stagione o restano finestre con fixture senza turno.

        Usato da ``ensure_upcoming_for_league`` per recuperare leghe create
        senza task Celery, calendari parziali e fixture pubblicate dopo il
        primo bootstrap — senza aspettare un "Aggiorna calendario" manuale.
        """
        existing = {
            (start, end, kind)
            for start, end, kind, status in self._session.execute(
                select(
                    FantasyRound.window_start_at,
                    FantasyRound.window_end_at,
                    FantasyRound.kind,
                    FantasyRound.status,
                ).where(FantasyRound.league_id == league.id)
            ).all()
            if status != FantasyTurnStatus.SKIPPED
        }
        if not existing:
            return True

        season_start, season_end = self._season_bounds(league)
        candidates = self._load_candidate_fixtures(league)
        if not candidates:
            return False
        rules = self._load_rules(league.id)
        min_required = rules.min_fixtures_per_round if rules is not None else 25
        assigned = self._active_assigned_fixture_ids(league.id)
        for kind, anchor in full_season_turn_specs(season_start, season_end):
            window = window_for_kind(kind, anchor)
            key = (window.start_at, window.end_at, kind)
            if key in existing:
                continue
            selected = select_eligible_from_candidates(
                candidates,
                window,
                already_assigned_ids=assigned,
            )
            if not evaluate_threshold(len(selected), min_required).ok:
                continue
            if not self._window_meets_coverage(league, window):
                continue
            return True
        return False

    def _sync_league_fixtures_from_provider(
        self,
        league: League,
        *,
        client: ApiFootballClient | None = None,
    ) -> FixtureSyncResult:
        """Sync calendario (date/orari/stato/round) per le sole competizioni della lega.

        Non richiede eventi/lineup/player stats: quelli restano di competenza
        dei poll periodici PRE/LIVE/POST già esistenti (`sports_data.scheduler`).
        """
        competition_ids = self._session.scalars(
            select(LeagueCompetition.competition_id).where(LeagueCompetition.league_id == league.id)
        ).all()
        if not competition_ids:
            return FixtureSyncResult(counters=FixtureSyncCounters())
        provider_ids = self._session.scalars(
            select(Competition.provider_id).where(Competition.id.in_(competition_ids))
        ).all()
        if not provider_ids:
            return FixtureSyncResult(counters=FixtureSyncCounters())
        if client is None:
            try:
                client = build_client_from_settings(get_api_settings())
            except ProviderConfigError as exc:
                raise ValidationAuthError(
                    PROVIDER_UNAVAILABLE_USER_MESSAGE,
                    code="provider_key_missing",
                ) from exc
        return sync_mvp_fixtures_with_client(
            self._session,
            client,
            league_ids=list(provider_ids),
            include_details=False,
        )

    def backfill_match_details(
        self,
        league: League,
        *,
        client: ApiFootballClient | None = None,
        limit: int = 25,
    ) -> int:
        """Recupera formazioni ed eventi delle partite già concluse.

        Lo scheduler periodico li scarica solo per le partite che cadono in
        una finestra di polling: una partita sincronizzata *dopo* la fine (o
        conclusa mentre lo scheduler era fermo) resta senza formazioni né
        eventi per sempre, perché nessuno torna più a chiederli. È il motivo
        per cui una partita "Finita 90'" può mostrare "Formazione non
        disponibile". Qui si colma il buco per la stagione della lega.

        Incrementale di proposito: servono tre chiamate provider per partita
        e il rate limit di API-Football farebbe durare minuti un backfill
        completo. Ogni esecuzione recupera le più recenti ancora scoperte, e
        il job periodico chiude lo storico nei giri successivi.

        Ritorna il numero di partite per cui sono stati richiesti i dettagli.
        """
        season_ids = self._league_season_ids(league)
        if not season_ids:
            return 0
        missing = (
            self._session.execute(
                select(Fixture.provider_id)
                .where(
                    Fixture.sport_season_id.in_(season_ids),
                    Fixture.status_short.in_(FINISHED_FIXTURE_STATUSES),
                    ~exists().where(OfficialLineup.fixture_id == Fixture.id),
                )
                .order_by(Fixture.kickoff_at.desc())
                .limit(limit)
            )
            .scalars()
            .all()
        )
        if not missing:
            return 0
        if client is None:
            try:
                client = build_client_from_settings(get_api_settings())
            except ProviderConfigError as exc:
                raise ValidationAuthError(
                    PROVIDER_UNAVAILABLE_USER_MESSAGE,
                    code="provider_key_missing",
                ) from exc

        provider_ids = self._league_provider_ids(league)
        batches = [
            FixtureDetailBatch(
                fixture_provider_id=provider_id,
                events_envelope=client.get("/fixtures/events", {"fixture": provider_id}),
                lineups_envelope=client.get("/fixtures/lineups", {"fixture": provider_id}),
                players_envelope=client.get("/fixtures/players", {"fixture": provider_id}),
            )
            for provider_id in missing
        ]
        sync_fixtures(
            self._session,
            fixtures_envelopes=[],
            detail_batches=batches,
            league_ids=list(provider_ids),
        )
        logger.info(
            "fantasy_calendar_details_backfilled",
            extra={"league_id": str(league.id), "fixtures": len(batches)},
        )
        return len(batches)

    def _league_season_ids(self, league: League) -> list[UUID]:
        competition_ids = self._session.scalars(
            select(LeagueCompetition.competition_id).where(LeagueCompetition.league_id == league.id)
        ).all()
        if not competition_ids:
            return []
        return list(
            self._session.scalars(
                select(SportSeason.id).where(
                    SportSeason.competition_id.in_(competition_ids),
                    SportSeason.year == league.season_year,
                )
            ).all()
        )

    def _league_provider_ids(self, league: League) -> list[int]:
        return list(
            self._session.scalars(
                select(Competition.provider_id)
                .join(LeagueCompetition, LeagueCompetition.competition_id == Competition.id)
                .where(LeagueCompetition.league_id == league.id)
            ).all()
        )

    def _count_fixtures_needing_date(self, league: League) -> int:
        competition_ids = self._session.scalars(
            select(LeagueCompetition.competition_id).where(LeagueCompetition.league_id == league.id)
        ).all()
        if not competition_ids:
            return 0
        season_ids = self._session.scalars(
            select(SportSeason.id).where(
                SportSeason.competition_id.in_(competition_ids),
                SportSeason.year == league.season_year,
            )
        ).all()
        if not season_ids:
            return 0
        return int(
            self._session.scalar(
                select(func.count(Fixture.id)).where(
                    Fixture.sport_season_id.in_(season_ids),
                    Fixture.kickoff_at.is_(None),
                )
            )
            or 0
        )

    def _active_assigned_fixture_ids(self, league_id: UUID) -> set[UUID]:
        rows = self._session.scalars(
            select(FantasyRoundFixture.fixture_id)
            .join(FantasyRound, FantasyRound.id == FantasyRoundFixture.round_id)
            .where(
                FantasyRound.league_id == league_id,
                FantasyRoundFixture.excluded_at.is_(None),
            )
        ).all()
        return set(rows)

    def _existing_fixture_ids(self, round_id: UUID) -> set[UUID]:
        return set(
            self._session.scalars(
                select(FantasyRoundFixture.fixture_id).where(
                    FantasyRoundFixture.round_id == round_id,
                    FantasyRoundFixture.excluded_at.is_(None),
                )
            ).all()
        )

    def _excluded_fixture_ids(self, round_id: UUID) -> set[UUID]:
        return set(
            self._session.scalars(
                select(FantasyRoundFixture.fixture_id).where(
                    FantasyRoundFixture.round_id == round_id,
                    FantasyRoundFixture.excluded_at.is_not(None),
                )
            ).all()
        )

    def _link_new_fixtures(
        self,
        round_id: UUID,
        league_id: UUID,
        selected: list[EligibleFixtureRef],
        already_linked: set[UUID],
    ) -> int:
        """Collega al turno le fixture non ancora agganciate.

        Usato anche per i turni "Non disputato" (sotto soglia fantasy): le
        partite reali già note devono comunque comparire nel calendario con i
        loro risultati, a prescindere dallo stato fantasy del turno.
        """
        added = 0
        for row in selected:
            if row.fixture_id in already_linked:
                continue
            self._session.add(
                FantasyRoundFixture(
                    round_id=round_id,
                    league_id=league_id,
                    fixture_id=row.fixture_id,  # type: ignore[arg-type]
                    included_reason=FantasyRoundFixtureReason.WINDOW,
                    observed_kickoff_at=row.kickoff_at,
                )
            )
            added += 1
        if added:
            self._session.flush()
        return added

    def _league_owner_id(self, league_id: UUID) -> UUID | None:
        return self._session.scalar(
            select(LeagueMembership.user_id).where(
                LeagueMembership.league_id == league_id,
                LeagueMembership.role == LeagueMemberRole.OWNER,
            )
        )

    def _next_round_number(self, league_id: UUID) -> int:
        """Valore provvisorio e sicuro per l'inserimento di un nuovo turno.

        Non è il numero definitivo: `_renumber_league_rounds` lo corregge
        subito dopo in base all'ordine cronologico reale delle finestre.
        """
        current = self._session.scalar(
            select(func.max(FantasyRound.number)).where(FantasyRound.league_id == league_id)
        )
        return int(current or 0) + 1

    def _renumber_league_rounds(self, league_id: UUID) -> int:
        """Riallinea `FantasyRound.number` all'ordine cronologico delle finestre.

        `_materialize_window` può creare/aggiornare turni fuori ordine (una
        finestra successiva può raggiungere la soglia minima di partite prima
        di una precedente, o un admin può generare manualmente un ancoraggio
        fuori sequenza): senza questo passaggio il numero rifletterebbe
        l'ordine di inserimento invece di quello reale. Auto-correttivo — va
        chiamato dopo ogni creazione/aggiornamento di turno nella stessa
        transazione, così una lega con numerazione già sbagliata si riallinea
        alla prossima sincronizzazione, senza bisogno di una migrazione dati
        separata. Ritorna quanti turni hanno effettivamente cambiato numero.
        """
        rounds = self._session.scalars(
            select(FantasyRound)
            .where(FantasyRound.league_id == league_id)
            .order_by(
                FantasyRound.window_start_at.asc(),
                FantasyRound.window_end_at.asc(),
                FantasyRound.kind.asc(),
            )
            .with_for_update()
        ).all()
        original_numbers = [fantasy_round.number for fantasy_round in rounds]
        # Prima passata a valori temporanei molto alti (mai negativi: c'è un
        # vincolo CHECK number >= 1) per non violare il vincolo unico
        # (league_id, number) mentre si riordina.
        temp_offset = 1_000_000
        for index, fantasy_round in enumerate(rounds):
            fantasy_round.number = temp_offset + index
        self._session.flush()
        changed = 0
        for index, fantasy_round in enumerate(rounds):
            target = index + 1
            fantasy_round.number = target
            if original_numbers[index] != target:
                changed += 1
        self._session.flush()
        if changed:
            # Le giornate dei fantallenatori portano lo stesso numero del
            # Turno Europeo: se i turni si rinumerano, il calendario H2H va
            # riportato in asse nella stessa transazione, altrimenti resta
            # ancorato a numeri che non esistono più.
            # Import locale: `leagues.calendar_service` legge i modelli dei
            # turni, importarlo qui in cima creerebbe un ciclo.
            from leagues.calendar_service import LeagueCalendarService

            league = self._session.get(League, league_id)
            if league is not None:
                LeagueCalendarService(self._session).realign_round_numbers(league)
        return changed

    def _prune_invalid_rounds(self, league: League) -> int:
        """Rimuove i turni che con la regola attuale non sarebbero mai nati.

        Auto-riparazione dei dati generati prima della regola di copertura
        (turni "fantasma" senza partite, o finestre che non permettono a tutti
        di schierare la formazione). **Non tocca mai un turno con dati di
        gioco**: se ha formazioni inviate/effettive o è omologato viene
        lasciato intatto, anche se oggi non supererebbe la regola.

        Con rose ancora vuote la copertura non è valutabile (EP13-P04): si
        potano solo i fantasma senza fixture, così il bootstrap stagionale
        non viene cancellato prima dell'assegnazione rose.
        """
        candidates = list(
            self._session.scalars(
                select(FantasyRound)
                .where(
                    FantasyRound.league_id == league.id,
                    FantasyRound.homologation_status == FantasyRoundHomologationStatus.PROVISIONAL,
                    ~exists().where(LineupSubmission.round_id == FantasyRound.id),
                    ~exists().where(EffectiveLineup.round_id == FantasyRound.id),
                    # Un turno con partite spostate fuori finestra non si pota: la sua validità
                    # non si ricontrolla («Partite spostate», 2/12/2026).
                    ~exists().where(MovedFixtureCase.round_id == FantasyRound.id),
                )
                .with_for_update()
            ).all()
        )
        rosters_present = bool(self._league_rosters_cached(league))
        removable: list[UUID] = []
        for fantasy_round in candidates:
            has_fixtures = self._session.scalar(
                select(func.count(FantasyRoundFixture.id)).where(
                    FantasyRoundFixture.round_id == fantasy_round.id,
                    FantasyRoundFixture.excluded_at.is_(None),
                )
            )
            if not has_fixtures:
                removable.append(fantasy_round.id)
                continue
            if not rosters_present:
                continue
            window = TimeWindow(
                start_at=fantasy_round.window_start_at,
                end_at=fantasy_round.window_end_at,
                kind=fantasy_round.kind,
                timezone=str(DEFAULT_LEAGUE_TZ),
            )
            if not self._window_meets_coverage(league, window):
                removable.append(fantasy_round.id)
        if not removable:
            return 0
        self._session.execute(delete(FantasyRound).where(FantasyRound.id.in_(removable)))
        self._session.flush()
        return len(removable)

    def _lock_league(self, league_id: UUID) -> League:
        league = self._session.scalars(
            select(League).where(League.id == league_id).with_for_update()
        ).first()
        if league is None:
            raise ValidationAuthError("Lega non trovata.", code="league_not_found")
        return league

    def _load_rules(self, league_id: UUID) -> LeagueRules | None:
        return self._session.scalars(
            select(LeagueRules).where(LeagueRules.league_id == league_id)
        ).first()

    def _lock_margin_minutes(self, league_id: UUID) -> int:
        """Margine di blocco della lega (letto una volta per lega: l'elenco ha molti turni)."""
        cached = self._lock_margins.get(league_id)
        if cached is not None:
            return cached
        margin = self._session.scalar(
            select(LeagueRules.lineup_lock_margin_minutes).where(LeagueRules.league_id == league_id)
        )
        value = margin if margin is not None else DEFAULT_LINEUP_LOCK_MARGIN_MINUTES
        self._lock_margins[league_id] = value
        return value

    def _load_round(
        self,
        league_id: UUID,
        round_id: UUID,
        *,
        for_update: bool,
    ) -> FantasyRound:
        stmt = select(FantasyRound).where(
            FantasyRound.id == round_id,
            FantasyRound.league_id == league_id,
        )
        if for_update:
            stmt = stmt.with_for_update()
        fantasy_round = self._session.scalars(stmt).first()
        if fantasy_round is None:
            raise ValidationAuthError("Turno non trovato.", code="turn_not_found")
        return fantasy_round

    def _load_round_fixtures(self, round_id: UUID) -> list[FantasyRoundFixture]:
        return list(
            self._session.scalars(
                select(FantasyRoundFixture)
                .where(FantasyRoundFixture.round_id == round_id)
                .options(
                    selectinload(FantasyRoundFixture.fixture).selectinload(Fixture.home_club),
                    selectinload(FantasyRoundFixture.fixture).selectinload(Fixture.away_club),
                    selectinload(FantasyRoundFixture.fixture)
                    .selectinload(Fixture.sport_season)
                    .selectinload(SportSeason.competition),
                )
                .order_by(FantasyRoundFixture.created_at.asc())
            ).all()
        )

    def _fixture_preview_row(
        self,
        fixture_id: object,
        *,
        kickoff: datetime,
        status: str,
    ) -> FantasyTurnFixtureResponse:
        fixture = self._session.scalars(
            select(Fixture)
            .where(Fixture.id == fixture_id)  # type: ignore[arg-type]
            .options(
                selectinload(Fixture.home_club),
                selectinload(Fixture.away_club),
                selectinload(Fixture.sport_season).selectinload(SportSeason.competition),
            )
        ).first()
        if fixture is None:
            return FantasyTurnFixtureResponse(
                id=str(fixture_id),
                fixtureId=str(fixture_id),
                includedReason=FantasyRoundFixtureReason.WINDOW.value,
                excludedAt=None,
                kickoffAt=kickoff,
                observedKickoffAt=kickoff,
                lockLatchedAt=None,
                statusShort=status,
                homeClubName="?",
                awayClubName="?",
                competitionName=None,
                providerId=0,
            )
        competition = None
        if fixture.sport_season and fixture.sport_season.competition:
            competition = fixture.sport_season.competition.name
        return FantasyTurnFixtureResponse(
            id=str(fixture.id),
            fixtureId=str(fixture.id),
            includedReason=FantasyRoundFixtureReason.WINDOW.value,
            excludedAt=None,
            kickoffAt=fixture.kickoff_at,
            observedKickoffAt=fixture.kickoff_at,
            lockLatchedAt=None,
            statusShort=fixture.status_short,
            homeClubName=fixture.home_club.name if fixture.home_club else "?",
            awayClubName=fixture.away_club.name if fixture.away_club else "?",
            competitionName=competition,
            providerId=fixture.provider_id,
        )

    def _to_summary(
        self,
        fantasy_round: FantasyRound,
        *,
        now: datetime,
        league_start_number: int | None = None,
        league_start_known: bool = False,
    ) -> FantasyTurnSummaryResponse:
        if not league_start_known:
            league_start_number = self._league_start_number(fantasy_round.league_id)
        before_league, league_round_number = league_round_number_for(
            fantasy_round.number, league_start_number
        )
        active_count = self._session.scalar(
            select(func.count(FantasyRoundFixture.id)).where(
                FantasyRoundFixture.round_id == fantasy_round.id,
                FantasyRoundFixture.excluded_at.is_(None),
            )
        )
        fixture_states = self._session.execute(
            select(Fixture.status_short, Fixture.kickoff_at)
            .join(
                FantasyRoundFixture,
                FantasyRoundFixture.fixture_id == Fixture.id,
            )
            .where(
                FantasyRoundFixture.round_id == fantasy_round.id,
                FantasyRoundFixture.excluded_at.is_(None),
            )
        ).all()
        homologated = _is_homologated(fantasy_round)
        effective = derive_effective_status(
            fantasy_round.status,
            now=now,
            cutoff_at=fantasy_round.cutoff_at,
            homologated=homologated,
        )
        return FantasyTurnSummaryResponse(
            id=str(fantasy_round.id),
            leagueId=str(fantasy_round.league_id),
            number=fantasy_round.number,
            kind=fantasy_round.kind.value,
            windowStartAt=fantasy_round.window_start_at,
            windowEndAt=fantasy_round.window_end_at,
            opensAt=fantasy_round.opens_at,
            closesAt=fantasy_round.closes_at,
            cutoffAt=fantasy_round.cutoff_at,
            firstLockAt=(
                fantasy_round.cutoff_at
                - timedelta(minutes=self._lock_margin_minutes(fantasy_round.league_id))
                if fantasy_round.cutoff_at is not None
                else None
            ),
            status=fantasy_round.status.value,
            effectiveStatus=effective.value,
            skipReason=fantasy_round.skip_reason,
            fixtureCount=int(active_count or 0),
            generatedAt=fantasy_round.generated_at,
            modificationAllowed=is_modification_allowed(
                stored=fantasy_round.status,
                now=now,
                cutoff_at=fantasy_round.cutoff_at,
                homologated=homologated,
            ),
            matchStatus=aggregate_turn_status(list(fixture_states)),
            homologationStatus=fantasy_round.homologation_status.value,
            beforeLeagueCreation=before_league,
            leagueRoundNumber=league_round_number,
        )

    def _league_start_number(self, league_id: UUID) -> int | None:
        """Numero del primo turno europeo che la lega ha disputato (regola unica in
        ``notifications.league_context.league_start_number``)."""
        return league_start_number(self._session, league_id)

    def _to_detail(
        self, fantasy_round: FantasyRound, *, now: datetime
    ) -> FantasyTurnDetailResponse:
        summary = self._to_summary(fantasy_round, now=now)
        links = self._load_round_fixtures(fantasy_round.id)
        fixtures = [self._to_fixture_response(link) for link in links if link.excluded_at is None]
        excluded = [
            self._to_fixture_response(link) for link in links if link.excluded_at is not None
        ]
        return FantasyTurnDetailResponse(
            id=summary.id,
            leagueId=summary.league_id,
            number=summary.number,
            kind=summary.kind,
            windowStartAt=summary.window_start_at,
            windowEndAt=summary.window_end_at,
            opensAt=summary.opens_at,
            closesAt=summary.closes_at,
            cutoffAt=summary.cutoff_at,
            firstLockAt=summary.first_lock_at,
            status=summary.status,
            effectiveStatus=summary.effective_status,
            skipReason=summary.skip_reason,
            fixtureCount=summary.fixture_count,
            generatedAt=summary.generated_at,
            modificationAllowed=summary.modification_allowed,
            matchStatus=summary.match_status,
            homologationStatus=summary.homologation_status,
            beforeLeagueCreation=summary.before_league_creation,
            leagueRoundNumber=summary.league_round_number,
            fixtures=fixtures,
            excludedFixtures=excluded,
        )

    @staticmethod
    def _to_fixture_response(link: FantasyRoundFixture) -> FantasyTurnFixtureResponse:
        fixture = link.fixture
        home = fixture.home_club.name if fixture and fixture.home_club else "?"
        away = fixture.away_club.name if fixture and fixture.away_club else "?"
        home_logo = fixture.home_club.logo_url if fixture and fixture.home_club else None
        away_logo = fixture.away_club.logo_url if fixture and fixture.away_club else None
        competition = None
        if fixture and fixture.sport_season and fixture.sport_season.competition:
            competition = fixture.sport_season.competition.name
        # Freschezza del feed (EP13-P04): derivata dall'ultimo aggiornamento
        # normalizzato confrontato con lo stato della partita.
        feed_state = fixture_feed_state(
            FixtureFreshness(
                status_short=fixture.status_short if fixture else "NS",
                updated_at=fixture.updated_at if fixture else None,
            ),
            now=datetime.now(UTC),
        )
        return FantasyTurnFixtureResponse(
            id=str(link.id),
            fixtureId=str(link.fixture_id),
            includedReason=link.included_reason.value,
            excludedAt=link.excluded_at,
            kickoffAt=fixture.kickoff_at if fixture else None,
            observedKickoffAt=link.observed_kickoff_at,
            lockLatchedAt=link.lock_latched_at,
            statusShort=fixture.status_short if fixture else "NS",
            statusElapsed=fixture.status_elapsed if fixture else None,
            homeGoals=fixture.home_goals if fixture else None,
            awayGoals=fixture.away_goals if fixture else None,
            homeClubName=home,
            awayClubName=away,
            homeClubLogoUrl=home_logo,
            awayClubLogoUrl=away_logo,
            competitionName=competition,
            providerId=fixture.provider_id if fixture else 0,
            updatedAt=fixture.updated_at if fixture else None,
            feedState=feed_state.value,
            feedStateLabel=PROVIDER_FEED_LABELS[feed_state],
        )

    def _add_audit(
        self,
        *,
        league_id: UUID,
        actor_id: UUID | None,
        action: LeagueAuditAction,
        details: dict,
    ) -> None:
        resolved_actor_id = actor_id or self._league_owner_id(league_id)
        if resolved_actor_id is None:
            raise ValidationAuthError(
                "Impossibile registrare l'evento: la lega non ha un owner.",
                code="league_owner_missing",
            )
        self._session.add(
            LeagueAuditEvent(
                league_id=league_id,
                actor_id=resolved_actor_id,
                action=action,
                correlation_id=get_correlation_id(),
                details=details,
            )
        )
