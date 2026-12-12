"""Save, copy and draft fantasy lineups for a european turn."""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session, selectinload

from auth.exceptions import ValidationAuthError
from auth.models.user import User
from authorization.context import LeagueAccess, PermissionContext
from authorization.permissions import has_permissions
from database.enums import (
    FantasyModule,
    FantasyRole,
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
    LeagueAuditAction,
    LineupAutoResolutionSource,
    LineupSlotKind,
    Permission,
    RosterCompositionStatus,
    TacticalMoveStatus,
    UserType,
)
from fantasy_lineups.ai_selection import LineupPlan
from fantasy_lineups.ai_service import DEFAULT_MODULE
from fantasy_lineups.availability import (
    best_lineup_availability,
    no_vote_reasons,
    probable_hints,
)
from fantasy_lineups.best_lineup_service import (
    best_lineup_incomplete_message,
    compute_best_lineup_for_team,
    compute_best_lineup_respecting_locks,
    select_best_module,
)
from fantasy_lineups.departures import departure_notices, is_purgeable_turn_status
from fantasy_lineups.kickoffs import KickoffRef, athlete_kickoffs
from fantasy_lineups.models import LineupDraft, LineupPlayer, LineupSubmission, TacticalMove
from fantasy_lineups.rules import (
    APPROVED_MODULES,
    BENCH_ACTIVE_ROLE_QUOTA,
    BENCH_ACTIVE_SIZE,
    DEFAULT_LINEUP_LOCK_MARGIN_MINUTES,
    LINEUP_ATHLETE_LEFT_ROSTER_CODE,
    MAX_AUTOMATIC_SUBSTITUTIONS,
    MAX_TACTICAL_MOVES,
    LeftRosterRemoval,
    LineupPlayerRef,
    approved_module_catalog,
    assert_bench_order_lock,
    assert_copy_previous_lineup,
    assert_lineup_modification_allowed,
    assert_progressive_lock,
    assert_tactical_move,
    copy_previous_lineup,
    drop_departed_athletes,
    drop_role_quota_excess_from_tribuna,
    evaluate_lineup,
    fill_starter_holes,
    is_athlete_kickoff_locked,
    is_lineup_modification_allowed,
    lineup_athlete_left_roster_messages,
    lineup_signature,
    next_unlocked_kickoff,
    parse_module,
    remaining_tactical_moves,
    restore_bench_active_roles,
)
from fantasy_lineups.schemas import (
    LineupContextResponse,
    LineupDraftResponse,
    LineupIssueResponse,
    LineupLockCountdownResponse,
    LineupPlayerResponse,
    LineupRosterPlayerResponse,
    ModuleCountsResponse,
    PreviousLineupResponse,
    SavedLineupResponse,
    SaveLineupDraftRequest,
    SaveLineupRequest,
    TacticalMoveResponse,
)
from fantasy_lineups.turn_start import settle_lineups_at_turn_start, turn_start_notices
from fantasy_lineups.validators import (
    MAX_LINEUP_LOCK_MARGIN_MINUTES,
    parse_optional_athlete_ids,
    validate_athlete_id_list,
    validate_module_code,
)
from fantasy_ratings.round_scores import RoundAthleteScore, compute_round_athlete_scores
from fantasy_teams.composition_service import (
    flag_role_quota_overflow,
    reconcile_roster_overflow,
    resolve_effective_athlete_roles,
    resolve_league_rules_limits,
    roster_allows_lineup,
)
from fantasy_teams.factory import ensure_team_for_membership, find_team_for_membership
from fantasy_teams.models import FantasyRosterSlot, FantasyTeam, RosterOwnershipInterval
from fantasy_turns.models import FantasyRound
from fantasy_turns.moved_fixtures import UNAVAILABLE_CODE, moved_out_athlete_ids
from fantasy_turns.rules import derive_effective_status
from fantasy_turns.service import FantasyTurnService
from leagues.models.league import League
from leagues.models.league_audit_event import LeagueAuditEvent
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from market.trade_replacement import missing_roles_label, open_replacements
from observability.context import get_correlation_id
from observability.logging import get_logger
from observability.metrics import get_metrics
from sports_data.catalog.models import Club
from sports_data.predicted.read import AthleteProbable
from sports_data.roster.models import Athlete

logger = get_logger(__name__)

#: Formazione rifiutata perché la rosa non la permette (`roster_allows_lineup`): incompleta,
#: oltre quota senza esuberi segnati o con meno di 3 campionati. Anche in GET formazione.
ROSTER_NOT_VALIDATED_CODE = "roster_not_validated"
ROSTER_NOT_VALIDATED_MESSAGE = "La rosa deve essere convalidata prima di schierare la formazione."

#: Alias storico: la definizione vive in fantasy_lineups.kickoffs (condivisa
#: con LineupLockReminderService).
_KickoffRef = KickoffRef


@dataclass(frozen=True)
class _RosterRow:
    athlete_id: UUID
    athlete_name: str
    role: FantasyRole | None
    slot_index: int
    photo_url: str | None = None
    real_team_name: str | None = None
    #: True se questo calciatore ha portato la rosa oltre la quota del suo
    #: ruolo (scambio accettato col ruolo già al completo, EP08-10): resta in
    #: rosa ma non è schierabile finché l'allenatore non libera uno slot.
    exceeds_role_quota: bool = False


