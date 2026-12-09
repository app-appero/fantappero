"""ORM models — import all mapped classes for Alembic autogenerate."""

from ai_assistant.models import AiInteraction
from app_usage.models import UserAppUsage
from auth.models.auth_session import AuthSession
from auth.models.auth_token import AuthToken
from auth.models.blocked_account import BlockedAccount
from auth.models.privacy_audit_event import PrivacyAuditEvent
from auth.models.tester_allowlist import TesterAllowlistEntry
from auth.models.user import User
from auth.models.user_profile import UserProfile
from billing.models import SubscriptionPayment, UserEntitlement
from database.models.infrastructure import SystemFlag
from fantasy_lineups.models import LineupDraft, LineupPlayer, LineupSubmission, TacticalMove
from fantasy_ratings.models import PlayerMatchRating, RatingVariant
from fantasy_teams.models import (
    CreditAccount,
    CreditLedgerEntry,
    FantasyRosterSlot,
    FantasyTeam,
    RosterImportSession,
    RosterOwnershipInterval,
    RosterTurnSnapshot,
    RosterTurnSnapshotEntry,
)
from fantasy_turns.models import FantasyRound, FantasyRoundFixture, RoundFormulaRecalc
from feedback.models import FeedbackAttachment, FeedbackReport
from leagues.models.competition import Competition
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_calendar import (
    LeagueCalendar,
    LeagueCalendarRoundWindow,
    LeagueCalendarSlot,
)
from leagues.models.league_competition import LeagueCompetition
from leagues.models.league_invite import LeagueInvite
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from leagues.models.league_standing import LeagueStanding
from leagues.models.named_league_invite import NamedLeagueInvite
from market.live_models import (
    MarketLiveLot,
    MarketLiveNominationQueueEntry,
    MarketLiveRaise,
    MarketLiveTurnOrderEntry,
)
from market.models import MarketBid, MarketSession, TradeProposal, TradeReplacement
from market.valuation_models import AthleteMarketValue
from notifications.models import (
    Notification,
    NotificationBroadcast,
    NotificationEventPreference,
    NotificationPreference,
    PushDevice,
)
from sports_data.availability.models import PlayerAvailability
from sports_data.catalog.models import Club, CompetitionSeasonClub, SportSeason
from sports_data.fixtures.models import (
    Fixture,
    MatchEvent,
    OfficialLineup,
    OfficialLineupEntry,
    PlayerMatchStat,
)
from sports_data.listone.models import LeagueRoleOverride, RoleAssignment
from sports_data.listone.update_models import ListoneUpdate
from sports_data.predicted.models import (
    FotmobFixtureLink,
    PredictedLineupPlayer,
    PredictedLineupSnapshot,
    SportapiFixtureLink,
    SportapiPlayerLink,
)
from sports_data.provider.models import ProviderSnapshot
from sports_data.quality.models import SportsDataQualityIssue, SportsDataSyncRetry
from sports_data.roster.models import Athlete, SquadMembership, Transfer
from sports_data.scheduler.models import SportsPollRun
from sports_data.season_stats.models import (
    AthleteSeasonImportFetch,
    AthleteSeasonStat,
    ProviderCompetitionType,
)
from system_jobs.models import SystemJob, SystemJobRun

__all__ = [
    "AiInteraction",
    "Athlete",
    "AthleteMarketValue",
    "AthleteSeasonImportFetch",
    "AthleteSeasonStat",
    "AuthSession",
    "BlockedAccount",
    "TesterAllowlistEntry",
    "AuthToken",
    "Club",
    "Competition",
    "CompetitionSeasonClub",
    "CreditAccount",
    "CreditLedgerEntry",
    "FantasyRosterSlot",
    "FotmobFixtureLink",
    "FantasyRound",
    "FantasyRoundFixture",
    "FantasyTeam",
    "Fixture",
    "League",
    "LeagueAuditEvent",
    "LeagueCalendar",
    "LeagueCalendarRoundWindow",
    "LeagueCalendarSlot",
    "LeagueCompetition",
    "LeagueInvite",
    "LeagueMembership",
    "LeagueRoleOverride",
    "LeagueRules",
    "LeagueStanding",
    "LineupDraft",
    "LineupPlayer",
    "LineupSubmission",
    "ListoneUpdate",
    "TacticalMove",
    "MarketBid",
    "MarketLiveLot",
    "MarketLiveNominationQueueEntry",
    "MarketLiveRaise",
    "MarketLiveTurnOrderEntry",
    "MarketSession",
    "MatchEvent",
    "NamedLeagueInvite",
    "Notification",
    "NotificationBroadcast",
    "NotificationEventPreference",
    "NotificationPreference",
    "OfficialLineup",
    "OfficialLineupEntry",
    "PlayerAvailability",
    "PredictedLineupPlayer",
    "PredictedLineupSnapshot",
    "SportapiFixtureLink",
    "SportapiPlayerLink",
    "PlayerMatchRating",
    "RatingVariant",
    "PlayerMatchStat",
    "PrivacyAuditEvent",
    "ProviderCompetitionType",
    "ProviderSnapshot",
    "PushDevice",
    "RoleAssignment",
    "RosterImportSession",
    "RosterOwnershipInterval",
    "RosterTurnSnapshot",
    "RosterTurnSnapshotEntry",
    "RoundFormulaRecalc",
    "SportsDataQualityIssue",
    "SportsDataSyncRetry",
    "SquadMembership",
    "SportSeason",
    "SportsPollRun",
    "SubscriptionPayment",
    "SystemFlag",
    "SystemJob",
    "SystemJobRun",
    "FeedbackAttachment",
    "FeedbackReport",
    "TradeProposal",
    "TradeReplacement",
    "Transfer",
    "User",
    "UserAppUsage",
    "UserEntitlement",
    "UserProfile",
]
