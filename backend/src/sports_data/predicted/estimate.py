"""Stima della formazione probabile dall'ultima partita giocata (rete di sicurezza, 6/12).

Quando per una partita futura non c'è nessuno snapshot utilizzabile (né probabile né ufficiale),
si stima: titolari probabili = gli 11 titolari dell'ultima partita finita della stessa squadra;
possibile panchina = la sua panchina (se nei dati non c'è, la solita deduzione dalla rosa, fatta
in ``read``). Chi non è più nella rosa del club non ha nessun alone. Chi oggi è infortunato,
squalificato/espulso o in dubbio NON esce dalla stima: ha il suo alone (stessi enum e colori di
sempre). Se i titolari restano meno di 11 si mostrano solo quelli che ci sono. Nessuna chiamata ai
fornitori: solo dati già a db. Con uno snapshot vero la stima non viene più calcolata
(``hints_for_fixtures`` la usa solo per le partite senza snapshot).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from fantasy_turns.readiness import FINISHED_FIXTURE_STATUSES
from fantasy_turns.rules import INACTIVE_FIXTURE_STATUSES, STARTED_FIXTURE_STATUSES
from sports_data.availability.models import PlayerAvailability
from sports_data.fixtures.models import (
    Fixture,
    MatchEvent,
    OfficialLineup,
    OfficialLineupEntry,
    PlayerMatchStat,
)
from sports_data.predicted.models import PredictedLineupPlayer, PredictedLineupSnapshot
from sports_data.predicted.validate import USABLE_RELIABILITY
from sports_data.roster.models import SquadMembership

#: Valore del campo opzionale ``source`` di ``AthleteProbable`` per i titolari stimati.
ESTIMATED_SOURCE = "estimated_last_match"
STARTERS_COUNT = 11


@dataclass(frozen=True)
class EstimatedAbsence:
    """Assenza di un giocatore stimato, con gli stessi campi di una riga di formazione."""

    kind: str | None
    label: str | None
    blocks_selection: bool


@dataclass(frozen=True)
class EstimatedSide:
    """Stima per una squadra di una partita: titolari e panchina dell'ultima partita (fuori rosa
    già tolti) e assenze di oggi (infortunio, squalifica, dubbio) dei giocatori stimati."""

    club_id: UUID
    fixture: Fixture
    last: Fixture
    starters: frozenset[UUID]
    #: Panchina dai dati dell'ultima partita; vuota se non c'è (la deduce la lettura dalla rosa).
    bench: frozenset[UUID]
    absences: dict[UUID, EstimatedAbsence] = field(default_factory=dict)


def upcoming_fixtures(fixtures: list[Fixture]) -> list[Fixture]:
    """Partite ancora da giocare (non iniziate, non rinviate/annullate)."""
    return [
        fixture
        for fixture in fixtures
        if (fixture.status_short or "").strip().upper()
        not in (STARTED_FIXTURE_STATUSES | INACTIVE_FIXTURE_STATUSES)
    ]


def last_finished_by_club(session: Session, fixtures: list[Fixture]) -> dict[UUID, Fixture]:
    """Ultima partita finita di ogni squadra delle partite date."""
    clubs = {f.home_club_id for f in fixtures} | {f.away_club_id for f in fixtures}
    return _last_finished_fixture_by_club(session, clubs, datetime.now(UTC)) if clubs else {}


def sent_off_in_last_match(
    session: Session,
    targets: list[Fixture],
    last_by_club: dict[UUID, Fixture],
    wanted: set[UUID],
) -> set[UUID]:
    """Espulsi (rosso diretto o doppia ammonizione) nell'ultima partita della loro squadra, che
    gioca una delle partite date: squalifica quasi certa per la prossima."""
    clubs = {f.home_club_id for f in targets} | {f.away_club_id for f in targets}
    last_ids = {last_by_club[c].id for c in clubs if c in last_by_club}
    if not last_ids or not wanted:
        return set()
    sent_off: set[UUID] = set()
    for athlete_id, fixture_id, club_id in session.execute(
        select(MatchEvent.athlete_id, MatchEvent.fixture_id, MatchEvent.club_id).where(
            MatchEvent.fixture_id.in_(last_ids),
            MatchEvent.athlete_id.in_(wanted),
            MatchEvent.is_active.is_(True),
            MatchEvent.retracted_at.is_(None),
            func.lower(MatchEvent.event_type) == "card",
            or_(
                func.lower(func.coalesce(MatchEvent.event_detail, "")).like("%red%"),
                func.lower(func.coalesce(MatchEvent.event_detail, "")).like("%second yellow%"),
            ),
        )
    ).all():
        last = last_by_club.get(club_id) if club_id is not None else None
        if last is not None and last.id == fixture_id and club_id in clubs:
            sent_off.add(athlete_id)
    return sent_off


def estimated_sides(
    session: Session,
    fixtures: list[Fixture],
    last_by_club: dict[UUID, Fixture] | None = None,
) -> list[EstimatedSide]:
    """Per ogni squadra delle partite date (SENZA snapshot utilizzabile) la stima dall'ultima
    partita. Partite già iniziate o inattive ignorate; nessuna stima senza titolari noti."""
    targets = upcoming_fixtures(fixtures)
    if not targets:
        return []
    if last_by_club is None:
        last_by_club = last_finished_by_club(session, targets)
    result: list[EstimatedSide] = []
    for fixture in targets:
        for club_id in (fixture.home_club_id, fixture.away_club_id):
            last = last_by_club.get(club_id)
            if last is None:
                continue
            starters, bench = _last_match_lineup(session, club_id, last)
            if not starters:
                continue
            gone = _out_of_squad(session, club_id, starters | bench)
            starters, bench = starters - gone, bench - gone
            if not starters:
                continue
            result.append(
                EstimatedSide(
                    club_id=club_id,
                    fixture=fixture,
                    last=last,
                    starters=frozenset(starters),
                    bench=frozenset(bench),
                    absences=absences_for(
                        session, club_id, starters | bench, last=last, target=fixture
                    ),
                )
            )
    return result


def _last_finished_fixture_by_club(
    session: Session, club_ids: set[UUID], now: datetime
) -> dict[UUID, Fixture]:
    rows = session.scalars(
        select(Fixture)
        .where(
            or_(Fixture.home_club_id.in_(club_ids), Fixture.away_club_id.in_(club_ids)),
            Fixture.status_short.in_(sorted(FINISHED_FIXTURE_STATUSES)),
            Fixture.kickoff_at.is_not(None),
            Fixture.kickoff_at < now,
        )
        .order_by(Fixture.kickoff_at.desc())
    ).all()
    last: dict[UUID, Fixture] = {}
    for row in rows:
        for club_id in (row.home_club_id, row.away_club_id):
            if club_id in club_ids:
                last.setdefault(club_id, row)
    return last


def _last_match_lineup(
    session: Session, club_id: UUID, last: Fixture
) -> tuple[set[UUID], set[UUID]]:
    """Titolari (max 11) e panchina della partita finita: formazione ufficiale salvata,
    altrimenti statistiche dei giocatori."""
    rows = session.execute(
        select(OfficialLineupEntry.athlete_id, OfficialLineupEntry.is_starter)
        .join(OfficialLineup, OfficialLineup.id == OfficialLineupEntry.lineup_id)
        .where(
            OfficialLineup.fixture_id == last.id,
            OfficialLineup.club_id == club_id,
            OfficialLineupEntry.athlete_id.is_not(None),
        )
        .order_by(OfficialLineupEntry.sort_order)
    ).all()
    if not any(is_starter for _, is_starter in rows):
        rows = session.execute(
            select(PlayerMatchStat.athlete_id, ~PlayerMatchStat.is_substitute).where(
                PlayerMatchStat.fixture_id == last.id,
                PlayerMatchStat.club_id == club_id,
                PlayerMatchStat.is_substitute.is_not(None),
                PlayerMatchStat.athlete_id.is_not(None),
            )
        ).all()
    starters = list(dict.fromkeys(a for a, is_starter in rows if is_starter))[:STARTERS_COUNT]
    chosen = set(starters)
    bench = {a for a, is_starter in rows if not is_starter and a not in chosen}
    return chosen, bench


def _out_of_squad(session: Session, club_id: UUID, athlete_ids: set[UUID]) -> set[UUID]:
    """Chi non è più nella rosa attiva del club. Senza nessuna rosa nota non si taglia nessuno."""
    in_squad = set(
        session.scalars(
            select(SquadMembership.athlete_id).where(
                SquadMembership.club_id == club_id, SquadMembership.is_active.is_(True)
            )
        ).all()
    )
    return athlete_ids - in_squad if in_squad else set()


def absences_for(
    session: Session,
    club_id: UUID,
    athlete_ids: set[UUID],
    *,
    last: Fixture,
    target: Fixture,
) -> dict[UUID, EstimatedAbsence]:
    """Assenze di oggi (infortunio, squalifica, espulsione, dubbio) tra i giocatori dati, dalle
    stesse fonti dell'indisponibilità in lettura. Chi è assente NON esce dalla stima: l'alone
    prende il suo colore. A parità vince l'assenza che blocca la scelta."""
    if not athlete_ids:
        return {}
    found: dict[UUID, list[EstimatedAbsence]] = {}

    def add(athlete_id: UUID | None, absence: EstimatedAbsence) -> None:
        if athlete_id is not None:
            found.setdefault(athlete_id, []).append(absence)

    # 1. Ultima riga di ogni giocatore nelle formazioni lette dopo l'ultima partita: se non è più
    #    segnato assente, torna disponibile.
    rows = session.execute(
        select(
            PredictedLineupPlayer.athlete_id,
            PredictedLineupPlayer.is_unavailable,
            PredictedLineupPlayer.blocks_selection,
            PredictedLineupPlayer.unavailability_type,
            PredictedLineupPlayer.unavailability_label,
        )
        .join(
            PredictedLineupSnapshot, PredictedLineupSnapshot.id == PredictedLineupPlayer.snapshot_id
        )
        .where(
            PredictedLineupPlayer.athlete_id.in_(athlete_ids),
            PredictedLineupSnapshot.reliability.in_(tuple(USABLE_RELIABILITY)),
            PredictedLineupSnapshot.fetched_at >= last.kickoff_at,
        )
        .order_by(PredictedLineupSnapshot.fetched_at.asc())
    ).all()
    latest_row: dict[UUID, EstimatedAbsence | None] = {}
    for athlete_id, is_unavailable, blocks, kind, label in rows:
        latest_row[athlete_id] = (
            EstimatedAbsence(kind, label, bool(blocks)) if is_unavailable else None
        )
    for athlete_id, absence in latest_row.items():
        if absence is not None:
            add(athlete_id, absence)
    # 2. Infortuni e squalifiche segnalati dal fornitore per la partita da giocare («Questionable»
    #    = in dubbio, non blocca).
    for athlete_id, category, status in session.execute(
        select(
            PlayerAvailability.athlete_id,
            PlayerAvailability.category,
            PlayerAvailability.status_type_raw,
        ).where(
            PlayerAvailability.fixture_id == target.id,
            PlayerAvailability.athlete_id.in_(athlete_ids),
            PlayerAvailability.category.in_(("injury", "suspension", "illness")),
        )
    ).all():
        doubtful = (status or "").strip().lower() == "questionable"
        add(
            athlete_id,
            EstimatedAbsence(category, "In dubbio" if doubtful else None, not doubtful),
        )
    # 3. Espulso nell'ultima partita: salta la prossima.
    for athlete_id in session.scalars(
        select(MatchEvent.athlete_id).where(
            MatchEvent.fixture_id == last.id,
            MatchEvent.athlete_id.in_(athlete_ids),
            MatchEvent.is_active.is_(True),
            MatchEvent.retracted_at.is_(None),
            func.lower(MatchEvent.event_type) == "card",
            or_(
                func.lower(func.coalesce(MatchEvent.event_detail, "")).like("%red%"),
                func.lower(func.coalesce(MatchEvent.event_detail, "")).like("%second yellow%"),
            ),
        )
    ).all():
        add(athlete_id, EstimatedAbsence("red_card", None, True))
    return {
        athlete_id: next((a for a in options if a.blocks_selection), options[0])
        for athlete_id, options in found.items()
    }
