"""«Partite spostate fuori dal turno» (caso «Turno 21» del 2/12/2026, richiesta di Rosario).

Il fornitore sposta una partita agganciata a un turno fuori dalle date del turno (due partite di
Liga dal 5-8 febbraio 2027 al 2 dicembre 2026). Prima di questa regola il blocco del turno si
calcolava dalla prima partita agganciata anche fuori finestra: il turno di febbraio si apriva e si
bloccava a dicembre.

Come funziona (docs/api/moved_fixtures.md):

- **Rilevamento e tenuta.** Una partita agganciata a un turno il cui calcio d'inizio cade fuori
  da [``window_start_at``, ``window_end_at``) è «spostata fuori finestra». Il rilevamento è
  idempotente e sta dentro la riconciliazione del blocco (``FantasyTurnService._reconcile_cutoff``,
  chiamata anche dal giro orario «Sincronizza turni» e quando si legge o si salva una formazione).
  La partita esce subito dal turno (``excluded_at`` con motivo ``moved_out``, segno
  ``moved_out_at``): così il blocco si ricalcola sulle sole partite dentro la finestra, il turno
  non si apre e non avvisa per colpa sua, e i giocatori dei suoi club non si possono schierare
  conoscendo già i loro voti. È la scelta di sicurezza: se nessuno decide, resta così.
- **Un caso per turno di lega** (``MovedFixtureCase``): ``pending`` finché l'admin della lega
  sceglie una ``MovedFixturePolicy``; se non sceglie entro ``deadline_at`` (primo calcio d'inizio
  spostato meno il margine di blocco della lega) il sistema applica ``exclude_players``.
  La scadenza si valuta «in pigro»: a ogni lettura del caso, a ogni riconciliazione del turno
  (anche leggendo o salvando una formazione) e nel giro orario, senza un job al minuto.
- **Scelte.** L'elenco ``options[]`` ha due scelte, ``skip_turn`` e ``exclude_players``.
  ``play_now`` («Schiera subito») **non si usa** (decisione di Rosario, 3/12/2026: problema col
  mercato aperto): resta nel tipo del patto ma l'elenco non lo contiene e una scelta ``play_now``
  è 409 «non disponibile». ``exclude_players`` è sempre disponibile. ``skip_turn`` («Salta il
  turno», ``moved_fixtures_skip``) rinomina solo il turno in «saltato», senza spostare niente:
  è disponibile finché il turno non è iniziato. Dopo la scadenza automatica
  (``exclude_players`` applicato dal sistema) l'admin può ancora scegliere «Salta il turno», una
  sola volta, finché il turno non è iniziato.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from auth.exceptions import ValidationAuthError
from auth.models.user import User
from authorization.context import LeagueAccess
from database.enums import (
    FantasyRoundFixtureReason,
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
    LeagueAuditAction,
)
from fantasy_lineups.rules import DEFAULT_LINEUP_LOCK_MARGIN_MINUTES
from fantasy_turns.models import FantasyRound, FantasyRoundFixture, MovedFixtureCase
from fantasy_turns.moved_fixtures_schemas import (
    MovedFixtureItemResponse,
    MovedFixturesCaseResponse,
    MovedFixturesOptionResponse,
    MovedFixturesStatusCaseResponse,
    MovedFixturesStatusResponse,
)
from fantasy_turns.moved_fixtures_skip import (
    POLICY as SKIP_POLICY,
)
from fantasy_turns.moved_fixtures_skip import (
    REASON_ALREADY_DECIDED,
    apply_skip,
    skip_blocker,
)
from fantasy_turns.rules import (
    INACTIVE_FIXTURE_STATUSES,
    STARTED_FIXTURE_STATUSES,
    ensure_utc,
)
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_rules import LeagueRules
from notifications.league_context import league_round_number_for
from notifications.league_events import (
    notify_moved_fixtures_decided,
    notify_moved_fixtures_detected,
)
from observability.context import get_correlation_id
from observability.logging import get_logger
from observability.metrics import get_metrics
from sports_data.catalog.models import SportSeason
from sports_data.fixtures.models import Fixture

logger = get_logger(__name__)

MovedFixturePolicy = Literal["play_now", "skip_turn", "exclude_players"]

#: Le scelte che si elencano (e si mostrano), nell'ordine del patto dei dati
#: (``packages/contracts/src/movedFixtures.ts``). ``play_now`` non c'è: non si usa per ora.
POLICIES: tuple[MovedFixturePolicy, ...] = ("skip_turn", "exclude_players")
#: Scelta di sicurezza quando l'admin non decide in tempo.
DEFAULT_POLICY: MovedFixturePolicy = "exclude_players"
#: Scelte che il server applica con una scrittura semplice; ``skip_turn`` ha il suo percorso.
IMPLEMENTED_POLICIES: frozenset[str] = frozenset({"exclude_players"})

STATUS_PENDING = "pending"
STATUS_DECIDED = "decided"

POLICY_LABELS: dict[str, str] = {
    "skip_turn": "Salta il turno",
    "exclude_players": "Escludi quei giocatori",
}

#: Risposta 409 a una scelta che non si usa (``play_now``).
UNAVAILABLE_POLICY_TEXT = "Questa scelta non è disponibile per questo turno."
#: Motivo mostrato in Formazione per chi non si può schierare (patto: ``unavailableInfo``).
UNAVAILABLE_CODE: Literal["fixture_moved"] = "fixture_moved"
UNAVAILABLE_NOTE = (
    "La partita del suo club è stata spostata fuori da questo turno: "
    "non conta qui e non si può schierare."
)

#: Chiave di ``Session.info``: turni già riconciliati in questa richiesta (con partite spostate?).
_HELD_CACHE_KEY = "moved_fixtures_held"

CODE_CASE_NOT_FOUND = "moved_fixtures_case_not_found"
CODE_ALREADY_DECIDED = "moved_fixtures_already_decided"
CODE_POLICY_UNAVAILABLE = "moved_fixtures_policy_unavailable"


def kickoff_outside_window(
    kickoff_at: datetime, window_start_at: datetime, window_end_at: datetime
) -> bool:
    kickoff = ensure_utc(kickoff_at)
    return not (ensure_utc(window_start_at) <= kickoff < ensure_utc(window_end_at))


def is_moved_out_of_window(
    *,
    kickoff_at: datetime | None,
    status_short: str | None,
    lock_latched_at: datetime | None,
    window_start_at: datetime,
    window_end_at: datetime,
    now: datetime,
) -> bool:
    """Partita agganciata il cui calcio d'inizio (futuro) cade fuori dalle date del turno.

    Non si considerano: partite senza data, rinviate/annullate (le gestisce «Escludi partite
    non disputate»), già iniziate o concluse, già bloccate e con il calcio d'inizio già passato
    (non sono «spostate»: valgono le regole del blocco).
    """
    if kickoff_at is None or lock_latched_at is not None:
        return False
    status = (status_short or "").strip().upper()
    if status in INACTIVE_FIXTURE_STATUSES or status in STARTED_FIXTURE_STATUSES:
        return False
    if ensure_utc(kickoff_at) <= ensure_utc(now):
        return False
    return kickoff_outside_window(kickoff_at, window_start_at, window_end_at)


@dataclass
class HoldResult:
    """Esito del rilevamento in una riconciliazione del turno."""

    #: Qualcosa è cambiato nel database (partite segnate, caso creato o deciso, ripristino).
    changed: bool = False
    #: Partite segnate come spostate in questo passaggio.
    newly_moved: list[FantasyRoundFixture] = field(default_factory=list)
    case: MovedFixtureCase | None = None


def _fixture_label(link: FantasyRoundFixture) -> str:
    fixture = link.fixture
    home = fixture.home_club.name if fixture is not None and fixture.home_club else "?"
    away = fixture.away_club.name if fixture is not None and fixture.away_club else "?"
    return f"{home}–{away}"


class MovedFixturesService:
    """Rilevamento, scelta e lettura dei casi «partite spostate»."""

    def __init__(self, session: Session) -> None:
        self._session = session

    # ------------------------------------------------------------------
    # Rilevamento e tenuta (dentro la riconciliazione del turno)
    # ------------------------------------------------------------------

    def hold(
        self,
        fantasy_round: FantasyRound,
        links: list[FantasyRoundFixture],
        *,
        now: datetime,
        actor_id: UUID | None,
    ) -> HoldResult:
        """Rileva le partite spostate fuori finestra e le tiene fuori dal turno. Idempotente.

        ``links`` sono tutti i collegamenti del turno, con la partita già caricata. Non fa
        commit: lo fa il chiamante (la riconciliazione del blocco).

        Un turno normale (nessuna partita spostata) non costa nessuna query in più: il caso si
        legge solo se il turno ha già partite con il segno ``moved_out_at``. Il risultato resta
        in ``session.info`` per la lettura di Formazione nella stessa richiesta.
        """
        result = self._hold(fantasy_round, links, now=now, actor_id=actor_id)
        held: dict[UUID, bool] = self._session.info.setdefault(_HELD_CACHE_KEY, {})
        held[fantasy_round.id] = any(link.moved_out_at is not None for link in links)
        return result

    def _hold(
        self,
        fantasy_round: FantasyRound,
        links: list[FantasyRoundFixture],
        *,
        now: datetime,
        actor_id: UUID | None,
    ) -> HoldResult:
        result = HoldResult()
        case = (
            self._session.get(MovedFixtureCase, fantasy_round.id)
            if any(link.moved_out_at is not None for link in links)
            else None
        )
        result.case = case

        # La scadenza si valuta sempre, anche se il turno non è più modificabile.
        if case is not None and self.apply_due(case, now=now, fantasy_round=fantasy_round):
            result.changed = True

        if not self._round_can_have_moved_fixtures(fantasy_round, now=now):
            return result

        if case is not None and case.status == STATUS_PENDING:
            if self._restore_returned_fixtures(fantasy_round, links, case=case, now=now):
                result.changed = True
                case = self._session.get(MovedFixtureCase, fantasy_round.id)
                result.case = case

        for link in links:
            if link.excluded_at is not None or link.moved_out_at is not None:
                continue
            fixture = link.fixture
            if fixture is None or not is_moved_out_of_window(
                kickoff_at=fixture.kickoff_at,
                status_short=fixture.status_short,
                lock_latched_at=link.lock_latched_at,
                window_start_at=fantasy_round.window_start_at,
                window_end_at=fantasy_round.window_end_at,
                now=now,
            ):
                continue
            link.excluded_at = now
            link.excluded_by_user_id = None
            link.included_reason = FantasyRoundFixtureReason.MOVED_OUT
            link.moved_out_at = now
            result.newly_moved.append(link)

        if not result.newly_moved:
            if case is not None and case.status == STATUS_PENDING:
                # Il fornitore ha spostato di nuovo la partita: la scadenza segue il nuovo orario.
                deadline = self._deadline(links, margin_minutes=self._lock_margin(case.league_id))
                if deadline is not None and ensure_utc(deadline) != ensure_utc(case.deadline_at):
                    case.deadline_at = deadline
                    result.changed = True
                    self._session.flush()
            return result
        result.changed = True
        self._session.flush()

        margin = self._lock_margin(fantasy_round.league_id)
        deadline = self._deadline(links, margin_minutes=margin)
        assert deadline is not None
        if case is None:
            case = self._session.get(MovedFixtureCase, fantasy_round.id)
        if case is None:
            case = MovedFixtureCase(
                round_id=fantasy_round.id,
                league_id=fantasy_round.league_id,
                detected_at=now,
                status=STATUS_PENDING,
                auto_applied=False,
                deadline_at=deadline,
            )
            try:
                with self._session.begin_nested():
                    self._session.add(case)
                    self._session.flush()
            except IntegrityError:
                # Un'altra richiesta (giro orario e lettura di Formazione in contemporanea) ha
                # creato lo stesso caso un attimo prima: è già registrato e già notificato.
                existing = self._session.get(MovedFixtureCase, fantasy_round.id)
                result.case = existing
                return result
            result.case = case
            self._audit(
                league_id=fantasy_round.league_id,
                actor_id=actor_id,
                action=LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED,
                details={
                    "roundId": str(fantasy_round.id),
                    "number": fantasy_round.number,
                    "fixtureIds": [str(link.fixture_id) for link in result.newly_moved],
                    "deadlineAt": deadline.isoformat(),
                },
            )
            get_metrics().incr("fantasy_turn_moved_fixtures_total", labels={"result": "detected"})
            logger.info(
                "fantasy_turn_moved_fixtures_detected",
                extra={
                    "league_id": str(fantasy_round.league_id),
                    "round_id": str(fantasy_round.id),
                    "fixture_count": len(result.newly_moved),
                },
            )
            if ensure_utc(now) >= ensure_utc(deadline):
                # La scadenza è già passata: decide subito il sistema (un solo avviso).
                self.apply_due(case, now=now, fantasy_round=fantasy_round)
            else:
                notify_moved_fixtures_detected(
                    self._session,
                    league_id=fantasy_round.league_id,
                    round_id=fantasy_round.id,
                    number=fantasy_round.number,
                    fixtures_label=", ".join(
                        _fixture_label(link) for link in self._moved_links(links)
                    ),
                    deadline_at=deadline,
                    now=now,
                )
        else:
            if case.status == STATUS_PENDING:
                case.deadline_at = deadline
            self._audit(
                league_id=fantasy_round.league_id,
                actor_id=actor_id,
                action=LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED,
                details={
                    "roundId": str(fantasy_round.id),
                    "number": fantasy_round.number,
                    "fixtureIds": [str(link.fixture_id) for link in result.newly_moved],
                    "deadlineAt": case.deadline_at.isoformat(),
                    "additional": True,
                },
            )
        self._session.flush()
        return result

    @staticmethod
    def _round_can_have_moved_fixtures(fantasy_round: FantasyRound, *, now: datetime) -> bool:
        """Si rilevano solo turni ancora da giocare: in programma o aperti, non omologati."""
        if fantasy_round.status not in (FantasyTurnStatus.SCHEDULED, FantasyTurnStatus.OPEN):
            return False
        if fantasy_round.homologation_status != FantasyRoundHomologationStatus.PROVISIONAL:
            return False
        cutoff = fantasy_round.cutoff_at
        return not (cutoff is not None and ensure_utc(now) >= ensure_utc(cutoff))

    def _restore_returned_fixtures(
        self,
        fantasy_round: FantasyRound,
        links: list[FantasyRoundFixture],
        *,
        case: MovedFixtureCase,
        now: datetime,
    ) -> bool:
        """Il fornitore ha rimesso la partita dentro le date del turno: il caso in attesa si ritira.

        Solo per i casi ancora ``pending``: una scelta già fatta non si cambia.
        """
        restored: list[FantasyRoundFixture] = []
        for link in links:
            fixture = link.fixture
            if (
                link.moved_out_at is None
                or link.excluded_at is None
                or link.included_reason != FantasyRoundFixtureReason.MOVED_OUT
                or fixture is None
                or fixture.kickoff_at is None
                or kickoff_outside_window(
                    fixture.kickoff_at, fantasy_round.window_start_at, fantasy_round.window_end_at
                )
            ):
                continue
            restored.append(link)
        if not restored:
            return False
        for link in restored:
            link.excluded_at = None
            link.excluded_by_user_id = None
            link.included_reason = FantasyRoundFixtureReason.WINDOW
            link.moved_out_at = None
        self._session.flush()
        still_moved = self._moved_links(links)
        if not still_moved:
            self._session.delete(case)
        else:
            case.deadline_at = (
                self._deadline(links, margin_minutes=self._lock_margin(case.league_id))
                or case.deadline_at
            )
        self._audit(
            league_id=fantasy_round.league_id,
            actor_id=None,
            action=LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DETECTED,
            details={
                "roundId": str(fantasy_round.id),
                "number": fantasy_round.number,
                "fixtureIds": [str(link.fixture_id) for link in restored],
                "restored": True,
                "caseClosed": not still_moved,
            },
        )
        self._session.flush()
        return True

    @staticmethod
    def _moved_links(links: list[FantasyRoundFixture]) -> list[FantasyRoundFixture]:
        return [link for link in links if link.moved_out_at is not None]

    def _deadline(
        self, links: list[FantasyRoundFixture], *, margin_minutes: int
    ) -> datetime | None:
        """Primo calcio d'inizio spostato meno il margine di blocco della lega."""
        kickoffs = [
            ensure_utc(link.fixture.kickoff_at)
            for link in self._moved_links(links)
            if link.fixture is not None and link.fixture.kickoff_at is not None
        ]
        if not kickoffs:
            return None
        return min(kickoffs) - timedelta(minutes=margin_minutes)

    def _lock_margin(self, league_id: UUID) -> int:
        margin = self._session.scalar(
            select(LeagueRules.lineup_lock_margin_minutes).where(LeagueRules.league_id == league_id)
        )
        return margin if margin is not None else DEFAULT_LINEUP_LOCK_MARGIN_MINUTES

    # ------------------------------------------------------------------
    # Scelta (admin) e scadenza (sistema)
    # ------------------------------------------------------------------

    def apply_due(
        self,
        case: MovedFixtureCase,
        *,
        now: datetime,
        fantasy_round: FantasyRound | None = None,
    ) -> bool:
        """Scaduta la scelta, applica ``exclude_players`` (idempotente). Vero se ha deciso ora."""
        if case.status != STATUS_PENDING or ensure_utc(now) < ensure_utc(case.deadline_at):
            return False
        self._apply(case, DEFAULT_POLICY, now=now, user=None, fantasy_round=fantasy_round)
        return True

    def apply_due_for_league(self, league_id: UUID, *, now: datetime) -> int:
        """Scadenza «pigra»: i casi della lega con la scelta scaduta si decidono ora."""
        cases = self._session.scalars(
            select(MovedFixtureCase)
            .where(
                MovedFixtureCase.league_id == league_id,
                MovedFixtureCase.status == STATUS_PENDING,
                MovedFixtureCase.deadline_at <= now,
            )
            .with_for_update()
        ).all()
        decided = sum(1 for case in cases if self.apply_due(case, now=now))
        if decided:
            self._session.flush()
        return decided

    def _apply(
        self,
        case: MovedFixtureCase,
        policy: MovedFixturePolicy,
        *,
        now: datetime,
        user: User | None,
        fantasy_round: FantasyRound | None = None,
        extra_details: dict[str, object] | None = None,
        replaces_automatic: bool = False,
    ) -> None:
        """Registra la scelta. ``exclude_players`` non tocca le partite (già fuori dal turno).

        ``extra_details`` finisce nel registro di controllo (per «Salta il turno»: le giornate
        spostate); ``replaces_automatic``: l'admin sostituisce la scelta di sicurezza del sistema.
        """
        fantasy_round = fantasy_round or self._session.get(FantasyRound, case.round_id)
        number = fantasy_round.number if fantasy_round is not None else 0
        case.status = STATUS_DECIDED
        case.policy = policy
        case.decided_at = now
        case.decided_by_user_id = user.id if user is not None else None
        case.auto_applied = user is None
        self._session.flush()
        self._audit(
            league_id=case.league_id,
            actor_id=user.id if user is not None else None,
            action=LeagueAuditAction.FANTASY_TURN_MOVED_FIXTURES_DECIDED,
            details={
                "roundId": str(case.round_id),
                "number": number,
                "policy": policy,
                "autoApplied": user is None,
                **({"replacesAutomatic": True} if replaces_automatic else {}),
                **(extra_details or {}),
            },
        )
        get_metrics().incr(
            "fantasy_turn_moved_fixtures_total",
            labels={"result": "auto" if user is None else "decided", "policy": policy},
        )
        logger.info(
            "fantasy_turn_moved_fixtures_decided",
            extra={
                "league_id": str(case.league_id),
                "round_id": str(case.round_id),
                "policy": policy,
                "auto_applied": user is None,
            },
        )
        notify_moved_fixtures_decided(
            self._session,
            league_id=case.league_id,
            round_id=case.round_id,
            number=number,
            policy_label=POLICY_LABELS[policy],
            by_system=user is None,
            decided_by_user_id=user.id if user is not None else None,
            decided_by_name=user.display_name if user is not None else None,
            replaces_automatic=replaces_automatic,
        )

    def decide(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        policy: MovedFixturePolicy,
    ) -> MovedFixtureCase:
        """L'admin sceglie. Una scelta già fatta non si cambia; una scelta non pronta è 409."""
        now = datetime.now(UTC)
        if policy == SKIP_POLICY:
            # Stesso ordine dei blocchi di «Aggiorna calendario»: prima la lega, poi il resto.
            self._session.execute(
                select(League.id).where(League.id == league_access.league.id).with_for_update()
            )
        case = self._session.scalars(
            select(MovedFixtureCase)
            .where(
                MovedFixtureCase.round_id == round_id,
                MovedFixtureCase.league_id == league_access.league.id,
            )
            .with_for_update()
        ).first()
        if case is None:
            raise ValidationAuthError(
                "Non ci sono partite spostate da decidere per questo turno.",
                code=CODE_CASE_NOT_FOUND,
            )
        # Scaduta nel frattempo: decide il sistema e la scelta dell'admin arriva tardi.
        decided_now = self.apply_due(case, now=now)
        # Dopo la scelta di sicurezza del sistema l'admin può ancora «Saltare il turno», una sola
        # volta, finché il turno non è iniziato: la sua scelta sostituisce quella automatica.
        replaces_automatic = self.can_replace_automatic(case, policy, now=now)
        if case.status != STATUS_PENDING and not replaces_automatic:
            self._session.commit()
            raise ValidationAuthError(
                REASON_ALREADY_DECIDED,
                code=CODE_ALREADY_DECIDED,
            )
        if policy == SKIP_POLICY:
            return self._decide_skip_turn(
                case,
                league_access,
                now=now,
                replaces_automatic=replaces_automatic,
                decided_now=decided_now,
            )
        if policy not in IMPLEMENTED_POLICIES:
            raise ValidationAuthError(UNAVAILABLE_POLICY_TEXT, code=CODE_POLICY_UNAVAILABLE)
        self._apply(case, policy, now=now, user=league_access.user)
        self._session.commit()
        return case

    def can_replace_automatic(self, case: MovedFixtureCase, policy: str, *, now: datetime) -> bool:
        """Dopo la scelta automatica del sistema l'admin può ancora «Saltare il turno» (una volta).

        Vale solo se la scelta presa è quella di sicurezza applicata dal sistema (nessun admin ha
        scelto) e il turno non è ancora iniziato. Qualunque altra scelta già fatta non si cambia.
        """
        if policy != SKIP_POLICY or case.status != STATUS_DECIDED:
            return False
        if not case.auto_applied or case.policy != DEFAULT_POLICY:
            return False
        fantasy_round = self._session.get(FantasyRound, case.round_id)
        return (
            fantasy_round is not None
            and skip_blocker(self._session, fantasy_round, now=now) is None
        )

    def _decide_skip_turn(
        self,
        case: MovedFixtureCase,
        league_access: LeagueAccess,
        *,
        now: datetime,
        replaces_automatic: bool,
        decided_now: bool,
    ) -> MovedFixtureCase:
        """«Salta il turno»: verifica, poi tutto in una sola transazione (con l'audit)."""
        fantasy_round = self._session.scalars(
            select(FantasyRound).where(FantasyRound.id == case.round_id).with_for_update()
        ).one()
        blocker = skip_blocker(self._session, fantasy_round, now=now)
        if blocker is not None:
            if decided_now:
                # La scadenza è passata mentre l'admin sceglieva: la scelta del sistema resta.
                self._session.commit()
            raise ValidationAuthError(blocker, code=CODE_POLICY_UNAVAILABLE)
        outcome = apply_skip(self._session, fantasy_round, actor_id=league_access.user.id)
        self._apply(
            case,
            SKIP_POLICY,  # type: ignore[arg-type]
            now=now,
            user=league_access.user,
            fantasy_round=fantasy_round,
            extra_details=outcome.audit_details(),
            replaces_automatic=replaces_automatic,
        )
        self._session.commit()
        return case

    def _option(
        self, case: MovedFixtureCase, policy: MovedFixturePolicy, *, now: datetime
    ) -> MovedFixturesOptionResponse:
        """Una delle scelte del caso, con la sua disponibilità (a secco, senza scrivere)."""
        if policy == SKIP_POLICY:
            if case.status != STATUS_PENDING and not self.can_replace_automatic(
                case, policy, now=now
            ):
                return MovedFixturesOptionResponse(
                    policy=policy, available=False, unavailableReason=REASON_ALREADY_DECIDED
                )
            fantasy_round = self._session.get(FantasyRound, case.round_id)
            assert fantasy_round is not None
            blocker = skip_blocker(self._session, fantasy_round, now=now)
            return MovedFixturesOptionResponse(
                policy=policy, available=blocker is None, unavailableReason=blocker
            )
        return MovedFixturesOptionResponse(
            policy=policy,
            available=policy in IMPLEMENTED_POLICIES,
            unavailableReason=None if policy in IMPLEMENTED_POLICIES else UNAVAILABLE_POLICY_TEXT,
        )

    # ------------------------------------------------------------------
    # Lettura
    # ------------------------------------------------------------------

    def list_cases(self, league_id: UUID, *, now: datetime) -> list[MovedFixtureCase]:
        """Casi della lega, dal più recente. Valuta prima le scadenze (pigro)."""
        if self.apply_due_for_league(league_id, now=now):
            self._session.commit()
        return list(
            self._session.scalars(
                select(MovedFixtureCase)
                .where(MovedFixtureCase.league_id == league_id)
                .order_by(MovedFixtureCase.detected_at.desc())
            ).all()
        )

    def moved_links(self, round_id: UUID) -> list[FantasyRoundFixture]:
        """Le partite spostate del turno, con club e competizione, per data."""
        links = list(
            self._session.scalars(
                select(FantasyRoundFixture)
                .where(
                    FantasyRoundFixture.round_id == round_id,
                    FantasyRoundFixture.moved_out_at.is_not(None),
                )
                .options(
                    selectinload(FantasyRoundFixture.fixture).selectinload(Fixture.home_club),
                    selectinload(FantasyRoundFixture.fixture).selectinload(Fixture.away_club),
                    selectinload(FantasyRoundFixture.fixture)
                    .selectinload(Fixture.sport_season)
                    .selectinload(SportSeason.competition),
                )
            ).all()
        )
        links.sort(
            key=lambda link: (
                ensure_utc(link.fixture.kickoff_at)
                if link.fixture is not None and link.fixture.kickoff_at is not None
                else datetime.max.replace(tzinfo=UTC),
                str(link.fixture_id),
            )
        )
        return links

    def to_response(self, case: MovedFixtureCase) -> MovedFixturesCaseResponse:
        """Il caso come lo vede l'admin: partite spostate, scelta, scadenza e le due opzioni."""
        fantasy_round = self._session.get(FantasyRound, case.round_id)
        assert fantasy_round is not None
        now = datetime.now(UTC)
        fixtures: list[MovedFixtureItemResponse] = []
        for link in self.moved_links(case.round_id):
            fixture = link.fixture
            if fixture is None or fixture.kickoff_at is None:
                continue
            competition = None
            if fixture.sport_season is not None and fixture.sport_season.competition is not None:
                competition = fixture.sport_season.competition.name
            fixtures.append(
                MovedFixtureItemResponse(
                    fixtureId=str(link.fixture_id),
                    homeName=fixture.home_club.name if fixture.home_club else "?",
                    awayName=fixture.away_club.name if fixture.away_club else "?",
                    competitionName=competition,
                    kickoffAt=fixture.kickoff_at,
                )
            )
        decided_by_name = None
        if case.decided_by_user_id is not None:
            decider = self._session.get(User, case.decided_by_user_id)
            decided_by_name = decider.display_name if decider is not None else None
        return MovedFixturesCaseResponse(
            roundId=str(case.round_id),
            leagueId=str(case.league_id),
            roundNumber=fantasy_round.number,
            leagueRoundNumber=league_round_number_for(
                self._session, case.league_id, fantasy_round.number
            ),
            windowStart=fantasy_round.window_start_at,
            windowEnd=fantasy_round.window_end_at,
            detectedAt=case.detected_at,
            fixtures=fixtures,
            status=case.status,  # type: ignore[arg-type]
            policy=case.policy,  # type: ignore[arg-type]
            decidedAt=case.decided_at,
            decidedByName=decided_by_name,
            autoApplied=case.auto_applied,
            deadlineAt=case.deadline_at,
            options=[self._option(case, policy, now=now) for policy in POLICIES],
        )

    def status_response(self, league_id: UUID, *, now: datetime) -> MovedFixturesStatusResponse:
        """Stato leggero per i membri: quanti casi in attesa e quali (solo numeri e scelta)."""
        cases = self.list_cases(league_id, now=now)
        numbers = {
            round_id: number
            for round_id, number in self._session.execute(
                select(FantasyRound.id, FantasyRound.number).where(
                    FantasyRound.id.in_([case.round_id for case in cases])
                )
            ).all()
        }
        counts = {
            round_id: int(count)
            for round_id, count in self._session.execute(
                select(FantasyRoundFixture.round_id, func.count(FantasyRoundFixture.id))
                .where(
                    FantasyRoundFixture.round_id.in_([case.round_id for case in cases]),
                    FantasyRoundFixture.moved_out_at.is_not(None),
                )
                .group_by(FantasyRoundFixture.round_id)
            ).all()
        }
        return MovedFixturesStatusResponse(
            pendingCount=sum(1 for case in cases if case.status == STATUS_PENDING),
            cases=[
                MovedFixturesStatusCaseResponse(
                    roundId=str(case.round_id),
                    roundNumber=numbers.get(case.round_id, 0),
                    leagueRoundNumber=league_round_number_for(
                        self._session, league_id, numbers.get(case.round_id)
                    ),
                    status=case.status,  # type: ignore[arg-type]
                    policy=case.policy,  # type: ignore[arg-type]
                    fixturesCount=counts.get(case.round_id, 0),
                )
                for case in sorted(cases, key=lambda item: numbers.get(item.round_id, 0))
            ],
        )

    # ------------------------------------------------------------------

    def _audit(
        self,
        *,
        league_id: UUID,
        actor_id: UUID | None,
        action: LeagueAuditAction,
        details: dict[str, object],
    ) -> None:
        resolved = actor_id or self._owner_id(league_id)
        if resolved is None:
            # Senza owner non c'è un attore da registrare: succede solo con dati incompleti.
            logger.warning("fantasy_turn_moved_fixtures_audit_skipped", extra={"action": action})
            return
        self._session.add(
            LeagueAuditEvent(
                league_id=league_id,
                actor_id=resolved,
                action=action,
                correlation_id=get_correlation_id(),
                details=details,
            )
        )

    def _owner_id(self, league_id: UUID) -> UUID | None:
        from database.enums import LeagueMemberRole
        from leagues.models.league_membership import LeagueMembership

        return self._session.scalar(
            select(LeagueMembership.user_id).where(
                LeagueMembership.league_id == league_id,
                LeagueMembership.role == LeagueMemberRole.OWNER,
            )
        )


