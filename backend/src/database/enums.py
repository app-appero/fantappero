"""PostgreSQL-backed enum types."""

from __future__ import annotations

import enum


class FlagScope(str, enum.Enum):
    """Scope for infrastructural feature flags."""

    SYSTEM = "system"
    TENANT = "tenant"


class AuthTokenType(str, enum.Enum):
    """One-time auth token purposes."""

    EMAIL_VERIFICATION = "email_verification"
    PASSWORD_RESET = "password_reset"


class PlatformRole(str, enum.Enum):
    """Platform-wide role for a registered account."""

    USER = "user"
    OPERATOR = "operator"


class UserType(str, enum.Enum):
    """Kind of fantasy coach account."""

    HUMAN = "human"
    AI = "ai"


# Backward-compatible aliases used by auth service imports.
AuthTokenPurpose = AuthTokenType


class GlobalRole(str, enum.Enum):
    """API-facing global role (mapped from PlatformRole)."""

    MEMBER = "member"
    GLOBAL_OPERATOR = "global_operator"


def platform_role_to_global_role(role: PlatformRole) -> GlobalRole:
    if role == PlatformRole.OPERATOR:
        return GlobalRole.GLOBAL_OPERATOR
    return GlobalRole.MEMBER


class LeagueMemberRole(str, enum.Enum):
    """Role stored on ``league_memberships`` (EP02-01 schema)."""

    OWNER = "owner"
    MEMBER = "member"


class LeagueRole(str, enum.Enum):
    """API-facing league role (aligned with ``@fantappero/contracts``)."""

    MEMBER = "member"
    LEAGUE_ADMIN = "league_admin"


class LeagueState(str, enum.Enum):
    """Lifecycle state for a private league (EP03-05)."""

    DRAFT = "draft"
    CONFIGURING = "configuring"
    AUCTION = "auction"
    ACTIVE = "active"
    CONCLUDED = "concluded"
    ARCHIVED = "archived"


class FantasyRole(str, enum.Enum):
    """Official FantApperò listone roles (P–D–C–A)."""

    P = "P"
    D = "D"
    C = "C"
    A = "A"


