"""Schemi di «Ricalcola turno» (1.6): rispecchiano `packages/contracts/src/roundRecalc.ts`."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import Field, field_validator

from app.text_validation import NoNulStr
from auth.schemas import ApiModel


class RatingFormulaInfoResponse(ApiModel):
    version: str
    label: str
    description: str
    introduced_on: str = Field(alias="introducedOn")
    is_default: bool = Field(alias="isDefault")


class RatingFormulaListResponse(ApiModel):
    formulas: list[RatingFormulaInfoResponse]


class RecalcRoundRowResponse(ApiModel):
    key: str
    round_ids: list[str] = Field(alias="roundIds")
    league_ids: list[str] = Field(alias="leagueIds")
    leagues_count: int = Field(alias="leaguesCount")
    round_number: int | None = Field(alias="roundNumber")
    label: str
    window_start: datetime | None = Field(alias="windowStart")
    window_end: datetime | None = Field(alias="windowEnd")
    status: str
    can_recalc: bool = Field(alias="canRecalc")
    blocked_reason: str | None = Field(alias="blockedReason")
    #: `None` = mai calcolato; `"mixed"` = leghe con formule diverse.
    formula_version: str | None = Field(alias="formulaVersion")
    calculated_at: datetime | None = Field(alias="calculatedAt")


class RecalcRoundListResponse(ApiModel):
    rounds: list[RecalcRoundRowResponse]
    #: Con `leagueId`: la formula che la lega usa per i turni nuovi (la sua variante). Senza
    #: lega `None`: ogni lega ha la sua, nessuna formula è «in uso per i turni nuovi» di tutte.
    league_formula_version: str | None = Field(default=None, alias="leagueFormulaVersion")


class RoundRecalcRequest(ApiModel):
    round_ids: list[UUID] = Field(alias="roundIds", min_length=1, max_length=500)
    formula_version: str = Field(alias="formulaVersion", min_length=1, max_length=32)
    # Niente NUL né surrogati nel motivo (come per la correzione di un turno, QA 19/11).
    # Vuoto, mancante o di soli spazi NON si ferma qui (sarebbe «Dati non validi: reason.»): lo
    # rifiuta il percorso con il messaggio italiano `recalc_reason_required`.
    reason: NoNulStr = Field(default="", max_length=1000)

    @field_validator("reason")
    @classmethod
    def _reason_trimmed(cls, value: str) -> str:
        return value.strip()


class RoundRecalcJobResponse(ApiModel):
    job_id: str = Field(alias="jobId")
    status: str
    message: str


class RoundRecalcResultResponse(ApiModel):
    leagues: int
    rounds_considered: int = Field(alias="roundsConsidered")
    rounds_recalculated: int = Field(alias="roundsRecalculated")
    rounds_failed: int = Field(alias="roundsFailed")
    errors: list[dict[str, str]] = Field(default_factory=list)


class RoundRecalcProgressResponse(ApiModel):
    job_id: str = Field(alias="jobId")
    status: str
    percent: int
    stage: str
    message: str
    error_code: str | None = Field(default=None, alias="errorCode")
    result: RoundRecalcResultResponse | None = None


class RoundRecalcLogEntryResponse(ApiModel):
    id: str
    at: datetime
    #: Il turno di lega ricalcolato; `None` solo se il turno non esiste più.
    round_id: str | None = Field(alias="roundId")
    actor_name: str = Field(alias="actorName")
    league_id: str = Field(alias="leagueId")
    league_name: str = Field(alias="leagueName")
    round_number: int | None = Field(alias="roundNumber")
    from_version: str | None = Field(alias="fromVersion")
    to_version: str = Field(alias="toVersion")
    reason: str
    status: str
    message: str | None = None


class RoundRecalcLogResponse(ApiModel):
    entries: list[RoundRecalcLogEntryResponse]