# ----------------------------------------------------------------------
# Formazione: chi non si può schierare perché la partita del club è stata spostata
# ----------------------------------------------------------------------


def moved_out_club_ids(session: Session, round_id: UUID) -> set[UUID]:
    """Club con una partita spostata fuori dal turno e nessuna altra partita nel turno.

    Con la scelta «Escludi quei giocatori» (e finché il caso è in attesa) i loro calciatori
    non si possono schierare: il turno non ha più una partita per loro.
    """
    held: dict[UUID, bool] = session.info.get(_HELD_CACHE_KEY, {})
    if held.get(round_id) is False:
        # La riconciliazione di questa richiesta ha già visto il turno: nessuna partita spostata.
        return set()
    rows = session.execute(
        select(
            FantasyRoundFixture.moved_out_at,
            FantasyRoundFixture.excluded_at,
            Fixture.home_club_id,
            Fixture.away_club_id,
        )
        .join(Fixture, Fixture.id == FantasyRoundFixture.fixture_id)
        .where(FantasyRoundFixture.round_id == round_id)
    ).all()
    moved: set[UUID] = set()
    playing: set[UUID] = set()
    for moved_out_at, excluded_at, home_club_id, away_club_id in rows:
        clubs = {club for club in (home_club_id, away_club_id) if club is not None}
        if excluded_at is None:
            playing |= clubs
        elif moved_out_at is not None:
            moved |= clubs
    return moved - playing


def moved_out_athlete_ids(
    session: Session,
    *,
    round_id: UUID,
    season_year: int,
    athlete_ids: list[UUID],
) -> set[UUID]:
    """Calciatori (tra quelli indicati) il cui club ha la partita spostata fuori dal turno."""
    if not athlete_ids:
        return set()
    clubs = moved_out_club_ids(session, round_id)
    if not clubs:
        return set()
    from fantasy_lineups.kickoffs import club_by_athlete

    by_athlete = club_by_athlete(session, season_year=season_year, athlete_ids=athlete_ids)
    return {athlete_id for athlete_id, club_id in by_athlete.items() if club_id in clubs}