class LeagueAuditAction(str, enum.Enum):
    """League configuration and membership audit events."""

    LEAGUE_CREATED = "league_created"
    LEAGUE_RULES_UPDATED = "league_rules_updated"
    LEAGUE_INVITE_CREATED = "league_invite_created"
    LEAGUE_INVITE_REVOKED = "league_invite_revoked"
    LEAGUE_MEMBER_JOINED = "league_member_joined"
    LEAGUE_MEMBER_REMOVED = "league_member_removed"
    LEAGUE_ADMIN_TRANSFERRED = "league_admin_transferred"
    LEAGUE_STATE_CHANGED = "league_state_changed"
    LEAGUE_RATING_VARIANT_CHANGED = "league_rating_variant_changed"
    NAMED_INVITE_CREATED = "named_invite_created"
    NAMED_INVITE_ACCEPTED = "named_invite_accepted"
    NAMED_INVITE_DECLINED = "named_invite_declined"
    NAMED_INVITE_REVOKED = "named_invite_revoked"
    LEAGUE_CALENDAR_GENERATED = "league_calendar_generated"
    LEAGUE_CALENDAR_CONFIRMED = "league_calendar_confirmed"
    LEAGUE_ROLE_OVERRIDE_SET = "league_role_override_set"
    LEAGUE_ROLE_OVERRIDE_CLEARED = "league_role_override_cleared"
    LEAGUE_LISTONE_REFRESHED = "league_listone_refreshed"
    LEAGUE_DELETED = "league_deleted"
    FANTASY_TEAM_CREATED = "fantasy_team_created"
    FANTASY_ROSTER_SLOT_ASSIGNED = "fantasy_roster_slot_assigned"
    FANTASY_ROSTER_SLOT_RELEASED = "fantasy_roster_slot_released"
    FANTASY_ROSTER_CSV_IMPORTED = "fantasy_roster_csv_imported"
    FANTASY_ROSTER_COMPOSITION_VALIDATED = "fantasy_roster_composition_validated"
    FANTASY_ROSTER_OWNERSHIP_CLOSED = "fantasy_roster_ownership_closed"
    FANTASY_ROSTER_TURN_SNAPSHOT_CREATED = "fantasy_roster_turn_snapshot_created"
    FANTASY_TURN_GENERATED = "fantasy_turn_generated"
    FANTASY_TURN_OPENED = "fantasy_turn_opened"
    FANTASY_TURN_FIXTURE_EXCLUDED = "fantasy_turn_fixture_excluded"
    FANTASY_TURN_FIXTURE_REINCLUDED = "fantasy_turn_fixture_reincluded"
    FANTASY_TURN_CUTOFF_RECALCULATED = "fantasy_turn_cutoff_recalculated"
    FANTASY_TURN_MOVED_FIXTURES_DETECTED = "fantasy_turn_moved_fixtures_detected"
    FANTASY_TURN_MOVED_FIXTURES_DECIDED = "fantasy_turn_moved_fixtures_decided"
    FANTASY_LINEUP_SAVED = "fantasy_lineup_saved"
    FANTASY_LINEUP_COPIED = "fantasy_lineup_copied"
    FANTASY_LINEUP_DRAFT_SAVED = "fantasy_lineup_draft_saved"
    FANTASY_LINEUP_BEST_APPLIED = "fantasy_lineup_best_applied"
    FANTASY_TACTICAL_MOVE_APPLIED = "fantasy_tactical_move_applied"
    CREDIT_ACCOUNT_INITIALIZED = "credit_account_initialized"
    CREDIT_LEDGER_ENTRY_POSTED = "credit_ledger_entry_posted"
    FANTASY_ROUND_HOMOLOGATED = "fantasy_round_homologated"
    FANTASY_ROUND_CORRECTION_APPLIED = "fantasy_round_correction_applied"
    FANTASY_LINEUP_AUTO_RESOLVED = "fantasy_lineup_auto_resolved"
    MARKET_SESSION_CREATED = "market_session_created"
    MARKET_SESSION_CLOSED = "market_session_closed"
    MARKET_BID_SUBMITTED = "market_bid_submitted"
    MARKET_BID_WITHDRAWN = "market_bid_withdrawn"
    MARKET_SESSION_RESOLVED = "market_session_resolved"
    MARKET_TIEBREAK_OPENED = "market_tiebreak_opened"
    MARKET_TRADE_PROPOSED = "market_trade_proposed"
    MARKET_TRADE_CANCELLED = "market_trade_cancelled"
    MARKET_TRADE_ACCEPTED = "market_trade_accepted"
    MARKET_TRADE_REJECTED = "market_trade_rejected"
    MARKET_TRADE_COUNTERED = "market_trade_countered"
    MARKET_TRADE_APPROVED = "market_trade_approved"
    MARKET_TRADE_REJECTED_BY_ADMIN = "market_trade_rejected_by_admin"
    #: Sostituto comprato dopo uno scambio che ha lasciato la rosa sotto la misura (1.5).
    MARKET_TRADE_REPLACEMENT_PURCHASED = "market_trade_replacement_purchased"
    MARKET_LIVE_SESSION_CREATED = "market_live_session_created"
    MARKET_LIVE_SESSION_STARTED = "market_live_session_started"
    MARKET_LIVE_LOT_NOMINATED = "market_live_lot_nominated"
    MARKET_LIVE_RAISE_PLACED = "market_live_raise_placed"
    MARKET_LIVE_LOT_SOLD = "market_live_lot_sold"
    MARKET_LIVE_LOT_PASSED = "market_live_lot_passed"
    MARKET_LIVE_LOT_CANCELLED = "market_live_lot_cancelled"
    MARKET_LIVE_SESSION_ENDED = "market_live_session_ended"
    MARKET_LIVE_LOT_SWAP_PENDING = "market_live_lot_swap_pending"
    MARKET_LIVE_LOT_SWAP_RESOLVED = "market_live_lot_swap_resolved"
    MARKET_LIVE_LOT_SWAP_DECLINED = "market_live_lot_swap_declined"
    MARKET_GATE_TOGGLED = "market_gate_toggled"
    PLATFORM_OPERATOR_PROMOTED = "platform_operator_promoted"
    PLATFORM_OPERATOR_REVOKED = "platform_operator_revoked"
    ROSTER_TRANSFER_REVIEWED = "roster_transfer_reviewed"
    USER_IMPERSONATION_STARTED = "user_impersonation_started"
    #: Job lanciato a mano dal pannello operatore («Esegui», «Esegui tutti», Turni, 1.5).
    SYSTEM_JOB_RUN_MANUAL = "system_job_run_manual"


