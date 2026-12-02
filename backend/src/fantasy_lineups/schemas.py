"""HTTP schemas for fantasy lineups (EP06-02 / EP06-03 / EP06-04 / EP06-05 / EP06-06)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field

from app.text_validation import AthleteNameStr
from auth.schemas import ApiModel

FantasyModuleLiteral = Literal[
    "3-4-3",
    "3-5-2",
    "4-3-3",
    "4-4-2",
    "4-5-1",
    "5-3-2",
    "5-4-1",
]


class LineupIssueResponse(ApiModel):
    code: str
    message: str


class ModuleCountsResponse(ApiModel):
    code: str
    goalkeepers: int
    defenders: int
    midfielders: int
    forwards: int


class LineupRosterPlayerResponse(ApiModel):
    athlete_id: str = Field(alias="athleteId")
    athlete_name: AthleteNameStr = Field(alias="athleteName")
    role: str | None = None
    slot_index: int = Field(alias="slotIndex")
    locked: bool = False
    lock_latched: bool = Field(default=False, alias="lockLatched")
    kickoff_at: datetime | None = Field(default=None, alias="kickoffAt")
    fixture_status: str | None = Field(default=None, alias="fixtureStatus")
    photo_url: str | None = Field(default=None, alias="photoUrl")
    # Squadra reale (nome del club): serve al client per la maglia dell'avatar.
    real_team_name: str | None = Field(default=None, alias="realTeamName")
    # Voto fantacalcistico del turno corrente (EP-formazione-voti): stesso
    # shape di `H2HPlayerScoreResponse` per riuso diretto degli helper di
    # rendering condivisi tra Formazione e Turni.
    fantasy_score: float | None = Field(default=None, alias="fantasyScore")
    base_score: float | None = Field(default=None, alias="baseScore")
    bonus_total: float = Field(default=0.0, alias="bonusTotal")
    malus_total: float = Field(default=0.0, alias="malusTotal")
    bonus_malus: list[dict[str, object]] = Field(default_factory=list, alias="bonusMalus")
    substituted_out_minute: int | None = Field(default=None, alias="substitutedOutMinute")
    substituted_in_minute: int | None = Field(default=None, alias="substitutedInMinute")
    fixture_status_label: str | None = Field(default=None, alias="fixtureStatusLabel")
    probable_hint: Literal["starter", "bench", "unavailable"] | None = Field(
        default=None,
        alias="probableHint",
    )
    probable_note: str | None = Field(default=None, alias="probableNote")
    probable_absence: Literal["suspended", "injured", "other"] | None = Field(
        default=None,
        alias="probableAbsence",
    )
    # 1.5: assenza «in dubbio» (Doubtful, Questionable, Day to day…): può giocare ed è
    # selezionabile. Campo nuovo e opzionale: ``probableHint`` resta "unavailable" per l'app 1.4.
    probable_doubt: bool = Field(default=False, alias="probableDoubt")
    selection_blocked: bool = Field(default=False, alias="selectionBlocked")
    # EP08-10: scambio accettato col ruolo già al completo — resta in rosa ma
    # non è schierabile finché l'allenatore non libera uno slot per quel ruolo.
    exceeds_role_quota: bool = Field(default=False, alias="exceedsRoleQuota")


class LineupPlayerResponse(ApiModel):
    athlete_id: str = Field(alias="athleteId")
    athlete_name: AthleteNameStr = Field(alias="athleteName")
    role: str
    slot_kind: str = Field(alias="slotKind")
    sort_order: int = Field(alias="sortOrder")


class SavedLineupResponse(ApiModel):
    id: str
    module: str
    revision: int
    submitted_at: datetime = Field(alias="submittedAt")
    # Formazione generata dall'automazione IA (EP13-P05 / ADR-0005).
    system_generated_ai: bool = Field(default=False, alias="systemGeneratedAi")
    ai_algorithm_version: str | None = Field(default=None, alias="aiAlgorithmVersion")
    ai_decided_at: datetime | None = Field(default=None, alias="aiDecidedAt")
    # Formazione sintetizzata dal motore di calcolo turno per assenza di
    # formazione umana entro la chiusura (EP-turni-calcolo) — distinto da
    # system_generated_ai (gestione IA di una squadra, non un fallback).
    auto_resolution_source: Literal["draft", "previous_round", "zero_fallback"] | None = Field(
        default=None, alias="autoResolutionSource"
    )
    starters: list[LineupPlayerResponse] = Field(default_factory=list)
    bench: list[LineupPlayerResponse] = Field(default_factory=list)


class PreviousLineupResponse(ApiModel):
    round_id: str = Field(alias="roundId")
    round_number: int = Field(alias="roundNumber")
    module: str
    starters: list[LineupPlayerResponse] = Field(default_factory=list)
    bench: list[LineupPlayerResponse] = Field(default_factory=list)


class LineupDraftResponse(ApiModel):
    module: str
    starter_athlete_ids: list[str] = Field(alias="starterAthleteIds")
    bench_athlete_ids: list[str] = Field(alias="benchAthleteIds")
    saved_at: datetime = Field(alias="savedAt")
    copy_source_round_id: str | None = Field(default=None, alias="copySourceRoundId")
    copy_source_round_number: int | None = Field(default=None, alias="copySourceRoundNumber")


class TacticalMoveResponse(ApiModel):
    sequence: int
    status: str
    used_at: datetime = Field(alias="usedAt")
    from_module: str = Field(alias="fromModule")
    to_module: str = Field(alias="toModule")


class LineupContextResponse(ApiModel):
    league_id: str = Field(alias="leagueId")
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    team_name: str = Field(alias="teamName")
    round_id: str = Field(alias="roundId")
    round_number: int = Field(alias="roundNumber")
    kind: str
    cutoff_at: datetime | None = Field(default=None, alias="cutoffAt")
    status: str
    effective_status: str = Field(alias="effectiveStatus")
    modification_allowed: bool = Field(alias="modificationAllowed")
    server_now: datetime = Field(alias="serverNow")
    max_automatic_substitutions: int = Field(alias="maxAutomaticSubstitutions")
    # Regola "panchina attiva" (distinta da maxAutomaticSubstitutions, che
    # resta solo il numero di cambi automatici): i primi benchActiveSize
    # posti di panchina devono garantire benchRoleQuota per ruolo. Esposti
    # così la UI non li hardcoda.
    bench_active_size: int = Field(alias="benchActiveSize")
    bench_role_quota: dict[str, int] = Field(alias="benchRoleQuota")
    lineup_lock_margin_minutes: int = Field(alias="lineupLockMarginMinutes")
    max_tactical_moves: int = Field(alias="maxTacticalMoves")
    tactical_moves_used: int = Field(alias="tacticalMovesUsed")
    tactical_moves_remaining: int = Field(alias="tacticalMovesRemaining")
    tactical_moves: list[TacticalMoveResponse] = Field(
        default_factory=list,
        alias="tacticalMoves",
    )
    modules: list[ModuleCountsResponse] = Field(default_factory=list)
    roster: list[LineupRosterPlayerResponse] = Field(default_factory=list)
    lineup: SavedLineupResponse | None = None
    previous_lineup: PreviousLineupResponse | None = Field(default=None, alias="previousLineup")
    draft: LineupDraftResponse | None = None
    copy_available: bool = Field(default=False, alias="copyAvailable")
    copy_issues: list[LineupIssueResponse] = Field(default_factory=list, alias="copyIssues")
    issues: list[LineupIssueResponse] = Field(default_factory=list)
    league_has_ai_manager: bool = Field(default=False, alias="leagueHasAiManager")
    # Chi oggi non si può schierare in questo turno (di sicuro senza voto: nessuna partita,
    # partita rinviata, assente confermato, partita spostata fuori turno): gli stessi
    # calciatori con ``selectionBlocked`` in ``roster``. Campo nuovo e opzionale.
    unavailable_athlete_ids: list[str] = Field(default_factory=list, alias="unavailableAthleteIds")
    # Perché, quando c'è un motivo tipizzato. Oggi solo ``fixture_moved``: il club del
    # calciatore ha la partita spostata dal fornitore fuori dalle date del turno
    # («Partite spostate», 2/12/2026). Campo nuovo e opzionale.
    unavailable_reasons: dict[str, Literal["fixture_moved"]] = Field(
        default_factory=dict, alias="unavailableReasons"
    )


class LineupLockCountdownResponse(ApiModel):
    """Prossimo blocco per-giocatore della squadra del chiamante (EP-turni-automazione).

    Leggero apposta: nessun round_id in input, nessuna rosa/moduli/mosse nel
    payload — pensato per un widget chiamato da ogni pagina (header globale),
    non per la schermata di editing formazione.
    """

    league_id: str = Field(alias="leagueId")
    round_id: str | None = Field(default=None, alias="roundId")
    round_number: int | None = Field(default=None, alias="roundNumber")
    round_status: str | None = Field(default=None, alias="roundStatus")
    state: Literal[
        "counting_down",
        "no_pending_lock",
        "turn_not_open",
        "no_roster",
        "no_active_turn",
    ]
    next_lock_at: datetime | None = Field(default=None, alias="nextLockAt")
    server_now: datetime = Field(alias="serverNow")


# Una rosa ha al più 35 calciatori: liste più lunghe sono richieste anomale, da respingere
# prima di prendere qualunque blocco sul database.
MAX_LINEUP_IDS = 40


class SaveLineupRequest(ApiModel):
    module: FantasyModuleLiteral
    starter_athlete_ids: list[UUID] = Field(alias="starterAthleteIds", max_length=MAX_LINEUP_IDS)
    bench_athlete_ids: list[UUID] = Field(alias="benchAthleteIds", max_length=MAX_LINEUP_IDS)


class SaveLineupDraftRequest(ApiModel):
    module: FantasyModuleLiteral
    starter_athlete_ids: list[str] = Field(alias="starterAthleteIds", max_length=MAX_LINEUP_IDS)
    bench_athlete_ids: list[str] = Field(alias="benchAthleteIds", max_length=MAX_LINEUP_IDS)


class ApplyBestLineupRequest(ApiModel):
    """Corpo opzionale di ``POST .../formazione/migliore``.

    ``mode="keep_module"`` (default, compatibile con le chiamate senza corpo
    già in uso): ottimizza la rosa sul modulo già impostato dall'utente.
    ``mode="best_module"``: prova anche tutti i moduli approvati e applica
    quello con il punteggio totale più alto tra i titolari, a parità di
    vincoli di blocco.
    """

    mode: Literal["keep_module", "best_module"] = Field(default="keep_module")
    #: Modulo scelto in questo momento dall'utente (anche non ancora salvato):
    #: con ``keep_module`` è quello su cui ottimizzare, non l'ultimo salvato.
    module: FantasyModuleLiteral | None = None


class ComputeEffectiveLineupsRequest(ApiModel):
    max_automatic_substitutions: int | None = Field(default=None, alias="maxAutomaticSubstitutions")


class ComputeEffectiveLineupsResponse(ApiModel):
    round_id: str = Field(alias="roundId")
    max_automatic_substitutions: int = Field(alias="maxAutomaticSubstitutions")
    teams: int
    created: int
    updated: int
    unchanged: int


class SubstitutionResponse(ApiModel):
    out_athlete_id: str = Field(alias="outAthleteId")
    in_athlete_id: str = Field(alias="inAthleteId")
    role: str
    order: int


class SkippedBenchCandidateResponse(ApiModel):
    athlete_id: str = Field(alias="athleteId")
    role: str | None = None
    reason: str


class EffectiveLineupResponse(ApiModel):
    id: str
    round_id: str = Field(alias="roundId")
    fantasy_team_id: str = Field(alias="fantasyTeamId")
    submission_id: str = Field(alias="submissionId")
    module: str
    module_valid: bool = Field(alias="moduleValid")
    max_automatic_substitutions: int = Field(alias="maxAutomaticSubstitutions")
    effective_starter_ids: list[str] = Field(alias="effectiveStarterIds")
    substitutions: list[SubstitutionResponse] = Field(default_factory=list)
    skipped: list[SkippedBenchCandidateResponse] = Field(default_factory=list)
    computed_at: datetime = Field(alias="computedAt")


class AiLineupTeamResultResponse(ApiModel):
    """Esito per una singola squadra IA (EP13-P05)."""

    fantasy_team_id: str = Field(alias="fantasyTeamId")
    fantasy_team_name: str = Field(default="", alias="fantasyTeamName")
    outcome: str
    message: str | None = None
    starters: int = 0
    used_fallback: bool = Field(default=False, alias="usedFallback")


class AiLineupRunResponse(ApiModel):
    """Esito del comando amministrativo di preview/ricalcolo formazioni IA."""

    round_id: str = Field(alias="roundId")
    algorithm_version: str = Field(alias="algorithmVersion")
    dry_run: bool = Field(alias="dryRun")
    teams: list[AiLineupTeamResultResponse] = Field(default_factory=list)
    summary: str
