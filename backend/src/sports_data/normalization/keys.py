"""Stable provider_event_key composition (OQ-06 / G-05)."""

from __future__ import annotations

from typing import Any

#: Due righe gol dello stesso marcatore, nella stessa partita, a non più di questi minuti
#: (minuto totale = ``elapsed + extra``) sono lo STESSO gol ricodificato dal fornitore, non due
#: gol veri. La chiave di una riga (``event_provider_key``) contiene minuto, tempo di recupero,
#: dettaglio, marcatore e assistente: se il fornitore aggiunge o cambia l'assistente (stesso
#: minuto), cambia il tempo di recupero (90+1' → 90+2') o corregge il minuto di uno, la chiave
#: cambia e nasce una riga nuova. 1 minuto è il minimo che copre queste ricodifiche e quasi mai
#: inghiotte una doppietta vera: dopo un gol c'è il calcio d'inizio, quindi due gol dello stesso
#: giocatore stanno quasi sempre a molti minuti, e a 3-5 minuti sono due gol per il codice.
GOAL_RECODE_WINDOW_MINUTES = 1


def total_minute(elapsed: Any, extra: Any) -> int | None:
    """Minuto totale di un evento (``elapsed + extra``), ``None`` se il minuto non si sa."""
    return None if elapsed is None else elapsed + (extra or 0)


def same_goal_minute(first: int | None, second: int | None) -> bool:
    """I due minuti totali sono abbastanza vicini da essere lo stesso gol ricodificato.
    Con un minuto sconosciuto non si dice mai «stesso gol»: meglio un avviso in più che un
    gol vero ignorato."""
    if first is None or second is None:
        return False
    return abs(first - second) <= GOAL_RECODE_WINDOW_MINUTES


def _token(value: Any) -> str:
    if value is None:
        return "-"
    return str(value)


def event_provider_key(
    *,
    fixture_id: int,
    elapsed: Any,
    extra: Any,
    type_: Any,
    detail: Any,
    player_id: Any,
    assist_id: Any = None,
    role: str = "primary",
) -> str:
    """Compose a deterministic key for an events-endpoint row (or derived sibling).

    Provider does not expose a stable event id. Composition is the ACL key for
    idempotent upserts. Role distinguishes goal vs assist derived from the same row.
    """
    return "|".join(
        [
            "events",
            _token(fixture_id),
            _token(elapsed),
            _token(extra),
            _token(type_),
            _token(detail),
            _token(player_id),
            _token(assist_id),
            role,
        ]
    )


def stats_provider_key(
    *,
    fixture_id: int,
    kind: str,
    player_id: Any,
    ordinal: int = 0,
) -> str:
    """Compose a key for stats-only derived scoring events (e.g. penalty.saved)."""
    return "|".join(
        [
            "players",
            _token(fixture_id),
            kind,
            _token(player_id),
            _token(ordinal),
        ]
    )