class FantasyTurnStatus(str, enum.Enum):
    """European fantasy turn lifecycle (EP06-01 / FR-TUR-01/02 subset)."""

    SCHEDULED = "scheduled"
    OPEN = "open"
    LOCKED = "locked"
    SKIPPED = "skipped"


class FantasyRoundHomologationStatus(str, enum.Enum):
    """Provisional vs homologated results for a turn (EP07-07 / FR-OMO-01)."""

    PROVISIONAL = "provisional"
    HOMOLOGATED = "homologated"


class LineupAutoResolutionSource(str, enum.Enum):
    """Why a lineup submission was synthesized instead of user-provided.

    NULL on the model means a normal human/AI submission — see
    `fantasy_lineups/fallback_service.py::ensure_lineup_submissions_for_round`.
    """

    DRAFT = "draft"
    PREVIOUS_ROUND = "previous_round"
    ZERO_FALLBACK = "zero_fallback"


class FantasyTurnKind(str, enum.Enum):
    """Temporal window kind for european turn generation."""

    WEEKEND = "weekend"
    MIDWEEK = "midweek"


class FantasyRoundFixtureReason(str, enum.Enum):
    """Why a fixture was linked to a fantasy turn."""

    WINDOW = "window"
    ADMIN_INCLUDE = "admin_include"
    #: Partita spostata dal fornitore fuori dalle date del turno (partite spostate, 2/12).
    MOVED_OUT = "moved_out"


class FantasyModule(str, enum.Enum):
    """Approved FantApperò modules (EP06-02 / FR-FOR-01)."""

    M343 = "3-4-3"
    M352 = "3-5-2"
    M433 = "4-3-3"
    M442 = "4-4-2"
    M451 = "4-5-1"
    M532 = "5-3-2"
    M541 = "5-4-1"


class LineupSlotKind(str, enum.Enum):
    """Whether a lineup player is a starter or on the bench."""

    STARTER = "starter"
    BENCH = "bench"


class TacticalMoveStatus(str, enum.Enum):
    """Lifecycle of a recorded tactical move (EP06-05 / FR-FOR-02)."""

    APPLIED = "applied"


class RosterImportStatus(str, enum.Enum):
    """Lifecycle of a CSV roster import session (EP05-04)."""

    DRAFT = "draft"
    CONFIRMED = "confirmed"


class RosterCompositionStatus(str, enum.Enum):
    """Roster composition validity (EP05-05 / FR-ROS-02)."""

    INCOMPLETE = "incomplete"
    INVALID = "invalid"
    VALIDATED = "validated"


class RosterOwnershipSource(str, enum.Enum):
    """How a roster ownership interval was opened (EP05-06)."""

    MANUAL = "manual"
    CSV_IMPORT = "csv_import"
    ADMIN = "admin"
    MARKET = "market"


