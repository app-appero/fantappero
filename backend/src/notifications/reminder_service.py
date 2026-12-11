"""Lineup deadline reminders: at-risk-of-missing-cutoff teams (EP09-02).

Reminds every fantasy team that has not yet submitted a lineup for a round
whose first lock is approaching, or whose lineup has lost a starter since (a player
who left the roster is removed and leaves an empty slot, see
``fantasy_lineups.departures``). Il blocco vero del turno è il primo calcio d'inizio
(``cutoff_at``) meno il margine di blocco della lega (decisione del 16/11): sia la finestra
sia il testo usano quell'orario, quindi non parte mai a formazione già bloccata, nemmeno
nei minuti fra il blocco e il calcio d'inizio (QA 20-21/11). Deduplicated per
``(round, team)`` so re-running the periodic task cannot double-send.

Il promemoria arriva qualche minuto DOPO «Turno aperto» dello stesso turno, non prima (QA del
10-11/12/2026, vedi ``TURN_OPENED_GAP``), senza mai saltare: aspetta al più
``TURN_OPENED_MAX_WAIT``.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from auth.models.user_profile import UserProfile
from database.enums import FantasyTurnStatus, LineupSlotKind, NotificationCategory
from fantasy_lineups.models import LineupPlayer, LineupSubmission
from fantasy_lineups.rules import DEFAULT_LINEUP_LOCK_MARGIN_MINUTES, STARTER_COUNT
from fantasy_lineups.validators import MAX_LINEUP_LOCK_MARGIN_MINUTES
from fantasy_teams.models import FantasyTeam
from fantasy_turns.models import FantasyRound
from fantasy_turns.rules import cutoff_inside_window
from leagues.calendar_round_mapping import resting_membership_ids
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from notifications.league_context import league_params, league_round_params
from notifications.league_events import TURN_NOTIFY_WINDOW, turn_opened_dedup_key
from notifications.models import Notification
from notifications.service import NotificationService

DEFAULT_TIMEZONE = "Europe/Rome"

#: «Scadenza formazione in arrivo» e «Turno aperto» partono entrambi quando il blocco entra nelle
#: ultime 24 ore, ma da due lavori diversi: questo promemoria ogni 15 minuti, «Turno aperto» dal
#: giro orario dei turni (`fantasy_turns.ensure_upcoming` → `notify_turns_locking_soon`) o
#: all'apertura del turno. Così la scadenza arrivava 12-17 minuti PRIMA del turno aperto (QA del
#: 10-11/12/2026). Il promemoria di un turno aspetta allora che «Turno aperto» di quel turno sia
#: partito da almeno questo tempo: arriva qualche minuto dopo, al giro successivo a quel punto.
TURN_OPENED_GAP = timedelta(minutes=5)
#: L'attesa vale solo nelle prime ore della finestra di «Turno aperto» (24 ore prima del blocco): se
#: il giro orario è fermo o in ritardo, o «Turno aperto» non parte per nessuno (preferenze), il
#: promemoria parte lo stesso, comunque più di 20 ore prima del blocco. Copre il giro orario
#: (un'ora) più la sua durata. Un promemoria più vicino al blocco non aspetta mai: non si perde.
TURN_OPENED_MAX_WAIT = timedelta(hours=2)


def _zone(timezone_name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(timezone_name or DEFAULT_TIMEZONE)
    except ZoneInfoNotFoundError:
        return ZoneInfo(DEFAULT_TIMEZONE)


def _format_local(moment: datetime, timezone_name: str | None) -> str:
    return moment.astimezone(_zone(timezone_name)).strftime("%d/%m/%Y %H:%M")


def _format_local_time(moment: datetime, timezone_name: str | None) -> str:
    """Solo l'ora («21:00»), per l'orario della partita accanto a quello del blocco."""
    return moment.astimezone(_zone(timezone_name)).strftime("%H:%M")


def round_first_lock(cutoff_at: datetime, margin_minutes: int | None) -> datetime:
    """Primo blocco reale del turno: primo calcio d'inizio meno il margine di lega."""
    margin = margin_minutes if margin_minutes is not None else DEFAULT_LINEUP_LOCK_MARGIN_MINUTES
    return cutoff_at - timedelta(minutes=margin)


