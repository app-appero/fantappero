"""«Ricalcola turno» con una formula a scelta, reversibile (1.6, richiesta di Rosario, 1/12/2026).

Per ogni turno di lega scelto: riapre (se omologato), prepara i voti delle partite del turno con
la formula scelta, rifà le formazioni effettive e i risultati degli scontri e richiude il turno con
quella formula. I voti delle altre formule restano salvati
(`player_match_ratings.formula_version`): tornare indietro vuol dire rifare il ricalcolo con la
formula precedente, e voti, punti, risultati e classifica tornano ESATTAMENTE quelli di prima.

Regole:

- **I voti già salvati si riusano, non si rifanno**: per ogni partita del turno, se la lega ha già
  i voti salvati della formula scelta, restano com'erano (valori e `updated_at`), anche se le
  statistiche o gli eventi nel frattempo sono cambiati. Si calcolano solo le partite che non li
  hanno ancora (la PRIMA volta con una formula nuova). I voti della formula di partenza non si
  toccano mai. `refresh_ratings=True` (solo uso interno: non è esposto né dall'API né dal lavoro
  Celery) li ricalcola sempre dalle statistiche di adesso.
- **Nessuna notifica**: né «Correzione» né «Turno omologato», né l'apertura del turno dopo
  (`notify=False` di `apply_round_correction` e `homologate_round`). «Ricalcola storico» e le
  correzioni puntuali non cambiano.
- **Solo turni finiti** (tutte le partite finite e con le statistiche definitive): gli altri si
  rifiutano con il motivo (`block_reason`).
- **Atomico per turno**: ogni turno gira in una sottotransazione. Se fallisce, il turno resta
  com'era e finisce in `errors` (e nel registro come `failed`); gli altri turni continuano.
- **Registro** (`round_formula_recalcs`): una riga per turno di lega, ok o fallito.
- **Nessuna chiamata al fornitore**: si usano le statistiche già salvate.

Il blocco «un solo ricalcolo alla volta» (Redis) sta in `round_formula_recalc_progress.py` ed è
prenotato da chi mette in coda il lavoro.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from auth.exceptions import AuthError, ValidationAuthError
from auth.models.user import User
from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
    LeagueState,
)
from fantasy_lineups.substitution_service import compute_round_effective_lineups
from fantasy_ratings.config import formula_config_for_version
from fantasy_ratings.service import compute_fixture_ratings, fixtures_with_saved_ratings
from fantasy_turns.homologation_service import apply_round_correction, homologate_round
from fantasy_turns.models import FantasyRound, FantasyRoundFixture, RoundFormulaRecalc
from fantasy_turns.readiness import FINISHED_FIXTURE_STATUSES
from fantasy_turns.rules import STARTED_FIXTURE_STATUSES
from leagues.calendar_round_mapping import is_pre_creation_placeholder
from leagues.models.league import League
from leagues.scoring_service import compute_round_results
from observability.logging import get_logger
from sports_data.fixtures.models import Fixture, PlayerMatchStat

logger = get_logger(__name__)

AUDIT_SOURCE = "formula_recalc"

BLOCKED_SKIPPED = "Turno saltato: non ha partite da ricalcolare."
BLOCKED_NO_FIXTURES = "Il turno non ha partite da ricalcolare."
BLOCKED_STARTED = (
    "Ci sono partite in corso o ancora da giocare: si ricalcolano solo i turni finiti."
)
BLOCKED_UPCOMING = "Il turno non è ancora stato giocato: si ricalcolano solo i turni finiti."
BLOCKED_NO_STATS = "Mancano le statistiche definitive di alcune partite."

#: Stati di un turno per l'elenco (stessi valori del patto `roundRecalc.ts`).
STATUS_HOMOLOGATED = "homologated"
STATUS_PROVISIONAL = "provisional"
STATUS_OPEN = "open"
STATUS_IN_PROGRESS = "in_progress"
STATUS_UPCOMING = "upcoming"
STATUS_SKIPPED = "skipped"
#: Dal meno al più avanzato: un gruppo di turni (stessa finestra, leghe diverse) prende il meno
#: avanzato.
_STATUS_RANK = {
    STATUS_SKIPPED: 0,
    STATUS_UPCOMING: 1,
    STATUS_OPEN: 2,
    STATUS_IN_PROGRESS: 3,
    STATUS_PROVISIONAL: 4,
    STATUS_HOMOLOGATED: 5,
}

LOG_STATUS_OK = "ok"
LOG_STATUS_FAILED = "failed"


class RoundRecalcRefusedError(AuthError):
    """Il turno non si può ricalcolare (con il motivo già in italiano)."""

    def __init__(self, message: str, *, code: str = "round_recalc_blocked") -> None:
        super().__init__(message, code=code)


# ---------------------------------------------------------------------------
# Stato del turno: ricalcolabile o no
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class FixtureFact:
    fixture_id: UUID
    status: str
    kickoff_at: datetime | None
    home_club_id: UUID
    away_club_id: UUID


@dataclass(frozen=True)
class RoundFacts:
    """Partite del turno (non escluse) e club con statistiche definitive, in una lettura sola."""

    fixtures: tuple[FixtureFact, ...] = ()
    stats_clubs: dict[UUID, frozenset[UUID]] = field(default_factory=dict)


@dataclass(frozen=True)
class RoundState:
    status: str
    can_recalc: bool
    blocked_reason: str | None
    window_start: datetime
    window_end: datetime


def load_round_facts(session: Session, round_ids: list[UUID]) -> dict[UUID, RoundFacts]:
    """Partite e statistiche di più turni con due query (l'elenco ne legge centinaia)."""
    if not round_ids:
        return {}
    fixtures_by_round: dict[UUID, list[FixtureFact]] = defaultdict(list)
    rows = session.execute(
        select(
            FantasyRoundFixture.round_id,
            Fixture.id,
            Fixture.status_short,
            Fixture.kickoff_at,
            Fixture.home_club_id,
            Fixture.away_club_id,
        )
        .join(Fixture, Fixture.id == FantasyRoundFixture.fixture_id)
        .where(
            FantasyRoundFixture.round_id.in_(round_ids),
            FantasyRoundFixture.excluded_at.is_(None),
        )
    ).all()
    for round_id, fixture_id, status, kickoff_at, home_club_id, away_club_id in rows:
        fixtures_by_round[round_id].append(
            FixtureFact(
                fixture_id=fixture_id,
                status=(status or "").upper(),
                kickoff_at=kickoff_at,
                home_club_id=home_club_id,
                away_club_id=away_club_id,
            )
        )

    stats_by_fixture: dict[UUID, set[UUID]] = defaultdict(set)
    for fixture_id, club_id in session.execute(
        select(PlayerMatchStat.fixture_id, PlayerMatchStat.club_id)
        .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == PlayerMatchStat.fixture_id)
        .where(
            FantasyRoundFixture.round_id.in_(round_ids),
            FantasyRoundFixture.excluded_at.is_(None),
            PlayerMatchStat.club_id.is_not(None),
        )
        .distinct()
    ).all():
        stats_by_fixture[fixture_id].add(club_id)

    return {
        round_id: RoundFacts(
            fixtures=tuple(fixtures_by_round.get(round_id, ())),
            stats_clubs={
                fact.fixture_id: frozenset(stats_by_fixture.get(fact.fixture_id, set()))
                for fact in fixtures_by_round.get(round_id, ())
            },
        )
        for round_id in round_ids
    }