class CreditLedgerReason(str, enum.Enum):
    """Immutable credit ledger causals (EP05-02 / EP05-03)."""

    INITIAL_ALLOCATION = "initial_allocation"
    ADMIN_ADJUSTMENT = "admin_adjustment"
    ROSTER_PURCHASE = "roster_purchase"
    ROSTER_RELEASE_REFUND = "roster_release_refund"
    MARKET_AUCTION_WIN = "market_auction_win"
    MARKET_WAIVER_ACQUISITION = "market_waiver_acquisition"
    MARKET_RELEASE_REFUND = "market_release_refund"
    MARKET_TRADE_CREDITS_SENT = "market_trade_credits_sent"
    MARKET_TRADE_CREDITS_RECEIVED = "market_trade_credits_received"


class LeagueCalendarStatus(str, enum.Enum):
    """Lifecycle of a league H2H calendar (EP03-06)."""

    DRAFT = "draft"
    CONFIRMED = "confirmed"


class LeagueCalendarFormat(str, enum.Enum):
    """Supported H2H calendar formats for the Standard preset."""

    SINGLE_ROUND_ROBIN = "single_round_robin"


class NamedInviteStatus(str, enum.Enum):
    """Lifecycle of an invitation addressed to one user."""

    PENDING = "pending"
    ACCEPTED = "accepted"
    DECLINED = "declined"
    REVOKED = "revoked"
    EXPIRED = "expired"


class PrivacyAuditAction(str, enum.Enum):
    """Privacy-related audit events (EP02-04 / EP11-03)."""

    DATA_EXPORT = "data_export"
    ACCOUNT_DELETE = "account_delete"


class MarketSessionKind(str, enum.Enum):
    """Kind of market window (EP08-01 / FR-AST-01, FR-MKT-01).

    ``LIVE_AUCTION`` (EP08-09) is a distinct kind, not a flag on the sealed
    ``INITIAL_AUCTION`` — the sealed router/service always filter by kind, so a
    live session is structurally invisible to the sealed-bid code path.
    """

    INITIAL_AUCTION = "initial_auction"
    WAIVER = "waiver"
    LIVE_AUCTION = "live_auction"


class MarketSessionStatus(str, enum.Enum):
    """Lifecycle of a sealed-bid market session window (EP08-01)."""

    SCHEDULED = "scheduled"
    OPEN = "open"
    CLOSED = "closed"
    RESOLVED = "resolved"


class TradeReplacementStatus(str, enum.Enum):
    """Diritto al sostituto dopo uno scambio sbilanciato (1.5, decisione del 25/11).

    ``pending``: da scegliere; ``chosen``: calciatore preso; ``cancelled``: la rosa è tornata
    alla misura in altro modo (scambio 1 per 2, assegnazione dell'admin) e il diritto decade.
    """

    PENDING = "pending"
    CHOSEN = "chosen"
    CANCELLED = "cancelled"


class TradeStatus(str, enum.Enum):
    """Trade proposal lifecycle (EP08-05/06/07, Doc §17 'Scambio').

    Only the states written by EP08-05 are defined here; ACCEPTED, REJECTED and
    COUNTERED are added by EP08-06's migration, PENDING_APPROVAL/EXECUTED/
    REJECTED_BY_ADMIN by EP08-07's, each as an ``ALTER TYPE ... ADD VALUE``.
    """

    PROPOSED = "proposed"
    CANCELLED = "cancelled"
    EXPIRED = "expired"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    COUNTERED = "countered"
    PENDING_APPROVAL = "pending_approval"
    EXECUTED = "executed"
    REJECTED_BY_ADMIN = "rejected_by_admin"


class MarketBidStatus(str, enum.Enum):
    """Sealed offer lifecycle, shared by auction and waiver bids (Doc §17 'Offerta mercato')."""

    SUBMITTED = "submitted"
    EXPIRED = "expired"
    WON = "won"
    LOST = "lost"
    CANCELLED = "cancelled"


