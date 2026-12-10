"""Gol annullati dal VAR (fuorigioco, fallo, mano): via dagli eventi prima del punteggio.

Il fornitore (API-Football ``/fixtures/events``) racconta un gol annullato in
due modi:

* il gol sparisce dagli eventi alla sincronizzazione successiva e resta solo
  un evento ``Var`` (``"Goal Disallowed - offside"``, ``"Goal cancelled"``...);
* per un po' restano sia il ``Goal`` sia il ``Var`` che lo annulla.

Il primo caso è gestito dal ritiro degli eventi spariti (``fixtures.sync``);
il secondo qui: un ``Var`` di annullamento toglie il gol a cui si riferisce,
così non diventa né riga di cronologia attiva né evento di punteggio (gol,
assist, rigore segnato, autogol). Se il ``Var`` sparisce, o lo segue un
``"Goal confirmed"`` sullo stesso gol, il gol torna.

Abbinamento prudente: stesso calciatore, il gol non dopo il ``Var`` e al massimo
``VAR_WINDOW_MINUTES`` prima. Senza un gol abbinabile non si toglie nulla: meglio un bonus in
più segnalato dalle statistiche che un gol vero cancellato per errore (e un gol sparito dal
fornitore senza un ``Var`` abbinabile lo ritira comunque ``retract_missing_scoring_events``).

Il ripiego «stessa squadra» è più stretto ancora (29/11, Inter–Genoa: il ``Var`` nominava
Dimarco, il cui gol era già sparito dagli eventi, e annullava il gol valido di Thuram segnato
pochi minuti prima). Scatta solo se (a) il calciatore nominato dal ``Var`` non ha nessun gol in
quella partita (né negli eventi di adesso né nelle righe già salvate, attive o ritirate:
``known_scorer_ids``), perché se ce l'ha il ``Var`` parla del suo gol, anche se non c'è più; e
(b) nella finestra c'è UN SOLO gol della squadra: con due o più candidati non si indovina.
Un ``Var`` senza calciatore segue solo la regola (b).

Ultimo controllo, col risultato del fornitore (10/12, Alavés–Espanyol 2-2: cronologia «1-2»
perché un ``Var`` ha tolto il rigore del 90+4' di Toni Martínez, che SportAPI7 dà convalidato):
se dopo gli annullamenti una squadra ha meno gol negli eventi di quanti ne conta il risultato
(``team_goals``), i suoi gol annullati più recenti tornano validi, quanti ne mancano. Il
risultato del fornitore esclude già i gol annullati: in diretta, finché non scende, il gol
resta; alla lettura dopo, col risultato aggiornato, l'annullamento vale.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from typing import Any

VAR_WINDOW_MINUTES = 5
_GOAL_DETAILS = frozenset({"normal goal", "penalty", "own goal"})


def _text(value: Any) -> str:
    return value.strip().lower() if isinstance(value, str) else ""


def _as_int(value: Any) -> int | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _nested_id(row: Mapping[str, Any], key: str) -> int | None:
    block = row.get(key)
    return _as_int(block.get("id")) if isinstance(block, Mapping) else None


def _minute(row: Mapping[str, Any]) -> int | None:
    time_ = row.get("time")
    if not isinstance(time_, Mapping):
        return None
    elapsed = _as_int(time_.get("elapsed"))
    if elapsed is None:
        return None
    return elapsed + (_as_int(time_.get("extra")) or 0)


def is_goal_event(row: Mapping[str, Any]) -> bool:
    return _text(row.get("type")) == "goal" and _text(row.get("detail")) in _GOAL_DETAILS


def is_goal_disallowed_var(row: Mapping[str, Any]) -> bool:
    """``Var`` che annulla un gol: ``Goal Disallowed - …``, ``Goal cancelled``."""
    if _text(row.get("type")) != "var":
        return False
    detail = _text(row.get("detail"))
    return "goal" in detail and ("disallow" in detail or "cancel" in detail)


def is_goal_confirmed_var(row: Mapping[str, Any]) -> bool:
    return _text(row.get("type")) == "var" and _text(row.get("detail")).startswith("goal confirmed")


def disallowed_goal_indexes(
    raw_events: Sequence[Any],
    *,
    known_scorer_ids: Collection[int] = (),
    team_goals: Mapping[int, int] | None = None,
) -> set[int]:
    """Posizioni (in ``raw_events``) dei gol annullati da un evento ``Var``.

    ``known_scorer_ids``: provider id dei calciatori che hanno (avuto) un gol in questa
    partita nelle righe già salvate, attive o ritirate (lo dà ``fixtures.sync``). Insieme ai
    gol degli eventi passati qui serve a non usare il ripiego «stessa squadra» quando il ``Var``
    nomina un calciatore il cui gol è già sparito dagli eventi.

    ``team_goals``: gol di ogni squadra (provider id) nel risultato del fornitore; se c'è, un
    annullamento che porterebbe una squadra sotto il suo risultato non vale.
    """
    goals: list[tuple[int, int, int | None, int | None]] = []
    vars_: list[tuple[int, int, bool, int | None, int | None]] = []
    scorers: set[int] = {int(player) for player in known_scorer_ids}
    for index, row in enumerate(raw_events):
        if not isinstance(row, Mapping):
            continue
        if is_goal_event(row):
            scorer = _nested_id(row, "player")
            if scorer is not None:
                scorers.add(scorer)
        minute = _minute(row)
        if minute is None:
            continue
        player = _nested_id(row, "player")
        team = _nested_id(row, "team")
        if is_goal_event(row):
            goals.append((index, minute, player, team))
        elif is_goal_disallowed_var(row):
            vars_.append((minute, index, True, player, team))
        elif is_goal_confirmed_var(row):
            vars_.append((minute, index, False, player, team))

    cancelled: set[int] = set()
    for var_minute, _, cancels, var_player, var_team in sorted(vars_):
        in_window = [
            goal
            for goal in goals
            if goal[1] <= var_minute <= goal[1] + VAR_WINDOW_MINUTES
            and ((goal[0] not in cancelled) if cancels else (goal[0] in cancelled))
        ]
        by_player = [
            g
            for g in in_window
            if var_player is not None and g[2] is not None and g[2] == var_player
        ]
        by_team = [
            g for g in in_window if var_team is not None and g[3] is not None and g[3] == var_team
        ]
        if by_player:
            matches = by_player
        elif not cancels:
            # «Goal confirmed»: rimette un gol già annullato, il ripiego per squadra resta com'era.
            matches = by_team
        elif (var_player is None or var_player not in scorers) and len(by_team) == 1:
            # Annullamento: ripiego per squadra solo se il calciatore nominato non ha un gol suo
            # (il suo gol sarebbe già sparito) e il candidato è uno solo.
            matches = by_team
        else:
            matches = []
        if not matches:
            continue
        # Il gol più vicino al VAR (l'ultimo prima), a parità il primo in elenco.
        target = max(matches, key=lambda g: (g[1], -g[0]))[0]
        if cancels:
            cancelled.add(target)
        else:
            cancelled.discard(target)
    if team_goals and cancelled:
        cancelled = _keep_goals_the_score_counts(goals, cancelled, team_goals)
    return cancelled


def _keep_goals_the_score_counts(
    goals: Sequence[tuple[int, int, int | None, int | None]],
    cancelled: set[int],
    team_goals: Mapping[int, int],
) -> set[int]:
    """Rimette i gol annullati che il risultato del fornitore conta ancora (i più recenti)."""
    kept = set(cancelled)
    for team, score in team_goals.items():
        if score is None:
            continue
        team_rows = [goal for goal in goals if goal[3] == team]
        missing = int(score) - sum(1 for goal in team_rows if goal[0] not in kept)
        if missing <= 0:
            continue
        undone = sorted(
            (goal for goal in team_rows if goal[0] in kept), key=lambda g: (-g[1], g[0])
        )
        for goal in undone[:missing]:
            kept.discard(goal[0])
    return kept


#: Parole del fornitore -> motivo in italiano (stesso lessico di ``italianVarEventText`` in
#: ``packages/contracts``). Un motivo non riconosciuto non si inventa: la notifica lo omette.
_REASON_KEYWORDS: tuple[tuple[str, str], ...] = (
    ("offside", "fuorigioco"),
    ("handball", "fallo di mano"),
    ("hand ball", "fallo di mano"),
    ("hand-ball", "fallo di mano"),
    ("foul", "fallo"),
)


def disallowed_reason_it(detail: Any) -> str | None:
    """Motivo in italiano di un ``Var`` di annullamento (``"Goal Disallowed - offside"`` →
    ``"fuorigioco"``), o ``None`` se il fornitore non lo dice o non lo riconosciamo."""
    text = _text(detail)
    for keyword, reason in _REASON_KEYWORDS:
        if keyword in text:
            return reason
    return None


def goal_disallowed_reason(
    raw_events: Sequence[Any],
    *,
    player_provider_id: int | None,
    club_provider_id: int | None,
    minute: int | None,
) -> str | None:
    """Motivo (in italiano) con cui un ``Var`` ha annullato questo gol, se il fornitore lo dice.

    Serve alla notifica «Gol annullato» (gol già sparito dagli eventi, o ancora presente
    accanto al ``Var``): stesso abbinamento prudente di ``disallowed_goal_indexes``, cioè
    stesso calciatore (se no stessa squadra) e ``Var`` al massimo ``VAR_WINDOW_MINUTES`` dopo
    il gol; fra più ``Var`` vale il più vicino. Senza un ``Var`` abbinabile, ``None``.
    """
    if minute is None:
        return None
    candidates: list[tuple[int, bool, Mapping[str, Any]]] = []
    for row in raw_events:
        if not isinstance(row, Mapping) or not is_goal_disallowed_var(row):
            continue
        var_minute = _minute(row)
        if var_minute is None or not minute <= var_minute <= minute + VAR_WINDOW_MINUTES:
            continue
        same_player = (
            player_provider_id is not None and _nested_id(row, "player") == player_provider_id
        )
        same_team = club_provider_id is not None and _nested_id(row, "team") == club_provider_id
        if same_player or same_team:
            candidates.append((var_minute - minute, not same_player, row))
    if not candidates:
        return None
    # Prima chi corrisponde per calciatore, poi il più vicino al gol.
    best = min(candidates, key=lambda item: (item[1], item[0]))
    return disallowed_reason_it(best[2].get("detail"))


def goal_cancelled_by_var_of_player(
    raw_events: Sequence[Any],
    *,
    player_provider_id: int | None,
    minute: int | None,
) -> bool:
    """C'è un ``Var`` di annullamento di QUESTO calciatore (stesso id) fra il gol e i
    ``VAR_WINDOW_MINUTES`` minuti dopo: il gol è stato annullato, non ricodificato.

    Serve alla notifica «Gol annullato»: un gol annullato dal Var avvisa anche se lo stesso
    giocatore ha segnato subito dopo un altro gol (che non è un «sostituto» del primo). Solo
    per calciatore, mai per squadra (a differenza di ``goal_disallowed_reason``): è un segnale
    forte e preciso, e in dubbio si lascia la decisione al resto della logica."""
    if player_provider_id is None or minute is None:
        return False
    for row in raw_events:
        if not isinstance(row, Mapping) or not is_goal_disallowed_var(row):
            continue
        var_minute = _minute(row)
        if (
            var_minute is not None
            and minute <= var_minute <= minute + VAR_WINDOW_MINUTES
            and _nested_id(row, "player") == player_provider_id
        ):
            return True
    return False


def without_disallowed_goals(
    raw_events: Sequence[Any],
    *,
    known_scorer_ids: Collection[int] = (),
    team_goals: Mapping[int, int] | None = None,
) -> list[Any]:
    """Gli eventi senza i gol annullati dal VAR (gli eventi ``Var`` restano)."""
    cancelled = disallowed_goal_indexes(
        raw_events, known_scorer_ids=known_scorer_ids, team_goals=team_goals
    )
    if not cancelled:
        return list(raw_events)
    return [row for index, row in enumerate(raw_events) if index not in cancelled]
