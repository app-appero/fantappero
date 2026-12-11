"""HTTP routes for the sealed-bid initial auction session (EP08-01)."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from auth.dependencies import get_db_session
from auth.exceptions import AuthError, ValidationAuthError
from authorization.context import LeagueAccess
from authorization.dependencies import require_league_permissions
from database.enums import MarketSessionKind, Permission
from market.history_schemas import MarketHistoryListResponse
from market.history_service import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MarketHistoryService
from market.models import MarketSession
from market.schemas import (
    CreateMarketSessionRequest,
    MarketBidListResponse,
    MarketBidResponse,
    MarketGateResponse,
    MarketReleasePreviewResponse,
    MarketReleaseRequest,
    MarketReleaseResultResponse,
    MarketResolutionResponse,
    MarketSessionResponse,
    SetMarketGateRequest,
    SubmitMarketBidRequest,
)
from market.service import MarketService
from market.trade_replacement_schemas import (
    TradeReplacementCandidateListResponse,
    TradeReplacementPurchaseRequest,
    TradeReplacementPurchaseResponse,
    TradeReplacementStatusResponse,
)
from market.trade_replacement_service import (
    DEFAULT_CANDIDATE_LIMIT,
    MAX_CANDIDATE_LIMIT,
    TradeReplacementService,
)
from market.trade_schemas import (
    CounterTradeProposalRequest,
    CreateTradeProposalRequest,
    TradePreviewRequest,
    TradePreviewResponse,
    TradeProposalListResponse,
    TradeProposalResponse,
)
from market.trade_service import TradeService

router = APIRouter(prefix="/leagues", tags=["market"])


def _session_kind_guard(*, waiver: bool):
    """Le rotte /asta/ non servono sessioni degli svincoli e viceversa."""

    def guard(
        league_id: UUID,
        session_id: UUID,
        db: Session = Depends(get_db_session, scope="function"),
    ) -> None:
        market_session = db.get(MarketSession, session_id)
        if market_session is not None and market_session.league_id == league_id:
            is_waiver = market_session.kind == MarketSessionKind.WAIVER
            is_live = market_session.kind == MarketSessionKind.LIVE_AUCTION
            # Le rotte degli svincoli servono solo gli svincoli; quelle dell'asta a buste non
            # servono né gli svincoli né l'asta a rilanci (che ha i suoi comandi, es. "termina").
            wrong = (not is_waiver) if waiver else (is_waiver or is_live)
            if not wrong:
                return
            raise ValidationAuthError(
                "Sessione di mercato non trovata.", code="market_session_not_found"
            )

    return guard


_auction_session_only = _session_kind_guard(waiver=False)
_waiver_session_only = _session_kind_guard(waiver=True)


def _error_response(exc: AuthError) -> JSONResponse:
    return JSONResponse(
        status_code=status.HTTP_400_BAD_REQUEST,
        content={"message": exc.message, "code": exc.code},
    )


def get_market_service(
    session: Session = Depends(get_db_session, scope="function"),
) -> MarketService:
    return MarketService(session)


def get_trade_service(session: Session = Depends(get_db_session, scope="function")) -> TradeService:
    return TradeService(session)


def get_market_history_service(
    session: Session = Depends(get_db_session, scope="function"),
) -> MarketHistoryService:
    return MarketHistoryService(session)


def get_trade_replacement_service(
    session: Session = Depends(get_db_session, scope="function"),
) -> TradeReplacementService:
    return TradeReplacementService(session)


@router.get(
    "/{league_id}/mercato/stato",
    response_model=MarketGateResponse,
)
def get_market_gate(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.LEAGUE_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketGateResponse | JSONResponse:
    """Read whether the admin has opened the transfer window (rosa + asta)."""
    try:
        return service.get_gate(league_access)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/stato",
    response_model=MarketGateResponse,
)
def set_market_gate(
    body: SetMarketGateRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: MarketService = Depends(get_market_service),
) -> MarketGateResponse | JSONResponse:
    """Open or close rosa/auction transfers. Trades stay available either way."""
    try:
        return service.set_gate(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/asta/sessioni",
    response_model=MarketSessionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_auction_session(
    body: CreateMarketSessionRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: MarketService = Depends(get_market_service),
) -> MarketSessionResponse | JSONResponse:
    """Create the league's sealed-bid initial auction window (admin)."""
    try:
        return service.create_auction_session(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/asta/sessioni/{session_id}/chiudi",
    dependencies=[Depends(_auction_session_only)],
    response_model=MarketSessionResponse,
)
def close_auction_session(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: MarketService = Depends(get_market_service),
) -> MarketSessionResponse | JSONResponse:
    """Close a session before its scheduled deadline (admin)."""
    try:
        return service.close_session(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/asta/sessioni/{session_id}/risolvi",
    dependencies=[Depends(_auction_session_only)],
    response_model=MarketResolutionResponse,
)
def resolve_auction_session(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: MarketService = Depends(get_market_service),
) -> MarketResolutionResponse | JSONResponse:
    """Resolve a closed session: highest bid wins, ties reopen a tiebreak (admin)."""
    try:
        return service.resolve_session(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/mercato/asta/sessioni",
    response_model=list[MarketSessionResponse],
)
def list_auction_sessions(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> list[MarketSessionResponse]:
    """List auction sessions for the league (bid amounts stay sealed)."""
    return service.list_sessions(league_access, kind=MarketSessionKind.INITIAL_AUCTION)


@router.get(
    "/{league_id}/mercato/asta/sessioni/{session_id}",
    dependencies=[Depends(_auction_session_only)],
    response_model=MarketSessionResponse,
)
def get_auction_session(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketSessionResponse | JSONResponse:
    try:
        return service.get_session(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


@router.put(
    "/{league_id}/mercato/asta/sessioni/{session_id}/offerte/{athlete_id}",
    dependencies=[Depends(_auction_session_only)],
    response_model=MarketBidResponse,
)
def submit_auction_bid(
    session_id: UUID,
    athlete_id: UUID,
    body: SubmitMarketBidRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketBidResponse | JSONResponse:
    """Submit or replace the caller's sealed bid for one athlete (own team)."""
    try:
        return service.submit_bid(league_access, session_id, athlete_id, body)
    except AuthError as exc:
        return _error_response(exc)


@router.delete(
    "/{league_id}/mercato/asta/sessioni/{session_id}/offerte/{athlete_id}",
    dependencies=[Depends(_auction_session_only)],
    status_code=status.HTTP_204_NO_CONTENT,
    response_model=None,
)
def withdraw_auction_bid(
    session_id: UUID,
    athlete_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> None | JSONResponse:
    """Withdraw the caller's sealed bid before the session closes (own team)."""
    try:
        service.withdraw_bid(league_access, session_id, athlete_id)
        return None
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/mercato/asta/sessioni/{session_id}/offerte",
    dependencies=[Depends(_auction_session_only)],
    response_model=MarketBidListResponse,
)
def list_my_auction_bids(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketBidListResponse | JSONResponse:
    """List the caller's own sealed bids for a session (own team only)."""
    try:
        return service.list_my_bids(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


# -- Mercato svincolati: sealed-bid waiver window (EP08-03 / FR-MKT-01) ----------
# Shares the same session/bid mechanics as the initial auction above; each waiver
# bid additionally names the roster player the team commits to release if it wins.


@router.post(
    "/{league_id}/mercato/svincoli/sessioni",
    response_model=MarketSessionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_waiver_session(
    body: CreateMarketSessionRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: MarketService = Depends(get_market_service),
) -> MarketSessionResponse | JSONResponse:
    """Create the league's sealed-bid waiver window (admin)."""
    try:
        return service.create_waiver_session(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/svincoli/sessioni/{session_id}/chiudi",
    dependencies=[Depends(_waiver_session_only)],
    response_model=MarketSessionResponse,
)
def close_waiver_session(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: MarketService = Depends(get_market_service),
) -> MarketSessionResponse | JSONResponse:
    """Close a waiver session before its scheduled deadline (admin)."""
    try:
        return service.close_session(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/svincoli/sessioni/{session_id}/risolvi",
    dependencies=[Depends(_waiver_session_only)],
    response_model=MarketResolutionResponse,
)
def resolve_waiver_session(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: MarketService = Depends(get_market_service),
) -> MarketResolutionResponse | JSONResponse:
    """Resolve a closed waiver session: highest bid wins, ties reopen a tiebreak (admin)."""
    try:
        return service.resolve_session(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/mercato/svincoli/sessioni",
    response_model=list[MarketSessionResponse],
)
def list_waiver_sessions(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> list[MarketSessionResponse]:
    """List waiver sessions for the league (bid amounts stay sealed)."""
    return service.list_sessions(league_access, kind=MarketSessionKind.WAIVER)


@router.get(
    "/{league_id}/mercato/svincoli/sessioni/{session_id}",
    dependencies=[Depends(_waiver_session_only)],
    response_model=MarketSessionResponse,
)
def get_waiver_session(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketSessionResponse | JSONResponse:
    try:
        return service.get_session(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


@router.put(
    "/{league_id}/mercato/svincoli/sessioni/{session_id}/offerte/{athlete_id}",
    dependencies=[Depends(_waiver_session_only)],
    response_model=MarketBidResponse,
)
def submit_waiver_bid(
    session_id: UUID,
    athlete_id: UUID,
    body: SubmitMarketBidRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketBidResponse | JSONResponse:
    """Submit or replace the caller's sealed waiver bid, naming the release (own team)."""
    try:
        return service.submit_bid(league_access, session_id, athlete_id, body)
    except AuthError as exc:
        return _error_response(exc)


@router.delete(
    "/{league_id}/mercato/svincoli/sessioni/{session_id}/offerte/{athlete_id}",
    dependencies=[Depends(_waiver_session_only)],
    status_code=status.HTTP_204_NO_CONTENT,
    response_model=None,
)
def withdraw_waiver_bid(
    session_id: UUID,
    athlete_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> None | JSONResponse:
    """Withdraw the caller's sealed waiver bid before the session closes (own team)."""
    try:
        service.withdraw_bid(league_access, session_id, athlete_id)
        return None
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/mercato/svincoli/sessioni/{session_id}/offerte",
    dependencies=[Depends(_waiver_session_only)],
    response_model=MarketBidListResponse,
)
def list_my_waiver_bids(
    session_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketBidListResponse | JSONResponse:
    """List the caller's own sealed waiver bids for a session (own team only)."""
    try:
        return service.list_my_bids(league_access, session_id)
    except AuthError as exc:
        return _error_response(exc)


# -- Svincolo volontario e recupero crediti (EP08-04 / FR-MKT-02) ---------------


@router.get(
    "/{league_id}/mercato/svincolo/{slot_index}/anteprima",
    response_model=MarketReleasePreviewResponse,
)
def preview_voluntary_release(
    slot_index: int,
    reason: str = Query(alias="causa"),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketReleasePreviewResponse | JSONResponse:
    """Preview the credit refund for releasing the caller's own player before confirming."""
    try:
        return service.preview_release(league_access, slot_index, reason)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/svincolo/{slot_index}",
    response_model=MarketReleaseResultResponse,
)
def apply_voluntary_release(
    slot_index: int,
    body: MarketReleaseRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketService = Depends(get_market_service),
) -> MarketReleaseResultResponse | JSONResponse:
    """Release the caller's own player and apply the percentage-based credit refund."""
    try:
        return service.apply_release(
            league_access, slot_index, body.reason, expected_athlete_id=body.athlete_id
        )
    except AuthError as exc:
        return _error_response(exc)


# -- Scambi tra partecipanti: proposta (EP08-05 / FR-MKT-03) --------------------


@router.post(
    "/{league_id}/mercato/scambi/proposte",
    response_model=TradeProposalResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_trade_proposal(
    body: CreateTradeProposalRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    """Propose a trade to another team in the league (own team as proposer)."""
    try:
        return service.create_proposal(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/scambi/anteprima",
    response_model=TradePreviewResponse,
)
def preview_trade_proposal(
    body: TradePreviewRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradePreviewResponse | JSONResponse:
    """Rosa delle due squadre dopo uno scambio ancora da inviare (1.5, solo lettura)."""
    try:
        return service.preview_proposal(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/mercato/scambi/proposte",
    response_model=TradeProposalListResponse,
)
def list_trade_proposals(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalListResponse | JSONResponse:
    """List trade proposals sent or received by the caller's team."""
    try:
        return service.list_proposals(league_access)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/mercato/scambi/proposte/{proposal_id}",
    response_model=TradeProposalResponse,
)
def get_trade_proposal(
    proposal_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    try:
        return service.get_proposal(league_access, proposal_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/scambi/proposte/{proposal_id}/annulla",
    response_model=TradeProposalResponse,
)
def cancel_trade_proposal(
    proposal_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    """Withdraw the caller's own pending proposal before the recipient acts on it."""
    try:
        return service.cancel_proposal(league_access, proposal_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/scambi/proposte/{proposal_id}/accetta",
    response_model=TradeProposalResponse,
)
def accept_trade_proposal(
    proposal_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    """Accept a pending proposal (recipient only): re-validated and executed atomically."""
    try:
        return service.accept_proposal(league_access, proposal_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/scambi/proposte/{proposal_id}/rifiuta",
    response_model=TradeProposalResponse,
)
def reject_trade_proposal(
    proposal_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    """Reject a pending proposal (recipient only)."""
    try:
        return service.reject_proposal(league_access, proposal_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/scambi/proposte/{proposal_id}/controproponi",
    response_model=TradeProposalResponse,
    status_code=status.HTTP_201_CREATED,
)
def counter_trade_proposal(
    proposal_id: UUID,
    body: CounterTradeProposalRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    """Counter a pending proposal (recipient only): flips proposer/recipient roles."""
    try:
        return service.counter_proposal(league_access, proposal_id, body)
    except AuthError as exc:
        return _error_response(exc)


# -- Approvazione amministratore (EP08-07 / FR-MKT-03) --------------------------
# Only reachable when the league requires it (league_rules.require_trade_approval);
# otherwise accept_proposal executes the trade immediately and these never apply.


@router.post(
    "/{league_id}/mercato/scambi/proposte/{proposal_id}/amministrazione/approva",
    response_model=TradeProposalResponse,
)
def approve_trade_proposal(
    proposal_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    """Approve a trade awaiting admin sign-off: re-validated and executed atomically."""
    try:
        return service.approve_proposal(league_access, proposal_id)
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/scambi/proposte/{proposal_id}/amministrazione/rifiuta",
    response_model=TradeProposalResponse,
)
def reject_trade_proposal_admin(
    proposal_id: UUID,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_MANAGE)),
    service: TradeService = Depends(get_trade_service),
) -> TradeProposalResponse | JSONResponse:
    """Reject a trade awaiting admin sign-off."""
    try:
        return service.reject_admin_proposal(league_access, proposal_id)
    except AuthError as exc:
        return _error_response(exc)


# -- Sostituto dopo uno scambio sbilanciato (1.5, decisione del 25/11) ----------
# Solo completamento della rosa: niente blocco del mercato, solo il turno in corso.


@router.get(
    "/{league_id}/mercato/sostituti",
    response_model=TradeReplacementStatusResponse,
)
def get_trade_replacements(
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeReplacementService = Depends(get_trade_replacement_service),
) -> TradeReplacementStatusResponse | JSONResponse:
    """I sostituti che la mia squadra deve scegliere dopo uno scambio (ruoli, rosa, crediti)."""
    try:
        return service.get_status(league_access)
    except AuthError as exc:
        return _error_response(exc)


@router.get(
    "/{league_id}/mercato/sostituti/liberi",
    response_model=TradeReplacementCandidateListResponse,
)
def list_trade_replacement_candidates(
    role: str | None = Query(default=None, alias="ruolo", max_length=1),
    search: str | None = Query(default=None, alias="cerca", max_length=80),
    order: str = Query(default="valore", alias="ordine", max_length=20),
    limit: int = Query(
        default=DEFAULT_CANDIDATE_LIMIT, ge=1, le=MAX_CANDIDATE_LIMIT, alias="limite"
    ),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeReplacementService = Depends(get_trade_replacement_service),
) -> TradeReplacementCandidateListResponse | JSONResponse:
    """I calciatori liberi del ruolo che manca, con Valore (il prezzo) e media."""
    try:
        return service.list_candidates(
            league_access, role=role, search=search, order=order, limit=limit
        )
    except AuthError as exc:
        return _error_response(exc)


@router.post(
    "/{league_id}/mercato/sostituti/acquista",
    response_model=TradeReplacementPurchaseResponse,
)
def purchase_trade_replacement(
    body: TradeReplacementPurchaseRequest,
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: TradeReplacementService = Depends(get_trade_replacement_service),
) -> TradeReplacementPurchaseResponse | JSONResponse:
    """Compra il sostituto al suo Valore, anche a mercato chiuso (non a turno in corso)."""
    try:
        return service.purchase(league_access, body)
    except AuthError as exc:
        return _error_response(exc)


# -- Storico mercato (EP08-08 / FR-MKT-04) --------------------------------------


@router.get(
    "/{league_id}/mercato/storico",
    response_model=MarketHistoryListResponse,
)
def get_market_history(
    category: str | None = Query(default=None),
    fantasy_team_id: UUID | None = Query(default=None, alias="fantasyTeamId"),
    date_from: datetime | None = Query(default=None, alias="dateFrom"),
    date_to: datetime | None = Query(default=None, alias="dateTo"),
    page: int = Query(default=1, ge=1, le=100_000),
    page_size: int = Query(default=DEFAULT_PAGE_SIZE, ge=1, le=MAX_PAGE_SIZE, alias="pageSize"),
    league_access: LeagueAccess = Depends(require_league_permissions(Permission.MARKET_VIEW)),
    service: MarketHistoryService = Depends(get_market_history_service),
) -> MarketHistoryListResponse | JSONResponse:
    """Filterable, paginated market history: acquisti, svincoli, scambi e interventi manuali."""
    try:
        return service.list_history(
            league_access,
            category=category,
            fantasy_team_id=fantasy_team_id,
            date_from=date_from,
            date_to=date_to,
            page=page,
            page_size=page_size,
        )
    except AuthError as exc:
        return _error_response(exc)