class MarketLiveLotStatus(str, enum.Enum):
    """Lifecycle of one athlete's live-auction lot (EP08-09)."""

    OPEN = "open"
    SOLD = "sold"
    PASSED = "passed"
    CANCELLED = "cancelled"
    PENDING_SWAP = "pending_swap"


class MarketLiveNominationMode(str, enum.Enum):
    """How the next athlete is called up in a live-auction session (EP08-09).

    ``MANUAL`` and ``SEQUENTIAL`` are the original two modes. ``TURN_BASED``,
    ``ALPHABETICAL_BY_ROLE`` and ``RANDOM`` are additive (EP08-09 follow-up):
    a rotating "a richiamo" turn among fantasy teams, and two auto-generated
    queues (reusing the same ``MarketLiveNominationQueueEntry`` mechanism as
    SEQUENTIAL) ordered alphabetically per role or shuffled at random.
    """

    MANUAL = "manual"
    SEQUENTIAL = "sequential"
    TURN_BASED = "turn_based"
    ALPHABETICAL_BY_ROLE = "alphabetical_by_role"
    RANDOM = "random"


class MarketReleaseReason(str, enum.Enum):
    """Cause of a voluntary roster release, driving the refund percentage (FR-MKT-02)."""

    VOLUNTARY = "voluntary"
    LEAGUE_EXIT = "league_exit"


class NotificationCategory(str, enum.Enum):
    """In-app notification category (EP09-01). Producers land in EP09-02/03/04."""

    SISTEMA = "sistema"
    FORMAZIONE = "formazione"
    MERCATO = "mercato"
    RISULTATI = "risultati"


class NotificationStatus(str, enum.Enum):
    """Outbox delivery lifecycle for a notification (EP09-01)."""

    PENDING = "pending"
    DELIVERED = "delivered"
    FAILED = "failed"


class AiAssistantFeature(str, enum.Enum):
    """AI-assisted advisory surfaces (EP10) — advice only, never auto-applied."""

    VICEALLENATORE = "viceallenatore"
    OSSERVATORE = "osservatore"
    ANALISTA = "analista"


class AiFeedbackRating(str, enum.Enum):
    """User feedback on an AI suggestion (EP10-05) — never changes game state."""

    UP = "up"
    DOWN = "down"


class SubscriptionPlan(str, enum.Enum):
    """Platform entitlement tier (EP11-01). Never affects credits/moves/scores."""

    FREE = "free"
    PRO = "pro"


class SubscriptionPaymentStatus(str, enum.Enum):
    """Lifecycle of a recorded subscription payment event (EP11-02)."""

    COMPLETED = "completed"


class Permission(str, enum.Enum):
    """Fine-grained permissions mirrored from client contracts (EP02-03)."""

    LEAGUE_VIEW = "league:view"
    LEAGUE_ADMIN = "league:admin"
    ROSTER_VIEW = "roster:view"
    ROSTER_EDIT = "roster:edit"
    MARKET_VIEW = "market:view"
    MARKET_MANAGE = "market:manage"
    MATCHDAY_VIEW = "matchday:view"
    PROFILE_VIEW = "profile:view"
    GLOBAL_OPERATE = "global:operate"


class PlayerAvailabilityCategory(str, enum.Enum):
    """Classificazione interna del campo ``reason`` di ``/injuries`` (OQ-11).

    Il provider non distingue Injury/Suspension nel campo ``type`` (solo
    "Missing Fixture" / "Questionable"): la categoria va derivata dal
    ``reason`` testuale tramite una tabella fissa, mai con parsing NLP.
    """

    INJURY = "injury"
    SUSPENSION = "suspension"
    ILLNESS = "illness"
    OTHER = "other"


def league_member_role_to_league_role(role: LeagueMemberRole) -> LeagueRole:
    if role == LeagueMemberRole.OWNER:
        return LeagueRole.LEAGUE_ADMIN
    return LeagueRole.MEMBER
