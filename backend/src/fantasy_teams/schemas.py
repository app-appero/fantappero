"""HTTP schemas for fantasy teams, roster slots and credits (EP05-01/02/03/05)."""

from __future__ import annotations

from pydantic import Field

from app.text_validation import AthleteNameStr, NoNulStr, NoSurrogateStr
from auth.schemas import ApiModel
from market.valuation_schemas import AthleteCareerRowResponse, AthleteSeasonAverageResponse


class FantasyRosterSlotResponse(ApiModel):
    id: str
    slot_index: int = Field(alias="slotIndex")
    athlete_id: str | None = Field(default=None, alias="athleteId")
    athlete_name: AthleteNameStr | None = Field(default=None, alias="athleteName")
    photo_url: str | None = Field(default=None, alias="photoUrl")
    club_name: str | None = Field(default=None, alias="clubName")
    role: str | None = None
    purchase_credits: int | None = Field(default=None, alias="purchaseCredits")
    exceeds_role_quota: bool = Field(default=False, alias="exceedsRoleQuota")


class RosterCompositionLimitsResponse(ApiModel):
    roster_size: int = Field(alias="rosterSize")
    goalkeepers: int
    defenders: int
    midfielders: int
    forwards: int


class RosterCompositionCountsResponse(ApiModel):
    P: int = 0
    D: int = 0
    C: int = 0
    A: int = 0


class RosterCompositionIssueResponse(ApiModel):
    code: str
    message: str


class RosterUnderQuotaRoleResponse(ApiModel):
    """Un ruolo sotto la quota della lega: quanti calciatori ci sono e quanti ne prevede (1.5)."""

    role: str
    count: int
    quota: int


class RosterCompositionResponse(ApiModel):
    status: str
    filled_slots: int = Field(alias="filledSlots")
    competition_count: int = Field(alias="competitionCount")
    require_complete: bool = Field(alias="requireComplete")
    validated_at: str | None = Field(default=None, alias="validatedAt")
    limits: RosterCompositionLimitsResponse
    counts: RosterCompositionCountsResponse
    issues: list[RosterCompositionIssueResponse] = Field(default_factory=list)
    #: 1.5: ruoli sotto la quota della lega (es. 9 Centrocampisti su 11), anche a rosa alla
    #: misura. Solo un avviso in Rosa: non cambia formazione, esubero né sostituti. Campo in più,
    #: le app già installate lo ignorano.
    under_quota_roles: list[RosterUnderQuotaRoleResponse] = Field(
        default_factory=list, alias="underQuotaRoles"
    )


class FantasyTeamResponse(ApiModel):
    id: str
    league_id: str = Field(alias="leagueId")
    membership_id: str = Field(alias="membershipId")
    user_id: str = Field(alias="userId")
    user_type: str = Field(alias="userType")
    name: str
    roster_size: int = Field(alias="rosterSize")
    filled_slots: int = Field(alias="filledSlots")
    composition_status: str = Field(alias="compositionStatus")
    composition: RosterCompositionResponse | None = None
    slots: list[FantasyRosterSlotResponse] = Field(default_factory=list)


class FantasyTeamSummaryResponse(ApiModel):
    id: str
    league_id: str = Field(alias="leagueId")
    membership_id: str = Field(alias="membershipId")
    user_id: str = Field(alias="userId")
    user_type: str = Field(alias="userType")
    name: str
    roster_size: int = Field(alias="rosterSize")
    filled_slots: int = Field(alias="filledSlots")
    composition_status: str = Field(alias="compositionStatus")


class EnsureFantasyTeamsResponse(ApiModel):
    created: int
    existing: int
    teams: list[FantasyTeamSummaryResponse] = Field(default_factory=list)


class AssignRosterSlotRequest(ApiModel):
    athlete_id: NoNulStr = Field(alias="athleteId", min_length=1)
    purchase_credits: int = Field(alias="purchaseCredits", ge=0, le=2_147_483_647)


class RosterOccupancyEntryResponse(ApiModel):
    athlete_id: str = Field(alias="athleteId")
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    team_name: str = Field(alias="teamName")
    athlete_name: AthleteNameStr | None = Field(default=None, alias="athleteName")
    slot_index: int = Field(alias="slotIndex")
    purchase_credits: int | None = Field(default=None, alias="purchaseCredits")


