"""League domain services (EP02-03 / EP03-01)."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from auth.exceptions import ValidationAuthError
from auth.models.user import User
from authorization.context import LeagueAccess
from authorization.service import AuthorizationService
from database.enums import (
    LeagueAuditAction,
    LeagueMemberRole,
    LeagueState,
    league_member_role_to_league_role,
)
from fantasy_lineups.rules import (
    DEFAULT_LINEUP_LOCK_MARGIN_MINUTES,
    STANDARD_AUTOMATIC_SUBSTITUTIONS,
)
from fantasy_lineups.validators import validate_lineup_lock_margin_minutes
from fantasy_ratings.eligibility import STANDARD_MINUTES_THRESHOLD
from fantasy_teams.composition_service import activation_roster_and_credit_blockers
from fantasy_teams.factory import ensure_team_for_membership
from fantasy_teams.ledger import find_account_for_team
from fantasy_turns.coverage import DEFAULT_COVERAGE_THRESHOLD
from fantasy_turns.rules import STANDARD_MIN_FIXTURES
from fantasy_turns.validators import (
    validate_min_fixtures_per_round,
    validate_turn_coverage_threshold,
)
from leagues.calendar_service import league_has_confirmed_calendar
from leagues.capacity import members_label, pending_invites_label
from leagues.market_open import read_market_open_map
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from leagues.rating_variant_service import (
    resolve_selectable_variant,
    variant_of_league,
    variant_to_response,
)
from leagues.schemas import (
    CompetitionAvailabilityResponse,
    CompetitionSummaryResponse,
    CreateLeagueRequest,
    LeagueAdminPanelResponse,
    LeagueDetailResponse,
    LeagueLifecycleBlocker,
    LeagueLifecycleResponse,
    LeagueRosterConfig,
    LeagueRulesOptions,
    LeagueRulesResponse,
    LeagueSummaryResponse,
    RatingVariantResponse,
    TransitionLeagueStateRequest,
    UpdateLeagueRulesRequest,
)
from leagues.second_leg import SecondLegStatus, second_leg_statuses_for_competitions
from leagues.validators import (
    LEAGUE_TRANSITIONS,
    MAX_PARTICIPANTS,
    MIN_PARTICIPANTS,
    STANDARD_DEFENDERS,
    STANDARD_FORWARDS,
    STANDARD_GOALKEEPERS,
    STANDARD_MIDFIELDERS,
    STANDARD_PARTICIPANT_COUNT,
    STANDARD_PRESET_NAME,
    STANDARD_ROSTER_SIZE,
    STANDARD_TOTAL_CREDITS,
    auction_activation_blockers,
    configuration_blockers,
    validate_competition_ids,
    validate_configurable_league_state,
    validate_league_deletable,
    validate_league_name,
    validate_league_transition,
    validate_max_active_trade_proposals,
    validate_max_automatic_substitutions,
    validate_minutes_threshold,
    validate_participant_count,
    validate_preset_name,
    validate_refund_percent,
    validate_season_year,
    validate_second_leg_not_started,
    validate_standard_roster,
    validate_total_credits,
)
from market.gate import market_status
from observability.context import get_correlation_id
from observability.logging import get_logger
from observability.metrics import get_metrics

logger = get_logger(__name__)

_ADMIN_PANEL_SETUP_MESSAGE = "Configura il regolamento della lega prima dell'avvio."
_ADMIN_PANEL_MESSAGES: dict[LeagueState, str] = {
    LeagueState.ACTIVE: "La stagione è in corso.",
    LeagueState.CONCLUDED: "La stagione è conclusa.",
    LeagueState.ARCHIVED: "La lega è archiviata.",
}
# Stati da lega avviata in poi: la configurazione conta come salvata (Rosario 22/11).
_CONFIGURED_BY_ACTIVATION_STATES = frozenset(
    (LeagueState.ACTIVE, LeagueState.CONCLUDED, LeagueState.ARCHIVED)
)


def admin_panel_message(state: LeagueState) -> str:
    """Messaggio del pannello amministrazione coerente con lo stato lega."""
    return _ADMIN_PANEL_MESSAGES.get(state, _ADMIN_PANEL_SETUP_MESSAGE)


class LeagueService:
    def __init__(self, session: Session, authz: AuthorizationService) -> None:
        self._session = session
        self._authz = authz

    def list_competitions(self) -> list[CompetitionSummaryResponse]:
        rows = self._session.scalars(
            select(Competition).order_by(Competition.name.asc()),
        ).all()
        return [self._to_competition_summary(row) for row in rows]

    def list_available_competitions(
        self,
        season_year: int,
    ) -> list[CompetitionAvailabilityResponse]:
        """Catalogo competizioni con lo stato "girone di ritorno" per la stagione (TASK 9).

        Permette alla UI di disabilitare in anticipo le competizioni non più
        selezionabili, prima ancora del submit di creazione lega.
        """
        season_year = validate_season_year(season_year)
        rows = self._session.scalars(
            select(Competition).order_by(Competition.name.asc()),
        ).all()
        statuses = second_leg_statuses_for_competitions(
            self._session,
            competition_ids=[row.id for row in rows],
            season_year=season_year,
        )
        return [self._to_competition_availability(row, statuses[row.id]) for row in rows]

    def create_league(self, user: User, payload: CreateLeagueRequest) -> LeagueDetailResponse:
        name = validate_league_name(payload.name)
        season_year = validate_season_year(payload.season_year)
        competition_ids = validate_competition_ids(payload.competition_ids)

        competitions = self._session.scalars(
            select(Competition).where(Competition.id.in_(competition_ids)),
        ).all()
        if len(competitions) != len(competition_ids):
            raise ValidationAuthError(
                "Uno o più campionati selezionati non sono validi.",
                code="invalid_competition_ids",
            )

        # TASK 9: la creazione è consentita solo se *tutte* le competizioni
        # selezionate non hanno ancora iniziato il girone di ritorno. Una
        # sola bloccante basta a bloccare l'intera richiesta.
        second_leg_statuses = second_leg_statuses_for_competitions(
            self._session,
            competition_ids=[competition.id for competition in competitions],
            season_year=season_year,
        )
        blocked_names = [
            competition.name
            for competition in competitions
            if second_leg_statuses[competition.id].second_leg_started
        ]
        validate_second_leg_not_started(blocked_names)

        rating_variant = resolve_selectable_variant(self._session, payload.rating_variant_code)

        league = League(
            name=name,
            season_year=season_year,
            rating_variant_code=rating_variant.code,
            # Niente bozza manuale: alla creazione si entra subito in setup
            # (EP13): inviti/rose/calendario vivono in Amministrazione, senza
            # CTA "Inizia la configurazione".
            state=LeagueState.CONFIGURING,
        )
        self._session.add(league)
        self._session.flush()

        membership = LeagueMembership(
            league_id=league.id,
            user_id=user.id,
            role=LeagueMemberRole.OWNER,
        )
        self._session.add(membership)
        self._session.add(
            LeagueRules(
                league_id=league.id,
                preset_name=STANDARD_PRESET_NAME,
                participant_count=STANDARD_PARTICIPANT_COUNT,
                roster_size=STANDARD_ROSTER_SIZE,
                goalkeepers=STANDARD_GOALKEEPERS,
                defenders=STANDARD_DEFENDERS,
                midfielders=STANDARD_MIDFIELDERS,
                forwards=STANDARD_FORWARDS,
                total_credits=STANDARD_TOTAL_CREDITS,
                min_fixtures_per_round=STANDARD_MIN_FIXTURES,
                turn_coverage_threshold=Decimal(str(DEFAULT_COVERAGE_THRESHOLD)),
                lineup_lock_margin_minutes=DEFAULT_LINEUP_LOCK_MARGIN_MINUTES,
                minutes_threshold=STANDARD_MINUTES_THRESHOLD,
                max_automatic_substitutions=STANDARD_AUTOMATIC_SUBSTITUTIONS,
                allow_trades=True,
                allow_manual_invites=True,
            ),
        )
        league.competitions = list(competitions)
        self._session.flush()

        team, created = ensure_team_for_membership(
            self._session,
            membership,
            name=user.display_name,
            roster_size=STANDARD_ROSTER_SIZE,
            actor_id=user.id,
        )
        if created:
            self._session.add(
                LeagueAuditEvent(
                    league_id=league.id,
                    actor_id=user.id,
                    action=LeagueAuditAction.FANTASY_TEAM_CREATED,
                    correlation_id=get_correlation_id(),
                    details={"fantasyTeamId": str(team.id), "membershipId": str(membership.id)},
                ),
            )
            account = find_account_for_team(self._session, team.id)
            if account is not None:
                self._session.add(
                    LeagueAuditEvent(
                        league_id=league.id,
                        actor_id=user.id,
                        action=LeagueAuditAction.CREDIT_ACCOUNT_INITIALIZED,
                        correlation_id=get_correlation_id(),
                        details={
                            "fantasyTeamId": str(team.id),
                            "balance": account.balance,
                        },
                    ),
                )

        self._session.add(
            LeagueAuditEvent(
                league_id=league.id,
                actor_id=user.id,
                action=LeagueAuditAction.LEAGUE_CREATED,
                correlation_id=get_correlation_id(),
            ),
        )
        self._session.commit()

        get_metrics().incr("league_created_total", labels={"result": "success"})
        # Post-commit: materializza i Turni Europei dell'intera stagione
        # corrente (EP13-P04). Spostato su Celery per non appesantire la
        # request; se l'accodamento fallisce la lega resta creata e
        # `ensure_upcoming_for_league` recupera lo stesso backfill.
        from fantasy_turns.tasks import materialize_initial_fantasy_turns_task

        try:
            materialize_initial_fantasy_turns_task.delay(
                league_id=str(league.id),
                actor_id=str(user.id),
            )
        except Exception:
            logger.exception(
                "fantasy_turns_materialize_initial_enqueue_failed",
                extra={"league_id": str(league.id)},
            )
        return self._to_league_detail(
            league,
            viewer_role=league_member_role_to_league_role(LeagueMemberRole.OWNER).value,
        )

    def list_user_leagues(self, user_id: UUID) -> list[LeagueSummaryResponse]:
        # Select only columns that existed before the market-gate migration.
        # Loading the full League row 500s on an unmigrated database
        # (`leagues.market_open` missing) and the web client then hides every
        # membership as if the user had no leagues.
        rows = self._session.execute(
            select(
                LeagueMembership.league_id,
                LeagueMembership.role,
                League.name,
                League.state,
            )
            .join(League, League.id == LeagueMembership.league_id)
            .where(LeagueMembership.user_id == user_id)
            .order_by(LeagueMembership.created_at.asc())
        ).all()
        flags = read_market_open_map(self._session, [row.league_id for row in rows])
        return [
            LeagueSummaryResponse(
                id=str(row.league_id),
                name=row.name,
                role=league_member_role_to_league_role(row.role).value,
                state=row.state,
                marketOpen=flags.get(row.league_id, True),
            )
            for row in rows
        ]

    def get_league_detail(self, league_access: LeagueAccess) -> LeagueDetailResponse:
        league = self._load_league_with_competitions(league_access.league.id)
        viewer_role = (
            league_member_role_to_league_role(league_access.membership_role).value
            if league_access.membership_role is not None
            else None
        )
        return self._to_league_detail(league, viewer_role=viewer_role)

    def get_admin_panel(self, league_access: LeagueAccess) -> LeagueAdminPanelResponse:
        league = self._load_league_with_competitions(league_access.league.id)
        rules = self._resolve_rules_for_league(league)
        return LeagueAdminPanelResponse(
            league_id=str(league_access.league.id),
            message=admin_panel_message(league.state),
            rules=self._to_rules_response(rules),
            lifecycle=self._to_lifecycle_response(league),
            configuration_saved=self._configuration_saved(league),
            ratingVariant=self._rating_variant_response(league),
        )

    def transition_state(
        self,
        league_access: LeagueAccess,
        payload: TransitionLeagueStateRequest,
    ) -> LeagueLifecycleResponse:
        league = self._lock_league_for_lifecycle(league_access.league.id)
        before = league.state
        if not validate_league_transition(before, payload.target_state):
            response = self._to_lifecycle_response(league)
            self._session.commit()
            self._record_transition_result("noop", before, payload.target_state)
            return response

        current_lifecycle = self._to_lifecycle_response(league)
        if payload.target_state not in current_lifecycle.allowed_transitions:
            self._record_transition_result("blocked", before, payload.target_state)
            message = (
                current_lifecycle.blockers[0].message
                if current_lifecycle.blockers
                else "La transizione non può essere completata."
            )
            raise ValidationAuthError(message, code="league_transition_blocked")

        league.state = payload.target_state
        self._session.add(
            LeagueAuditEvent(
                league_id=league.id,
                actor_id=league_access.user.id,
                action=LeagueAuditAction.LEAGUE_STATE_CHANGED,
                correlation_id=get_correlation_id(),
                details={"before": before.value, "after": payload.target_state.value},
            )
        )
        response = self._to_lifecycle_response(league)
        self._session.commit()
        self._record_transition_result("success", before, payload.target_state)
        return response

    def update_rules(
        self,
        league_access: LeagueAccess,
        payload: UpdateLeagueRulesRequest,
    ) -> LeagueRulesResponse:
        league = self._load_league_with_competitions(league_access.league.id)
        validate_configurable_league_state(league.state, subject="il regolamento")

        preset_name = validate_preset_name(payload.preset_name)
        participant_count = validate_participant_count(payload.participant_count)
        total_credits = validate_total_credits(payload.total_credits)
        validate_standard_roster(
            roster_size=payload.roster.roster_size,
            goalkeepers=payload.roster.goalkeepers,
            defenders=payload.roster.defenders,
            midfielders=payload.roster.midfielders,
            forwards=payload.roster.forwards,
        )

        rules = self._resolve_rules_for_league(league)
        min_fixtures = (
            validate_min_fixtures_per_round(payload.min_fixtures_per_round)
            if payload.min_fixtures_per_round is not None
            else rules.min_fixtures_per_round
        )
        turn_coverage_threshold = (
            validate_turn_coverage_threshold(payload.turn_coverage_threshold)
            if payload.turn_coverage_threshold is not None
            else rules.turn_coverage_threshold
        )
        lineup_lock_margin_minutes = (
            validate_lineup_lock_margin_minutes(payload.lineup_lock_margin_minutes)
            if payload.lineup_lock_margin_minutes is not None
            else rules.lineup_lock_margin_minutes
        )
        minutes_threshold = (
            validate_minutes_threshold(payload.minutes_threshold)
            if payload.minutes_threshold is not None
            else rules.minutes_threshold
        )
        max_automatic_substitutions = (
            validate_max_automatic_substitutions(payload.max_automatic_substitutions)
            if payload.max_automatic_substitutions is not None
            else rules.max_automatic_substitutions
        )
        voluntary_release_refund_percent = (
            validate_refund_percent(
                payload.voluntary_release_refund_percent, field="svincolo volontario"
            )
            if payload.voluntary_release_refund_percent is not None
            else rules.voluntary_release_refund_percent
        )
        league_exit_refund_percent = (
            validate_refund_percent(
                payload.league_exit_refund_percent, field="uscita dai 5 campionati"
            )
            if payload.league_exit_refund_percent is not None
            else rules.league_exit_refund_percent
        )
        max_active_trade_proposals_per_team = (
            validate_max_active_trade_proposals(payload.max_active_trade_proposals_per_team)
            if payload.max_active_trade_proposals_per_team is not None
            else rules.max_active_trade_proposals_per_team
        )
        changed = (
            rules.preset_name != preset_name
            or rules.participant_count != participant_count
            or rules.total_credits != total_credits
            or rules.min_fixtures_per_round != min_fixtures
            or rules.turn_coverage_threshold != turn_coverage_threshold
            or rules.lineup_lock_margin_minutes != lineup_lock_margin_minutes
            or rules.minutes_threshold != minutes_threshold
            or rules.max_automatic_substitutions != max_automatic_substitutions
            or rules.voluntary_release_refund_percent != voluntary_release_refund_percent
            or rules.league_exit_refund_percent != league_exit_refund_percent
            or rules.max_active_trade_proposals_per_team != max_active_trade_proposals_per_team
            or rules.allow_trades != payload.options.allow_trades
            or rules.allow_manual_invites != payload.options.allow_manual_invites
            or rules.require_trade_approval != payload.options.require_trade_approval
        )
        if not changed:
            # Anche un salvataggio senza modifiche conferma la configurazione
            # e sblocca la tab Inviti (EP13 setup a tappe).
            self._session.add(
                LeagueAuditEvent(
                    league_id=league.id,
                    actor_id=league_access.user.id,
                    action=LeagueAuditAction.LEAGUE_RULES_UPDATED,
                    correlation_id=get_correlation_id(),
                    details={"confirmed": True, "unchanged": True},
                ),
            )
            from leagues.season_activate import try_advance_league_lifecycle

            try_advance_league_lifecycle(
                self._session,
                league.id,
                actor_id=league_access.user.id,
            )
            self._session.commit()
            get_metrics().incr("league_rules_updated_total", labels={"result": "noop"})
            return self._to_rules_response(rules)

        if participant_count != rules.participant_count:
            self._assert_participant_count_fits_members(league.id, participant_count)
        if total_credits != rules.total_credits:
            self._realign_initial_credits(league.id, total_credits, actor_id=league_access.user.id)

        rules.preset_name = preset_name
        rules.participant_count = participant_count
        rules.roster_size = payload.roster.roster_size
        rules.goalkeepers = payload.roster.goalkeepers
        rules.defenders = payload.roster.defenders
        rules.midfielders = payload.roster.midfielders
        rules.forwards = payload.roster.forwards
        rules.total_credits = total_credits
        rules.min_fixtures_per_round = min_fixtures
        rules.turn_coverage_threshold = turn_coverage_threshold
        rules.lineup_lock_margin_minutes = lineup_lock_margin_minutes
        rules.minutes_threshold = minutes_threshold
        rules.max_automatic_substitutions = max_automatic_substitutions
        rules.voluntary_release_refund_percent = voluntary_release_refund_percent
        rules.league_exit_refund_percent = league_exit_refund_percent
        rules.max_active_trade_proposals_per_team = max_active_trade_proposals_per_team
        rules.allow_trades = payload.options.allow_trades
        rules.allow_manual_invites = payload.options.allow_manual_invites
        rules.require_trade_approval = payload.options.require_trade_approval
        self._session.add(
            LeagueAuditEvent(
                league_id=league.id,
                actor_id=league_access.user.id,
                action=LeagueAuditAction.LEAGUE_RULES_UPDATED,
                correlation_id=get_correlation_id(),
            ),
        )
        from leagues.season_activate import try_advance_league_lifecycle

        try_advance_league_lifecycle(
            self._session,
            league.id,
            actor_id=league_access.user.id,
        )
        self._session.commit()
        get_metrics().incr("league_rules_updated_total", labels={"result": "success"})
        return self._to_rules_response(rules)

    def _assert_participant_count_fits_members(
        self, league_id: UUID, participant_count: int
    ) -> None:
        """Partecipanti previsti mai sotto iscritti + inviti nominativi pendenti."""
        from database.enums import NamedInviteStatus
        from leagues.models.league_membership import LeagueMembership
        from leagues.models.named_league_invite import NamedLeagueInvite

        members = (
            self._session.scalar(
                select(func.count(LeagueMembership.id)).where(
                    LeagueMembership.league_id == league_id
                )
            )
            or 0
        )
        pending = (
            self._session.scalar(
                select(func.count(NamedLeagueInvite.id)).where(
                    NamedLeagueInvite.league_id == league_id,
                    NamedLeagueInvite.status == NamedInviteStatus.PENDING,
                    NamedLeagueInvite.expires_at > datetime.now(UTC),
                )
            )
            or 0
        )
        if participant_count < members + pending:
            raise ValidationAuthError(
                f"I partecipanti non possono essere meno di {members + pending}: "
                f"ci sono già {members_label(members)} e {pending_invites_label(pending)}.",
                code="participant_count_below_members",
            )

    def _realign_initial_credits(
        self, league_id: UUID, total_credits: int, *, actor_id: UUID
    ) -> None:
        """Cambio dei crediti iniziali: si riallineano tutti i saldi finché nessuno ha speso.

        Dopo il primo movimento diverso dall'allocazione iniziale (o da un riallineamento
        precedente) il totale non si può più cambiare.
        """
        from database.enums import CreditLedgerReason
        from fantasy_teams.ledger import apply_ledger_movement
        from fantasy_teams.models import CreditAccount, CreditLedgerEntry, FantasyTeam

        accounts = list(
            self._session.scalars(
                select(CreditAccount)
                .join(FantasyTeam, FantasyTeam.id == CreditAccount.fantasy_team_id)
                .where(FantasyTeam.league_id == league_id)
                .with_for_update(of=CreditAccount)
            ).all()
        )
        if not accounts:
            return
        account_ids = [account.id for account in accounts]
        spent = self._session.scalar(
            select(func.count(CreditLedgerEntry.id)).where(
                CreditLedgerEntry.account_id.in_(account_ids),
                ~(
                    (CreditLedgerEntry.reason == CreditLedgerReason.INITIAL_ALLOCATION)
                    | (
                        (CreditLedgerEntry.reason == CreditLedgerReason.ADMIN_ADJUSTMENT)
                        & CreditLedgerEntry.transaction_id.like("rules-total-credits:%")
                    )
                ),
            )
        )
        if spent:
            raise ValidationAuthError(
                "I crediti iniziali non si possono più cambiare: in lega ci sono già "
                "movimenti di crediti (acquisti o rettifiche).",
                code="total_credits_locked",
            )
        for account in accounts:
            delta = total_credits - account.balance
            if delta == 0:
                continue
            apply_ledger_movement(
                self._session,
                account,
                amount=delta,
                reason=CreditLedgerReason.ADMIN_ADJUSTMENT,
                transaction_id=f"rules-total-credits:{account.id}:{account.version}",
                actor_id=actor_id,
                note=f"Crediti iniziali portati a {total_credits}",
            )

    def delete_league(self, league_access: LeagueAccess) -> None:
        """Hard-delete a draft/configuring league; audit row survives via ON DELETE SET NULL."""
        from notifications.league_events import notify_league_deleted

        league = self._lock_league_for_lifecycle(league_access.league.id)
        try:
            validate_league_deletable(league.state)
        except ValidationAuthError:
            get_metrics().incr("league_deleted_total", labels={"result": "not_deletable"})
            raise

        details = {
            "leagueId": str(league.id),
            "name": league.name,
            "state": league.state.value,
            "seasonYear": league.season_year,
        }
        self._session.add(
            LeagueAuditEvent(
                league_id=league.id,
                actor_id=league_access.user.id,
                action=LeagueAuditAction.LEAGUE_DELETED,
                correlation_id=get_correlation_id(),
                details=details,
            ),
        )
        # Avviso «Lega eliminata» agli altri partecipanti, come per l'eliminazione da
        # operatore (QA 19/11): va scritto prima di eliminare la lega, finché le iscrizioni
        # si possono ancora leggere, e nella stessa transazione dell'eliminazione. Anche
        # gli invitati in attesa lo ricevono e perdono la notifica «Nuovo invito» (QA 22/11).
        notify_league_deleted(
            self._session, league=league, deleted_by_user_id=league_access.user.id
        )
        self._session.flush()
        self._session.delete(league)
        self._session.commit()
        get_metrics().incr("league_deleted_total", labels={"result": "success"})
        logger.info("league_deleted", extra={"result": "success", **details})

    def _load_league_with_competitions(self, league_id: UUID) -> League:
        league = self._session.scalars(
            select(League)
            .where(League.id == league_id)
            .options(selectinload(League.competitions), selectinload(League.rules)),
        ).first()
        if league is None:
            msg = "Lega non trovata."
            raise ValidationAuthError(msg, code="league_not_found")
        return league

    def _lock_league_for_lifecycle(self, league_id: UUID) -> League:
        league = self._session.scalars(
            select(League)
            .where(League.id == league_id)
            .options(selectinload(League.competitions), selectinload(League.rules))
            .with_for_update()
        ).first()
        if league is None:
            raise ValidationAuthError("Lega non trovata.", code="league_not_found")
        return league

    def _to_lifecycle_response(self, league: League) -> LeagueLifecycleResponse:
        blockers = self._lifecycle_blockers(league)
        blocker_codes = {blocker.code for blocker in blockers}
        allowed = list(LEAGUE_TRANSITIONS[league.state])

        # La conclusione stagione non è una CTA manuale: avviene in automatico
        # quando tutte le giornate H2H sono omologate.
        if league.state == LeagueState.ACTIVE:
            allowed = [state for state in allowed if state != LeagueState.CONCLUDED]

        if league.state == LeagueState.CONFIGURING:
            config_codes = {
                "rules_invalid",
                "insufficient_competitions",
                "participant_count_mismatch",
                "league_admin_required",
            }
            activation_codes = {
                "calendar_not_configured",
                "fantasy_teams_not_configured",
                "credits_not_configured",
            }
            has_config_blockers = bool(blocker_codes & config_codes)
            has_activation_blockers = bool(blocker_codes & activation_codes)
            if has_config_blockers:
                allowed = []
            elif has_activation_blockers:
                # Asta ancora raggiungibile; "Avvia stagione" no finché manca
                # calendario / rose / crediti.
                allowed = [state for state in allowed if state != LeagueState.ACTIVE]

        if league.state == LeagueState.AUCTION and any(
            code
            in {
                "calendar_not_configured",
                "fantasy_teams_not_configured",
                "credits_not_configured",
            }
            for code in blocker_codes
        ):
            allowed = [state for state in allowed if state != LeagueState.ACTIVE]

        return LeagueLifecycleResponse(
            state=league.state,
            allowed_transitions=allowed,
            blockers=[
                LeagueLifecycleBlocker(
                    code=blocker.code,
                    message=blocker.message,
                    action_hint=blocker.action_hint,
                )
                for blocker in blockers
            ],
        )

    def _configuration_saved(self, league: League) -> bool:
        """True se l'admin ha salvato almeno una volta il regolamento, o se la lega è avviata.

        Una lega attivata (o conclusa, o archiviata) conta come configurata anche senza
        un salvataggio esplicito del regolamento: avviata con le regole predefinite o da
        altri percorsi, restava «Prima salva la configurazione…» con la tab Invitati
        bloccata (Rosario 22/11).
        """
        if league.state in _CONFIGURED_BY_ACTIVATION_STATES:
            return True
        count = self._session.scalar(
            select(func.count(LeagueAuditEvent.id)).where(
                LeagueAuditEvent.league_id == league.id,
                LeagueAuditEvent.action == LeagueAuditAction.LEAGUE_RULES_UPDATED,
            )
        )
        return bool(count)

    def _lifecycle_blockers(self, league: League):
        if league.state == LeagueState.CONFIGURING:
            rules = league.rules
            membership_count = self._session.scalar(
                select(func.count(LeagueMembership.id)).where(
                    LeagueMembership.league_id == league.id
                )
            )
            owner_count = self._session.scalar(
                select(func.count(LeagueMembership.id)).where(
                    LeagueMembership.league_id == league.id,
                    LeagueMembership.role == LeagueMemberRole.OWNER,
                )
            )
            config = configuration_blockers(
                rules_valid=self._rules_are_valid(rules),
                competition_count=len(league.competitions),
                membership_count=membership_count or 0,
                participant_count=rules.participant_count if rules is not None else None,
                owner_count=owner_count or 0,
            )
            # Per "Avvia stagione" servono anche calendario + rose/crediti;
            # l'asta resta raggiungibile con i soli blocker di configurazione.
            return [
                *config,
                *auction_activation_blockers(
                    calendar_configured=league_has_confirmed_calendar(self._session, league.id),
                    roster_blockers=activation_roster_and_credit_blockers(self._session, league),
                ),
            ]
        if league.state == LeagueState.AUCTION:
            return auction_activation_blockers(
                calendar_configured=league_has_confirmed_calendar(self._session, league.id),
                roster_blockers=activation_roster_and_credit_blockers(self._session, league),
            )
        return []

    @staticmethod
    def _rules_are_valid(rules: LeagueRules | None) -> bool:
        return bool(
            rules is not None
            and rules.preset_name == STANDARD_PRESET_NAME
            and MIN_PARTICIPANTS <= rules.participant_count <= MAX_PARTICIPANTS
            and rules.roster_size == STANDARD_ROSTER_SIZE
            and rules.goalkeepers == STANDARD_GOALKEEPERS
            and rules.defenders == STANDARD_DEFENDERS
            and rules.midfielders == STANDARD_MIDFIELDERS
            and rules.forwards == STANDARD_FORWARDS
            and rules.goalkeepers + rules.defenders + rules.midfielders + rules.forwards
            == rules.roster_size
            and rules.total_credits > 0
        )

    @staticmethod
    def _record_transition_result(
        result: str,
        before: LeagueState,
        target: LeagueState,
    ) -> None:
        labels = {"result": result, "from": before.value, "to": target.value}
        get_metrics().incr("league_state_transition_total", labels=labels)
        logger.info("league_state_transition", extra=labels)

    @staticmethod
    def _to_competition_summary(competition: Competition) -> CompetitionSummaryResponse:
        return CompetitionSummaryResponse(
            id=str(competition.id),
            providerId=competition.provider_id,
            name=competition.name,
            country=competition.country,
        )

    @staticmethod
    def _to_competition_availability(
        competition: Competition,
        status: SecondLegStatus,
    ) -> CompetitionAvailabilityResponse:
        return CompetitionAvailabilityResponse(
            id=str(competition.id),
            providerId=competition.provider_id,
            name=competition.name,
            country=competition.country,
            secondLegStarted=status.second_leg_started,
            selectable=not status.second_leg_started,
            currentRound=status.current_round,
            totalRounds=status.total_rounds,
        )

    def _to_league_detail(self, league: League, *, viewer_role: str | None) -> LeagueDetailResponse:
        competitions = sorted(league.competitions, key=lambda row: row.name)
        status = market_status(self._session, league.id)
        return LeagueDetailResponse(
            id=str(league.id),
            name=league.name,
            seasonYear=league.season_year,
            state=league.state.value,
            viewerRole=viewer_role,
            marketOpen=status.market_open,
            memberCount=status.member_count,
            participantCount=status.participant_count,
            leagueFull=status.league_full,
            marketBlockedReason=status.blocked_reason,
            pendingInviteCount=status.pending_invite_count,
            competitions=[self._to_competition_summary(row) for row in competitions],
            rules=self._to_rules_response(league.rules) if league.rules is not None else None,
            ratingVariant=self._rating_variant_response(league),
        )

    def _rating_variant_response(self, league: League) -> RatingVariantResponse | None:
        variant = variant_of_league(self._session, league)
        return variant_to_response(variant) if variant is not None else None

    @staticmethod
    def _resolve_rules_for_league(league: League) -> LeagueRules:
        if league.rules is None:
            msg = "Regolamento lega non configurato."
            raise ValidationAuthError(msg, code="league_rules_not_found")
        return league.rules

    @staticmethod
    def _to_rules_response(rules: LeagueRules) -> LeagueRulesResponse:
        return LeagueRulesResponse(
            presetName=rules.preset_name,
            participantCount=rules.participant_count,
            participantMin=MIN_PARTICIPANTS,
            participantMax=MAX_PARTICIPANTS,
            roster=LeagueRosterConfig(
                rosterSize=rules.roster_size,
                goalkeepers=rules.goalkeepers,
                defenders=rules.defenders,
                midfielders=rules.midfielders,
                forwards=rules.forwards,
            ),
            totalCredits=rules.total_credits,
            minFixturesPerRound=rules.min_fixtures_per_round,
            turnCoverageThreshold=float(rules.turn_coverage_threshold),
            lineupLockMarginMinutes=rules.lineup_lock_margin_minutes,
            minutesThreshold=rules.minutes_threshold,
            maxAutomaticSubstitutions=rules.max_automatic_substitutions,
            voluntaryReleaseRefundPercent=rules.voluntary_release_refund_percent,
            leagueExitRefundPercent=rules.league_exit_refund_percent,
            maxActiveTradeProposalsPerTeam=rules.max_active_trade_proposals_per_team,
            options=LeagueRulesOptions(
                allowTrades=rules.allow_trades,
                allowManualInvites=rules.allow_manual_invites,
                requireTradeApproval=rules.require_trade_approval,
            ),
        )