class FantasyLineupService:
    def __init__(self, session: Session) -> None:
        self._session = session

    def _bypasses_locks_for(self, league_access: LeagueAccess, team_id: UUID | None) -> bool:
        """L'operatore ignora i blocchi solo quando schiera la squadra di un altro fantallenatore.

        Sulla propria squadra segue le stesse regole di tutti: è un partecipante della lega.
        """
        if team_id is None or not self._actor_bypasses_kickoff_lock(league_access):
            return False
        owner = self._session.execute(
            select(LeagueMembership.user_id)
            .join(FantasyTeam, FantasyTeam.membership_id == LeagueMembership.id)
            .where(FantasyTeam.id == team_id)
        ).scalar_one_or_none()
        return owner != league_access.user.id

    def _actor_bypasses_kickoff_lock(self, league_access: LeagueAccess) -> bool:
        """Operatori piattaforma restano sempre liberi dal lock formazione
        (EP-operatore-test): sia il lock per-calciatore a partita iniziata,
        sia il gate a livello di turno (SCHEDULED/SKIPPED) — utile
        soprattutto in fase di test, quando un turno non è ancora aperto
        (o non verrà mai disputato) ma serve comunque poter schierare per
        verificare il resto del flusso. Non tocca il requisito di avere
        (o, per `target_team_id`, scegliere) una squadra nella lega.
        """
        context = PermissionContext.for_user(league_access.user, league_access=league_access)
        return has_permissions(context, (Permission.GLOBAL_OPERATE,))

    def _materialize_if_started(
        self,
        *,
        fantasy_round: FantasyRound,
        team: FantasyTeam,
        roster: list[_RosterRow],
        season_year: int,
        now: datetime,
        kickoffs: dict[UUID, _KickoffRef] | None = None,
    ) -> None:
        """Primo blocco del turno: formazione automatica e regola di inizio turno.

        Senza formazione confermata arriva subito quella automatica: bozza valida, poi
        formazione del turno precedente, poi vuota (come a fine turno). Da lì ogni cambio costa
        una mossa: la bozza non resta un modo per cambiare senza limiti.

        Poi, per la formazione della squadra (anche quella appena creata), la regola di inizio
        turno: chi non è più in rosa esce e i posti vuoti tra i titolari si coprono dalla
        panchina e dalla tribuna (``fantasy_lineups.turn_start``). È la stessa che applica il
        job del calcolo; vale solo dal primo blocco e fino al primo calcolo del turno, e
        rieseguirla non cambia niente. Nessuna nuova revisione né mossa tattica.
        """
        # Nessuna query finché il primo blocco possibile del turno è ancora lontano.
        if fantasy_round.cutoff_at is not None and now < fantasy_round.cutoff_at - timedelta(
            minutes=MAX_LINEUP_LOCK_MARGIN_MINUTES
        ):
            return
        # Formazione automatica appena creata da questa lettura: la regola di inizio turno la
        # sistema anche se il calcolo live è già partito (un'altra squadra ha già la formazione
        # effettiva), altrimenti un titolare uscito dalla rosa lascia la squadra in 10 (QA 12/12).
        materialized = False
        if self._load_submission(fantasy_round.id, team.id) is None:
            if kickoffs is None:
                kickoffs = self._athlete_kickoffs(
                    round_id=fantasy_round.id,
                    season_year=season_year,
                    athlete_ids=[row.athlete_id for row in roster],
                )
            margin = self._lineup_lock_margin_for_league(fantasy_round.league_id)
            if any(self._is_row_locked(row.athlete_id, kickoffs, now, margin) for row in roster):
                from fantasy_lineups.fallback_service import ensure_lineup_submissions_for_round

                ensure_lineup_submissions_for_round(
                    self._session,
                    round_id=fantasy_round.id,
                    league_id=fantasy_round.league_id,
                    actor_id=None,
                    team_ids={team.id},
                )
                self._session.flush()
                logger.info("fantasy_lineup_materialized_at_first_lock")
                # La formazione automatica ha ``submitted_at`` di adesso, dopo ``now``: la regola
                # di inizio turno che la sistema subito dopo deve risultare successiva, o
                # l'avviso «All'inizio del turno …» (solo per ciò che segue l'ultimo salvataggio)
                # non comparirebbe mai (voce 6.7 del 28/11).
                now = max(now, datetime.now(UTC))
                materialized = True
        settle_lineups_at_turn_start(
            self._session,
            fantasy_round=fantasy_round,
            now=now,
            team_ids={team.id},
            include_scored=materialized,
        )

    def get_my_lineup(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        target_team_id: UUID | None = None,
    ) -> LineupContextResponse:
        now = datetime.now(UTC)
        fantasy_round = self._load_round(league_access.league.id, round_id)
        self._sync_round_kickoffs(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=True,
        )
        team = self._resolve_lineup_team(league_access, target_team_id, ensure_created=True)
        roster = self._roster_rows(
            league_access.league.season_year, team, round_number=fantasy_round.number
        )
        submission = self._load_submission(fantasy_round.id, team.id)
        if fantasy_round.cutoff_at is None or now >= fantasy_round.cutoff_at - timedelta(
            minutes=MAX_LINEUP_LOCK_MARGIN_MINUTES
        ):
            # Dal primo blocco: formazione automatica se manca, poi la regola di inizio turno
            # (la stessa del job del calcolo, nel caso questa richiesta arrivi prima del job).
            self._materialize_if_started(
                fantasy_round=fantasy_round,
                team=team,
                roster=roster,
                season_year=league_access.league.season_year,
                now=now,
            )
            self._session.commit()
            submission = self._load_submission(fantasy_round.id, team.id)
        return self._to_context(
            league_access=league_access,
            fantasy_round=fantasy_round,
            roster=roster,
            submission=submission,
            now=now,
            season_year=league_access.league.season_year,
            fantasy_team_id=team.id,
        )

    def get_lock_countdown(self, league_access: LeagueAccess) -> LineupLockCountdownResponse:
        """Prossimo blocco per-giocatore della squadra del chiamante (EP-turni-automazione).

        Leggero apposta — nessun round_id in input, si auto-risolve tutto
        come `get_my_team`: turno di riferimento (stessa scelta della pagina
        Turni) → squadra dalla membership → rosa → kickoff per atleta →
        margine di lega → stato + prossimo istante di blocco.
        """
        now = datetime.now(UTC)
        league = league_access.league
        reference = FantasyTurnService(self._session).resolve_reference_round(league.id)
        if reference is None:
            return LineupLockCountdownResponse(
                leagueId=str(league.id),
                state="no_active_turn",
                serverNow=now,
            )
        effective = derive_effective_status(
            reference.status, now=now, cutoff_at=reference.cutoff_at
        )
        base = {
            "leagueId": str(league.id),
            "roundId": str(reference.id),
            "roundNumber": reference.number,
            "roundStatus": effective.value,
            "serverNow": now,
        }
        if effective not in {FantasyTurnStatus.OPEN, FantasyTurnStatus.LOCKED}:
            # Turno non ancora aperto (o saltato): nessuna formazione è
            # schierabile, quindi non serve nemmeno risolvere/creare la
            # squadra — un endpoint di sola lettura chiamato da ogni pagina
            # non deve scrivere dati quando non ce n'è bisogno.
            return LineupLockCountdownResponse(**base, state="turn_not_open")
        membership = self._require_membership(league_access)
        team, created = ensure_team_for_membership(
            self._session,
            membership,
            name=self._default_team_name(league_access),
            actor_id=league_access.user.id,
        )
        if created:
            self._session.commit()
        team = find_team_for_membership(self._session, membership.id, with_slots=True)
        assert team is not None
        # Ruoli del turno di riferimento: è quello per cui si calcola il prossimo blocco.
        roster = self._roster_rows(league.season_year, team, round_number=reference.number)
        if not roster:
            return LineupLockCountdownResponse(**base, state="no_roster")
        kickoffs = self._athlete_kickoffs(
            round_id=reference.id,
            season_year=league.season_year,
            athlete_ids=[row.athlete_id for row in roster],
        )
        margin = self._lineup_lock_margin_for_league(league.id)
        next_lock = next_unlocked_kickoff(
            ((ref.kickoff_at, ref.status_short, ref.lock_latched) for ref in kickoffs.values()),
            now=now,
            margin_minutes=margin,
        )
        if next_lock is None:
            return LineupLockCountdownResponse(**base, state="no_pending_lock")
        # `next_unlocked_kickoff` ritorna il kickoff grezzo, non l'istante di
        # blocco vero (anticipato dal margine di lega) — stesso passaggio già
        # fatto in `lock_reminder_service.py` per lo stesso motivo.
        lock_instant = next_lock - timedelta(minutes=margin)
        return LineupLockCountdownResponse(**base, state="counting_down", nextLockAt=lock_instant)

    def save_my_lineup(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        payload: SaveLineupRequest,
        target_team_id: UUID | None = None,
    ) -> LineupContextResponse:
        now = datetime.now(UTC)
        module_code = validate_module_code(payload.module)
        starter_ids = validate_athlete_id_list(payload.starter_athlete_ids)
        bench_ids = validate_athlete_id_list(payload.bench_athlete_ids)

        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        if not self._bypasses_locks_for(league_access, target_team_id):
            try:
                assert_lineup_modification_allowed(stored=fantasy_round.status)
            except ValidationAuthError as exc:
                get_metrics().incr(
                    "fantasy_lineup_saved_total",
                    labels={"result": exc.code},
                )
                raise
        self._sync_round_kickoffs(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=False,
        )

        team = self._resolve_lineup_team(league_access, target_team_id, for_update=True)

        try:
            self._require_validated_roster(team, league_access)
        except ValidationAuthError as exc:
            get_metrics().incr(
                "fantasy_lineup_saved_total",
                labels={"result": exc.code},
            )
            raise

        roster = self._roster_rows(
            league_access.league.season_year, team, round_number=fantasy_round.number
        )

        # Chi è bloccato e con quale ruolo è stato schierato va saputo *prima*
        # di validare il modulo (vedi `_validation_roles`). `for_update=True`
        # blocca le righe fixture coinvolte fino al commit finale, così un
        # kickoff/stato aggiornato in concorrenza non può intrufolarsi tra
        # questa lettura e il salvataggio (vedi EP12 B5). Il blocco è condiviso:
        # ferma lo scheduler che scrive la partita, non gli altri salvataggi.
        kickoffs = self._athlete_kickoffs(
            round_id=fantasy_round.id,
            season_year=league_access.league.season_year,
            athlete_ids=[row.athlete_id for row in roster],
            for_update=True,
        )
        lock_margin = self._lineup_lock_margin_for_league(league_access.league.id)
        operator_bypass = self._bypasses_locks_for(league_access, target_team_id)
        kickoff_locked_ids = [
            str(row.athlete_id)
            for row in roster
            if self._is_row_locked(row.athlete_id, kickoffs, now, lock_margin)
        ]
        # L'operatore non è fermato dai blocchi dei singoli calciatori (EP-operatore-test), ma le
        # mosse si contano e si rispettano sulla squadra, chiunque la stia schierando.
        locked_ids = [] if operator_bypass else kickoff_locked_ids
        self._materialize_if_started(
            fantasy_round=fantasy_round,
            team=team,
            roster=roster,
            season_year=league_access.league.season_year,
            now=now,
            kickoffs=kickoffs,
        )
        submission = self._load_submission(fantasy_round.id, team.id, for_update=True)
        roster = self._keep_fielded_locked_excess(roster, submission, locked_ids)
        roster_ids = self._fieldable_ids(roster)
        # Chi è in esubero di ruolo arriva in coda alla panchina (web e app, anche le versioni
        # già installate, mandano tutta la rosa): in tribuna non gioca, si toglie senza errore e
        # non si salva. Titolare o nei primi 10 della panchina lo rifiuta `evaluate_lineup`.
        # Lo stesso per chi non ha un ruolo nel listone (20/11).
        excess = self._role_quota_excess(roster)
        unresolved = self._role_unresolved(roster)
        bench_ids = drop_role_quota_excess_from_tribuna(
            bench_ids, excess.keys() | unresolved.keys(), key=str
        )

        roles_by_id = self._validation_roles(
            roster=roster,
            submission=submission,
            locked_athlete_ids={UUID(item) for item in locked_ids},
        )
        starters = [
            LineupPlayerRef(athlete_id=str(athlete_id), role=roles_by_id.get(athlete_id))
            for athlete_id in starter_ids
        ]
        bench = [
            LineupPlayerRef(athlete_id=str(athlete_id), role=roles_by_id.get(athlete_id))
            for athlete_id in bench_ids
        ]
        outside_names = self._outside_roster_names(roster, [*starter_ids, *bench_ids])
        roster_athlete_ids = [row.athlete_id for row in roster]
        no_vote = self._no_vote_reasons(
            roster_athlete_ids,
            kickoffs,
            self._probable_hints(fantasy_round.id, roster_athlete_ids),
            moved_out=self._moved_out_athletes(
                fantasy_round.id, league_access.league.season_year, roster_athlete_ids
            ),
        )
        evaluation = evaluate_lineup(
            module=module_code,
            starters=starters,
            bench=bench,
            roster_athlete_ids=roster_ids,
            # Chi non è in rosa (es. formazione aperta prima di uno scambio, o un calciatore di
            # un'altra squadra), è in esubero di ruolo o non ha un ruolo va nominato.
            athlete_names={**outside_names, **excess, **unresolved},
            excess_athlete_ids=excess,
            left_roster_athlete_ids=self._left_roster_athlete_ids(team.id, outside_names),
            role_unresolved_athlete_ids=unresolved,
            # Chi di sicuro non prende il voto non alza la quota dei primi 10 (Rosario, 20/11).
            unfieldable_athlete_ids={str(item) for item in no_vote},
        )
        if not evaluation.valid:
            first = evaluation.issues[0]
            get_metrics().incr(
                "fantasy_lineup_saved_total",
                labels={"result": first.code},
            )
            raise ValidationAuthError(first.message, code=first.code)

        # Anche nel confronto con la formazione salvata chi è in esubero (o senza ruolo) in
        # tribuna non conta: toglierlo non è un cambio di formazione né una mossa tattica.
        compared_bench = drop_role_quota_excess_from_tribuna(
            self._bench_order_from_submission(submission), excess.keys() | unresolved.keys()
        )
        try:
            assert_progressive_lock(
                previous_slots=self._slots_from_submission(submission),
                proposed_slots=self._slots_from_ids(starter_ids, bench_ids),
                locked_athlete_ids=locked_ids,
            )
            assert_bench_order_lock(
                previous_bench=self._bench_order_from_submission(submission),
                proposed_bench=[str(athlete_id) for athlete_id in bench_ids],
                locked_athlete_ids=locked_ids,
                role_by_athlete_id={str(row.athlete_id): row.role for row in roster},
            )
            self._reject_newly_blocked_starters(
                round_id=fantasy_round.id,
                season_year=league_access.league.season_year,
                roster_ids=[row.athlete_id for row in roster],
                starter_ids=starter_ids,
                kickoffs=kickoffs,
                previous_starter_ids=self._starter_ids_of(submission),
                round_started=bool(kickoff_locked_ids),
                # Già calcolati qui sopra sugli stessi calciatori e kickoff: non si rileggono
                # probabili formazioni e partite spostate a turno e squadra bloccati.
                reasons=no_vote,
            )
            self._reject_locked_newcomers_in_active_bench(
                submission=submission,
                bench_ids=[str(athlete_id) for athlete_id in bench_ids],
                locked_ids=locked_ids,
            )
            moves_used = len(submission.tactical_moves) if submission is not None else 0
            move_evaluation = assert_tactical_move(
                has_saved_lineup=submission is not None,
                any_athlete_locked=bool(kickoff_locked_ids),
                moves_used=moves_used,
                proposed_module=module_code,
                proposed_starter_ids=[str(athlete_id) for athlete_id in starter_ids],
                proposed_bench_ids=[str(athlete_id) for athlete_id in bench_ids],
                previous_module=submission.module.value if submission is not None else None,
                previous_starter_ids=self._starter_order_from_submission(submission),
                previous_bench_ids=compared_bench,
            )
            record_move = move_evaluation.would_consume and moves_used < MAX_TACTICAL_MOVES
        except ValidationAuthError as exc:
            get_metrics().incr(
                "fantasy_lineup_saved_total",
                labels={"result": exc.code},
            )
            logger.info("fantasy_lineup_save_rejected", extra={"result": exc.code})
            raise

        if submission is not None and lineup_signature(
            module=module_code,
            starter_ids=[str(athlete_id) for athlete_id in starter_ids],
            bench_ids=[str(athlete_id) for athlete_id in bench_ids],
        ) == lineup_signature(
            module=submission.module.value,
            starter_ids=self._starter_order_from_submission(submission),
            bench_ids=compared_bench,
        ):
            # Formazione identica alla confermata: nessuna nuova revisione, ma la bozza
            # eventualmente aperta non ha più senso e va scartata.
            self._session.execute(
                delete(LineupDraft).where(
                    LineupDraft.round_id == fantasy_round.id,
                    LineupDraft.fantasy_team_id == team.id,
                )
            )
            self._session.commit()
            return self._to_context(
                league_access=league_access,
                fantasy_round=fantasy_round,
                roster=roster,
                submission=submission,
                now=now,
                season_year=league_access.league.season_year,
                fantasy_team_id=team.id,
            )

        module = parse_module(module_code)
        assert module is not None
        previous_module = submission.module.value if submission is not None else None
        previous_payload = (
            {
                "module": submission.module.value,
                "starterAthleteIds": self._starter_order_from_submission(submission),
                "benchAthleteIds": self._bench_order_from_submission(submission),
            }
            if submission is not None
            else None
        )
        proposed_payload = {
            "module": module.value,
            "starterAthleteIds": [str(athlete_id) for athlete_id in starter_ids],
            "benchAthleteIds": [str(athlete_id) for athlete_id in bench_ids],
        }
        if submission is None:
            submission = LineupSubmission(
                league_id=league_access.league.id,
                round_id=fantasy_round.id,
                fantasy_team_id=team.id,
                module=module,
                revision=1,
                submitted_at=now,
                submitted_by_user_id=league_access.user.id,
            )
            self._session.add(submission)
            self._session.flush()
        else:
            submission.module = module
            submission.revision = submission.revision + 1
            submission.submitted_at = now
            submission.submitted_by_user_id = league_access.user.id
            self._session.execute(
                delete(LineupPlayer).where(LineupPlayer.submission_id == submission.id)
            )
            self._session.flush()

        self._insert_players(
            submission_id=submission.id,
            starter_ids=starter_ids,
            bench_ids=bench_ids,
            roles_by_id=roles_by_id,
        )
        # La formazione confermata sostituisce la bozza: se restasse, l'editor la
        # ricaricherebbe al posto di ciò che è appena stato salvato.
        self._session.execute(
            delete(LineupDraft).where(
                LineupDraft.round_id == fantasy_round.id,
                LineupDraft.fantasy_team_id == team.id,
            )
        )
        if record_move:
            sequence = len(submission.tactical_moves) + 1
            self._session.add(
                TacticalMove(
                    submission_id=submission.id,
                    sequence=sequence,
                    status=TacticalMoveStatus.APPLIED,
                    from_payload=previous_payload or proposed_payload,
                    to_payload=proposed_payload,
                    used_at=now,
                    used_by_user_id=league_access.user.id,
                )
            )
            self._add_audit(
                league_id=league_access.league.id,
                actor_id=league_access.user.id,
                action=LeagueAuditAction.FANTASY_TACTICAL_MOVE_APPLIED,
                details={
                    "roundId": str(fantasy_round.id),
                    "fantasyTeamId": str(team.id),
                    "sequence": sequence,
                    "revision": submission.revision,
                    "previousModule": previous_module,
                    "module": module.value,
                },
            )
            get_metrics().incr("fantasy_tactical_move_applied_total")
            logger.info("fantasy_tactical_move_applied", extra={"sequence": sequence})
        self._session.expire(submission, ["players", "tactical_moves"])
        self._add_audit(
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            action=LeagueAuditAction.FANTASY_LINEUP_SAVED,
            details={
                "roundId": str(fantasy_round.id),
                "fantasyTeamId": str(team.id),
                "module": module.value,
                "revision": submission.revision,
                "previousModule": previous_module,
                "tacticalMoveConsumed": record_move,
            },
        )
        self._session.execute(
            delete(LineupDraft).where(
                LineupDraft.round_id == fantasy_round.id,
                LineupDraft.fantasy_team_id == team.id,
            )
        )
        self._session.commit()
        get_metrics().incr("fantasy_lineup_saved_total", labels={"result": "success"})
        logger.info("fantasy_lineup_saved", extra={"result": "success"})

        submission = self._load_submission(fantasy_round.id, team.id)
        return self._to_context(
            league_access=league_access,
            fantasy_round=fantasy_round,
            roster=roster,
            submission=submission,
            now=now,
            season_year=league_access.league.season_year,
            fantasy_team_id=team.id,
        )

    def copy_previous_to_draft(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        target_team_id: UUID | None = None,
    ) -> LineupContextResponse:
        now = datetime.now(UTC)
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        if not self._bypasses_locks_for(league_access, target_team_id):
            try:
                assert_lineup_modification_allowed(stored=fantasy_round.status)
            except ValidationAuthError as exc:
                get_metrics().incr("fantasy_lineup_copied_total", labels={"result": exc.code})
                raise
        self._sync_round_kickoffs(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=False,
        )

        team = self._resolve_lineup_team(league_access, target_team_id, for_update=True)
        try:
            self._require_validated_roster(team, league_access)
        except ValidationAuthError as exc:
            get_metrics().incr("fantasy_lineup_copied_total", labels={"result": exc.code})
            raise

        roster = self._roster_rows(
            league_access.league.season_year, team, round_number=fantasy_round.number
        )
        previous = self._load_previous_submission(team.id, fantasy_round)
        if previous is None:
            get_metrics().incr(
                "fantasy_lineup_copied_total",
                labels={"result": "previous_lineup_not_found"},
            )
            raise ValidationAuthError(
                "Non c'è una formazione precedente da copiare.",
                code="previous_lineup_not_found",
            )

        kickoffs = self._athlete_kickoffs(
            round_id=fantasy_round.id,
            season_year=league_access.league.season_year,
            athlete_ids=[row.athlete_id for row in roster],
        )
        lock_margin = self._lineup_lock_margin_for_league(league_access.league.id)
        locked_ids = (
            []
            if self._bypasses_locks_for(league_access, target_team_id)
            else [
                str(row.athlete_id)
                for row in roster
                if self._is_row_locked(row.athlete_id, kickoffs, now, lock_margin)
            ]
        )
        self._materialize_if_started(
            fantasy_round=fantasy_round,
            team=team,
            roster=roster,
            season_year=league_access.league.season_year,
            now=now,
            kickoffs=kickoffs,
        )
        submission = self._load_submission(fantasy_round.id, team.id, for_update=True)
        roster = self._keep_fielded_locked_excess(roster, submission, locked_ids)
        excess = self._role_quota_excess(roster)
        unresolved = self._role_unresolved(roster)
        copied = copy_previous_lineup(
            previous_module=previous.module.value,
            previous_starter_ids=self._starter_order_from_submission(previous),
            previous_bench_ids=self._bench_order_from_submission(previous),
            roster_athlete_ids=self._fieldable_ids(roster),
            locked_athlete_ids=locked_ids,
            current_confirmed_slots=self._slots_from_submission(submission),
            current_confirmed_bench=self._bench_order_from_submission(submission),
            role_by_athlete_id={str(row.athlete_id): row.role for row in roster},
            excess_athlete_ids=excess,
            athlete_names={**excess, **unresolved},
            role_unresolved_athlete_ids=unresolved,
        )
        try:
            assert_copy_previous_lineup(copied)
        except ValidationAuthError as exc:
            get_metrics().incr("fantasy_lineup_copied_total", labels={"result": exc.code})
            logger.info("fantasy_lineup_copy_rejected", extra={"result": exc.code})
            raise
        if not any(item not in {None, ""} for item in copied.starter_ids):
            # Nessun titolare del turno precedente è ancora in rosa (o la formazione era vuota):
            # copiarla produrrebbe una bozza vuota.
            get_metrics().incr(
                "fantasy_lineup_copied_total",
                labels={"result": "previous_lineup_empty"},
            )
            raise ValidationAuthError(
                "Nella formazione precedente non c'è nessun calciatore ancora in rosa: "
                "niente da copiare.",
                code="previous_lineup_empty",
            )

        self._upsert_draft(
            league_id=league_access.league.id,
            round_id=fantasy_round.id,
            team_id=team.id,
            user_id=league_access.user.id,
            module_code=copied.module,
            starter_ids=[str(item) for item in copied.starter_ids],
            bench_ids=[str(item) for item in copied.bench_ids],
            now=now,
            copy_source_round_id=previous.round_id,
        )
        self._add_audit(
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            action=LeagueAuditAction.FANTASY_LINEUP_COPIED,
            details={
                "roundId": str(fantasy_round.id),
                "fantasyTeamId": str(team.id),
                "sourceRoundId": str(previous.round_id),
                "module": copied.module,
                "droppedCount": len(copied.dropped_athlete_ids),
                "unavailableCount": len(copied.unavailable_athlete_ids),
            },
        )
        self._session.commit()
        get_metrics().incr("fantasy_lineup_copied_total", labels={"result": "success"})
        logger.info("fantasy_lineup_copied", extra={"result": "success"})
        return self._to_context(
            league_access=league_access,
            fantasy_round=fantasy_round,
            roster=roster,
            submission=self._load_submission(fantasy_round.id, team.id),
            now=now,
            season_year=league_access.league.season_year,
            fantasy_team_id=team.id,
        )

    def apply_best_lineup(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        target_team_id: UUID | None = None,
        mode: Literal["keep_module", "best_module"] = "keep_module",
        requested_module: str | None = None,
    ) -> LineupContextResponse:
        """Precompila la bozza con la stessa formula ``ai_lineup_v1`` delle squadre IA.

        Riusa `compute_best_lineup_for_team` (pura selezione, EP-self-service)
        e scrive il risultato in bozza con `_upsert_draft` — non tocca mai la
        formazione già confermata: l'utente deve comunque premere "Salva
        formazione" per renderla effettiva, esattamente come dopo "Copia
        formazione precedente".

        Se uno o più calciatori della rosa hanno già la partita iniziata,
        passa invece da `compute_best_lineup_respecting_locks`: chi era
        titolare confermato resta titolare, chi era in panchina (o non aveva
        ancora una formazione confermata) resta in panchina — l'euristica
        ottimizza solo i calciatori non ancora bloccati, esattamente come
        farebbe un salvataggio manuale.

        ``mode`` decide se il modulo è un input (``keep_module``, default:
        ottimizza la rosa sul modulo già impostato dall'utente — la bozza se
        non c'è ancora una formazione confermata, altrimenti il modulo
        attuale) o un altro output da scegliere (``best_module``: prova ogni
        modulo approvato e tiene quello con il punteggio totale più alto tra
        i titolari, a parità di vincoli di blocco). Se nessun modulo è
        completabile con la rosa attuale, ``best_module`` ricade sullo stesso
        modulo di ``keep_module`` — stesso errore "rosa insufficiente" in
        entrambi i casi, nessuna sorpresa per via della modalità scelta.
        """
        if mode not in ("keep_module", "best_module"):
            raise ValidationAuthError(
                "Modalità non valida per l'applicazione della formazione migliore.",
                code="invalid_lineup_mode",
            )
        now = datetime.now(UTC)
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        if not self._bypasses_locks_for(league_access, target_team_id):
            try:
                assert_lineup_modification_allowed(stored=fantasy_round.status)
            except ValidationAuthError as exc:
                get_metrics().incr(
                    "fantasy_lineup_best_applied_total",
                    labels={"result": exc.code},
                )
                raise
        self._sync_round_kickoffs(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=False,
        )

        team = self._resolve_lineup_team(league_access, target_team_id, for_update=True)
        try:
            self._require_validated_roster(team, league_access)
        except ValidationAuthError as exc:
            get_metrics().incr(
                "fantasy_lineup_best_applied_total",
                labels={"result": exc.code},
            )
            raise

        self._materialize_if_started(
            fantasy_round=fantasy_round,
            team=team,
            roster=self._roster_rows(
                league_access.league.season_year, team, round_number=fantasy_round.number
            ),
            season_year=league_access.league.season_year,
            now=now,
        )
        submission = self._load_submission(fantasy_round.id, team.id)
        draft = self._load_draft(fantasy_round.id, team.id)
        if submission is not None:
            current_module = submission.module
        elif draft is not None:
            current_module = draft.module
        else:
            current_module = DEFAULT_MODULE
        if mode == "keep_module" and requested_module is not None:
            # Il modulo scelto adesso dall'utente (anche non salvato) vince su quello salvato.
            try:
                current_module = FantasyModule(requested_module)
            except ValueError as exc:
                raise ValidationAuthError(
                    "Modulo non valido.", code="invalid_lineup_module"
                ) from exc

        roster = self._roster_rows(
            league_access.league.season_year, team, round_number=fantasy_round.number
        )
        kickoffs = self._athlete_kickoffs(
            round_id=fantasy_round.id,
            season_year=league_access.league.season_year,
            athlete_ids=[row.athlete_id for row in roster],
        )
        lock_margin = self._lineup_lock_margin_for_league(league_access.league.id)
        locked_ids = (
            set()
            if self._bypasses_locks_for(league_access, target_team_id)
            else {
                row.athlete_id
                for row in roster
                if self._is_row_locked(row.athlete_id, kickoffs, now, lock_margin)
            }
        )

        # Chi in campo è grigio (indisponibile) non entra tra i titolari: stessa regola del
        # contesto mandato a sito e app (Rosario, 27/11). Chi è «in dubbio» (arancione, 1.5)
        # entra solo come ultima risorsa, se nel suo ruolo manca un disponibile (28/11).
        roster_athlete_ids = [row.athlete_id for row in roster]
        unavailable_ids, doubtful_ids = best_lineup_availability(
            roster_athlete_ids,
            kickoffs,
            self._probable_hints(fantasy_round.id, roster_athlete_ids),
        )

        if mode == "best_module":
            module, plan = self._best_module_plan(
                league_access=league_access,
                fantasy_round=fantasy_round,
                team=team,
                now=now,
                locked_ids=locked_ids,
                submission=submission,
                fallback_module=current_module,
                unavailable_ids=unavailable_ids,
                doubtful_ids=doubtful_ids,
            )
        else:
            module = current_module
            plan = self._plan_for_module(
                league_access=league_access,
                fantasy_round=fantasy_round,
                team=team,
                module=module,
                now=now,
                locked_ids=locked_ids,
                submission=submission,
                unavailable_ids=unavailable_ids,
                doubtful_ids=doubtful_ids,
            )
        if not plan.is_complete:
            get_metrics().incr(
                "fantasy_lineup_best_applied_total",
                labels={"result": "incomplete"},
            )
            raise ValidationAuthError(
                best_lineup_incomplete_message(module.value, plan.unfilled_roles),
                code="ai_lineup_incomplete",
            )

        self._upsert_draft(
            league_id=league_access.league.id,
            round_id=fantasy_round.id,
            team_id=team.id,
            user_id=league_access.user.id,
            module_code=module.value,
            starter_ids=[str(athlete_id) for athlete_id in plan.starters],
            bench_ids=[str(athlete_id) for athlete_id in plan.bench],
            now=now,
            copy_source_round_id=None,
        )
        self._add_audit(
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            action=LeagueAuditAction.FANTASY_LINEUP_BEST_APPLIED,
            details={
                "roundId": str(fantasy_round.id),
                "fantasyTeamId": str(team.id),
                "module": module.value,
                "mode": mode,
                "algorithmVersion": plan.algorithm_version,
            },
        )
        self._session.commit()
        get_metrics().incr("fantasy_lineup_best_applied_total", labels={"result": "success"})
        logger.info("fantasy_lineup_best_applied", extra={"result": "success"})
        return self._to_context(
            league_access=league_access,
            fantasy_round=fantasy_round,
            roster=roster,
            submission=self._load_submission(fantasy_round.id, team.id),
            now=now,
            season_year=league_access.league.season_year,
            fantasy_team_id=team.id,
        )

    def _plan_for_module(
        self,
        *,
        league_access: LeagueAccess,
        fantasy_round: FantasyRound,
        team: FantasyTeam,
        module: FantasyModule,
        now: datetime,
        locked_ids: set[UUID],
        submission: LineupSubmission | None,
        unavailable_ids: set[UUID] | None = None,
        doubtful_ids: set[UUID] | None = None,
    ) -> LineupPlan:
        """Un piano per un modulo specifico — stessa scelta tra le due euristiche
        (libera o a blocchi rispettati) già usata da ``apply_best_lineup``,
        isolata qui per poter essere ripetuta su più moduli in ``best_module``."""
        if not locked_ids:
            return compute_best_lineup_for_team(
                self._session,
                league_id=league_access.league.id,
                round_id=fantasy_round.id,
                team_id=team.id,
                season_year=league_access.league.season_year,
                module=module,
                decided_at=now,
                unavailable_athlete_ids=unavailable_ids or (),
                doubtful_athlete_ids=doubtful_ids or (),
            )
        confirmed_slots = self._slots_from_submission(submission)
        confirmed_starter_ids = {
            UUID(athlete_id)
            for athlete_id, slot_kind in confirmed_slots.items()
            if slot_kind == LineupSlotKind.STARTER.value
        }
        confirmed_bench_order = [
            UUID(athlete_id) for athlete_id in self._bench_order_from_submission(submission)
        ]
        return compute_best_lineup_respecting_locks(
            self._session,
            league_id=league_access.league.id,
            round_id=fantasy_round.id,
            team_id=team.id,
            season_year=league_access.league.season_year,
            module=module,
            decided_at=now,
            locked_athlete_ids=locked_ids,
            confirmed_starter_ids=confirmed_starter_ids,
            confirmed_bench_order=confirmed_bench_order,
            unavailable_athlete_ids=unavailable_ids or (),
            doubtful_athlete_ids=doubtful_ids or (),
        )

    def _best_module_plan(
        self,
        *,
        league_access: LeagueAccess,
        fantasy_round: FantasyRound,
        team: FantasyTeam,
        now: datetime,
        locked_ids: set[UUID],
        submission: LineupSubmission | None,
        fallback_module: FantasyModule,
        unavailable_ids: set[UUID] | None = None,
        doubtful_ids: set[UUID] | None = None,
    ) -> tuple[FantasyModule, LineupPlan]:
        """Il modulo approvato (tra tutti quelli del catalogo) che massimizza il
        punteggio totale degli undici titolari scelti, vincoli di blocco
        compresi. A parità di punteggio vince il modulo con codice minore
        (ordine stabile, nessuna sorpresa a parità di rosa).

        Se nessun modulo è completabile con la rosa attuale — stessa rosa
        validata, quindi può succedere solo per un vincolo di ruolo troppo
        stretto — ricade sul modulo attuale: lo stesso piano (anche
        incompleto) che ``keep_module`` userebbe, così l'errore "rosa
        insufficiente" non cambia comportamento in base alla modalità scelta.
        """
        plans = [
            (
                module,
                self._plan_for_module(
                    league_access=league_access,
                    fantasy_round=fantasy_round,
                    team=team,
                    module=module,
                    now=now,
                    locked_ids=locked_ids,
                    submission=submission,
                    unavailable_ids=unavailable_ids,
                    doubtful_ids=doubtful_ids,
                ),
            )
            for module in APPROVED_MODULES
        ]
        best = select_best_module(plans)
        if best is not None:
            return best
        return fallback_module, self._plan_for_module(
            league_access=league_access,
            fantasy_round=fantasy_round,
            team=team,
            module=fallback_module,
            now=now,
            locked_ids=locked_ids,
            submission=submission,
            unavailable_ids=unavailable_ids,
            doubtful_ids=doubtful_ids,
        )

    def save_my_draft(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        payload: SaveLineupDraftRequest,
        target_team_id: UUID | None = None,
    ) -> LineupContextResponse:
        now = datetime.now(UTC)
        module_code = validate_module_code(payload.module)
        starter_ids = parse_optional_athlete_ids(payload.starter_athlete_ids)
        bench_ids = parse_optional_athlete_ids(payload.bench_athlete_ids)

        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        if not self._bypasses_locks_for(league_access, target_team_id):
            try:
                assert_lineup_modification_allowed(stored=fantasy_round.status)
            except ValidationAuthError as exc:
                get_metrics().incr("fantasy_lineup_draft_saved_total", labels={"result": exc.code})
                raise
        self._sync_round_kickoffs(
            fantasy_round,
            now=now,
            actor_id=league_access.user.id,
            commit=False,
        )

        team = self._resolve_lineup_team(league_access, target_team_id, for_update=True)
        try:
            self._require_validated_roster(team, league_access)
        except ValidationAuthError as exc:
            get_metrics().incr("fantasy_lineup_draft_saved_total", labels={"result": exc.code})
            raise

        roster = self._roster_rows(
            league_access.league.season_year, team, round_number=fantasy_round.number
        )

        # Come in `save_my_lineup`: serve sapere chi è bloccato prima di
        # validare, per usare il ruolo di schieramento (vedi `_validation_roles`).
        kickoffs = self._athlete_kickoffs(
            round_id=fantasy_round.id,
            season_year=league_access.league.season_year,
            athlete_ids=[row.athlete_id for row in roster],
        )
        lock_margin = self._lineup_lock_margin_for_league(league_access.league.id)
        locked_ids = (
            []
            if self._bypasses_locks_for(league_access, target_team_id)
            else [
                str(row.athlete_id)
                for row in roster
                if self._is_row_locked(row.athlete_id, kickoffs, now, lock_margin)
            ]
        )
        self._materialize_if_started(
            fantasy_round=fantasy_round,
            team=team,
            roster=roster,
            season_year=league_access.league.season_year,
            now=now,
            kickoffs=kickoffs,
        )
        submission = self._load_submission(fantasy_round.id, team.id, for_update=True)
        roster = self._keep_fielded_locked_excess(roster, submission, locked_ids)
        roster_ids = self._fieldable_ids(roster)
        # Come in `save_my_lineup`: chi è in esubero di ruolo, o non ha un ruolo, in tribuna si
        # toglie senza errore.
        excess = self._role_quota_excess(roster)
        unresolved = self._role_unresolved(roster)
        bench_ids = drop_role_quota_excess_from_tribuna(
            bench_ids, excess.keys() | unresolved.keys()
        )

        roles_by_uuid = self._validation_roles(
            roster=roster,
            submission=submission,
            locked_athlete_ids={UUID(item) for item in locked_ids},
        )
        roles_by_id = {str(athlete_id): role for athlete_id, role in roles_by_uuid.items()}
        starters = [
            LineupPlayerRef(
                athlete_id=athlete_id,
                role=roles_by_id.get(athlete_id) if athlete_id else None,
            )
            for athlete_id in starter_ids
        ]
        bench = [
            LineupPlayerRef(
                athlete_id=athlete_id,
                role=roles_by_id.get(athlete_id) if athlete_id else None,
            )
            for athlete_id in bench_ids
        ]
        outside_names = self._outside_roster_names(roster, [*starter_ids, *bench_ids])
        evaluation = evaluate_lineup(
            module=module_code,
            starters=starters,
            bench=bench,
            roster_athlete_ids=roster_ids,
            strict=False,
            athlete_names={**outside_names, **excess, **unresolved},
            excess_athlete_ids=excess,
            left_roster_athlete_ids=self._left_roster_athlete_ids(team.id, outside_names),
            role_unresolved_athlete_ids=unresolved,
        )
        if not evaluation.valid:
            first = evaluation.issues[0]
            get_metrics().incr(
                "fantasy_lineup_draft_saved_total",
                labels={"result": first.code},
            )
            raise ValidationAuthError(first.message, code=first.code)

        filled_starters = [item for item in starter_ids if item]
        filled_bench = [item for item in bench_ids if item]
        if not filled_starters:
            get_metrics().incr(
                "fantasy_lineup_draft_saved_total",
                labels={"result": "draft_empty"},
            )
            raise ValidationAuthError(
                "La formazione è vuota: scegli almeno un titolare per salvare una bozza.",
                code="draft_empty",
            )
        try:
            assert_progressive_lock(
                previous_slots=self._slots_from_submission(submission),
                proposed_slots=self._slots_from_ids(
                    [UUID(item) for item in filled_starters],
                    [UUID(item) for item in filled_bench],
                ),
                locked_athlete_ids=locked_ids,
            )
            assert_bench_order_lock(
                previous_bench=self._bench_order_from_submission(submission),
                proposed_bench=filled_bench,
                locked_athlete_ids=locked_ids,
                role_by_athlete_id={str(row.athlete_id): row.role for row in roster},
            )
            # Anche in bozza: la bozza diventa la formazione se non se ne conferma un'altra.
            self._reject_newly_blocked_starters(
                round_id=fantasy_round.id,
                season_year=league_access.league.season_year,
                roster_ids=[row.athlete_id for row in roster],
                starter_ids=[UUID(item) for item in filled_starters],
                kickoffs=kickoffs,
                previous_starter_ids=self._starter_ids_of(
                    submission, self._load_draft(fantasy_round.id, team.id)
                ),
                round_started=any(
                    self._is_row_locked(row.athlete_id, kickoffs, now, lock_margin)
                    for row in roster
                ),
            )
        except ValidationAuthError as exc:
            get_metrics().incr(
                "fantasy_lineup_draft_saved_total",
                labels={"result": exc.code},
            )
            logger.info("fantasy_lineup_draft_rejected", extra={"result": exc.code})
            raise

        self._upsert_draft(
            league_id=league_access.league.id,
            round_id=fantasy_round.id,
            team_id=team.id,
            user_id=league_access.user.id,
            module_code=module_code,
            starter_ids=starter_ids,
            bench_ids=bench_ids,
            now=now,
            copy_source_round_id=None,
        )
        self._add_audit(
            league_id=league_access.league.id,
            actor_id=league_access.user.id,
            action=LeagueAuditAction.FANTASY_LINEUP_DRAFT_SAVED,
            details={
                "roundId": str(fantasy_round.id),
                "fantasyTeamId": str(team.id),
                "module": module_code,
            },
        )
        self._session.commit()
        get_metrics().incr("fantasy_lineup_draft_saved_total", labels={"result": "success"})
        logger.info("fantasy_lineup_draft_saved", extra={"result": "success"})
        return self._to_context(
            league_access=league_access,
            fantasy_round=fantasy_round,
            roster=roster,
            submission=self._load_submission(fantasy_round.id, team.id),
            now=now,
            season_year=league_access.league.season_year,
            fantasy_team_id=team.id,
        )

    def discard_my_draft(
        self,
        league_access: LeagueAccess,
        round_id: UUID,
        target_team_id: UUID | None = None,
    ) -> LineupContextResponse:
        """Elimina la bozza: l'editor torna alla formazione confermata del turno (se c'è)."""
        fantasy_round = self._load_round(league_access.league.id, round_id, for_update=True)
        # Stesso controllo del salvataggio: a turno non aperto la bozza non si
        # tocca (QA 18/11: il DELETE rispondeva 200 su un turno `scheduled`).
        if not self._bypasses_locks_for(league_access, target_team_id):
            assert_lineup_modification_allowed(stored=fantasy_round.status)
        team = self._resolve_lineup_team(league_access, target_team_id, for_update=True)
        if not self._bypasses_locks_for(league_access, target_team_id):
            self._assert_turn_not_closed_for_draft_discard(fantasy_round, team, league_access)
        self._session.execute(
            delete(LineupDraft).where(
                LineupDraft.round_id == fantasy_round.id,
                LineupDraft.fantasy_team_id == team.id,
            )
        )
        self._session.commit()
        logger.info("fantasy_lineup_draft_discarded")
        return self.get_my_lineup(league_access, round_id, target_team_id)

    def _assert_turn_not_closed_for_draft_discard(
        self,
        fantasy_round: FantasyRound,
        team: FantasyTeam,
        league_access: LeagueAccess,
    ) -> None:
        """Turno chiuso (omologato, o già iniziato per tutti i calciatori): niente da eliminare.

        Prima il DELETE rispondeva 200 senza fare nulla (QA 5->6/12). Con il turno aperto, o
        iniziato solo in parte, la bozza si elimina come sempre.
        """
        closed = fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
        now = datetime.now(UTC)
        effective = derive_effective_status(
            fantasy_round.status, now=now, cutoff_at=fantasy_round.cutoff_at
        )
        if not closed and effective == FantasyTurnStatus.LOCKED:
            roster = self._roster_rows(
                league_access.league.season_year, team, round_number=fantasy_round.number
            )
            if roster:
                kickoffs = self._athlete_kickoffs(
                    round_id=fantasy_round.id,
                    season_year=league_access.league.season_year,
                    athlete_ids=[row.athlete_id for row in roster],
                )
                margin = self._lineup_lock_margin_for_league(league_access.league.id)
                closed = all(
                    self._is_row_locked(row.athlete_id, kickoffs, now, margin) for row in roster
                )
        if closed:
            raise ValidationAuthError(
                "Il turno è chiuso: la bozza non si può eliminare.",
                code="turn_closed",
            )

    def _insert_players(
        self,
        *,
        submission_id: UUID,
        starter_ids: list[UUID],
        bench_ids: list[UUID],
        roles_by_id: dict[UUID, FantasyRole | None],
    ) -> None:
        rows: list[LineupPlayer] = []
        for index, athlete_id in enumerate(starter_ids):
            role = roles_by_id[athlete_id]
            assert role is not None
            rows.append(
                LineupPlayer(
                    submission_id=submission_id,
                    athlete_id=athlete_id,
                    slot_kind=LineupSlotKind.STARTER,
                    role=role,
                    sort_order=index,
                )
            )
        for index, athlete_id in enumerate(bench_ids):
            role = roles_by_id[athlete_id]
            assert role is not None
            rows.append(
                LineupPlayer(
                    submission_id=submission_id,
                    athlete_id=athlete_id,
                    slot_kind=LineupSlotKind.BENCH,
                    role=role,
                    sort_order=index,
                )
            )
        self._session.add_all(rows)
        self._session.flush()

    @staticmethod
    def _validation_roles(
        *,
        roster: list[_RosterRow],
        submission: LineupSubmission | None,
        locked_athlete_ids: set[UUID],
    ) -> dict[UUID, FantasyRole | None]:
        """Ruolo con cui validare il modulo, per calciatore.

        Per chi è **già bloccato** vale il ruolo con cui è stato schierato
        (`lineup_players.role`), non quello ricalcolato oggi dal listone: una
        riclassificazione a stagione in corso non deve invalidare a posteriori
        una formazione che era legittima e che ormai non è più modificabile —
        il calciatore è bloccato, quindi non potrebbe nemmeno essere
        sostituito per rimediare. È lo stesso ruolo che il motore di
        sostituzioni/punteggio usa già (`substitution_service`).
        """
        roles: dict[UUID, FantasyRole | None] = {row.athlete_id: row.role for row in roster}
        if submission is None:
            return roles
        for player in submission.players:
            if player.athlete_id in locked_athlete_ids:
                roles[player.athlete_id] = player.role
        return roles

    def _roster_rows(
        self,
        season_year: int,
        team: FantasyTeam,
        *,
        round_number: int,
    ) -> list[_RosterRow]:
        athlete_ids = [
            slot.athlete_id
            for slot in team.slots
            if slot.athlete_id is not None and slot.athlete is not None
        ]
        # Il numero del turno serve agli override di ruolo decisi a lega avviata: valgono solo
        # da `effective_from_round` in poi. Senza, il risolutore usa il turno 0 e l'override
        # non si applica mai alla formazione.
        effective_roles = resolve_effective_athlete_roles(
            self._session,
            league_id=team.league_id,
            athlete_ids=athlete_ids,
            season_year=season_year,
            current_round=round_number,
        )
        club_ids = {item.club_id for item in effective_roles.values() if item.club_id is not None}
        club_names: dict[UUID, str] = (
            {
                club_id: name
                for club_id, name in self._session.execute(
                    select(Club.id, Club.name).where(Club.id.in_(club_ids))
                ).all()
            }
            if club_ids
            else {}
        )
        rows: list[_RosterRow] = []
        for slot in sorted(team.slots, key=lambda item: item.slot_index):
            if slot.athlete_id is None or slot.athlete is None:
                continue
            resolved = effective_roles.get(slot.athlete_id)
            rows.append(
                _RosterRow(
                    athlete_id=slot.athlete_id,
                    athlete_name=slot.athlete.canonical_name,
                    role=resolved.role if resolved is not None else None,
                    slot_index=slot.slot_index,
                    photo_url=slot.athlete.photo_url,
                    real_team_name=(
                        club_names.get(resolved.club_id) if resolved is not None else None
                    ),
                    exceeds_role_quota=slot.exceeds_role_quota,
                )
            )
        return rows

    def _to_context(
        self,
        *,
        league_access: LeagueAccess,
        fantasy_round: FantasyRound,
        roster: list[_RosterRow],
        submission: LineupSubmission | None,
        now: datetime,
        season_year: int,
        fantasy_team_id: UUID,
    ) -> LineupContextResponse:
        league_id = league_access.league.id
        effective = derive_effective_status(
            fantasy_round.status,
            now=now,
            cutoff_at=fantasy_round.cutoff_at,
        )
        kickoffs = self._athlete_kickoffs(
            round_id=fantasy_round.id,
            season_year=season_year,
            athlete_ids=[row.athlete_id for row in roster],
        )
        scores_by_athlete = compute_round_athlete_scores(
            self._session,
            fantasy_round.id,
            league_id=league_id,
        )
        lock_margin = self._lineup_lock_margin_for_league(league_id)
        operator_bypass = self._bypasses_locks_for(league_access, fantasy_team_id)
        locked_flags = {
            row.athlete_id: (
                False
                if operator_bypass
                else self._is_row_locked(row.athlete_id, kickoffs, now, lock_margin)
            )
            for row in roster
        }
        roster = self._keep_fielded_locked_excess(
            roster,
            submission,
            [row.athlete_id for row in roster if locked_flags[row.athlete_id]],
        )
        probable = self._probable_hints(
            fantasy_round.id,
            [row.athlete_id for row in roster],
        )
        # «Partite spostate» (2/12/2026): chi ha il club con la partita spostata fuori dal turno
        # non si può schierare: il motivo è quello della scelta, non «nessuna partita».
        moved_out = self._moved_out_athletes(
            fantasy_round.id, season_year, [row.athlete_id for row in roster]
        )
        no_vote_reasons = self._no_vote_reasons(
            [row.athlete_id for row in roster], kickoffs, probable, moved_out=moved_out
        )
        any_unlocked = any(not locked for locked in locked_flags.values()) if roster else True
        turn_editable = operator_bypass or is_lineup_modification_allowed(
            stored=fantasy_round.status
        )
        issues: list[LineupIssueResponse] = []
        saved: SavedLineupResponse | None = None
        draft = self._load_draft(fantasy_round.id, fantasy_team_id)
        draft_response = self._to_draft(draft) if draft is not None else None
        owned_ids = {str(row.athlete_id) for row in roster}
        excess = self._role_quota_excess(roster)
        unresolved = self._role_unresolved(roster)
        # Turno ancora aperto (non bloccato né concluso): chi non è più in rosa (scambio,
        # svincolo, asta, rimozione dell'admin) esce dalla formazione e dalla bozza
        # restituite e il suo posto torna vuoto (QA 19/11). Solo in lettura: nel DB resta
        # fino al prossimo salvataggio, che lo rifiuta finché c'è. Chi ha già la partita
        # iniziata resta dov'è, e i turni bloccati o conclusi non si toccano.
        departed_cleanup = effective == FantasyTurnStatus.OPEN
        fielded_ids = [
            *(str(player.athlete_id) for player in (submission.players if submission else ())),
            *(draft_response.starter_athlete_ids if draft_response else ()),
            *(draft_response.bench_athlete_ids if draft_response else ()),
        ]
        locked_departed = (
            self._locked_departed_ids(
                round_id=fantasy_round.id,
                season_year=season_year,
                owned_ids=owned_ids,
                athlete_ids=fielded_ids,
                now=now,
                lock_margin=lock_margin,
            )
            if departed_cleanup
            else set()
        )
        # Chi non è più in rosa ed è uscito dalla formazione: l'avviso dice chi, e se il suo posto
        # è già coperto (fantasy_lineups.departures) o resta da coprire. Quelli tolti qui, in
        # lettura, hanno sempre un posto da coprire: la loro uscita non è passata dalla pulizia.
        left_roster: list[LeftRosterRemoval] = []
        if submission is not None:
            saved = self._to_saved(submission)
            names_by_id = {
                player.athlete_id: player.athlete_name
                for player in (*saved.starters, *saved.bench)
                if player.athlete_id not in owned_ids
            }
            removed: set[object] = set()
            if departed_cleanup:
                cleanup = drop_departed_athletes(
                    starter_ids=[player.athlete_id for player in saved.starters],
                    bench_ids=[player.athlete_id for player in saved.bench],
                    roster_athlete_ids=owned_ids,
                    locked_athlete_ids=locked_departed,
                )
                removed = set(cleanup.removed_ids)
                left_roster.extend(
                    LeftRosterRemoval(name=names_by_id.get(str(item), ""))
                    for item in cleanup.removed_ids
                )
            # Posto vuoto ma con il ruolo di chi c'era: la validazione segnala lo slot da
            # riempire (`missing_athlete`), non un modulo sbagliato. Lo stesso per il posto
            # lasciato nel DB da chi è uscito dalla rosa (fantasy_lineups.departures): lì il
            # ruolo è quello che manca al modulo.
            starters = fill_starter_holes(
                module=saved.module,
                starters=[
                    (
                        player.sort_order,
                        LineupPlayerRef(
                            athlete_id="" if player.athlete_id in removed else player.athlete_id,
                            role=self._parse_role(player.role),
                        ),
                    )
                    for player in saved.starters
                ],
            )
            bench = [
                LineupPlayerRef(
                    athlete_id=player.athlete_id,
                    role=self._parse_role(player.role),
                )
                for player in saved.bench
                if player.athlete_id not in removed
            ]
            if removed:
                saved = saved.model_copy(
                    update={
                        "starters": [
                            player for player in saved.starters if player.athlete_id not in removed
                        ],
                        "bench": [
                            player for player in saved.bench if player.athlete_id not in removed
                        ],
                    }
                )
            if unresolved:
                # Chi non ha un ruolo non è nella `roster` restituita (vedi sotto): se è in
                # tribuna (salvato quando il ruolo l'aveva) esce anche dalla formazione
                # restituita, come farà il prossimo salvataggio, così web e app non vedono una
                # differenza con la loro panchina («1 modifica non salvata»). Solo in lettura.
                kept_bench = drop_role_quota_excess_from_tribuna(
                    saved.bench, unresolved, key=lambda player: player.athlete_id
                )
                if len(kept_bench) != len(saved.bench):
                    saved = saved.model_copy(update={"bench": kept_bench})
            # Prima del primo blocco della squadra (blocchi veri, anche per l'operatore).
            if is_purgeable_turn_status(effective) and not any(
                self._is_row_locked(row.athlete_id, kickoffs, now, lock_margin) for row in roster
            ):
                saved, bench = self._bench_for_editing(
                    saved=saved,
                    bench=bench,
                    roster=roster,
                    excess=excess,
                    unresolved=unresolved,
                    no_vote=no_vote_reasons,
                )
            evaluation = evaluate_lineup(
                module=saved.module,
                starters=starters,
                bench=bench,
                roster_athlete_ids=self._fieldable_ids(roster),
                athlete_names={**names_by_id, **excess, **unresolved},
                excess_athlete_ids=excess,
                # Chi è nella formazione salvata era in rosa quando è stata salvata: se ora
                # non c'è, l'ha lasciata davvero («non è più nella tua rosa»).
                left_roster_athlete_ids=names_by_id.keys(),
                role_unresolved_athlete_ids=unresolved,
                unfieldable_athlete_ids={str(item) for item in no_vote_reasons},
            )
            issues = [
                LineupIssueResponse(code=item.code, message=item.message)
                for item in evaluation.issues
            ]
        if draft_response is not None and departed_cleanup:
            cleanup = drop_departed_athletes(
                starter_ids=draft_response.starter_athlete_ids,
                bench_ids=draft_response.bench_athlete_ids,
                roster_athlete_ids=owned_ids,
                locked_athlete_ids=locked_departed,
            )
            if cleanup.removed_ids:
                draft_response = draft_response.model_copy(
                    update={
                        "starter_athlete_ids": [str(item) for item in cleanup.starter_ids],
                        "bench_athlete_ids": [str(item) for item in cleanup.bench_ids],
                    }
                )
                if any(draft_response.starter_athlete_ids):
                    draft_names = self._athlete_names([str(item) for item in cleanup.removed_ids])
                    left_roster.extend(
                        LeftRosterRemoval(name=draft_names.get(str(item), ""))
                        for item in cleanup.removed_ids
                    )
        if turn_editable:
            roster_block = self._roster_block_issue(fantasy_team_id, league=league_access.league)
            if roster_block is not None:
                issues.insert(0, roster_block)
        if draft_response is not None and unresolved:
            # Come per la formazione salvata: chi non ha un ruolo in tribuna non si restituisce.
            kept_ids = drop_role_quota_excess_from_tribuna(
                draft_response.bench_athlete_ids, unresolved
            )
            if len(kept_ids) != len(draft_response.bench_athlete_ids):
                draft_response = draft_response.model_copy(update={"bench_athlete_ids": kept_ids})
        if draft_response is not None and not any(draft_response.starter_athlete_ids):
            # Bozza senza nessun titolare (es. copia di una formazione non più in rosa): non è una
            # formazione, la si ignora invece di mostrarla come «bozza salvata».
            draft_response = None
        # All'inizio del turno la formazione è stata sistemata dalla regola di sistema
        # (fantasy_lineups.turn_start): l'avviso dice chi è entrato al posto di chi, finché il
        # fantallenatore non salva di nuovo. Per chi è citato lì non serve più l'avviso
        # «scegli chi mettere al suo posto». Nessuna query finché il primo blocco è lontano.
        turn_start = (
            [
                notice
                for notice in turn_start_notices(
                    self._session,
                    league_id=league_id,
                    round_id=fantasy_round.id,
                    team_id=fantasy_team_id,
                )
                if notice.applied_at > submission.submitted_at
            ]
            if submission is not None
            and (
                fantasy_round.cutoff_at is None
                or now
                >= fantasy_round.cutoff_at - timedelta(minutes=MAX_LINEUP_LOCK_MARGIN_MINUTES)
            )
            else []
        )
        settled_ids = {item for notice in turn_start for item in notice.departed_athlete_ids}
        if is_purgeable_turn_status(effective) and (submission is not None or draft is not None):
            # Chi è uscito dalla rosa è già stato tolto dal DB al momento dell'uscita
            # (fantasy_lineups.departures): l'avviso col nome resta finché il fantallenatore non
            # salva di nuovo formazione o bozza, e sparisce se nel frattempo è tornato in rosa.
            # Se in panchina al suo posto è già salito qualcuno l'avviso lo nomina, invece di
            # chiedere chi mettere al suo posto (Rosario, 20/11).
            last_saved = max(
                moment
                for moment in (
                    submission.submitted_at if submission is not None else None,
                    draft.saved_at if draft is not None else None,
                )
                if moment is not None
            )
            left_roster[:0] = [
                notice.removal()
                for notice in departure_notices(
                    self._session,
                    league_id=league_id,
                    round_id=fantasy_round.id,
                    team_id=fantasy_team_id,
                )
                if notice.removed_at > last_saved
                and notice.athlete_id not in owned_ids
                and notice.athlete_id not in settled_ids
            ]
        if left_roster:
            issues[:0] = [
                LineupIssueResponse(code=LINEUP_ATHLETE_LEFT_ROSTER_CODE, message=message)
                for message in lineup_athlete_left_roster_messages(left_roster)
            ]
        # Stesso codice dell'avviso «non è più nella tua rosa»: web e app lo mostrano già nello
        # stesso riquadro, in testa.
        issues[:0] = [
            LineupIssueResponse(code=LINEUP_ATHLETE_LEFT_ROSTER_CODE, message=message)
            for notice in turn_start
            for message in notice.messages
        ]
        max_automatic_substitutions = self._max_automatic_substitutions_for_league(league_id)
        moves = list(submission.tactical_moves) if submission is not None else []
        moves.sort(key=lambda row: row.sequence)
        used = len(moves)
        locked_ids = [str(row.athlete_id) for row in roster if locked_flags[row.athlete_id]]
        previous = self._load_previous_submission(fantasy_team_id, fantasy_round)
        copy_preview = None
        if previous is not None:
            copy_preview = copy_previous_lineup(
                previous_module=previous.module.value,
                previous_starter_ids=self._starter_order_from_submission(previous),
                previous_bench_ids=self._bench_order_from_submission(previous),
                roster_athlete_ids=self._fieldable_ids(roster),
                locked_athlete_ids=locked_ids,
                current_confirmed_slots=self._slots_from_submission(submission),
                current_confirmed_bench=self._bench_order_from_submission(submission),
                role_by_athlete_id={str(row.athlete_id): row.role for row in roster},
                excess_athlete_ids=excess,
                athlete_names={**excess, **unresolved},
                role_unresolved_athlete_ids=unresolved,
            )
        copy_issues = (
            [
                LineupIssueResponse(code=item.code, message=item.message)
                for item in copy_preview.issues
            ]
            if copy_preview is not None
            else []
        )
        copy_available = (
            previous is not None
            and turn_editable
            and any_unlocked
            and (copy_preview is None or not copy_preview.blocked)
            # Con nessun titolare ancora in rosa la copia darebbe una bozza vuota: non si offre.
            and (
                copy_preview is None
                or any(item not in {None, ""} for item in copy_preview.starter_ids)
            )
        )
        loaded_team = self._session.get(FantasyTeam, fantasy_team_id)
        return LineupContextResponse(
            leagueId=str(league_id),
            fantasyTeamId=str(fantasy_team_id),
            teamName=loaded_team.name if loaded_team is not None else "",
            roundId=str(fantasy_round.id),
            roundNumber=fantasy_round.number,
            kind=fantasy_round.kind.value,
            cutoffAt=fantasy_round.cutoff_at,
            status=fantasy_round.status.value,
            effectiveStatus=effective.value,
            modificationAllowed=turn_editable and any_unlocked,
            serverNow=now,
            maxAutomaticSubstitutions=max_automatic_substitutions,
            benchActiveSize=BENCH_ACTIVE_SIZE,
            benchRoleQuota={role.value: quota for role, quota in BENCH_ACTIVE_ROLE_QUOTA.items()},
            lineupLockMarginMinutes=lock_margin,
            maxTacticalMoves=MAX_TACTICAL_MOVES,
            tacticalMovesUsed=used,
            tacticalMovesRemaining=remaining_tactical_moves(used=used),
            tacticalMoves=[self._to_tactical_move(row) for row in moves],
            modules=[
                ModuleCountsResponse(
                    code=item.code.value,
                    goalkeepers=item.goalkeepers,
                    defenders=item.defenders,
                    midfielders=item.midfielders,
                    forwards=item.forwards,
                )
                for item in approved_module_catalog()
            ],
            roster=[
                self._to_roster_player(
                    row,
                    kickoffs=kickoffs,
                    locked_flags=locked_flags,
                    scores_by_athlete=scores_by_athlete,
                    probable=probable.get(row.athlete_id),
                    no_vote_reason=no_vote_reasons.get(row.athlete_id),
                )
                for row in roster
                # Chi non ha un ruolo nel listone non si schiera e qui non c'è (20/11): web e app,
                # anche le versioni già installate, mettono in panchina tutta questa `roster` e
                # rifiutano da sé un panchinaro senza ruolo (`unresolved_role`), quindi con lui
                # la formazione non si salverebbe mai. Resta in GET /rosa con `role: null` e il
                # problema `role_unresolved`. Chi è già in campo e bloccato ha il ruolo con cui è
                # stato schierato (`_keep_fielded_locked_excess`) e resta.
                if row.role is not None
            ],
            lineup=saved,
            previousLineup=self._to_previous(previous) if previous is not None else None,
            draft=draft_response,
            copyAvailable=copy_available,
            copyIssues=copy_issues,
            issues=issues,
            leagueHasAiManager=self._league_has_ai_manager(league_id),
            unavailableAthleteIds=[
                str(row.athlete_id)
                for row in roster
                if row.role is not None and row.athlete_id in no_vote_reasons
            ],
            unavailableReasons={
                str(row.athlete_id): UNAVAILABLE_CODE
                for row in roster
                if row.role is not None
                and row.athlete_id in moved_out
                and row.athlete_id in no_vote_reasons
            },
        )

    @staticmethod
    def _bench_for_editing(
        *,
        saved: SavedLineupResponse,
        bench: list[LineupPlayerRef],
        roster: list[_RosterRow],
        excess: Mapping[str, str],
        unresolved: Mapping[str, str],
        no_vote: Mapping[UUID, str],
    ) -> tuple[SavedLineupResponse, list[LineupPlayerRef]]:
        """Panchina restituita da GET prima del primo blocco: completa e con la quota dei primi 10.

        Rosario, 20/11 (lega demo): con un portiere salito al 10° posto e l'unico attaccante da
        far salire arrivato in rosa dopo l'ultimo salvataggio e senza voto in questo turno, web e
        app (anche le versioni già installate) lo tengono sempre in coda alla tribuna, perché non
        è nella formazione salvata: «Sistema la panchina» e «Formazione migliore» non cambiavano
        niente e il salvataggio restava bloccato da loro stessi. Qui chi è in rosa ma non nella
        formazione salvata entra in coda alla panchina restituita, come la mettono web e app
        (prima chi prende il voto, poi chi no; chi è in esubero o senza ruolo no), e se nei primi
        10 manca un ruolo sale il primo della tribuna con quel ruolo
        (``restore_bench_active_roles``, con la quota contata come web e app). Solo in lettura:
        nel DB la formazione resta com'è fino al prossimo salvataggio, che la manda completa.
        Nessuno ha la partita iniziata (il chiamante lo garantisce), quindi niente blocchi.
        """
        present = {player.athlete_id for player in (*saved.starters, *saved.bench)}
        present |= {str(ref.athlete_id) for ref in bench}
        newcomers = [
            row
            for row in roster
            if str(row.athlete_id) not in present
            and row.role is not None
            and str(row.athlete_id) not in excess
            and str(row.athlete_id) not in unresolved
        ]
        newcomers.sort(key=lambda row: row.athlete_id in no_vote)
        refs = [
            *bench,
            *(LineupPlayerRef(athlete_id=str(row.athlete_id), role=row.role) for row in newcomers),
        ]
        outcome = restore_bench_active_roles(
            refs,
            unavailable_athlete_ids={
                ref.athlete_id
                for ref in refs
                if str(ref.athlete_id) in excess or str(ref.athlete_id) in unresolved
            },
            # Con chi è arrivato dopo l'ultimo salvataggio la quota si conta come web e app già
            # installati (anche chi non prende il voto), perché solo così da lì si salva. Senza
            # nuovi arrivati come la validazione: una formazione salvata valida non cambia.
            unfieldable_athlete_ids=(
                ()
                if newcomers
                else {ref.athlete_id for ref in refs if UUID(str(ref.athlete_id)) in no_vote}
            ),
        )
        if not newcomers and not outcome.changed:
            return saved, bench
        by_id: dict[str, LineupPlayerResponse] = {
            player.athlete_id: player for player in saved.bench
        }
        for row in newcomers:
            assert row.role is not None
            by_id[str(row.athlete_id)] = LineupPlayerResponse(
                athleteId=str(row.athlete_id),
                athleteName=row.athlete_name,
                role=row.role.value,
                slotKind=LineupSlotKind.BENCH.value,
                sortOrder=0,
            )
        shown = [
            by_id[str(ref.athlete_id)].model_copy(update={"sort_order": index})
            for index, ref in enumerate(
                ref for ref in outcome.bench if str(ref.athlete_id) in by_id
            )
        ]
        return saved.model_copy(update={"bench": shown}), list(outcome.bench)

    def _league_has_ai_manager(self, league_id: UUID) -> bool:
        found = self._session.scalar(
            select(LeagueMembership.id)
            .join(User, User.id == LeagueMembership.user_id)
            .where(
                LeagueMembership.league_id == league_id,
                User.user_type == UserType.AI,
            )
            .limit(1)
        )
        return found is not None

    def _athlete_kickoffs(
        self,
        *,
        round_id: UUID,
        season_year: int,
        athlete_ids: list[UUID],
        for_update: bool = False,
    ) -> dict[UUID, _KickoffRef]:
        # Estratta in fantasy_lineups.kickoffs: serve anche a
        # LineupLockReminderService, che gira come job periodico senza un
        # LeagueAccess autenticato.
        return athlete_kickoffs(
            self._session,
            round_id=round_id,
            season_year=season_year,
            athlete_ids=athlete_ids,
            for_update=for_update,
        )

    def _locked_departed_ids(
        self,
        *,
        round_id: UUID,
        season_year: int,
        owned_ids: set[str],
        athlete_ids: list[str],
        now: datetime,
        lock_margin: int,
    ) -> set[str]:
        """Tra chi è schierato ma non è più in rosa, chi ha la partita già iniziata (o in blocco).

        Il blocco è quello vero della partita, senza l'esenzione dell'operatore: la formazione
        di chi ha già giocato è storia del punteggio e non si tocca.
        """
        departed: list[UUID] = []
        for raw in dict.fromkeys(athlete_ids):
            if not raw or raw in owned_ids:
                continue
            try:
                departed.append(UUID(raw))
            except ValueError:
                continue
        if not departed:
            return set()
        kickoffs = self._athlete_kickoffs(
            round_id=round_id, season_year=season_year, athlete_ids=departed
        )
        return {
            str(athlete_id)
            for athlete_id in departed
            if self._is_row_locked(athlete_id, kickoffs, now, lock_margin)
        }

    def _athlete_names(self, athlete_ids: list[str]) -> dict[str, str]:
        """Nome (``canonical_name``) per id calciatore, chiavi come stringhe."""
        parsed: list[UUID] = []
        for raw in dict.fromkeys(athlete_ids):
            try:
                parsed.append(UUID(str(raw)))
            except ValueError:
                continue
        if not parsed:
            return {}
        return {
            str(athlete_id): name
            for athlete_id, name in self._session.execute(
                select(Athlete.id, Athlete.canonical_name).where(Athlete.id.in_(parsed))
            ).all()
        }

    def _outside_roster_names(
        self, roster: list[_RosterRow], athlete_ids: list[UUID] | list[str]
    ) -> dict[str, str]:
        """Nomi di chi è nella formazione proposta ma non nella rosa della squadra.

        Sia chi l'ha lasciata (ceduto, svincolato, tolto dall'admin) sia chi non c'è mai stato:
        li distingue `_left_roster_athlete_ids`. Nessuna query quando sono tutti in rosa (il
        caso normale). Chi è in rosa ma in esubero di ruolo non è tra questi: lo nomina
        `_role_quota_excess`.
        """
        owned = {str(row.athlete_id) for row in roster}
        outside = [str(item) for item in athlete_ids if item and str(item) not in owned]
        return self._athlete_names(outside) if outside else {}

    def _left_roster_athlete_ids(self, team_id: UUID, athlete_ids: Iterable[str]) -> set[str]:
        """Chi, tra questi calciatori fuori rosa, nella rosa della squadra c'è stato davvero.

        Lo dice lo storico dei possessi (``RosterOwnershipInterval``), che ogni ingresso in rosa
        apre: per loro il messaggio è «… non è più nella tua rosa». Per gli altri (es. un
        calciatore di un'altra squadra) resta il neutro «… non è nella tua rosa». Nessuna query
        se la lista è vuota (il caso normale).
        """
        parsed = [UUID(item) for item in athlete_ids]
        if not parsed:
            return set()
        return {
            str(athlete_id)
            for athlete_id in self._session.scalars(
                select(RosterOwnershipInterval.athlete_id)
                .where(
                    RosterOwnershipInterval.fantasy_team_id == team_id,
                    RosterOwnershipInterval.athlete_id.in_(parsed),
                )
                .distinct()
            ).all()
        }

    @staticmethod
    def _keep_fielded_locked_excess(
        roster: list[_RosterRow],
        submission: LineupSubmission | None,
        locked_athlete_ids: Iterable[object],
    ) -> list[_RosterRow]:
        """Chi è già in campo resta schierabile per il turno anche se segnato in esubero dopo.

        Un cambio di ruolo arrivato dopo lo schieramento (listone aggiornato a turno in corso,
        QA 20/11) ricalcola la rosa e può segnare in esubero proprio un calciatore della
        formazione confermata già bloccato (partita iniziata o imminente). Lui non si può più
        togliere: se contasse come esubero la formazione resterebbe non salvabile fino alla
        fine del turno, e i client lo toglierebbero dalla formazione inviata. Come per il ruolo
        (`_validation_roles`), per il turno in corso vale la situazione con cui è stato
        schierato: qui il flag non conta. Dal turno dopo, o appena non è più bloccato, sì.

        Lo stesso per chi ha perso il ruolo nel listone dopo lo schieramento (20/11): già in
        campo e bloccato, ha il ruolo con cui è stato schierato e non conta tra chi non ha un
        ruolo (`_role_unresolved`).
        """
        if submission is None:
            return roster
        locked = {str(item) for item in locked_athlete_ids}
        fielded_locked = {
            str(player.athlete_id): player.role
            for player in submission.players
            if str(player.athlete_id) in locked
        }
        if not fielded_locked:
            return roster
        kept: list[_RosterRow] = []
        for row in roster:
            fielded_role = fielded_locked.get(str(row.athlete_id))
            if fielded_role is not None and (row.exceeds_role_quota or row.role is None):
                role = row.role if row.role is not None else fielded_role
                row = replace(row, exceeds_role_quota=False, role=role)
            kept.append(row)
        return kept

    @staticmethod
    def _role_quota_excess(roster: list[_RosterRow]) -> dict[str, str]:
        """Chi è in rosa ma in esubero di ruolo (``exceeds_role_quota``): id -> nome.

        Non si schiera finché la rosa non torna in regola; il nome serve ai messaggi.
        """
        return {str(row.athlete_id): row.athlete_name for row in roster if row.exceeds_role_quota}

    @staticmethod
    def _role_unresolved(roster: list[_RosterRow]) -> dict[str, str]:
        """Chi è in rosa ma senza ruolo nemmeno con i ripieghi del risolutore: id -> nome.

        Decisione di Rosario del 20/11: vale come chi è in esubero di ruolo. Resta in rosa (e
        la rosa resta ``invalid`` con ``role_unresolved``), non si schiera finché non riceve un
        ruolo e non blocca la formazione degli altri (`roster_allows_lineup`). Chi è anche
        segnato in esubero conta lì.
        """
        return {
            str(row.athlete_id): row.athlete_name
            for row in roster
            if row.role is None and not row.exceeds_role_quota
        }

    @staticmethod
    def _fieldable_ids(roster: list[_RosterRow]) -> list[str]:
        """La rosa schierabile: tutti tranne chi è in esubero di ruolo o non ha un ruolo."""
        return [
            str(row.athlete_id)
            for row in roster
            if not row.exceeds_role_quota and row.role is not None
        ]

    @staticmethod
    def _is_row_locked(
        athlete_id: UUID,
        kickoffs: dict[UUID, _KickoffRef],
        now: datetime,
        margin_minutes: int,
    ) -> bool:
        ref = kickoffs.get(athlete_id)
        if ref is None:
            return False
        return is_athlete_kickoff_locked(
            now=now,
            kickoff_at=ref.kickoff_at,
            status_short=ref.status_short,
            lock_latched=ref.lock_latched,
            margin_minutes=margin_minutes,
        )

    def _lineup_lock_margin_for_league(self, league_id: UUID) -> int:
        margin = self._session.execute(
            select(LeagueRules.lineup_lock_margin_minutes).where(LeagueRules.league_id == league_id)
        ).scalar_one_or_none()
        return margin if margin is not None else DEFAULT_LINEUP_LOCK_MARGIN_MINUTES

    def _max_automatic_substitutions_for_league(self, league_id: UUID) -> int:
        rules = self._session.execute(
            select(LeagueRules.max_automatic_substitutions).where(
                LeagueRules.league_id == league_id
            )
        ).scalar_one_or_none()
        return rules if rules is not None else MAX_AUTOMATIC_SUBSTITUTIONS

    def _sync_round_kickoffs(
        self,
        fantasy_round: FantasyRound,
        *,
        now: datetime,
        actor_id: UUID,
        commit: bool,
    ) -> None:
        if fantasy_round.status == FantasyTurnStatus.SKIPPED:
            return
        FantasyTurnService(self._session)._reconcile_cutoff(
            fantasy_round,
            now=now,
            actor_id=actor_id,
            commit=commit,
        )

    @staticmethod
    def _slots_from_ids(starter_ids: list[UUID], bench_ids: list[UUID]) -> dict[str, str]:
        slots: dict[str, str] = {}
        for athlete_id in starter_ids:
            slots[str(athlete_id)] = LineupSlotKind.STARTER.value
        for athlete_id in bench_ids:
            slots[str(athlete_id)] = LineupSlotKind.BENCH.value
        return slots

    @staticmethod
    def _slots_from_submission(submission: LineupSubmission | None) -> dict[str, str]:
        if submission is None:
            return {}
        return {str(player.athlete_id): player.slot_kind.value for player in submission.players}

    @staticmethod
    def _starter_order_from_submission(submission: LineupSubmission | None) -> list[str]:
        if submission is None:
            return []
        starters = [
            player for player in submission.players if player.slot_kind == LineupSlotKind.STARTER
        ]
        starters.sort(key=lambda row: row.sort_order)
        return [str(player.athlete_id) for player in starters]

    @staticmethod
    def _bench_order_from_submission(submission: LineupSubmission | None) -> list[str]:
        if submission is None:
            return []
        bench = [
            player for player in submission.players if player.slot_kind == LineupSlotKind.BENCH
        ]
        bench.sort(key=lambda row: row.sort_order)
        return [str(player.athlete_id) for player in bench]

    @staticmethod
    def _parse_role(value: str) -> FantasyRole | None:
        try:
            return FantasyRole(value)
        except ValueError:
            return None

    def _to_saved(self, submission: LineupSubmission) -> SavedLineupResponse:
        starters: list[LineupPlayerResponse] = []
        bench: list[LineupPlayerResponse] = []
        ordered = sorted(
            submission.players,
            key=lambda row: (0 if row.slot_kind == LineupSlotKind.STARTER else 1, row.sort_order),
        )
        for row in ordered:
            item = LineupPlayerResponse(
                athleteId=str(row.athlete_id),
                athleteName=row.athlete.canonical_name if row.athlete else "",
                role=row.role.value,
                slotKind=row.slot_kind.value,
                sortOrder=row.sort_order,
            )
            if row.slot_kind == LineupSlotKind.STARTER:
                starters.append(item)
            else:
                bench.append(item)
        starters.sort(key=lambda item: item.sort_order)
        bench.sort(key=lambda item: item.sort_order)
        return SavedLineupResponse(
            id=str(submission.id),
            module=submission.module.value,
            revision=submission.revision,
            submittedAt=submission.submitted_at,
            systemGeneratedAi=submission.system_generated_ai,
            aiAlgorithmVersion=submission.ai_algorithm_version,
            aiDecidedAt=submission.ai_decided_at,
            autoResolutionSource=(
                submission.auto_resolution_source.value
                if submission.auto_resolution_source
                else None
            ),
            starters=starters,
            bench=bench,
        )

    def _probable_hints(
        self,
        round_id: UUID,
        athlete_ids: list[UUID],
    ) -> dict[UUID, AthleteProbable]:
        """Indizi opzionali. Un errore qui non deve impedire di aprire la formazione."""
        return probable_hints(self._session, round_id, athlete_ids)

    @staticmethod
    def _no_vote_reasons(
        athlete_ids: list[UUID],
        kickoffs: dict[UUID, _KickoffRef],
        probable: dict[UUID, AthleteProbable],
        *,
        include_schedule: bool = True,
        moved_out: Collection[UUID] = (),
    ) -> dict[UUID, str]:
        """Chi di sicuro non prende il voto in questo turno (``fantasy_lineups.availability``)."""
        return no_vote_reasons(
            athlete_ids,
            kickoffs,
            probable,
            include_schedule=include_schedule,
            moved_out_athlete_ids=moved_out,
        )

    def _moved_out_athletes(
        self, round_id: UUID, season_year: int, athlete_ids: list[UUID]
    ) -> set[UUID]:
        """Chi ha il club con la partita spostata fuori dal turno («Partite spostate», 2/12)."""
        return moved_out_athlete_ids(
            self._session, round_id=round_id, season_year=season_year, athlete_ids=athlete_ids
        )

    def _reject_newly_blocked_starters(
        self,
        *,
        round_id: UUID,
        season_year: int,
        roster_ids: list[UUID],
        starter_ids: list[UUID],
        kickoffs: dict[UUID, _KickoffRef],
        previous_starter_ids: set[UUID],
        round_started: bool,
        reasons: Mapping[UUID, str] | None = None,
    ) -> None:
        """Chi di sicuro non prende il voto non entra tra i titolari (chi c'era già resta).

        Le indisponibilità confermate, «nessuna partita» e «partita rinviata» valgono sempre,
        come nell'interfaccia (che li segnala non selezionabili già prima del primo blocco).
        ``reasons``: i motivi già calcolati da chi chiama con ``_no_vote_reasons`` sugli stessi
        ``roster_ids`` e ``kickoffs`` (con le partite in programma); senza, si calcolano qui.
        """
        if reasons is None:
            reasons = self._no_vote_reasons(
                roster_ids,
                kickoffs,
                self._probable_hints(round_id, roster_ids),
                include_schedule=True,
                moved_out=self._moved_out_athletes(round_id, season_year, roster_ids),
            )
        entering = [
            item for item in starter_ids if item in reasons and item not in previous_starter_ids
        ]
        if entering:
            raise ValidationAuthError(
                "Non puoi mettere titolare chi non prenderà il voto in questo turno "
                f"({reasons[entering[0]].lower()}).",
                code="player_unavailable",
            )

    def _reject_locked_newcomers_in_active_bench(
        self,
        *,
        submission: LineupSubmission | None,
        bench_ids: list[str],
        locked_ids: list[str],
    ) -> None:
        """Chi ha già giocato e non era in formazione non entra nei primi 10 della panchina.

        Succede se la formazione automatica era vuota o se un calciatore è arrivato a turno
        iniziato: metterlo in panchina attiva sapendo già come è andato sarebbe un vantaggio.
        """
        if submission is None or not locked_ids:
            return
        previous = self._slots_from_submission(submission)
        locked = set(locked_ids)
        for athlete_id in bench_ids[:BENCH_ACTIVE_SIZE]:
            if athlete_id in locked and athlete_id not in previous:
                raise ValidationAuthError(
                    "Chi ha già la partita iniziata e non era in formazione può andare solo "
                    "in tribuna (dall'11° posto in poi).",
                    code="bench_order_locked",
                )

    @staticmethod
    def _starter_ids_of(
        submission: LineupSubmission | None, draft: LineupDraft | None = None
    ) -> set[UUID]:
        previous: set[UUID] = set()
        if submission is not None:
            previous |= {
                player.athlete_id
                for player in submission.players
                if player.slot_kind == LineupSlotKind.STARTER
            }
        if draft is not None:
            previous |= {UUID(str(item)) for item in draft.starter_athlete_ids if item}
        return previous

    @staticmethod
    def _to_roster_player(
        row: _RosterRow,
        *,
        kickoffs: dict[UUID, _KickoffRef],
        locked_flags: dict[UUID, bool],
        scores_by_athlete: dict[UUID, RoundAthleteScore],
        probable: AthleteProbable | None = None,
        no_vote_reason: str | None = None,
    ) -> LineupRosterPlayerResponse:
        kickoff = kickoffs.get(row.athlete_id)
        score = scores_by_athlete.get(row.athlete_id)
        return LineupRosterPlayerResponse(
            athleteId=str(row.athlete_id),
            athleteName=row.athlete_name,
            role=row.role.value if row.role is not None else None,
            slotIndex=row.slot_index,
            locked=locked_flags[row.athlete_id],
            lockLatched=kickoff.lock_latched if kickoff is not None else False,
            kickoffAt=kickoff.kickoff_at if kickoff is not None else None,
            fixtureStatus=kickoff.status_short if kickoff is not None else None,
            photoUrl=row.photo_url,
            realTeamName=row.real_team_name,
            fantasyScore=score.fantasy_score if score is not None else None,
            baseScore=score.base_score if score is not None else None,
            bonusTotal=score.bonus_total if score is not None else 0.0,
            malusTotal=score.malus_total if score is not None else 0.0,
            bonusMalus=list(score.bonus_malus) if score is not None else [],
            substitutedOutMinute=score.substituted_out_minute if score is not None else None,
            substitutedInMinute=score.substituted_in_minute if score is not None else None,
            fixtureStatusLabel=score.fixture_status_label if score is not None else None,
            probableHint=(
                "unavailable"
                if no_vote_reason is not None
                else None
                if probable is None
                else probable.hint
            ),
            probableNote=no_vote_reason or (None if probable is None else probable.note),
            probableAbsence=(
                (probable.absence if probable is not None and probable.blocked else "other")
                if no_vote_reason is not None
                else None
                if probable is None
                else probable.absence
            ),
            # In dubbio (1.5): solo se nient'altro gli toglie il voto. Resta selezionabile.
            probableDoubt=(no_vote_reason is None and probable is not None and probable.doubtful),
            # Chi di sicuro non prende il voto non è selezionabile come titolare.
            selectionBlocked=no_vote_reason is not None,
            exceedsRoleQuota=row.exceeds_role_quota,
        )

    def _to_previous(self, submission: LineupSubmission) -> PreviousLineupResponse:
        saved = self._to_saved(submission)
        round_number = submission.round.number if submission.round is not None else 0
        return PreviousLineupResponse(
            roundId=str(submission.round_id),
            roundNumber=round_number,
            module=saved.module,
            starters=saved.starters,
            bench=saved.bench,
        )

    def _to_draft(self, draft: LineupDraft) -> LineupDraftResponse:
        copy_number = None
        if draft.copy_source_round_id is not None:
            source = self._session.get(FantasyRound, draft.copy_source_round_id)
            copy_number = source.number if source is not None else None
        return LineupDraftResponse(
            module=draft.module.value,
            starterAthleteIds=self._stringify_ids(draft.starter_athlete_ids),
            benchAthleteIds=self._stringify_ids(draft.bench_athlete_ids),
            savedAt=draft.saved_at,
            copySourceRoundId=(
                str(draft.copy_source_round_id) if draft.copy_source_round_id is not None else None
            ),
            copySourceRoundNumber=copy_number,
        )

    @staticmethod
    def _stringify_ids(values: object) -> list[str]:
        if not isinstance(values, list):
            return []
        result: list[str] = []
        for item in values:
            if item in {None, ""}:
                result.append("")
            else:
                result.append(str(item))
        return result

    def _require_validated_roster(self, team: FantasyTeam, league_access: LeagueAccess) -> None:
        """Rosa convalidata, o non convalidata solo per gli esuberi o per chi non ha un ruolo.

        I calciatori in esubero (``exceeds_role_quota``) e quelli senza ruolo nel listone
        (``role_unresolved``, 20/11) restano comunque fuori dalla formazione: vedi
        `roster_allows_lineup`. Se la rosa è bloccata perché un ruolo è
        oltre quota senza nessuno segnato (KO-A), si segnano gli esuberi e si riprova.
        Una rosa convalidata non si tocca: la formazione già passa e un calciatore
        riclassificato dopo lo schieramento deve restare schierabile. Uno stato salvato
        "validated" ormai oltre quota lo correggono i cambi di ruolo, le scritture e le
        letture della rosa (`refresh_team_composition`), non la formazione; chi era già in
        campo resta schierabile per il turno (`_keep_fielded_locked_excess`). La squadra è già
        bloccata ``for_update`` e il flag appena scritto vale anche per `_roster_rows`
        (stessi oggetti della sessione); il commit resta quello del salvataggio, o del
        router se il salvataggio fallisce.
        """
        league = league_access.league
        if roster_allows_lineup(self._session, team, league=league):
            return
        if flag_role_quota_overflow(self._session, team, league=league) and roster_allows_lineup(
            self._session, team, league=league
        ):
            return
        raise ValidationAuthError(
            self._roster_block_message(team, league=league),
            code=ROSTER_NOT_VALIDATED_CODE,
        )

    def _roster_block_message(self, team: FantasyTeam, *, league: League) -> str:
        """Perché la rosa non può schierare: per una rosa incompleta lo si dice coi numeri.

        Il caso tipico è lo scambio 2 per 1 o lo svincolo che lascia la squadra a 34/35 (QA del
        19/11): il regolamento lo blocca finché la rosa non è completa, ma il messaggio parlava
        solo di «convalida».
        """
        filled = (
            self._session.scalar(
                select(func.count(FantasyRosterSlot.id)).where(
                    FantasyRosterSlot.fantasy_team_id == team.id,
                    FantasyRosterSlot.athlete_id.is_not(None),
                )
            )
            or 0
        )
        roster_size = resolve_league_rules_limits(self._session, league.id).roster_size
        if filled < roster_size:
            pending = open_replacements(self._session, team.id)
            if pending:
                # 1.5: dopo uno scambio sbilanciato il sostituto si sceglie subito, anche a
                # mercato chiuso: lo si dice invece di rimandare a mercato o scambi.
                missing = missing_roles_label(row.role for row in pending)
                return (
                    f"Rosa incompleta: {filled} giocatori su {roster_size}. Dopo lo scambio "
                    f"{'ti mancano' if len(pending) > 1 else 'ti manca'} {missing}: scegli il "
                    "sostituto per schierare la formazione."
                )
            return (
                f"Rosa incompleta: {filled} giocatori su {roster_size}. Completa la rosa "
                "(mercato o scambio) per schierare la formazione."
            )
        return ROSTER_NOT_VALIDATED_MESSAGE

    def _roster_block_issue(
        self, fantasy_team_id: UUID, *, league: League
    ) -> LineupIssueResponse | None:
        """Lo stesso controllo di `_require_validated_roster`, in lettura (GET formazione).

        Prima GET diceva ``issues: []`` e il salvataggio rispondeva 400 ``roster_not_validated``
        (QA del 19/11, squadra rimasta a 34/35): ora il motivo arriva già con la formazione.
        Non cambia cosa è permesso.
        """
        team = self._session.get(FantasyTeam, fantasy_team_id)
        if team is None or roster_allows_lineup(self._session, team, league=league):
            return None
        return LineupIssueResponse(
            code=ROSTER_NOT_VALIDATED_CODE,
            message=self._roster_block_message(team, league=league),
        )

    def _upsert_draft(
        self,
        *,
        league_id: UUID,
        round_id: UUID,
        team_id: UUID,
        user_id: UUID,
        module_code: str,
        starter_ids: list[str],
        bench_ids: list[str],
        now: datetime,
        copy_source_round_id: UUID | None,
    ) -> LineupDraft:
        module = parse_module(module_code)
        assert module is not None
        draft = self._load_draft(round_id, team_id, for_update=True)
        if draft is None:
            draft = LineupDraft(
                league_id=league_id,
                round_id=round_id,
                fantasy_team_id=team_id,
                module=module,
                starter_athlete_ids=starter_ids,
                bench_athlete_ids=bench_ids,
                saved_at=now,
                saved_by_user_id=user_id,
                copy_source_round_id=copy_source_round_id,
            )
            self._session.add(draft)
        else:
            draft.module = module
            draft.starter_athlete_ids = starter_ids
            draft.bench_athlete_ids = bench_ids
            draft.saved_at = now
            draft.saved_by_user_id = user_id
            draft.copy_source_round_id = copy_source_round_id
        self._session.flush()
        return draft

    def _load_previous_submission(
        self,
        team_id: UUID,
        current_round: FantasyRound,
    ) -> LineupSubmission | None:
        stmt = (
            select(LineupSubmission)
            .join(FantasyRound, LineupSubmission.round_id == FantasyRound.id)
            .where(
                LineupSubmission.fantasy_team_id == team_id,
                FantasyRound.league_id == current_round.league_id,
                FantasyRound.number < current_round.number,
                # Una formazione «a zero» del sistema non si copia (stessa regola del fallback).
                or_(
                    LineupSubmission.auto_resolution_source.is_(None),
                    LineupSubmission.auto_resolution_source
                    != LineupAutoResolutionSource.ZERO_FALLBACK,
                ),
            )
            .options(
                selectinload(LineupSubmission.players).selectinload(LineupPlayer.athlete),
                selectinload(LineupSubmission.round),
            )
            .order_by(FantasyRound.number.desc())
        )
        return self._session.scalars(stmt).first()

    def _load_draft(
        self,
        round_id: UUID,
        team_id: UUID,
        *,
        for_update: bool = False,
    ) -> LineupDraft | None:
        stmt = select(LineupDraft).where(
            LineupDraft.round_id == round_id,
            LineupDraft.fantasy_team_id == team_id,
        )
        if for_update:
            stmt = stmt.with_for_update()
        return self._session.scalars(stmt).first()

    @staticmethod
    def _to_tactical_move(row: TacticalMove) -> TacticalMoveResponse:
        from_payload = row.from_payload if isinstance(row.from_payload, dict) else {}
        to_payload = row.to_payload if isinstance(row.to_payload, dict) else {}
        return TacticalMoveResponse(
            sequence=row.sequence,
            status=row.status.value,
            usedAt=row.used_at,
            fromModule=str(from_payload.get("module") or ""),
            toModule=str(to_payload.get("module") or ""),
        )

    def _load_round(
        self,
        league_id: UUID,
        round_id: UUID,
        *,
        for_update: bool = False,
    ) -> FantasyRound:
        stmt = select(FantasyRound).where(
            FantasyRound.id == round_id,
            FantasyRound.league_id == league_id,
        )
        if for_update:
            stmt = stmt.with_for_update()
        row = self._session.scalars(stmt).first()
        if row is None:
            raise ValidationAuthError("Turno non trovato.", code="turn_not_found")
        return row

    def _load_submission(
        self,
        round_id: UUID,
        team_id: UUID,
        *,
        for_update: bool = False,
    ) -> LineupSubmission | None:
        stmt = select(LineupSubmission).where(
            LineupSubmission.round_id == round_id,
            LineupSubmission.fantasy_team_id == team_id,
        )
        stmt = stmt.options(
            selectinload(LineupSubmission.players).selectinload(LineupPlayer.athlete),
            selectinload(LineupSubmission.tactical_moves),
        )
        if for_update:
            stmt = stmt.with_for_update()
        return self._session.scalars(stmt).first()

    def _require_membership(self, league_access: LeagueAccess) -> LeagueMembership:
        membership = self._session.scalar(
            select(LeagueMembership).where(
                LeagueMembership.league_id == league_access.league.id,
                LeagueMembership.user_id == league_access.user.id,
            )
        )
        if membership is None:
            raise ValidationAuthError(
                "Devi essere partecipante della lega per gestire la formazione.",
                code="membership_required",
            )
        return membership

    def _lock_team_for_membership(self, league_id: UUID, membership_id: UUID) -> FantasyTeam:
        team = self._session.scalars(
            select(FantasyTeam)
            .where(
                FantasyTeam.league_id == league_id,
                FantasyTeam.membership_id == membership_id,
            )
            .with_for_update()
            .options(
                # I calciatori della rosa servono subito (`_roster_rows`): caricati in una query
                # sola, non uno per slot mentre il turno e la squadra sono bloccati.
                selectinload(FantasyTeam.slots).selectinload(FantasyRosterSlot.athlete),
                selectinload(FantasyTeam.slots).undefer(FantasyRosterSlot.exceeds_role_quota),
            )
        ).first()
        if team is None:
            raise ValidationAuthError("Squadra non trovata.", code="fantasy_team_not_found")
        return team

    def _resolve_lineup_team(
        self,
        league_access: LeagueAccess,
        target_team_id: UUID | None,
        *,
        for_update: bool = False,
        ensure_created: bool = False,
    ) -> FantasyTeam:
        """Team this request operates on (EP-operatore-test).

        Normally the caller's own team (optionally created lazily on first
        access, like before). An operator (`GLOBAL_OPERATE`) can instead
        target any team already in the league via `target_team_id` — to set
        up or fix a coach's lineup on their behalf, e.g. in test. Operators
        never get a team auto-created this way: the target must already
        exist, same as a normal coach who hasn't opened the roster yet.
        """
        if target_team_id is not None:
            if not self._actor_bypasses_kickoff_lock(league_access):
                raise ValidationAuthError(
                    "Solo un operatore può gestire la formazione di un altro fantallenatore.",
                    code="operator_required",
                )
            query = select(FantasyTeam).where(
                FantasyTeam.id == target_team_id,
                FantasyTeam.league_id == league_access.league.id,
            )
            if for_update:
                query = query.with_for_update()
            query = query.options(
                selectinload(FantasyTeam.slots).selectinload(FantasyRosterSlot.athlete),
                selectinload(FantasyTeam.slots).undefer(FantasyRosterSlot.exceeds_role_quota),
            )
            team = self._session.scalars(query).first()
            if team is None:
                raise ValidationAuthError(
                    "Squadra non trovata in questa lega.", code="fantasy_team_not_found"
                )
            return team

        membership = self._require_membership(league_access)
        if ensure_created:
            team, created = ensure_team_for_membership(
                self._session,
                membership,
                name=self._default_team_name(league_access),
                actor_id=league_access.user.id,
            )
            if created:
                self._session.commit()
        team = (
            self._lock_team_for_membership(league_access.league.id, membership.id)
            if for_update
            else find_team_for_membership(self._session, membership.id, with_slots=True)
        )
        assert team is not None
        if not for_update:
            league = league_access.league
            # Auto-riparazione degli esuberi (EP08-10): si toglie il flag a chi è
            # rientrato in quota e, se la rosa non è convalidata, lo si mette a chi è
            # oltre quota senza flag (KO-A), così la pagina formazione mostra subito chi
            # non è schierabile. Stesso criterio di `_require_validated_roster`.
            changed = False
            if any(slot.exceeds_role_quota for slot in team.slots):
                changed = reconcile_roster_overflow(self._session, league=league, team=team)
            if team.composition_status != RosterCompositionStatus.VALIDATED and (
                flag_role_quota_overflow(self._session, team, league=league)
            ):
                changed = True
            if changed:
                self._session.commit()
                healed = find_team_for_membership(self._session, membership.id, with_slots=True)
                assert healed is not None
                team = healed
        return team

    def _default_team_name(self, league_access: LeagueAccess) -> str:
        return (league_access.user.display_name or "Squadra")[:120]

    def _add_audit(
        self,
        *,
        league_id: UUID,
        actor_id: UUID,
        action: LeagueAuditAction,
        details: dict,
    ) -> None:
        self._session.add(
            LeagueAuditEvent(
                league_id=league_id,
                actor_id=actor_id,
                action=action,
                correlation_id=get_correlation_id(),
                details=details,
            )
        )