class LineupReminderService:
    """Sends a single FORMAZIONE reminder per (round, team) before the first lock."""

    def __init__(self, session: Session) -> None:
        self._session = session
        self._notifications = NotificationService(session)

    def send_due_reminders(self, *, now: datetime, window_hours: int) -> dict[str, int]:
        window_end = now + timedelta(hours=window_hours)
        # Il margine di lega (al più MAX_LINEUP_LOCK_MARGIN_MINUTES) anticipa il blocco rispetto
        # al calcio d'inizio: si leggono i turni con il calcio d'inizio un po' oltre la finestra
        # e si tiene solo chi ha il blocco vero dentro la finestra e non ancora passato.
        candidates = self._session.execute(
            select(FantasyRound, LeagueRules.lineup_lock_margin_minutes)
            .outerjoin(LeagueRules, LeagueRules.league_id == FantasyRound.league_id)
            .where(
                FantasyRound.status == FantasyTurnStatus.OPEN,
                FantasyRound.cutoff_at.is_not(None),
                FantasyRound.cutoff_at > now,
                FantasyRound.cutoff_at
                <= window_end + timedelta(minutes=MAX_LINEUP_LOCK_MARGIN_MINUTES),
            )
        ).all()
        rounds: list[tuple[FantasyRound, datetime]] = []
        for round_, margin in candidates:
            assert round_.cutoff_at is not None
            # Un blocco fuori dalle date del turno viene da una partita spostata fuori turno
            # dal fornitore («Partite spostate», 2/12/2026): non è il blocco vero, niente avviso.
            if not cutoff_inside_window(
                round_.cutoff_at, round_.window_start_at, round_.window_end_at
            ):
                continue
            lock_at = round_first_lock(round_.cutoff_at, margin)
            if now < lock_at <= window_end:
                rounds.append((round_, lock_at))

        rounds_with_pending = 0
        rounds_waiting = 0
        sent = 0
        for round_, lock_at in rounds:
            teams = self._session.execute(
                select(
                    FantasyTeam.id,
                    LeagueMembership.user_id,
                    UserProfile.timezone,
                    FantasyTeam.membership_id,
                )
                .join(LeagueMembership, FantasyTeam.membership_id == LeagueMembership.id)
                .outerjoin(UserProfile, UserProfile.user_id == LeagueMembership.user_id)
                .where(FantasyTeam.league_id == round_.league_id)
            ).all()
            if not teams:
                continue

            team_ids = [row[0] for row in teams]
            # Una formazione a cui manca un titolare (chi è uscito dalla rosa viene tolto e il
            # suo posto resta vuoto, fantasy_lineups.departures) non è schierata: va ricordata
            # come una formazione mancante. Una formazione senza nessun giocatore conta come
            # prima (es. quella vuota creata a fine turno).
            starters = func.count(LineupPlayer.id).filter(
                LineupPlayer.slot_kind == LineupSlotKind.STARTER
            )
            submitted_team_ids = {
                team_id
                for team_id, starter_count, player_count in self._session.execute(
                    select(
                        LineupSubmission.fantasy_team_id,
                        starters,
                        func.count(LineupPlayer.id),
                    )
                    .outerjoin(LineupPlayer, LineupPlayer.submission_id == LineupSubmission.id)
                    .where(
                        LineupSubmission.round_id == round_.id,
                        LineupSubmission.fantasy_team_id.in_(team_ids),
                    )
                    .group_by(LineupSubmission.fantasy_team_id)
                ).all()
                if player_count == 0 or starter_count >= STARTER_COUNT
            }

            # Chi riposa nel turno non ha uno scontro da giocare né una formazione da salvare:
            # niente avviso (decisione di Rosario del 29/11, come per «Blocco formazione in
            # arrivo»). L'esclusione è per lega e per turno.
            resting = resting_membership_ids(
                self._session, league_id=round_.league_id, fantasy_round=round_
            )
            pending = [
                row for row in teams if row[0] not in submitted_team_ids and row[3] not in resting
            ]
            if not pending:
                continue
            rounds_with_pending += 1
            if self._waits_for_turn_opened(
                round_, lock_at=lock_at, now=now, user_ids=[row[1] for row in teams]
            ):
                rounds_waiting += 1
                continue

            for team_id, user_id, tz_name, _membership_id in pending:
                _, created = self._notifications.create_notification(
                    user_id=user_id,
                    category=NotificationCategory.FORMAZIONE,
                    template_key="formazione.scadenza_turno",
                    template_version=2,
                    params={
                        "round_number": round_.number,
                        **league_round_params(self._session, round_.league_id, round_.number),
                        "lock_local": _format_local(lock_at, tz_name),
                        **league_params(self._session, round_.league_id),
                    },
                    dedup_key=f"lineup_reminder:{round_.id}:{team_id}",
                )
                if created:
                    sent += 1

        return {
            "rounds_checked": len(rounds),
            "rounds_with_pending_teams": rounds_with_pending,
            "rounds_waiting_turn_opened": rounds_waiting,
            "reminders_sent": sent,
        }

    def _waits_for_turn_opened(
        self,
        round_: FantasyRound,
        *,
        lock_at: datetime,
        now: datetime,
        user_ids: list[UUID],
    ) -> bool:
        """Vero se il promemoria del turno aspetta ancora «Turno aperto» (vedi `TURN_OPENED_GAP`).

        Aspetta solo nelle prime `TURN_OPENED_MAX_WAIT` della finestra di «Turno aperto»: prima di
        quella finestra (promemoria con più di 24 ore di anticipo, se configurato così) e dopo non
        aspetta mai. Basta un «Turno aperto» del turno a un qualsiasi partecipante: partono tutti
        insieme, e chi lo ha spento nelle preferenze non deve ricevere il promemoria in ritardo.
        """
        opened_window_start = lock_at - TURN_NOTIFY_WINDOW
        if not opened_window_start <= now < opened_window_start + TURN_OPENED_MAX_WAIT:
            return False
        opened_at = self._session.scalar(
            select(func.min(Notification.created_at)).where(
                Notification.user_id.in_(user_ids),
                Notification.dedup_key.in_(
                    [turn_opened_dedup_key(round_.id, user_id) for user_id in user_ids]
                ),
            )
        )
        return opened_at is None or opened_at > now - TURN_OPENED_GAP
