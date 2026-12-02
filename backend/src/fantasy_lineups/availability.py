"""Chi di sicuro non prende il voto in un turno, per la formazione e per i job di sistema.

Estratto da ``FantasyLineupService`` (``_probable_hints``, ``_no_vote_reasons``) perché serve
anche fuori da un ``LeagueAccess``: la regola di inizio turno (``fantasy_lineups.turn_start``)
gira anche dal job del calcolo. Nessun cambio di comportamento rispetto all'originale.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from fantasy_lineups.kickoffs import KickoffRef, athlete_kickoffs
from fantasy_turns.models import FantasyRoundFixture
from fantasy_turns.moved_fixtures import UNAVAILABLE_NOTE
from fantasy_turns.rules import INACTIVE_FIXTURE_STATUSES
from observability.logging import get_logger
from sports_data.predicted.read import AthleteProbable, hints_for_fixtures

logger = get_logger(__name__)

__all__ = [
    "SuspensionAvailability",
    "best_lineup_availability",
    "no_vote_reasons",
    "probable_hints",
    "shown_doubtful_ids",
    "shown_unavailable_ids",
    "suspended_ids",
    "suspension_availability",
]


def probable_hints(
    session: Session,
    round_id: UUID,
    athlete_ids: list[UUID],
) -> dict[UUID, AthleteProbable]:
    """Indizi opzionali. Un errore qui non deve impedire di aprire la formazione."""
    try:
        with session.begin_nested():
            fixture_ids = list(
                session.scalars(
                    select(FantasyRoundFixture.fixture_id).where(
                        FantasyRoundFixture.round_id == round_id,
                        FantasyRoundFixture.excluded_at.is_(None),
                    )
                ).all()
            )
            return hints_for_fixtures(session, fixture_ids, athlete_ids)
    except Exception:
        logger.warning("probable_lineup_hints_unavailable", exc_info=True)
        return {}


#: Motivo di chi ha il club con la partita spostata fuori dal turno («Partite spostate», 2/12):
#: stesso testo del patto dei dati (``MOVED_FIXTURES_TEXTS.unavailableInfo``).
MOVED_FIXTURE_NOTE = UNAVAILABLE_NOTE


def no_vote_reasons(
    athlete_ids: list[UUID],
    kickoffs: dict[UUID, KickoffRef],
    probable: dict[UUID, AthleteProbable],
    *,
    include_schedule: bool = True,
    moved_out_athlete_ids: Collection[UUID] = (),
) -> dict[UUID, str]:
    """Chi di sicuro non prende il voto in questo turno, con il motivo da mostrare.

    Nessuna partita nel turno, partita rinviata o annullata, indisponibilità confermata.
    Non può entrare tra i titolari: altrimenti lo si schiera apposta per far entrare un
    panchinaro di cui si conosce già il voto.

    ``moved_out_athlete_ids``: chi ha il club con la partita spostata fuori dal turno
    («Partite spostate»): senza altre partite nel turno il motivo è il loro, non «nessuna
    partita».
    """
    reasons: dict[UUID, str] = {}
    for athlete_id in athlete_ids:
        ref = kickoffs.get(athlete_id)
        if include_schedule and ref is None:
            reasons[athlete_id] = (
                MOVED_FIXTURE_NOTE
                if athlete_id in moved_out_athlete_ids
                else "Nessuna partita in questo turno"
            )
        elif (
            include_schedule
            and ref is not None
            and (ref.status_short or "").strip().upper() in INACTIVE_FIXTURE_STATUSES
        ):
            reasons[athlete_id] = "Partita rinviata o annullata"
        else:
            hint = probable.get(athlete_id)
            if hint is not None and hint.blocked:
                reasons[athlete_id] = hint.note
    return reasons


def shown_unavailable_ids(
    athlete_ids: list[UUID],
    kickoffs: dict[UUID, KickoffRef],
    probable: dict[UUID, AthleteProbable],
) -> set[UUID]:
    """Chi la formazione mostra indisponibile (in grigio), con la stessa regola di sito e app.

    Il contesto della formazione manda ``probableHint = "unavailable"`` a chi ha un motivo
    per non prendere il voto (``no_vote_reasons``) e a chi la formazione probabile segna
    assente, anche se l'assenza non blocca la scelta (in dubbio, rientro previsto). Sito e app
    lo colorano di grigio (``probableTone``). «Applica formazione migliore» non lo mette
    titolare (Rosario, 27/11: Muñoz e Schlotterbeck in campo da indisponibili).
    """
    unavailable = set(no_vote_reasons(athlete_ids, kickoffs, probable))
    unavailable.update(
        athlete_id
        for athlete_id in athlete_ids
        if (hint := probable.get(athlete_id)) is not None and hint.hint == "unavailable"
    )
    return unavailable


def shown_doubtful_ids(
    athlete_ids: list[UUID],
    kickoffs: dict[UUID, KickoffRef],
    probable: dict[UUID, AthleteProbable],
) -> set[UUID]:
    """Chi la formazione mostra «in dubbio» (alone arancione, 1.5) ai client nuovi.

    Stessa regola di ``probableDoubt`` nel contesto della formazione: l'assenza della
    formazione probabile è «in dubbio» e nient'altro gli toglie il voto (``no_vote_reasons``).
    Per l'app 1.4 resta tra gli indisponibili di ``shown_unavailable_ids`` (grigio).
    """
    no_vote = no_vote_reasons(athlete_ids, kickoffs, probable)
    return {
        athlete_id
        for athlete_id in athlete_ids
        if athlete_id not in no_vote
        and (hint := probable.get(athlete_id)) is not None
        and hint.hint == "unavailable"
        and hint.doubtful
    }


def best_lineup_availability(
    athlete_ids: list[UUID],
    kickoffs: dict[UUID, KickoffRef],
    probable: dict[UUID, AthleteProbable],
) -> tuple[set[UUID], set[UUID]]:
    """Per «Applica formazione migliore»: (indisponibili da escludere, «in dubbio»).

    Gli «in dubbio» non sono più esclusi come gli altri grigi: la formula li usa solo come
    ultima risorsa (Rosario, 28/11). Gli assenti certi restano esclusi come prima.
    """
    doubtful = shown_doubtful_ids(athlete_ids, kickoffs, probable)
    unavailable = shown_unavailable_ids(athlete_ids, kickoffs, probable) - doubtful
    return unavailable, doubtful


def suspended_ids(
    athlete_ids: list[UUID],
    kickoffs: dict[UUID, KickoffRef],
    probable: dict[UUID, AthleteProbable],
) -> set[UUID]:
    """Chi la formazione mostra «squalificato» (alone rosso) e non può essere scelto.

    Stessa regola del contesto della formazione: l'assenza è ``suspended`` (squalificato o
    espulso, ``absence_category``) e blocca la selezione (``blocked``, quindi è anche tra chi
    di sicuro non prende il voto, ``no_vote_reasons``). Una squalifica che finisce prima del
    calcio d'inizio non blocca la scelta e qui non conta; gli infortunati, gli assenti per altri
    motivi e gli «in dubbio» nemmeno.
    """
    return {
        athlete_id
        for athlete_id in no_vote_reasons(athlete_ids, kickoffs, probable)
        if (hint := probable.get(athlete_id)) is not None
        and hint.blocked
        and hint.absence == "suspended"
    }


@dataclass(frozen=True)
class SuspensionAvailability:
    """Per sostituire i titolari squalificati di una formazione automatica."""

    #: Chi è squalificato nel turno (``suspended_ids``).
    suspended: frozenset[UUID] = frozenset()
    #: Chi non può prendere il posto di uno squalificato: gli indisponibili di «Formazione
    #: migliore» (``best_lineup_availability``), cioè senza gli «in dubbio».
    unavailable: frozenset[UUID] = frozenset()


def suspension_availability(
    session: Session,
    *,
    round_id: UUID,
    season_year: int,
    athlete_ids: list[UUID],
) -> SuspensionAvailability:
    """Squalificati e indisponibili tra i calciatori dati, con i dati del turno."""
    if not athlete_ids:
        return SuspensionAvailability()
    kickoffs = athlete_kickoffs(
        session, round_id=round_id, season_year=season_year, athlete_ids=athlete_ids
    )
    probable = probable_hints(session, round_id, athlete_ids)
    unavailable, _doubtful = best_lineup_availability(athlete_ids, kickoffs, probable)
    return SuspensionAvailability(
        suspended=frozenset(suspended_ids(athlete_ids, kickoffs, probable)),
        unavailable=frozenset(unavailable),
    )
