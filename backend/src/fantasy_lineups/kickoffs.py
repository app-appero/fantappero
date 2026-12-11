"""Kickoff reali per atleta, condiviso tra salvataggio formazione e job periodici.

Estratto da ``fantasy_lineups.service.FantasyLineupService._athlete_kickoffs``
perché serve anche fuori da un `LeagueAccess` autenticato (es.
``LineupLockReminderService``, che gira come job periodico su ogni squadra
di ogni lega) — nessun cambio di comportamento rispetto all'originale.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from fantasy_turns.models import FantasyRoundFixture
from sports_data.catalog.models import SportSeason
from sports_data.fixtures.models import Fixture
from sports_data.listone.models import RoleAssignment
from sports_data.roster.models import SquadMembership

__all__ = ["KickoffRef", "athlete_kickoffs", "club_by_athlete", "round_fixture_links"]


@dataclass(frozen=True)
class KickoffRef:
    kickoff_at: datetime | None
    status_short: str | None
    lock_latched: bool = False


def club_by_athlete(
    session: Session, *, season_year: int, athlete_ids: Sequence[UUID]
) -> dict[UUID, UUID]:
    """Club di ogni calciatore nella stagione: prima il listone, poi la rosa attiva del club.

    Non dipende da turno né da lega, solo da stagione e calciatore: chi serve a più turni
    (o a più leghe) può chiamarla una volta e passare il risultato ad ``athlete_kickoffs``.
    """
    club_by_athlete_id: dict[UUID, UUID] = {}
    if not athlete_ids:
        return club_by_athlete_id
    assignments = session.scalars(
        select(RoleAssignment).where(
            RoleAssignment.athlete_id.in_(athlete_ids),
            RoleAssignment.season_year == season_year,
        )
    ).all()
    for assignment in assignments:
        if assignment.club_id is not None:
            club_by_athlete_id[assignment.athlete_id] = assignment.club_id

    missing = [athlete_id for athlete_id in athlete_ids if athlete_id not in club_by_athlete_id]
    if missing:
        memberships = session.scalars(
            select(SquadMembership)
            .join(SportSeason, SquadMembership.sport_season_id == SportSeason.id)
            .where(
                SquadMembership.athlete_id.in_(missing),
                SquadMembership.is_active.is_(True),
                SquadMembership.ended_at.is_(None),
                SportSeason.year == season_year,
            )
        ).all()
        for membership in memberships:
            club_by_athlete_id.setdefault(membership.athlete_id, membership.club_id)
    return club_by_athlete_id


def round_fixture_links(
    session: Session, round_ids: Sequence[UUID]
) -> dict[UUID, list[FantasyRoundFixture]]:
    """Le partite non escluse di più turni in una volta (con la partita già caricata).

    Ogni turno chiesto compare nel risultato, anche senza partite (lista vuota).
    """
    grouped: dict[UUID, list[FantasyRoundFixture]] = {round_id: [] for round_id in round_ids}
    if not round_ids:
        return grouped
    links = session.scalars(
        select(FantasyRoundFixture)
        .options(selectinload(FantasyRoundFixture.fixture))
        .where(
            FantasyRoundFixture.round_id.in_(round_ids),
            FantasyRoundFixture.excluded_at.is_(None),
        )
    ).all()
    for link in links:
        grouped[link.round_id].append(link)
    return grouped


def athlete_kickoffs(
    session: Session,
    *,
    round_id: UUID,
    season_year: int,
    athlete_ids: list[UUID],
    for_update: bool = False,
    links: Sequence[FantasyRoundFixture] | None = None,
    clubs: Mapping[UUID, UUID] | None = None,
) -> dict[UUID, KickoffRef]:
    """Kickoff del turno per ogni calciatore indicato.

    ``links`` e ``clubs`` sono facoltativi: chi calcola più turni o più leghe di seguito può
    leggerli in blocco (``round_fixture_links``, ``club_by_athlete``) invece di una volta per
    chiamata. Senza, si leggono qui, come sempre; il risultato è lo stesso. Con ``clubs`` il
    risultato ha un kickoff per ogni calciatore che vi compare: chi la passa la limita ai
    calciatori di ``athlete_ids``.
    """
    if not athlete_ids:
        return {}
    if links is None:
        links = session.scalars(
            select(FantasyRoundFixture)
            .options(selectinload(FantasyRoundFixture.fixture))
            .where(
                FantasyRoundFixture.round_id == round_id,
                FantasyRoundFixture.excluded_at.is_(None),
            )
        ).all()
    locked_fixtures_by_id: dict[UUID, Fixture] = {}
    if for_update:
        fixture_ids = {link.fixture_id for link in links if link.fixture_id is not None}
        if fixture_ids:
            # Blocca le righe delle partite coinvolte finché la richiesta non
            # fa commit: un aggiornamento concorrente del kickoff/stato (es.
            # lo scheduler dati sportivi) deve attendere questa transazione
            # invece di intrufolarsi tra la lettura e il salvataggio (EP12 B5).
            #
            # Blocco condiviso (FOR SHARE), non esclusivo: ferma chi scrive la
            # partita, ma non gli altri salvataggi, che la leggono soltanto. Le
            # partite sono le stesse per tutte le leghe: con FOR UPDATE ogni
            # salvataggio formazione della piattaforma aspettava il precedente
            # (rivalidazione perf del 10/12). Nel salvataggio nessuno scrive le
            # partite, quindi due salvataggi non si contendono mai la riga.
            #
            # ``populate_existing``: le partite sono già nella sessione (le ha
            # lette il ricalcolo del blocco del turno, senza blocco); senza,
            # SQLAlchemy restituirebbe quegli oggetti con i valori di prima,
            # anche se intanto lo scheduler li ha cambiati e ha fatto commit.
            #
            # ``order_by(Fixture.id)``: le righe si bloccano sempre per id
            # crescente, lo stesso ordine in cui SQLAlchemy scrive gli UPDATE
            # delle partite nel flush dello scheduler: chi blocca nello stesso
            # ordine non può finire in deadlock con lui.
            locked = session.scalars(
                select(Fixture)
                .where(Fixture.id.in_(fixture_ids))
                .order_by(Fixture.id)
                .with_for_update(read=True)
                .execution_options(populate_existing=True)
            ).all()
            locked_fixtures_by_id = {fixture.id: fixture for fixture in locked}
    fixture_by_club: dict[UUID, tuple[Fixture, FantasyRoundFixture]] = {}
    for link in links:
        fixture = locked_fixtures_by_id.get(link.fixture_id) if for_update else link.fixture
        if fixture is None:
            continue
        for club_id in (fixture.home_club_id, fixture.away_club_id):
            current = fixture_by_club.get(club_id)
            if current is None:
                fixture_by_club[club_id] = (fixture, link)
                continue
            current_fixture = current[0]
            if fixture.kickoff_at is None:
                continue
            current_kickoff = current_fixture.kickoff_at
            if current_kickoff is None or fixture.kickoff_at < current_kickoff:
                fixture_by_club[club_id] = (fixture, link)

    club_by_athlete_id = (
        club_by_athlete(session, season_year=season_year, athlete_ids=athlete_ids)
        if clubs is None
        else clubs
    )

    result: dict[UUID, KickoffRef] = {}
    for athlete_id, club_id in club_by_athlete_id.items():
        mapped = fixture_by_club.get(club_id)
        if mapped is None:
            continue
        fixture, link = mapped
        result[athlete_id] = KickoffRef(
            kickoff_at=fixture.kickoff_at,
            status_short=fixture.status_short,
            lock_latched=link.lock_latched_at is not None,
        )
    return result
