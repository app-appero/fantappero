"""Schemi HTTP di «Partite spostate» (patto: ``packages/contracts/src/movedFixtures.ts``)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import Field

from auth.schemas import ApiModel

MovedFixturePolicyLiteral = Literal["play_now", "skip_turn", "exclude_players"]


class MovedFixtureItemResponse(ApiModel):
    fixture_id: str = Field(alias="fixtureId")
    home_name: str = Field(alias="homeName")
    away_name: str = Field(alias="awayName")
    competition_name: str | None = Field(default=None, alias="competitionName")
    #: Nuovo calcio d'inizio (ISO).
    kickoff_at: datetime = Field(alias="kickoffAt")


class MovedFixturesOptionResponse(ApiModel):
    policy: MovedFixturePolicyLiteral
    #: Falso se il server non può applicarla in questo caso (con il motivo in italiano).
    available: bool
    unavailable_reason: str | None = Field(default=None, alias="unavailableReason")


class MovedFixturesCaseResponse(ApiModel):
    #: Identificatore del caso = id del turno di lega.
    round_id: str = Field(alias="roundId")
    league_id: str = Field(alias="leagueId")
    round_number: int = Field(alias="roundNumber")
    #: «Giornata» della lega (1 = primo turno disputato dalla lega); ``None`` se non calcolabile.
    league_round_number: int | None = Field(default=None, alias="leagueRoundNumber")
    #: Date originali del turno (ISO).
    window_start: datetime = Field(alias="windowStart")
    window_end: datetime = Field(alias="windowEnd")
    detected_at: datetime = Field(alias="detectedAt")
    fixtures: list[MovedFixtureItemResponse] = Field(default_factory=list)
    status: Literal["pending", "decided"]
    policy: MovedFixturePolicyLiteral | None = None
    decided_at: datetime | None = Field(default=None, alias="decidedAt")
    decided_by_name: str | None = Field(default=None, alias="decidedByName")
    #: Vero se ha deciso il sistema (scelta di sicurezza) perché l'admin non ha scelto in tempo.
    auto_applied: bool = Field(alias="autoApplied")
    #: Entro quando l'admin può scegliere (ISO): primo calcio d'inizio spostato, meno il margine.
    deadline_at: datetime = Field(alias="deadlineAt")
    options: list[MovedFixturesOptionResponse] = Field(default_factory=list)


class MovedFixturesListResponse(ApiModel):
    cases: list[MovedFixturesCaseResponse] = Field(default_factory=list)


class MovedFixturesDecisionRequest(ApiModel):
    policy: MovedFixturePolicyLiteral


class MovedFixturesStatusCaseResponse(ApiModel):
    round_id: str = Field(alias="roundId")
    round_number: int = Field(alias="roundNumber")
    league_round_number: int | None = Field(default=None, alias="leagueRoundNumber")
    status: Literal["pending", "decided"]
    policy: MovedFixturePolicyLiteral | None = None
    fixtures_count: int = Field(alias="fixturesCount")


class MovedFixturesStatusResponse(ApiModel):
    """Stato leggero per i membri: ci sono partite spostate «in attesa» o già decise?"""

    pending_count: int = Field(alias="pendingCount")
    cases: list[MovedFixturesStatusCaseResponse] = Field(default_factory=list)
