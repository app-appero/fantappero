"""Contesto lega per le notifiche del mercato (id e nome nel testo e nel link)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from fantasy_turns.models import FantasyRound
from fantasy_turns.rules import ensure_utc, league_round_number
from leagues.models.league import League


def league_params(session: Session, league_id: UUID) -> dict[str, object]:
    """``league_id`` e ``league_name`` da mettere nei parametri di una notifica."""
    league = session.get(League, league_id)
    params: dict[str, object] = {"league_id": str(league_id)}
    if league is not None:
        params["league_name"] = league.name
    return params


def league_start_number(session: Session, league_id: UUID) -> int | None:
    """Numero del primo turno europeo che la lega ha disputato: il primo la cui finestra non è
    finita prima della creazione della lega. ``None`` se la lega non esiste o non ha turni."""
    league = session.get(League, league_id)
    if league is None:
        return None
    return session.scalar(
        select(func.min(FantasyRound.number)).where(
            FantasyRound.league_id == league_id,
            FantasyRound.window_end_at >= ensure_utc(league.created_at),
        )
    )


def league_round_number_for(
    session: Session, league_id: UUID, round_number: int | None
) -> int | None:
    """«Giornata» della lega di un turno europeo, con la stessa regola di sito e app
    (``fantasy_turns.rules.league_round_number``). ``None`` se non si può calcolare o se il turno
    è precedente alla lega: in quei casi il testo resta «turno N»."""
    if round_number is None:
        return None
    _, number = league_round_number(round_number, league_start_number(session, league_id))
    return number


def league_round_params(
    session: Session, league_id: UUID, round_number: int | None
) -> dict[str, object]:
    """``league_round_number`` da mettere nei parametri di una notifica che cita un turno."""
    return {"league_round_number": league_round_number_for(session, league_id, round_number)}
