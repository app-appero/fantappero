"""League HTTP schemas (EP02-03 / EP03-02)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field

from app.text_validation import AthleteNameStr, NoNulStr
from auth.schemas import ApiModel
from database.enums import LeagueState
from market.gate import MarketBlockedReason
from market.valuation_schemas import AthleteSeasonAverageResponse


class LeagueSummaryResponse(ApiModel):
    id: str
    name: str
    role: str
    state: LeagueState
    market_open: bool = Field(alias="marketOpen", default=True)


class CompetitionSummaryResponse(ApiModel):
    id: str
    provider_id: int = Field(alias="providerId")
    name: str
    country: str


class CompetitionAvailabilityResponse(ApiModel):
    """Competizione reale con lo stato di selezionabilità per una stagione (TASK 9).

    ``selectable`` è l'esatto negato di ``secondLegStarted``: la UI può
    disabilitare la competizione in anticipo senza dover reimplementare la
    regola del girone di ritorno lato client.
    """

    id: str
    provider_id: int = Field(alias="providerId")
    name: str
    country: str
    second_leg_started: bool = Field(alias="secondLegStarted")
    selectable: bool
    current_round: int | None = Field(default=None, alias="currentRound")
    total_rounds: int | None = Field(default=None, alias="totalRounds")


class LeagueRosterConfig(ApiModel):
    roster_size: int = Field(alias="rosterSize")
    goalkeepers: int
    defenders: int
    midfielders: int
    forwards: int


class LeagueRulesOptions(ApiModel):
    allow_trades: bool = Field(alias="allowTrades")
    allow_manual_invites: bool = Field(alias="allowManualInvites")
    require_trade_approval: bool = Field(default=False, alias="requireTradeApproval")


class LeagueRulesResponse(ApiModel):
    preset_name: Literal["standard"] = Field(alias="presetName")
    participant_count: int = Field(alias="participantCount")
    participant_min: int = Field(alias="participantMin")
    participant_max: int = Field(alias="participantMax")
    roster: LeagueRosterConfig
    total_credits: int = Field(alias="totalCredits")
    min_fixtures_per_round: int = Field(alias="minFixturesPerRound")
    # Frazione degli 11 titolari che ogni fantallenatore deve poter schierare
    # perché una giornata diventi un Turno Europeo valido.
    turn_coverage_threshold: float = Field(alias="turnCoverageThreshold")
    # Minuti di preavviso prima del kickoff reale del singolo giocatore oltre
    # cui si blocca in formazione (formazione a step, per-atleta).
    lineup_lock_margin_minutes: int = Field(alias="lineupLockMarginMinutes")
    minutes_threshold: int = Field(alias="minutesThreshold")
    max_automatic_substitutions: int = Field(alias="maxAutomaticSubstitutions")
    voluntary_release_refund_percent: int = Field(alias="voluntaryReleaseRefundPercent")
    league_exit_refund_percent: int = Field(alias="leagueExitRefundPercent")
    max_active_trade_proposals_per_team: int = Field(alias="maxActiveTradeProposalsPerTeam")
    options: LeagueRulesOptions


class RatingVariantResponse(ApiModel):
    """Una variante del calcolo voti, come la legge chi crea o amministra una lega."""

    code: str
    name: str
    summary: str
    description: str
    # «Cosa cambia»: un punto per riga, in italiano semplice.
    details: list[str] = Field(default_factory=list)
    sort_order: int = Field(alias="sortOrder")


class RatingVariantListResponse(ApiModel):
    variants: list[RatingVariantResponse]
    default_code: str = Field(alias="defaultCode")


class LeagueDetailResponse(ApiModel):
    id: str
    name: str
    season_year: int = Field(alias="seasonYear")
    state: str
    viewer_role: str | None = Field(default=None, alias="viewerRole")
    market_open: bool = Field(alias="marketOpen", default=True)
    # Decisione del 20/11: il mercato si apre solo a lega al completo (iscritti = partecipanti
    # del regolamento). ``marketBlockedReason`` è ``None`` quando il mercato è attivo.
    member_count: int = Field(alias="memberCount", default=0)
    participant_count: int | None = Field(alias="participantCount", default=None)
    league_full: bool = Field(alias="leagueFull", default=False)
    market_blocked_reason: MarketBlockedReason | None = Field(
        alias="marketBlockedReason", default=None
    )
    # Inviti nominativi che tengono un posto (in attesa, non scaduti): «3/4 · 1 invito in attesa».
    pending_invite_count: int = Field(alias="pendingInviteCount", default=0)
    competitions: list[CompetitionSummaryResponse] = Field(default_factory=list)
    rules: LeagueRulesResponse | None = None
    # Variante del calcolo voti scelta dalla lega (con i dettagli letti dalla tabella).
    rating_variant: RatingVariantResponse | None = Field(default=None, alias="ratingVariant")


class CreateLeagueRequest(ApiModel):
    name: NoNulStr = Field(min_length=1, max_length=120)
    season_year: int = Field(alias="seasonYear")
    competition_ids: list[UUID] = Field(min_length=3, alias="competitionIds")
    # Variante del calcolo voti: se manca vale quella di partenza (variante C).
    rating_variant_code: str | None = Field(
        default=None, alias="ratingVariantCode", min_length=1, max_length=40
    )


class UpdateRatingVariantRequest(ApiModel):
    """Cambio della variante del calcolo voti di una lega."""

    rating_variant_code: str = Field(alias="ratingVariantCode", min_length=1, max_length=40)
    # `all`: ricalcola tutti i turni già finiti; `from_next`: vale dai turni non ancora conclusi.
    recalc_mode: Literal["all", "from_next"] = Field(alias="recalcMode")


class RatingVariantChangeResponse(ApiModel):
    rating_variant: RatingVariantResponse = Field(alias="ratingVariant")
    recalc_mode: Literal["all", "from_next"] = Field(alias="recalcMode")
    # Turni messi in coda per il ricalcolo (0 con `from_next` o se nessun turno cambia).
    rounds_to_recalc: int = Field(alias="roundsToRecalc")
    # Il lavoro di ricalcolo (come «Ricalcola turno»), o `None` se non c'è niente da ricalcolare.
    job_id: str | None = Field(default=None, alias="jobId")
    message: str


class RatingVariantRecalcProgressResponse(ApiModel):
    """Avanzamento del ricalcolo avviato dal cambio variante (letto dall'amministratore di lega)."""

    job_id: str = Field(alias="jobId")
    # queued | running | completed | failed
    status: str
    percent: int
    message: str
    rounds_done: int = Field(alias="roundsDone")
    rounds_total: int = Field(alias="roundsTotal")
    # Turni che non si sono potuti ricalcolare (solo a lavoro finito).
    rounds_failed: int = Field(default=0, alias="roundsFailed")
    error_code: str | None = Field(default=None, alias="errorCode")


class UpdateLeagueRulesRequest(ApiModel):
    preset_name: Literal["standard"] = Field(default="standard", alias="presetName")
    participant_count: int = Field(alias="participantCount")
    roster: LeagueRosterConfig
    total_credits: int = Field(alias="totalCredits")
    min_fixtures_per_round: int | None = Field(default=None, alias="minFixturesPerRound")
    turn_coverage_threshold: float | None = Field(
        default=None, alias="turnCoverageThreshold", allow_inf_nan=False
    )
    lineup_lock_margin_minutes: int | None = Field(default=None, alias="lineupLockMarginMinutes")
    minutes_threshold: int | None = Field(default=None, alias="minutesThreshold")
    max_automatic_substitutions: int | None = Field(default=None, alias="maxAutomaticSubstitutions")
    voluntary_release_refund_percent: int | None = Field(
        default=None, alias="voluntaryReleaseRefundPercent"
    )
    league_exit_refund_percent: int | None = Field(default=None, alias="leagueExitRefundPercent")
    max_active_trade_proposals_per_team: int | None = Field(
        default=None, alias="maxActiveTradeProposalsPerTeam"
    )
    options: LeagueRulesOptions


class LeagueLifecycleBlocker(ApiModel):
    code: str
    message: str
    # Sezione del pannello a cui la UI può rimandare l'admin per risolvere il
    # blocker (EP03-05-UX). Assente quando non esiste una sezione dedicata.
    action_hint: Literal["rules", "members", "calendar", "teams"] | None = Field(
        default=None, alias="actionHint"
    )


class LeagueLifecycleResponse(ApiModel):
    state: LeagueState
    allowed_transitions: list[LeagueState] = Field(alias="allowedTransitions")
    blockers: list[LeagueLifecycleBlocker] = Field(default_factory=list)


class TransitionLeagueStateRequest(ApiModel):
    target_state: LeagueState = Field(alias="targetState")


class LeagueAdminPanelResponse(ApiModel):
    league_id: str = Field(alias="leagueId")
    message: str
    rules: LeagueRulesResponse
    lifecycle: LeagueLifecycleResponse
    # True dopo almeno un salvataggio esplicito del regolamento, o a lega
    # avviata (attiva, conclusa, archiviata; Rosario 22/11): sblocca la tab
    # Inviti in Amministrazione (EP13 setup a tappe).
    configuration_saved: bool = Field(alias="configurationSaved")
    rating_variant: RatingVariantResponse | None = Field(default=None, alias="ratingVariant")


class LeagueMemberResponse(ApiModel):
    user_id: str = Field(alias="userId")
    display_name: str = Field(alias="displayName")
    avatar_url: str | None = Field(default=None, alias="avatarUrl")
    user_type: Literal["human", "ai"] = Field(alias="userType")
    role: Literal["member", "league_admin"]
    joined_at: datetime = Field(alias="joinedAt")
    # Valorizzata solo dagli endpoint di amministrazione lega.
    email: str | None = None


class TransferLeagueAdminRequest(ApiModel):
    """`keepCurrent=true`: chi trasferisce resta amministratore (co-amministratore)."""

    keep_current: bool = Field(default=False, alias="keepCurrent")


class ReplaceLeagueMemberRequest(ApiModel):
    """Chi subentra al posto del fantallenatore da sostituire."""

    new_user_id: UUID = Field(alias="newUserId")


class CreateLeagueInviteRequest(ApiModel):
    expires_in_days: int = Field(default=7, alias="expiresInDays")


class LeagueInviteResponse(ApiModel):
    id: str
    league_id: str = Field(alias="leagueId")
    status: Literal["active", "expired", "revoked"]
    expires_at: datetime = Field(alias="expiresAt")
    revoked_at: datetime | None = Field(default=None, alias="revokedAt")
    created_at: datetime = Field(alias="createdAt")


class CreateLeagueInviteResponse(LeagueInviteResponse):
    token: str
    code: str
    invite_url: str = Field(alias="inviteUrl")


class AcceptLeagueInviteRequest(ApiModel):
    token: str | None = Field(default=None, max_length=512)
    code: str | None = Field(default=None, max_length=32)


class AcceptLeagueInviteResponse(ApiModel):
    league_id: str = Field(alias="leagueId")
    league_name: str = Field(alias="leagueName")
    already_member: bool = Field(alias="alreadyMember")


class PendingInviteCountResponse(ApiModel):
    """Conteggio inviti nominativi realmente pendenti (EP13-P07).

    Volutamente separato dalle notifiche non lette: sono due grandezze con
    semantiche diverse e possono differire.
    """

    pending_invite_count: int = Field(alias="pendingInviteCount")


class FantasyCoachDirectoryItem(ApiModel):
    user_id: str = Field(alias="userId")
    display_name: str = Field(alias="displayName")
    # Per l'operatore sempre; per l'admin della lega solo se il fantallenatore è iscritto o
    # ha un invito nominativo della lega in corso o con risposta; `null` in tutti gli altri
    # casi (`can_see_coach_email`, decisione del 20/11). La ricerca per email resta esclusa (N2).
    email: str | None = None
    avatar_url: str | None = Field(default=None, alias="avatarUrl")
    nickname: str | None = None
    user_type: Literal["human", "ai"] = Field(alias="userType")
    available_for_invites: bool = Field(alias="availableForInvites")
    # True se è già iscritto a questa lega: resta in elenco, ma l'invito è disabilitato.
    in_league: bool = Field(alias="inLeague")
    # Allineato all'elenco utenti del pannello: anche account non verificati e l'admin stesso.
    email_verified: bool = Field(alias="emailVerified")
    is_self: bool = Field(alias="isSelf")
    named_invite_status: Literal["pending", "accepted", "declined", "revoked", "expired"] | None = (
        Field(default=None, alias="namedInviteStatus")
    )
    # Id dell'invito a cui si riferisce `namedInviteStatus` (nullo quando lo
    # stato è nullo): con stato `pending` permette all'admin di revocarlo.
    # Facoltativo, per non rompere i client che non lo conoscono.
    named_invite_id: str | None = Field(default=None, alias="namedInviteId")
    # Preview storico (EP13-P06): solo fatti osservabili. `None` quando il
    # dato non esiste — non va reso come zero.
    member_since: str | None = Field(default=None, alias="memberSince")
    concluded_leagues: int = Field(default=0, alias="concludedLeagues")
    best_position: int | None = Field(default=None, alias="bestPosition")
    history_summary: str = Field(default="Nessuna lega conclusa", alias="historySummary")


class CoachPlacementResponse(ApiModel):
    """Piazzamento in una lega conclusa, senza identificare la lega."""

    season_year: int = Field(alias="seasonYear")
    position: int
    participant_count: int = Field(alias="participantCount")
    played: int
    points: int
    fantasy_points: float = Field(alias="fantasyPoints")


class FantasyCoachProfileResponse(ApiModel):
    """Profilo storico limitato, accessibile a qualunque membro della lega.

    ``email`` segue la stessa regola della directory (vedi ``can_see_coach_email``):
    ``null`` per il partecipante normale e, per l'admin, per chi non ha legami con la lega.
    """

    user_id: str = Field(alias="userId")
    display_name: str = Field(alias="displayName")
    email: str | None = None
    avatar_url: str | None = Field(default=None, alias="avatarUrl")
    nickname: str | None = None
    user_type: Literal["human", "ai"] = Field(alias="userType")
    available_for_invites: bool = Field(alias="availableForInvites")
    named_invite_status: Literal["pending", "accepted", "declined", "revoked", "expired"] | None = (
        Field(default=None, alias="namedInviteStatus")
    )
    member_since: str | None = Field(default=None, alias="memberSince")
    concluded_leagues: int = Field(alias="concludedLeagues")
    best_position: int | None = Field(default=None, alias="bestPosition")
    history_summary: str = Field(alias="historySummary")
    placements: list[CoachPlacementResponse] = Field(default_factory=list)
    placements_page: int = Field(alias="placementsPage")
    placements_page_size: int = Field(alias="placementsPageSize")
    placements_total: int = Field(alias="placementsTotal")


class FantasyCoachDirectoryResponse(ApiModel):
    items: list[FantasyCoachDirectoryItem]
    page: int
    page_size: int = Field(alias="pageSize")
    total: int
    total_pages: int = Field(alias="totalPages")


class CreateNamedLeagueInviteRequest(ApiModel):
    recipient_user_id: UUID = Field(alias="recipientUserId")
    expires_in_days: int = Field(default=7, ge=1, le=30, alias="expiresInDays")


class NamedLeagueInviteResponse(ApiModel):
    id: str
    league_id: str = Field(alias="leagueId")
    league_name: str = Field(alias="leagueName")
    recipient_user_id: str = Field(alias="recipientUserId")
    recipient_display_name: str = Field(alias="recipientDisplayName")
    recipient_user_type: Literal["human", "ai"] = Field(alias="recipientUserType")
    status: Literal["pending", "accepted", "declined", "revoked", "expired"]
    expires_at: datetime = Field(alias="expiresAt")
    responded_at: datetime | None = Field(default=None, alias="respondedAt")
    created_at: datetime = Field(alias="createdAt")
    auto_accepted: bool = Field(default=False, alias="autoAccepted")


class RespondNamedLeagueInviteResponse(NamedLeagueInviteResponse):
    already_processed: bool = Field(alias="alreadyProcessed")


class LeagueCalendarMatchupResponse(ApiModel):
    slot_index: int = Field(alias="slotIndex")
    is_bye: bool = Field(alias="isBye")
    home_user_id: str = Field(alias="homeUserId")
    home_display_name: str = Field(alias="homeDisplayName")
    away_user_id: str | None = Field(default=None, alias="awayUserId")
    away_display_name: str | None = Field(default=None, alias="awayDisplayName")


class LeagueCalendarRoundResponse(ApiModel):
    round_number: int = Field(alias="roundNumber")
    matchups: list[LeagueCalendarMatchupResponse]


class LeagueCalendarSummaryResponse(ApiModel):
    message: str


class LeagueCalendarResponse(ApiModel):
    id: str
    league_id: str = Field(alias="leagueId")
    status: Literal["draft", "confirmed"]
    format: Literal["single_round_robin"]
    algorithm_version: str = Field(alias="algorithmVersion")
    participant_count: int = Field(alias="participantCount")
    round_count: int = Field(alias="roundCount")
    matchup_count: int = Field(alias="matchupCount")
    bye_count: int = Field(alias="byeCount")
    generated_at: datetime = Field(alias="generatedAt")
    confirmed_at: datetime | None = Field(default=None, alias="confirmedAt")
    rounds: list[LeagueCalendarRoundResponse]
    summary: LeagueCalendarSummaryResponse


class LeagueCalendarActionRequest(ApiModel):
    """Corpo facoltativo di «Genera» e «Conferma» calendario.

    ``force`` salta solo il prerequisito sulle rose (rose non in regola, per esempio oltre
    quota dopo un cambio di ruolo nel listone); gli altri restano bloccanti. Stessi permessi
    dell'azione: amministratore di lega o operatore.
    """

    force: bool = False


class CalendarRosterTeamIssuesResponse(ApiModel):
    """Una squadra con la rosa non pronta per il calendario e i problemi in breve."""

    team_id: str | None = Field(default=None, alias="teamId")
    team_name: str = Field(alias="teamName")
    issues: list[str]
    #: True se la squadra non può schierare la formazione finché la rosa non è sistemata
    #: (slot vuoti, meno di 3 campionati, squadra mancante). Con i soli esuberi di ruolo è
    #: False: si schiera senza di loro.
    lineup_blocked: bool = Field(default=False, alias="lineupBlocked")


class LeagueCalendarRosterCheckResponse(ApiModel):
    """Verifica delle rose prima di generare o confermare il calendario."""

    valid: bool
    teams: list[CalendarRosterTeamIssuesResponse]


class H2HMatchupScoreResponse(ApiModel):
    """Risultato H2H persistito sullo slot (EP07-05), esposto in lettura matchday."""

    home_score: float | None = Field(default=None, alias="homeScore")
    away_score: float | None = Field(default=None, alias="awayScore")
    home_fantasy_goals: int | None = Field(default=None, alias="homeFantasyGoals")
    away_fantasy_goals: int | None = Field(default=None, alias="awayFantasyGoals")
    outcome: Literal["home", "away", "draw"] | None = None
    result_final: bool = Field(alias="resultFinal")
    computed_at: datetime | None = Field(default=None, alias="computedAt")


class H2HCalendarMatchupResponse(ApiModel):
    slot_id: str = Field(alias="slotId")
    slot_index: int = Field(alias="slotIndex")
    is_bye: bool = Field(alias="isBye")
    home_user_id: str = Field(alias="homeUserId")
    home_display_name: str = Field(alias="homeDisplayName")
    # Separati da home/awayDisplayName (che già preferisce il nickname se
    # impostato): la UI vuole poter mostrare SOLO il nickname con fallback
    # esplicito al nome visualizzato.
    home_nickname: str | None = Field(default=None, alias="homeNickname")
    home_team_name: str | None = Field(default=None, alias="homeTeamName")
    home_avatar_url: str | None = Field(default=None, alias="homeAvatarUrl")
    away_user_id: str | None = Field(default=None, alias="awayUserId")
    away_display_name: str | None = Field(default=None, alias="awayDisplayName")
    away_nickname: str | None = Field(default=None, alias="awayNickname")
    away_team_name: str | None = Field(default=None, alias="awayTeamName")
    away_avatar_url: str | None = Field(default=None, alias="awayAvatarUrl")
    live: bool = False
    result: H2HMatchupScoreResponse | None = None
    # Mosse tattiche usate da ciascun allenatore. None finché il turno non è
    # iniziato (prima non esistono) o per un riposo: la UI allora non mostra il badge.
    home_moves_used: int | None = Field(default=None, alias="homeMovesUsed")
    away_moves_used: int | None = Field(default=None, alias="awayMovesUsed")
    max_moves: int | None = Field(default=None, alias="maxMoves")


class H2HCalendarRoundResponse(ApiModel):
    round_number: int = Field(alias="roundNumber")
    fantasy_round_id: str | None = Field(default=None, alias="fantasyRoundId")
    homologation_status: Literal["provisional", "homologated"] | None = Field(
        default=None, alias="homologationStatus"
    )
    european_turn_status: Literal["scheduled", "open", "locked", "skipped"] | None = Field(
        default=None, alias="europeanTurnStatus"
    )
    # Turno europeo antecedente alla creazione della lega: nessuno scontro,
    # la UI mostra un messaggio invece della lista match (§ numerazione condivisa).
    before_league_creation: bool = Field(default=False, alias="beforeLeagueCreation")
    # Numero vero del turno europeo che ospita la giornata e fine della sua finestra: servono
    # all'etichetta «Giornata 2 · Turno europeo 13» e a scartare i turni vecchi non chiusi.
    european_turn_number: int | None = Field(default=None, alias="europeanTurnNumber")
    window_end_at: datetime | None = Field(default=None, alias="windowEndAt")
    matchups: list[H2HCalendarMatchupResponse]


class H2HCalendarResponse(ApiModel):
    """Calendario H2H (confermato per tutti; bozza visibile solo all'admin)."""

    id: str
    league_id: str = Field(alias="leagueId")
    status: Literal["draft", "confirmed"]
    format: Literal["single_round_robin"]
    algorithm_version: str = Field(alias="algorithmVersion")
    participant_count: int = Field(alias="participantCount")
    round_count: int = Field(alias="roundCount")
    matchup_count: int = Field(alias="matchupCount")
    bye_count: int = Field(alias="byeCount")
    generated_at: datetime = Field(alias="generatedAt")
    confirmed_at: datetime | None = Field(default=None, alias="confirmedAt")
    live: bool
    rounds: list[H2HCalendarRoundResponse]
    summary: LeagueCalendarSummaryResponse


class H2HPlayerScoreResponse(ApiModel):
    athlete_id: str = Field(alias="athleteId")
    name: AthleteNameStr
    photo_url: str | None = Field(default=None, alias="photoUrl")
    role: Literal["P", "D", "C", "A"]
    fantasy_score: float | None = Field(default=None, alias="fantasyScore")
    base_score: float | None = Field(default=None, alias="baseScore")
    bonus_total: float = Field(default=0.0, alias="bonusTotal")
    malus_total: float = Field(default=0.0, alias="malusTotal")
    bonus_malus: list[dict[str, object]] = Field(default_factory=list, alias="bonusMalus")
    real_team_name: str | None = Field(default=None, alias="realTeamName")
    fixture_status: str | None = Field(default=None, alias="fixtureStatus")
    fixture_status_label: str = Field(default="Partita non associata", alias="fixtureStatusLabel")
    score_final: bool = Field(default=False, alias="scoreFinal")
    kickoff_at: datetime | None = Field(default=None, alias="kickoffAt")
    substituted_out_minute: int | None = Field(default=None, alias="substitutedOutMinute")
    substituted_in_minute: int | None = Field(default=None, alias="substitutedInMinute")
    is_effective_starter: bool = Field(alias="isEffectiveStarter")
    is_bench: bool = Field(alias="isBench")
    # Sostituzioni automatiche a turno concluso: sul titolare uscito chi è
    # entrato al suo posto, sul panchinaro entrato il titolare che sostituisce.
    replaced_by_athlete_id: str | None = Field(default=None, alias="replacedByAthleteId")
    replaced_by_name: str | None = Field(default=None, alias="replacedByName")
    entered_for_athlete_id: str | None = Field(default=None, alias="enteredForAthleteId")
    entered_for_name: str | None = Field(default=None, alias="enteredForName")
    probable_hint: Literal["starter", "bench", "unavailable"] | None = Field(
        default=None,
        alias="probableHint",
    )
    probable_note: str | None = Field(default=None, alias="probableNote")
    probable_absence: Literal["suspended", "injured", "other"] | None = Field(
        default=None,
        alias="probableAbsence",
    )
    # 1.5: assenza «in dubbio», stesso significato del campo di Formazione.
    probable_doubt: bool = Field(default=False, alias="probableDoubt")
    selection_blocked: bool = Field(default=False, alias="selectionBlocked")


class H2HSideLineupResponse(ApiModel):
    fantasy_team_id: str | None = Field(default=None, alias="fantasyTeamId")
    team_name: str | None = Field(default=None, alias="teamName")
    display_name: str = Field(alias="displayName")
    nickname: str | None = Field(default=None)
    module: str | None = None
    lineup_source: Literal["effective", "submitted", "none"] = Field(alias="lineupSource")
    total_score: float | None = Field(default=None, alias="totalScore")
    fantasy_goals: int | None = Field(default=None, alias="fantasyGoals")
    starters: list[H2HPlayerScoreResponse]
    bench: list[H2HPlayerScoreResponse]
    moves_used: int | None = Field(default=None, alias="movesUsed")
    max_moves: int | None = Field(default=None, alias="maxMoves")


class H2HMatchupDetailResponse(ApiModel):
    slot_id: str = Field(alias="slotId")
    league_id: str = Field(alias="leagueId")
    round_number: int = Field(alias="roundNumber")
    fantasy_round_id: str | None = Field(default=None, alias="fantasyRoundId")
    homologation_status: Literal["provisional", "homologated"] | None = Field(
        default=None, alias="homologationStatus"
    )
    european_turn_status: Literal["scheduled", "open", "locked", "skipped"] | None = Field(
        default=None, alias="europeanTurnStatus"
    )
    # «Giornata» della lega (1 = prima giornata del calendario) e numero vero del turno europeo.
    league_round_number: int | None = Field(default=None, alias="leagueRoundNumber")
    european_turn_number: int | None = Field(default=None, alias="europeanTurnNumber")
    live: bool
    is_bye: bool = Field(alias="isBye")
    # Tutte le partite del turno finite (sostituzioni automatiche applicate):
    # una squadra senza formazione fa 0 punti, non «deve ancora schierarla».
    round_concluded: bool = Field(default=False, alias="roundConcluded")
    home: H2HSideLineupResponse
    away: H2HSideLineupResponse | None = None
    result: H2HMatchupScoreResponse | None = None


class ComputeRoundResultsRequest(ApiModel):
    formula_version: str | None = Field(default=None, alias="formulaVersion")


class ComputeRoundResultsResponse(ApiModel):
    round_id: str = Field(alias="roundId")
    result_final: bool = Field(alias="resultFinal")
    matchups: int
    created: int
    updated: int
    unchanged: int
    skipped: int


class RoundMatchResultResponse(ApiModel):
    slot_index: int = Field(alias="slotIndex")
    home_membership_id: str = Field(alias="homeMembershipId")
    away_membership_id: str | None = Field(default=None, alias="awayMembershipId")
    home_score: float | None = Field(default=None, alias="homeScore")
    away_score: float | None = Field(default=None, alias="awayScore")
    home_fantasy_goals: int | None = Field(default=None, alias="homeFantasyGoals")
    away_fantasy_goals: int | None = Field(default=None, alias="awayFantasyGoals")
    outcome: str | None = None
    result_final: bool = Field(alias="resultFinal")
    computed_at: datetime | None = Field(default=None, alias="computedAt")


class ComputeStandingsResponse(ApiModel):
    league_id: str = Field(alias="leagueId")
    teams: int
    matches_considered: int = Field(alias="matchesConsidered")
    created: int
    updated: int
    unchanged: int
    removed: int


class CalendarWindowResponse(ApiModel):
    """Una finestra europea con verdetto di eleggibilità e motivo (EP13-P03)."""

    start_at: datetime = Field(alias="startAt")
    end_at: datetime = Field(alias="endAt")
    kind: str
    timezone: str
    fixture_count: int = Field(alias="fixtureCount")
    min_required: int = Field(alias="minRequired")
    eligible: bool
    reason: str | None = None


class CalendarPlannedRoundResponse(ApiModel):
    round_number: int = Field(alias="roundNumber")
    cycle_number: int = Field(alias="cycleNumber")
    cycle_round_number: int = Field(alias="cycleRoundNumber")
    window_start_at: datetime = Field(alias="windowStartAt")
    window_end_at: datetime = Field(alias="windowEndAt")
    window_kind: str = Field(alias="windowKind")


class LeagueCalendarPlanResponse(ApiModel):
    """Diagnostica amministrativa: cosa entra, cosa avanza e perché."""

    algorithm_version: str = Field(alias="algorithmVersion")
    participant_count: int = Field(alias="participantCount")
    cycle_length: int = Field(alias="cycleLength")
    cycle_count: int = Field(alias="cycleCount")
    round_count: int = Field(alias="roundCount")
    matchup_count: int = Field(alias="matchupCount")
    bye_count: int = Field(alias="byeCount")
    eligible_window_count: int = Field(alias="eligibleWindowCount")
    windows_fingerprint: str = Field(alias="windowsFingerprint")
    generatable: bool
    stale: bool
    rounds: list[CalendarPlannedRoundResponse]
    windows_used: list[CalendarWindowResponse] = Field(alias="windowsUsed")
    windows_discarded: list[CalendarWindowResponse] = Field(alias="windowsDiscarded")
    summary: str


class LeagueStandingResponse(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    team_name: str = Field(alias="teamName")
    # Proprietario della squadra fantasy: già visibile a ogni membro tramite
    # /leagues/{id}/membri, riusato qui per collegare la riga al fantallenatore.
    manager_user_id: str = Field(alias="managerUserId")
    manager_display_name: str | None = Field(default=None, alias="managerDisplayName")
    # Separato da managerDisplayName (che già preferisce il nickname se
    # impostato, via User.display_name): la UI vuole poter mostrare SOLO il
    # nickname con fallback esplicito al nome visualizzato, non il valore
    # già fuso.
    manager_nickname: str | None = Field(default=None, alias="managerNickname")
    manager_avatar_url: str | None = Field(default=None, alias="managerAvatarUrl")
    position: int
    played: int
    won: int
    drawn: int
    lost: int
    fantasy_goals_for: int = Field(alias="fantasyGoalsFor")
    fantasy_goals_against: int = Field(alias="fantasyGoalsAgainst")
    # Fantapunti aggregati (EP13-P02): distinti dai gol fantasy e dai punti
    # di classifica.
    fantasy_points_for: float = Field(default=0.0, alias="fantasyPointsFor")
    fantasy_points_against: float = Field(default=0.0, alias="fantasyPointsAgainst")
    points: int
    computed_at: datetime = Field(alias="computedAt")


class LeagueListoneOverrideResponse(ApiModel):
    role: Literal["P", "D", "C", "A"]
    effective_from_round: int | None = Field(alias="effectiveFromRound")
    pending: bool
    reason: str | None = None


class LeagueListoneEntryResponse(ApiModel):
    athlete_id: str = Field(alias="athleteId")
    canonical_name: AthleteNameStr = Field(alias="canonicalName")
    photo_url: str | None = Field(default=None, alias="photoUrl")
    season_year: int = Field(alias="seasonYear")
    official_role: Literal["P", "D", "C", "A"] = Field(alias="officialRole")
    effective_role: Literal["P", "D", "C", "A"] = Field(alias="effectiveRole")
    provider_position_raw: str | None = Field(default=None, alias="providerPositionRaw")
    mapping_version: str = Field(alias="mappingVersion")
    club_id: str | None = Field(default=None, alias="clubId")
    club_name: str | None = Field(default=None, alias="clubName")
    # Campionato del club nella stagione della lega, fra quelli scelti dalla lega: serve ai
    # filtri «Campionato» e «Squadra» della ricerca in Rosa (Rosario, 21/11). `None` se il
    # calciatore non ha club o il club non è in un campionato della lega in quella stagione.
    competition_id: str | None = Field(default=None, alias="competitionId")
    competition_name: str | None = Field(default=None, alias="competitionName")
    override: LeagueListoneOverrideResponse | None = None
    #: Valore di mercato in crediti di questa lega (budget della lega, almeno 1); ``None`` se il
    #: calciatore non è nel listone della stagione. Prezzo consigliato, non un minimo (1.3).
    market_value: int | None = Field(default=None, alias="marketValue")
    #: Media stagionale (in corso se ha almeno un voto, altrimenti la scorsa, es. «25/26»).
    season_average: AthleteSeasonAverageResponse | None = Field(default=None, alias="seasonAverage")


class SetLeagueRoleOverrideRequest(ApiModel):
    role: Literal["P", "D", "C", "A"]
    # Facoltativo: il turno corrente lo calcola il server; un valore più avanti rimanda
    # l'override, uno indietro non lo anticipa (QA 20-21/11).
    current_round: int | None = Field(default=None, ge=0, alias="currentRound")
    reason: NoNulStr | None = Field(default=None, max_length=240)


class LeagueListoneRefreshCounters(ApiModel):
    athletes_created: int = Field(alias="athletesCreated")
    athletes_updated: int = Field(alias="athletesUpdated")
    memberships_created: int = Field(alias="membershipsCreated")
    memberships_updated: int = Field(alias="membershipsUpdated")
    transfers_created: int = Field(alias="transfersCreated")
    listone_created: int = Field(alias="listoneCreated")
    listone_updated: int = Field(alias="listoneUpdated")
    listone_unchanged: int = Field(alias="listoneUnchanged")
    listone_skipped_unmapped: int = Field(alias="listoneSkippedUnmapped")
    #: Ruoli che il fornitore cambierebbe ma che restano quelli del listone (congelati).
    role_changes_skipped: int = Field(default=0, alias="roleChangesSkipped")
    #: Calciatori tolti dal listone (non più in una rosa del fornitore), release 1.4.
    listone_removed: int = Field(default=0, alias="listoneRemoved")
    catalog_synced: bool = Field(alias="catalogSynced")


class LeagueListoneRefreshResponse(ApiModel):
    season_year: int = Field(alias="seasonYear")
    mapping_version: str = Field(alias="mappingVersion")
    refreshed_at: datetime = Field(alias="refreshedAt")
    message: str
    counters: LeagueListoneRefreshCounters


class LeagueListoneRefreshJobResponse(ApiModel):
    job_id: str = Field(alias="jobId")
    status: str
    message: str


class LeagueListoneRefreshProgressResponse(ApiModel):
    job_id: str = Field(alias="jobId")
    league_id: str = Field(alias="leagueId")
    status: str
    percent: int
    stage: str
    message: str
    error_code: str | None = Field(default=None, alias="errorCode")
    result: LeagueListoneRefreshResponse | None = None