def derive_round_state(fantasy_round: FantasyRound, facts: RoundFacts) -> RoundState:
    """Stato per l'elenco e blocco del ricalcolo (`canRecalc` / `blockedReason`)."""
    fixtures = facts.fixtures
    kickoffs = [fact.kickoff_at for fact in fixtures if fact.kickoff_at is not None]
    window_start = min(kickoffs) if kickoffs else fantasy_round.window_start_at
    window_end = max(kickoffs) if kickoffs else fantasy_round.window_end_at

    homologated = fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    all_finished = bool(fixtures) and all(
        fact.status in FINISHED_FIXTURE_STATUSES for fact in fixtures
    )
    any_started = any(fact.status in STARTED_FIXTURE_STATUSES for fact in fixtures)
    stats_ok = bool(fixtures) and all(
        {fact.home_club_id, fact.away_club_id}.issubset(facts.stats_clubs.get(fact.fixture_id, ()))
        for fact in fixtures
    )

    reason: str | None
    if fantasy_round.status == FantasyTurnStatus.SKIPPED:
        status, reason = STATUS_SKIPPED, BLOCKED_SKIPPED
    elif not fixtures:
        status = STATUS_HOMOLOGATED if homologated else STATUS_UPCOMING
        reason = BLOCKED_NO_FIXTURES
    elif not all_finished:
        if homologated:
            status = STATUS_HOMOLOGATED
        elif any_started:
            status = STATUS_IN_PROGRESS
        elif fantasy_round.status == FantasyTurnStatus.OPEN:
            status = STATUS_OPEN
        else:
            status = STATUS_UPCOMING
        reason = BLOCKED_STARTED if any_started else BLOCKED_UPCOMING
    else:
        status = STATUS_HOMOLOGATED if homologated else STATUS_PROVISIONAL
        reason = None if stats_ok else BLOCKED_NO_STATS

    return RoundState(
        status=status,
        can_recalc=reason is None,
        blocked_reason=reason,
        window_start=window_start,
        window_end=window_end,
    )