class TeamRosterPlayerResponse(ApiModel):
    """Giocatore in rosa di una squadra, per UI scambi (EP08-05)."""

    athlete_id: str = Field(alias="athleteId")
    athlete_name: AthleteNameStr = Field(alias="athleteName")
    slot_index: int = Field(alias="slotIndex")
    purchase_credits: int | None = Field(default=None, alias="purchaseCredits")
    exceeds_role_quota: bool = Field(default=False, alias="exceedsRoleQuota")


class CreditAccountResponse(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    balance: int
    version: int
    reconstructed_balance: int = Field(alias="reconstructedBalance")


class CreditLedgerEntryResponse(ApiModel):
    id: str
    amount: int
    reason: str
    transaction_id: str = Field(alias="transactionId")
    balance_after: int = Field(alias="balanceAfter")
    note: str | None = None
    actor_id: str | None = Field(default=None, alias="actorId")
    created_at: str = Field(alias="createdAt")


class CreditLedgerListResponse(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    balance: int
    version: int
    entries: list[CreditLedgerEntryResponse] = Field(default_factory=list)


class AdminCreditMovementRequest(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId", min_length=1)
    amount: int = Field(ge=-10_000_000, le=10_000_000)
    transaction_id: NoNulStr = Field(alias="transactionId", min_length=1, max_length=128)
    note: NoNulStr | None = Field(default=None, max_length=255)


class RosterImportIssueResponse(ApiModel):
    code: str
    message: str
    severity: str


class RosterImportAthleteCandidateResponse(ApiModel):
    athlete_id: str = Field(alias="athleteId")
    provider_id: int = Field(alias="providerId")
    canonical_name: AthleteNameStr = Field(alias="canonicalName")
    # Per scegliere fra omonimi: ruolo nella lega (P/D/C/A), squadra e campionato.
    role: str | None = None
    club_name: str | None = Field(default=None, alias="clubName")
    competition_name: str | None = Field(default=None, alias="competitionName")


class RosterImportRowResponse(ApiModel):
    row_number: int = Field(alias="rowNumber")
    squadra: str
    provider_id: int | None = Field(default=None, alias="providerId")
    nome: str
    crediti: int | None = None
    status: str
    fantasy_team_id: str | None = Field(default=None, alias="fantasyTeamId")
    fantasy_team_name: str | None = Field(default=None, alias="fantasyTeamName")
    athlete_id: str | None = Field(default=None, alias="athleteId")
    athlete_name: AthleteNameStr | None = Field(default=None, alias="athleteName")
    slot_index: int | None = Field(default=None, alias="slotIndex")
    issues: list[RosterImportIssueResponse] = Field(default_factory=list)
    candidates: list[RosterImportAthleteCandidateResponse] = Field(default_factory=list)


class RosterImportPreviewResponse(ApiModel):
    import_id: str = Field(alias="importId")
    status: str
    file_sha256: str = Field(alias="fileSha256")
    original_filename: str | None = Field(default=None, alias="originalFilename")
    can_confirm: bool = Field(alias="canConfirm")
    row_count: int = Field(alias="rowCount")
    # Righe con errori bloccanti: i nomi ambigui non ci sono, sono avvisi da risolvere.
    error_count: int = Field(alias="errorCount")
    # Righe con un nome di più calciatori ancora senza scelta: bloccano la conferma
    # finché non si sceglie il candidato (`resolutions`), ma non sono errori.
    ambiguous_count: int = Field(default=0, alias="ambiguousCount")
    warning_count: int = Field(alias="warningCount")
    rows: list[RosterImportRowResponse] = Field(default_factory=list)
    confirmed_at: str | None = Field(default=None, alias="confirmedAt")
    # Solo per l'import massivo: nomi dei fogli che non combaciavano con nessun
    # allenatore della lega e sono stati ignorati. Vuoto per CSV e import singolo.
    skipped_sheets: list[str] = Field(default_factory=list, alias="skippedSheets")


class RosterImportResolutionItem(ApiModel):
    row_number: int = Field(alias="rowNumber", ge=2)
    athlete_id: NoNulStr = Field(alias="athleteId", min_length=1)


class RosterImportConfirmRequest(ApiModel):
    resolutions: list[RosterImportResolutionItem] = Field(default_factory=list)


class RosterImportTextPreviewRequest(ApiModel):
    # Il NUL nelle righe è già un errore di riga dell'anteprima; il surrogato
    # isolato invece faceva fallire l'encode con un 500 (QA 18/11).
    csv_text: NoSurrogateStr = Field(alias="csvText", min_length=1, max_length=512_000)


class RosterImportConfirmResponse(ApiModel):
    import_id: str = Field(alias="importId")
    status: str
    assigned_count: int = Field(alias="assignedCount")
    teams_touched: int = Field(alias="teamsTouched")
    confirmed_at: str = Field(alias="confirmedAt")
    preview: RosterImportPreviewResponse


class RosterOwnershipIntervalResponse(ApiModel):
    id: str
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    athlete_id: str = Field(alias="athleteId")
    athlete_name: AthleteNameStr | None = Field(default=None, alias="athleteName")
    slot_index: int = Field(alias="slotIndex")
    purchase_credits: int = Field(alias="purchaseCredits")
    acquired_at: str = Field(alias="acquiredAt")
    released_at: str | None = Field(default=None, alias="releasedAt")
    source: str
    active: bool


class RosterOwnershipHistoryResponse(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    intervals: list[RosterOwnershipIntervalResponse] = Field(default_factory=list)


class RosterAsOfSlotResponse(ApiModel):
    slot_index: int = Field(alias="slotIndex")
    athlete_id: str = Field(alias="athleteId")
    athlete_name: AthleteNameStr | None = Field(default=None, alias="athleteName")
    purchase_credits: int = Field(alias="purchaseCredits")
    acquired_at: str = Field(alias="acquiredAt")
    role: str | None = None


class RosterAsOfResponse(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    as_of: str = Field(alias="asOf")
    filled_slots: int = Field(alias="filledSlots")
    slots: list[RosterAsOfSlotResponse] = Field(default_factory=list)


class CreateRosterTurnSnapshotRequest(ApiModel):
    round_number: int = Field(alias="roundNumber", ge=1, le=2_147_483_647)


class RosterTurnSnapshotSummaryResponse(ApiModel):
    id: str
    league_id: str = Field(alias="leagueId")
    round_number: int = Field(alias="roundNumber")
    captured_at: str = Field(alias="capturedAt")
    entry_count: int = Field(alias="entryCount")
    actor_id: str | None = Field(default=None, alias="actorId")


class RosterTurnSnapshotEntryResponse(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    team_name: str = Field(alias="teamName")
    slot_index: int = Field(alias="slotIndex")
    athlete_id: str = Field(alias="athleteId")
    athlete_name: AthleteNameStr | None = Field(default=None, alias="athleteName")
    purchase_credits: int = Field(alias="purchaseCredits")
    role: str | None = None
    #: Collocazione nella formazione di quel turno: "starter" | "bench" | "tribuna";
    #: None se la squadra non ha schierato il calciatore (o non ha inviato la formazione).
    lineup_section: str | None = Field(default=None, alias="lineupSection")


class RosterTurnSnapshotDetailResponse(ApiModel):
    id: str
    league_id: str = Field(alias="leagueId")
    round_number: int = Field(alias="roundNumber")
    captured_at: str = Field(alias="capturedAt")
    entry_count: int = Field(alias="entryCount")
    actor_id: str | None = Field(default=None, alias="actorId")
    created: bool = False
    entries: list[RosterTurnSnapshotEntryResponse] = Field(default_factory=list)


class AthleteCardSeasonResponse(ApiModel):
    club_name: str = Field(alias="clubName")
    season_year: int = Field(alias="seasonYear")
    shirt_number: int | None = Field(default=None, alias="shirtNumber")
    position_raw: str | None = Field(default=None, alias="positionRaw")
    is_active: bool = Field(alias="isActive")


class AthleteCardTransferResponse(ApiModel):
    transfer_date: str = Field(alias="transferDate")
    from_club_name: str | None = Field(default=None, alias="fromClubName")
    to_club_name: str | None = Field(default=None, alias="toClubName")
    transfer_type: str = Field(alias="transferType")


class AthleteCardAssignmentResponse(ApiModel):
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    team_name: str = Field(alias="teamName")
    slot_index: int = Field(alias="slotIndex")
    purchase_credits: int | None = Field(default=None, alias="purchaseCredits")


class AthleteCardMatchRatingResponse(ApiModel):
    """Voto di UNA partita finita del calciatore, con la formula con cui è letto (1.6).

    Il voto segue la formula del turno di questa lega che contiene la partita (turno omologato,
    anche dopo «Ricalcola turno»); senza turno omologato è la formula predefinita. Le medie della
    scheda sono fatte con questi stessi voti.
    """

    fixture_id: str = Field(alias="fixtureId")
    kickoff_at: str | None = Field(default=None, alias="kickoffAt")
    #: Voto FantApperò della partita (``display``); ``null`` se non c'è un nostro voto.
    rating: float | None = None
    fantasy_score: float | None = Field(default=None, alias="fantasyScore")
    #: Formula con cui sono letti voto e fantavoto, es. «beta-v0.2». Sempre valorizzata.
    formula_version: str = Field(alias="formulaVersion")


class AthleteCardSeasonStatsResponse(ApiModel):
    """Statistiche del campionato corrente (solo partite finite o in corso)."""

    matches: int = 0
    goals: int = 0
    assists: int = 0
    average_rating: float | None = Field(default=None, alias="averageRating")
    fantasy_average: float | None = Field(default=None, alias="fantasyAverage")
    #: Una voce per ogni partita finita con minuti (le stesse di ``matches``), dalla più recente.
    match_ratings: list[AthleteCardMatchRatingResponse] = Field(
        default_factory=list, alias="matchRatings"
    )


class AthleteCardLiveResponse(ApiModel):
    """Voto attuale se la partita del calciatore è in corso."""

    score: float | None = None
    is_fantasy: bool = Field(default=False, alias="isFantasy")


class AthleteCardMatchupResponse(ApiModel):
    """Una partita del turno per il club del calciatore («Contro chi gioca»). Senza orario."""

    fixture_id: str = Field(alias="fixtureId")
    opponent_name: str = Field(alias="opponentName")
    #: ``home`` se il club del calciatore gioca in casa, ``away`` in trasferta.
    home_away: str = Field(alias="homeAway")
    #: ``scheduled`` (non iniziata o sospesa), ``live`` o ``finished``.
    status: str
    own_goals: int | None = Field(default=None, alias="ownGoals")
    opponent_goals: int | None = Field(default=None, alias="opponentGoals")
    minute: int | None = None


class AthleteCardResponse(ApiModel):
    """Scheda calciatore: anagrafica provider, stagioni, trasferimenti e rosa di lega."""

    athlete_id: str = Field(alias="athleteId")
    provider_id: int = Field(alias="providerId")
    canonical_name: AthleteNameStr = Field(alias="canonicalName")
    first_name: AthleteNameStr | None = Field(default=None, alias="firstName")
    last_name: AthleteNameStr | None = Field(default=None, alias="lastName")
    nationality: str | None = None
    birth_date: str | None = Field(default=None, alias="birthDate")
    age: int | None = None
    height: str | None = None
    weight: str | None = None
    injured: bool | None = None
    photo_url: str | None = Field(default=None, alias="photoUrl")
    club_name: str | None = Field(default=None, alias="clubName")
    shirt_number: int | None = Field(default=None, alias="shirtNumber")
    role: str | None = None
    effective_role: str | None = Field(default=None, alias="effectiveRole")
    provider_position_raw: str | None = Field(default=None, alias="providerPositionRaw")
    assignment: AthleteCardAssignmentResponse | None = None
    seasons: list[AthleteCardSeasonResponse] = Field(default_factory=list)
    transfers: list[AthleteCardTransferResponse] = Field(default_factory=list)
    season_stats: AthleteCardSeasonStatsResponse | None = Field(default=None, alias="seasonStats")
    live: AthleteCardLiveResponse | None = None
    #: «Contro chi gioca» (1.7): le partite del turno chiesto con ``?roundId=`` per il club del
    #: calciatore, una per partita. Lista vuota = il club non gioca in quel turno. ``None`` senza
    #: ``roundId``, con un turno di un'altra lega o se il club non è noto.
    matchups: list[AthleteCardMatchupResponse] | None = None
    #: Valore di mercato in crediti di questa lega (budget della lega, almeno 1); ``None`` se il
    #: calciatore non è nel listone della stagione. Prezzo consigliato, non un minimo (1.3).
    market_value: int | None = Field(default=None, alias="marketValue")
    #: Media stagionale (in corso se ha almeno un voto, altrimenti la scorsa, es. «25/26»).
    season_average: AthleteSeasonAverageResponse | None = Field(default=None, alias="seasonAverage")
    #: Storico (1.3): le due stagioni passate e quella in corso, dalla più recente; una riga per
    #: club + competizione. Porte inviolate solo dove note (portieri, stagione in corso).
    career: list[AthleteCareerRowResponse] = Field(default_factory=list)
