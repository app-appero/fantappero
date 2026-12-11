"""Percorsi di «Partite spostate» (patto: ``packages/contracts/src/movedFixtures.ts``).

- ``GET  /leagues/{leagueId}/partite-spostate``: i casi della lega (admin della lega).
- ``POST /leagues/{leagueId}/partite-spostate/{roundId}/decisione``: l'admin sceglie.
- ``GET  /leagues/{leagueId}/partite-spostate/stato``: stato leggero per i membri.

Ogni lettura valuta prima le scadenze («in pigro»): se l'admin non ha scelto in tempo, il caso
risulta già deciso dal sistema.
"""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from auth.dependencies import get_db_session
from auth.exceptions import AuthError
from authorization.context import LeagueAccess
from authorization.dependencies import require_league_permissions
from database.enums import Permission
from fantasy_turns.moved_fixtures import (
    CODE_ALREADY_DECIDED,
    CODE_CASE_NOT_FOUND,
    CODE_POLICY_UNAVAILABLE,
    MovedFixturesService,
)
from fantasy_turns.moved_fixtures_schemas import (
    MovedFixturesCaseResponse,
    MovedFixturesDecisionRequest,
    MovedFixturesListResponse,
    MovedFixturesStatusResponse,
)

router = APIRouter(prefix="/leagues", tags=["moved-fixtures"])

_ERROR_STATUS = {
    CODE_CASE_NOT_FOUND: status.HTTP_404_NOT_FOUND,
    CODE_ALREADY_DECIDED: status.HTTP_409_CONFLICT,
    CODE_POLICY_UNAVAILABLE: status.HTTP_409_CONFLICT,
}


def _error_response(exc: AuthError) -> JSONResponse:
    return JSONResponse(
        status_code=_ERROR_STATUS.get(exc.code, status.HTTP_400_BAD_REQUEST),
        content={"message": exc.message, "code": exc.code},
    )


@router.get("/{league_id}/partite-spostate", response_model=MovedFixturesListResponse)
def list_moved_fixtures(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    session: Session = Depends(get_db_session, scope="function"),
) -> MovedFixturesListResponse:
    """Le partite spostate fuori dal turno della lega, con la scelta e la scadenza."""
    service = MovedFixturesService(session)
    cases = service.list_cases(league_access.league.id, now=datetime.now(UTC))
    return MovedFixturesListResponse(cases=[service.to_response(case) for case in cases])


@router.get("/{league_id}/partite-spostate/stato", response_model=MovedFixturesStatusResponse)
def moved_fixtures_status(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MATCHDAY_VIEW)),
    session: Session = Depends(get_db_session, scope="function"),
) -> MovedFixturesStatusResponse:
    """Per i membri: ci sono partite spostate in attesa o già decise? (solo l'avviso)"""
    return MovedFixturesService(session).status_response(
        league_access.league.id, now=datetime.now(UTC)
    )


@router.post(
    "/{league_id}/partite-spostate/{round_id}/decisione",
    response_model=MovedFixturesCaseResponse,
)
def decide_moved_fixtures(
    round_id: UUID,
    payload: MovedFixturesDecisionRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_ADMIN)),
    session: Session = Depends(get_db_session, scope="function"),
) -> MovedFixturesCaseResponse | JSONResponse:
    """L'admin sceglie cosa fare. Una scelta già fatta non si cambia (409)."""
    service = MovedFixturesService(session)
    try:
        case = service.decide(league_access, round_id, payload.policy)
    except AuthError as exc:
        session.rollback()
        return _error_response(exc)
    return service.to_response(case)