def block_reason(session: Session, fantasy_round: FantasyRound) -> str | None:
    """Perché il turno non si può ricalcolare (`None` = si può)."""
    facts = load_round_facts(session, [fantasy_round.id])[fantasy_round.id]
    return derive_round_state(fantasy_round, facts).blocked_reason


# ---------------------------------------------------------------------------
# Elenco dei turni da scegliere
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class RecalcRoundRow:
    key: str
    round_ids: list[UUID]
    league_ids: list[UUID]
    round_number: int | None
    label: str
    window_start: datetime
    window_end: datetime
    status: str
    can_recalc: bool
    blocked_reason: str | None
    #: Formula del risultato; `None` = mai calcolato (non omologato); `"mixed"` = leghe diverse.
    formula_version: str | None
    calculated_at: datetime | None

    @property
    def leagues_count(self) -> int:
        return len(self.league_ids)


def _minute(value: datetime) -> datetime:
    return value.replace(second=0, microsecond=0)


def _round_label(numbers: list[int]) -> str:
    unique = sorted(set(numbers))
    if len(unique) == 1:
        return f"Turno {unique[0]}"
    return "Turno " + "/".join(str(number) for number in unique)


def list_recalc_rounds(session: Session, *, league_id: UUID | None = None) -> list[RecalcRoundRow]:
    """I turni da scegliere per «Ricalcola turno».

    Ordine: prima i turni ricalcolabili (`can_recalc`), poi gli altri (grigi, con il motivo);
    ognuno dei due gruppi dal più recente.

    - Con ``league_id``: una riga per turno di quella lega (di qualunque stato della lega).
    - Senza: i turni delle leghe ATTIVE, raggruppati per finestra reale di partite, cioè
      primo e ultimo calcio d'inizio delle partite del turno (al minuto): una riga è lo stesso
      turno reale, con i `roundIds` di tutte le leghe che lo hanno. Un turno senza partite
      (saltato) si raggruppa per la finestra del turno. Leghe con competizioni diverse hanno
      finestre diverse e quindi righe diverse: nessuna riga mescola partite che non sono le stesse.

    Una riga è ricalcolabile solo se lo sono tutti i suoi turni; lo stato è quello del meno
    avanzato.
    """
    query = select(FantasyRound)
    if league_id is not None:
        query = query.where(FantasyRound.league_id == league_id)
    else:
        query = query.join(League, League.id == FantasyRound.league_id).where(
            League.state == LeagueState.ACTIVE
        )
    rounds = list(
        session.scalars(query.order_by(FantasyRound.league_id.asc(), FantasyRound.number.asc()))
    )
    if not rounds:
        return []
    round_ids = [fantasy_round.id for fantasy_round in rounds]
    facts = load_round_facts(session, round_ids)
    last_recalc = {
        round_id: at
        for round_id, at in session.execute(
            select(RoundFormulaRecalc.round_id, func.max(RoundFormulaRecalc.at))
            .where(
                RoundFormulaRecalc.round_id.in_(round_ids),
                RoundFormulaRecalc.status == LOG_STATUS_OK,
            )
            .group_by(RoundFormulaRecalc.round_id)
        ).all()
    }

    groups: dict[str, list[tuple[FantasyRound, RoundState]]] = {}
    for fantasy_round in rounds:
        state = derive_round_state(fantasy_round, facts[fantasy_round.id])
        if league_id is not None:
            key = f"round:{fantasy_round.id}"
        else:
            start, end = _minute(state.window_start), _minute(state.window_end)
            key = f"window:{start.isoformat()}_{end.isoformat()}"
        groups.setdefault(key, []).append((fantasy_round, state))

    out: list[RecalcRoundRow] = []
    for key, items in groups.items():
        states = [state for _, state in items]
        blocked = next((state.blocked_reason for state in states if state.blocked_reason), None)
        versions = {
            fantasy_round.homologation_formula_version
            if fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
            else None
            for fantasy_round, _ in items
        }
        formula_version = versions.pop() if len(versions) == 1 else "mixed"
        moments = [
            moment
            for fantasy_round, _ in items
            for moment in (fantasy_round.homologated_at, last_recalc.get(fantasy_round.id))
            if moment is not None
        ]
        numbers = [fantasy_round.number for fantasy_round, _ in items]
        out.append(
            RecalcRoundRow(
                key=key,
                round_ids=[fantasy_round.id for fantasy_round, _ in items],
                league_ids=sorted({fantasy_round.league_id for fantasy_round, _ in items}, key=str),
                round_number=numbers[0] if len(set(numbers)) == 1 else None,
                label=_round_label(numbers),
                window_start=min(state.window_start for state in states),
                window_end=max(state.window_end for state in states),
                status=min((state.status for state in states), key=_STATUS_RANK.__getitem__),
                can_recalc=blocked is None,
                blocked_reason=blocked,
                formula_version=formula_version,
                calculated_at=max(moments) if moments else None,
            )
        )
    # Prima i turni ricalcolabili, poi gli altri (grigi): ognuno dei due gruppi dal più recente.
    out.sort(key=lambda row: (row.can_recalc, row.window_start, row.key), reverse=True)
    return out


# ---------------------------------------------------------------------------
# Ricalcolo
# ---------------------------------------------------------------------------


def count_label(count: int, one: str, many: str) -> str:
    """«1 turno», «2 turni» (e «0 turni»): il numero con il nome al singolare o al plurale."""
    return f"{count} {one if count == 1 else many}"


def progress_message(done: int, total: int) -> str:
    """Avanzamento del lavoro: «Elaborato 1 turno su 3…», «Elaborati 2 turni su 3…»."""
    verb = "Elaborato" if done == 1 else "Elaborati"
    return f"{verb} {count_label(done, 'turno', 'turni')} su {total}…"


@dataclass
class RoundFormulaRecalcResult:
    leagues: int = 0
    rounds_considered: int = 0
    rounds_recalculated: int = 0
    rounds_failed: int = 0
    errors: list[dict[str, str]] = field(default_factory=list)

    def summary(self) -> str:
        """Il messaggio di fine lavoro: «2 turni considerati: 1 ricalcolato, 1 fallito.»"""
        return (
            f"{count_label(self.rounds_considered, 'turno considerato', 'turni considerati')}: "
            f"{count_label(self.rounds_recalculated, 'ricalcolato', 'ricalcolati')}, "
            f"{count_label(self.rounds_failed, 'fallito', 'falliti')}."
        )

    def as_dict(self) -> dict[str, object]:
        return {
            "leagues": self.leagues,
            "roundsConsidered": self.rounds_considered,
            "roundsRecalculated": self.rounds_recalculated,
            "roundsFailed": self.rounds_failed,
            "errors": list(self.errors),
        }


@dataclass(frozen=True)
class RoundRecalcOutcome:
    from_version: str | None
    message: str


def _active_fixture_ids(session: Session, round_id: UUID) -> list[UUID]:
    return list(
        session.scalars(
            select(FantasyRoundFixture.fixture_id).where(
                FantasyRoundFixture.round_id == round_id,
                FantasyRoundFixture.excluded_at.is_(None),
            )
        ).all()
    )


def recalc_round_formula(
    session: Session,
    *,
    round_id: UUID,
    formula_version: str,
    actor_id: UUID,
    reason: str,
    refresh_ratings: bool = False,
) -> RoundRecalcOutcome:
    """Ricalcola UN turno di lega con la formula scelta. Non fa commit: lo fa il chiamante.

    Solleva `RoundRecalcRefusedError` se il turno non è ricalcolabile e `ValidationAuthError` se
    qualche passo lo rifiuta; in entrambi i casi chiamarla dentro una sottotransazione
    (`recalc_rounds_formula`) lascia il turno com'era.

    I voti già salvati della formula scelta per la lega (partita per partita) NON si rifanno:
    tornare a una formula precedente riporta esattamente i voti, i punti e la classifica di prima,
    anche se le statistiche nel frattempo sono cambiate. Si calcolano solo le partite senza voti
    di quella formula. Con `refresh_ratings=True` (solo uso interno) si ricalcolano sempre dalle
    statistiche di adesso.
    """
    config = formula_config_for_version(formula_version)
    fantasy_round = session.execute(
        select(FantasyRound).where(FantasyRound.id == round_id).with_for_update()
    ).scalar_one_or_none()
    if fantasy_round is None:
        raise ValidationAuthError("Turno non trovato.", code="turn_not_found")
    league_id = fantasy_round.league_id

    blocked = block_reason(session, fantasy_round)
    if blocked is not None:
        raise RoundRecalcRefusedError(blocked)

    was_homologated = (
        fantasy_round.homologation_status == FantasyRoundHomologationStatus.HOMOLOGATED
    )
    from_version = fantasy_round.homologation_formula_version if was_homologated else None

    # 1. Riapre il turno omologato (con motivo, in audit) ma senza avvisare nessuno.
    if was_homologated:
        apply_round_correction(
            session, round_id=round_id, actor_id=actor_id, reason=reason, notify=False
        )

    # 2. Voti delle partite del turno con la formula scelta, per lega come il calcolo normale del
    #    turno. Quelli GIÀ salvati di quella formula si riusano così come sono (valori e
    #    `updated_at`): non si rifanno dalle statistiche di adesso, che possono essere cambiate
    #    dopo il calcolo originale. Si calcolano solo le partite che non li hanno (la prima volta
    #    con una formula nuova). I voti delle altre formule, compresa quella di partenza, non si
    #    toccano mai.
    fixture_ids = _active_fixture_ids(session, round_id)
    with_stats = set(
        session.scalars(
            select(PlayerMatchStat.fixture_id)
            .where(PlayerMatchStat.fixture_id.in_(fixture_ids))
            .distinct()
        ).all()
    )
    saved = (
        set()
        if refresh_ratings
        else fixtures_with_saved_ratings(
            session,
            fixture_ids=fixture_ids,
            formula_version=formula_version,
            league_id=league_id,
        )
    )
    computed_count = 0
    for fixture_id in fixture_ids:
        if fixture_id in with_stats and fixture_id not in saved:
            compute_fixture_ratings(
                session, fixture_id=fixture_id, config=config, league_id=league_id
            )
            computed_count += 1
    reused_count = len(saved)
    session.flush()

    # 3. Formazioni effettive e 4. risultati degli scontri, con la stessa formula.
    compute_round_effective_lineups(session, round_id=round_id, formula_version=formula_version)
    session.flush()
    before_league_creation = is_pre_creation_placeholder(session, fantasy_round=fantasy_round)
    scoring_note = ""
    if not before_league_creation:
        scoring = compute_round_results(session, round_id=round_id, formula_version=formula_version)
        if not scoring.result_final or scoring.counters.skipped > 0:
            raise RoundRecalcRefusedError(
                "Gli scontri del turno non si possono chiudere (manca una formazione): "
                "il turno resta com'era. Usa «Ricalcola storico» per sistemarlo.",
                code="round_recalc_not_final",
            )
        changed = scoring.counters.created + scoring.counters.updated
        scoring_note = (
            f" {count_label(changed, 'scontro aggiornato', 'scontri aggiornati')}, "
            f"{count_label(scoring.counters.unchanged, 'invariato', 'invariati')}."
        )

    # 5. Richiude il turno con quella formula, senza notifiche.
    homologate_round(
        session,
        round_id=round_id,
        actor_id=actor_id,
        automatic=False,
        before_league_creation=before_league_creation,
        formula_version=formula_version,
        notify=False,
        source=AUDIT_SOURCE,
    )
    ratings_note = (
        f" Voti: {count_label(computed_count, 'partita calcolata', 'partite calcolate')}, "
        f"{count_label(reused_count, 'riusata', 'riusate')}."
    )
    return RoundRecalcOutcome(
        from_version=from_version,
        message=f"Ricalcolato con {formula_version}.{ratings_note}{scoring_note}",
    )


def _error_entry(league_name: str, round_number: str, message: str) -> dict[str, str]:
    """Voce di `errors` del risultato: chiavi FISSE del patto (`roundRecalc.ts`), nient'altro."""
    return {"leagueName": league_name, "roundNumber": round_number, "message": message}


def _error_message(exc: Exception) -> tuple[str, str]:
    """(codice, testo per l'operatore): niente dettagli interni per gli errori imprevisti."""
    if isinstance(exc, AuthError):
        return exc.code, exc.message
    return type(exc).__name__, "Errore imprevisto durante il ricalcolo: il turno è rimasto com'era."


def recalc_rounds_formula(
    session: Session,
    *,
    round_ids: list[UUID],
    formula_version: str,
    actor_id: UUID,
    reason: str,
    on_progress: Callable[[int, int], None] | None = None,
    refresh_ratings: bool = False,
) -> RoundFormulaRecalcResult:
    """Ricalcola i turni scelti; un turno che fallisce non ferma gli altri.

    Ogni turno è una sottotransazione seguita da un commit: se fallisce resta com'era e finisce
    in `errors` e nel registro come `failed`. Il commit per turno rilascia i blocchi sulle righe e
    non perde il lavoro già fatto se il lavoro si interrompe. `formula_version` deve essere nota
    (`UnknownFormulaError` altrimenti, prima di toccare qualunque turno).

    `refresh_ratings` (solo uso interno, mai esposto da API o lavoro Celery): vedi
    `recalc_round_formula`. Di norma i voti già salvati della formula scelta si riusano.
    """
    formula_config_for_version(formula_version)  # formula sconosciuta: niente parte
    cleaned_reason = reason.strip()
    if not cleaned_reason:
        raise ValidationAuthError("Indica il motivo del ricalcolo.", code="recalc_reason_required")

    ordered_ids = list(dict.fromkeys(round_ids))
    rounds = {
        fantasy_round.id: fantasy_round
        for fantasy_round in session.scalars(
            select(FantasyRound).where(FantasyRound.id.in_(ordered_ids))
        ).all()
    }
    league_names = {
        league_id: name
        for league_id, name in session.execute(
            select(League.id, League.name).where(
                League.id.in_({fantasy_round.league_id for fantasy_round in rounds.values()})
            )
        ).all()
    }
    # Prima le leghe e i numeri più bassi: la classifica di una lega si rifà turno dopo turno.
    ordered_ids.sort(
        key=lambda round_id: (
            (str(rounds[round_id].league_id), rounds[round_id].number)
            if round_id in rounds
            else ("", 0)
        )
    )

    result = RoundFormulaRecalcResult(
        leagues=len({fantasy_round.league_id for fantasy_round in rounds.values()}),
        rounds_considered=len(ordered_ids),
    )
    total = len(ordered_ids)
    for index, round_id in enumerate(ordered_ids, start=1):
        fantasy_round = rounds.get(round_id)
        if fantasy_round is None:
            result.rounds_failed += 1
            result.errors.append(_error_entry("—", "—", "Turno non trovato."))
            if on_progress is not None:
                on_progress(index, total)
            continue
        league_id = fantasy_round.league_id
        round_number = fantasy_round.number
        try:
            with session.begin_nested():
                outcome = recalc_round_formula(
                    session,
                    round_id=round_id,
                    formula_version=formula_version,
                    actor_id=actor_id,
                    reason=cleaned_reason,
                    refresh_ratings=refresh_ratings,
                )
                session.add(
                    RoundFormulaRecalc(
                        actor_user_id=actor_id,
                        league_id=league_id,
                        round_id=round_id,
                        round_number=round_number,
                        from_version=outcome.from_version,
                        to_version=formula_version,
                        reason=cleaned_reason,
                        status=LOG_STATUS_OK,
                        message=outcome.message,
                    )
                )
            session.commit()
            result.rounds_recalculated += 1
        except Exception as exc:  # noqa: BLE001 - un turno che fallisce non ferma gli altri
            session.rollback()
            _code, message = _error_message(exc)
            if not isinstance(exc, AuthError):
                logger.exception(
                    "round_formula_recalc_round_failed",
                    extra={"round_id": str(round_id), "league_id": str(league_id)},
                )
            result.rounds_failed += 1
            result.errors.append(
                _error_entry(league_names.get(league_id, "—"), str(round_number), message)
            )
            session.add(
                RoundFormulaRecalc(
                    actor_user_id=actor_id,
                    league_id=league_id,
                    round_id=round_id,
                    round_number=round_number,
                    from_version=_homologated_version(session, round_id),
                    to_version=formula_version,
                    reason=cleaned_reason,
                    status=LOG_STATUS_FAILED,
                    message=message,
                )
            )
            session.commit()
        if on_progress is not None:
            on_progress(index, total)
    return result


def _homologated_version(session: Session, round_id: UUID) -> str | None:
    """Formula del turno com'è ora (dopo l'annullamento di un ricalcolo fallito)."""
    row = session.execute(
        select(FantasyRound.homologation_status, FantasyRound.homologation_formula_version).where(
            FantasyRound.id == round_id
        )
    ).first()
    if row is None or row[0] != FantasyRoundHomologationStatus.HOMOLOGATED:
        return None
    return row[1]


# ---------------------------------------------------------------------------
# Registro
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class RecalcLogRow:
    id: UUID
    at: datetime
    #: Il turno di lega ricalcolato; `None` solo se il turno non esiste più.
    round_id: UUID | None
    actor_name: str
    league_id: UUID
    league_name: str
    round_number: int | None
    from_version: str | None
    to_version: str
    reason: str
    status: str
    message: str | None


def list_recalc_log(
    session: Session, *, league_id: UUID | None = None, limit: int = 50
) -> list[RecalcLogRow]:
    """Gli ultimi ricalcoli, dal più recente (di una lega o di tutte)."""
    query = (
        select(RoundFormulaRecalc, League.name)
        .join(League, League.id == RoundFormulaRecalc.league_id)
        .order_by(RoundFormulaRecalc.at.desc(), RoundFormulaRecalc.id.desc())
        .limit(limit)
    )
    if league_id is not None:
        query = query.where(RoundFormulaRecalc.league_id == league_id)
    entries = session.execute(query).all()
    actor_ids = {entry.actor_user_id for entry, _ in entries if entry.actor_user_id is not None}
    actors = (
        {
            user.id: user.display_name
            for user in session.scalars(select(User).where(User.id.in_(actor_ids)))
        }
        if actor_ids
        else {}
    )
    return [
        RecalcLogRow(
            id=entry.id,
            at=entry.at,
            round_id=entry.round_id,
            actor_name=actors.get(entry.actor_user_id, "Operatore")
            if entry.actor_user_id
            else "Operatore",
            league_id=entry.league_id,
            league_name=league_name,
            round_number=entry.round_number,
            from_version=entry.from_version,
            to_version=entry.to_version,
            reason=entry.reason,
            status=entry.status,
            message=entry.message,
        )
        for entry, league_name in entries
    ]
