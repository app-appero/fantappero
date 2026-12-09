"""Lettura degli snapshot per il dettaglio partita e per la formazione fantasy."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session, selectinload

from fantasy_turns.models import FantasyRoundFixture
from fantasy_turns.rules import STARTED_FIXTURE_STATUSES
from sports_data.availability.models import PlayerAvailability
from sports_data.catalog.models import Club
from sports_data.fixtures.models import Fixture
from sports_data.listone.mapping import map_provider_position_to_role
from sports_data.predicted.estimate import (
    ESTIMATED_SOURCE,
    EstimatedAbsence,
    EstimatedSide,
    absences_for,
    estimated_sides,
    last_finished_by_club,
    sent_off_in_last_match,
    upcoming_fixtures,
)
from sports_data.predicted.models import PredictedLineupPlayer, PredictedLineupSnapshot
from sports_data.predicted.names import normalize_person
from sports_data.predicted.validate import (
    RELIABILITY_PARTIAL,
    RELIABILITY_REJECTED,
    RELIABILITY_VALIDATED,
    USABLE_RELIABILITY,
)
from sports_data.roster.models import Athlete, SquadMembership

INFERRED_BENCH_SUFFIX = " (dedotta)"
#: Avvertenza di SportAPI7 per gli snapshot con soli assenti (vedi ``sportapi_sync``).
SPORTAPI_ABSENCES_ONLY = "sportapi_absences_only"


@dataclass(frozen=True)
class PredictedViewPlayer:
    athlete_id: str | None
    name: str
    shirt_number: int | None
    grid: str | None
    #: Ruolo fantacalcistico (P/D/C/A), derivato dalla rosa reale quando
    #: l'atleta è stato abbinato. ``None`` se non abbinato o senza posizione
    #: nota dal provider.
    role: str | None = None
    #: Posizione nell'ordine di probabilità in panchina (1 = primo cambio).
    #: ``None`` per i titolari.
    bench_order: int | None = None


@dataclass(frozen=True)
class PredictedViewSide:
    formation: str | None
    coach_name: str | None
    note: str
    starters: tuple[PredictedViewPlayer, ...]
    bench: tuple[PredictedViewPlayer, ...]


@dataclass(frozen=True)
class PredictedUnavailable:
    athlete_id: str | None
    name: str
    side: str
    kind: str | None
    label: str | None
    blocks_selection: bool
    #: Assenza «in dubbio» (può giocare): vedi ``is_doubtful_absence``. Campo nuovo (1.5).
    doubtful: bool = False


@dataclass(frozen=True)
class PredictedView:
    home: PredictedViewSide | None
    away: PredictedViewSide | None
    unavailable: tuple[PredictedUnavailable, ...]


@dataclass(frozen=True)
class AthleteProbable:
    hint: Literal["starter", "bench", "unavailable"]
    note: str
    blocked: bool
    #: Solo per ``unavailable``: ``suspended`` = espulso/squalificato, ``injured``, ``other``.
    absence: Literal["suspended", "injured", "other"] | None = None
    #: Solo per ``unavailable``: assenza «in dubbio» secondo lo stato del fornitore (Doubtful,
    #: Questionable, Day to day…). ``hint``/``absence`` restano quelli di prima per l'app 1.4,
    #: che continua a mostrarlo grigio; i client nuovi lo mostrano arancione e selezionabile.
    doubtful: bool = False
    #: Campo opzionale e retro-compatibile: ``"estimated_last_match"`` per i titolari stimati dalla
    #: ultima partita (senza snapshot); ``None`` per tutto il resto. Non cambia l'aspetto.
    source: str | None = None


#: Stati del fornitore che dicono «può giocare, ma non è sicuro». Confronto su tipo e testo
#: dell'assenza in minuscolo, con trattini e trattini bassi ridotti a spazi.
DOUBTFUL_MARKERS: tuple[str, ...] = (
    "doubtful",
    "doubt",
    "questionable",
    "uncertain",
    "day to day",
    "game time decision",
    "50 50",
    "dubbio",
    "in dubbio",
    "da valutare",
    "da confermare",
)


def is_doubtful_absence(kind: str | None, label: str | None, *, blocked: bool) -> bool:
    """Assenza «in dubbio»: lo stato del fornitore dice che può giocare.

    Mai per chi blocca la scelta (assenza certa già collegata alla rosa) né per una squalifica
    o un'espulsione: quelle sono certe anche se il testo dice altro.
    """
    if blocked:
        return False
    blob = " ".join(re.sub(r"[-_/]+", " ", f"{kind or ''} {label or ''}".lower()).split())
    if not blob:
        return False
    if absence_category(kind, label) == "suspended":
        return False
    padded = f" {blob} "
    return any(f" {marker} " in padded for marker in DOUBTFUL_MARKERS)


def latest_predicted_view(session: Session, fixture_id: UUID) -> PredictedView | None:
    snapshot = session.scalars(
        select(PredictedLineupSnapshot)
        .where(
            PredictedLineupSnapshot.fixture_id == fixture_id,
            PredictedLineupSnapshot.reliability != "rejected",
        )
        .options(selectinload(PredictedLineupSnapshot.players))
        .order_by(PredictedLineupSnapshot.fetched_at.desc())
        .limit(1)
    ).first()
    if snapshot is None:
        return None
    fixture = session.get(Fixture, fixture_id)
    note = _note(snapshot.lineup_type, snapshot.reliability)
    roles = _athlete_roles(
        session, {player.athlete_id for player in snapshot.players if player.athlete_id is not None}
    )
    return PredictedView(
        home=_side(
            session,
            snapshot,
            "home",
            snapshot.home_formation,
            snapshot.home_coach,
            note,
            roles,
            fixture=fixture,
            club_id=fixture.home_club_id if fixture is not None else None,
        ),
        away=_side(
            session,
            snapshot,
            "away",
            snapshot.away_formation,
            snapshot.away_coach,
            note,
            roles,
            fixture=fixture,
            club_id=fixture.away_club_id if fixture is not None else None,
        ),
        unavailable=tuple(
            PredictedUnavailable(
                athlete_id=None if player.athlete_id is None else str(player.athlete_id),
                name=player.display_name,
                side=player.side,
                kind=player.unavailability_type,
                label=player.unavailability_label,
                blocks_selection=player.blocks_selection,
                doubtful=is_doubtful_absence(
                    player.unavailability_type,
                    player.unavailability_label,
                    blocked=player.blocks_selection,
                ),
            )
            for player in sorted(snapshot.players, key=lambda row: (row.side, row.sort_order))
            if player.is_unavailable
        ),
    )


def snapshots_for_round(
    session: Session, round_id: UUID, *, per_fixture: int = 3
) -> list[tuple[Fixture, list[PredictedLineupSnapshot]]]:
    """Snapshot salvati (anche scartati) per ogni partita attiva del turno, dal più recente.

    Sola lettura per l'operatore: serve a confrontare le formazioni probabili con le ufficiali
    anche a partita già iniziata (la scheda Partita, con l'ufficiale presente, nasconde il
    probabile) e a sapere a che ora sono state salvate. Non filtra per affidabilità.
    """
    fixtures = list(
        session.scalars(
            select(Fixture)
            .join(FantasyRoundFixture, FantasyRoundFixture.fixture_id == Fixture.id)
            .where(
                FantasyRoundFixture.round_id == round_id,
                FantasyRoundFixture.excluded_at.is_(None),
            )
            .order_by(Fixture.kickoff_at, Fixture.id)
        ).all()
    )
    if not fixtures:
        return []
    snapshots = session.scalars(
        select(PredictedLineupSnapshot)
        .where(PredictedLineupSnapshot.fixture_id.in_([fixture.id for fixture in fixtures]))
        .order_by(PredictedLineupSnapshot.fetched_at.desc())
    ).all()
    newest: dict[UUID, list[PredictedLineupSnapshot]] = {}
    for snapshot in snapshots:
        rows = newest.setdefault(snapshot.fixture_id, [])
        if len(rows) < per_fixture:
            rows.append(snapshot)
    return [(fixture, newest.get(fixture.id, [])) for fixture in fixtures]


def hints_for_fixtures(
    session: Session,
    fixture_ids: list[UUID],
    athlete_ids: list[UUID],
) -> dict[UUID, AthleteProbable]:
    """Indizi solo da snapshot validati o parziali, e solo se il giocatore è in rosa."""
    if not fixture_ids or not athlete_ids:
        return {}
    snapshots = session.scalars(
        select(PredictedLineupSnapshot)
        .where(
            PredictedLineupSnapshot.fixture_id.in_(fixture_ids),
            or_(
                PredictedLineupSnapshot.reliability.in_(tuple(USABLE_RELIABILITY)),
                and_(
                    PredictedLineupSnapshot.source == "sportapi7",
                    PredictedLineupSnapshot.reliability == RELIABILITY_REJECTED,
                ),
            ),
        )
        .options(selectinload(PredictedLineupSnapshot.players))
        .order_by(PredictedLineupSnapshot.fetched_at.desc())
    ).all()
    latest: dict[UUID, PredictedLineupSnapshot] = {}
    absence_only: dict[UUID, PredictedLineupSnapshot] = {}
    for snapshot in snapshots:
        if snapshot.reliability in USABLE_RELIABILITY:
            latest.setdefault(snapshot.fixture_id, snapshot)
        elif SPORTAPI_ABSENCES_ONLY in (snapshot.warning_codes or []):
            absence_only.setdefault(snapshot.fixture_id, snapshot)
    fixtures_by_id = {
        fixture.id: fixture
        for fixture in session.scalars(select(Fixture).where(Fixture.id.in_(fixture_ids))).all()
    }
    wanted = set(athlete_ids)
    found: dict[UUID, AthleteProbable] = {}
    for snapshot in latest.values():
        for player in snapshot.players:
            if player.athlete_id is None or player.athlete_id not in wanted:
                continue
            hint = _hint_for(player)
            if hint is None:
                continue
            current = found.get(player.athlete_id)
            if current is None or _hint_rank(hint.hint) > _hint_rank(current.hint):
                found[player.athlete_id] = hint
        fixture = fixtures_by_id.get(snapshot.fixture_id)
        for side, club_id in (
            ("home", fixture.home_club_id if fixture is not None else None),
            ("away", fixture.away_club_id if fixture is not None else None),
        ):
            has_explicit_bench = any(
                row.side == side and not row.is_starter and not row.is_unavailable
                for row in snapshot.players
            )
            if has_explicit_bench:
                continue
            known_ids = {
                row.athlete_id
                for row in snapshot.players
                if row.side == side and row.athlete_id is not None
            }
            inferred_ids = _inferred_bench_ids(
                session,
                fixture=fixture,
                lineup_type=snapshot.lineup_type,
                club_id=club_id,
                known_ids=known_ids,
                has_unmatched=any(
                    row.side == side and row.athlete_id is None for row in snapshot.players
                ),
            )
            for athlete_id in inferred_ids & wanted:
                found.setdefault(
                    athlete_id,
                    AthleteProbable(
                        hint="bench",
                        note=f"Possibile panchina{INFERRED_BENCH_SUFFIX}",
                        blocked=False,
                    ),
                )
        for athlete_id in _not_in_squad_ids(session, snapshot, fixture) & wanted:
            found.setdefault(
                athlete_id,
                AthleteProbable(
                    hint="unavailable", note="Non convocato", blocked=True, absence="other"
                ),
            )
    # Priorità: formazione reale (titolare/panchina/assente) > espulso nell'ultima partita (rosso)
    # > stato ufficiale (infortunio, squalifica, dubbio) > stima dall'ultima partita.
    # La panchina «dedotta» dalla rosa non è una formazione che elenca il giocatore.
    real_ids = {a for a, h in found.items() if not h.note.endswith(INFERRED_BENCH_SUFFIX)}
    targets = upcoming_fixtures([f for f in fixtures_by_id.values() if f.id in set(fixture_ids)])
    last_by_club = last_finished_by_club(session, targets) if targets else {}
    # Rete di sicurezza: partite senza nessuno snapshot utilizzabile → stima dall'ultima partita.
    missing = {fid for fid in fixture_ids if fid not in latest}
    to_estimate = [f for f in targets if f.id in missing]
    if to_estimate:
        for side in estimated_sides(session, to_estimate, last_by_club):
            for athlete_id, hint in _estimated_hints(session, side).items():
                if athlete_id in wanted:
                    found.setdefault(athlete_id, hint)
    # Stato quasi ufficiale (infortunio, squalifica, «in dubbio» del fornitore): colora l'alone
    # anche senza snapshot e senza stima, ma non batte una formazione reale. Stesso livello: gli
    # assenti di SportAPI7 salvati senza titolari; a parità vince chi blocca, poi lo stato
    # ufficiale.
    official = _official_absence_hints(session, fixture_ids, wanted)
    for athlete_id, hint in _sportapi_absence_hints(absence_only, latest, wanted).items():
        current = official.get(athlete_id)
        if current is None or (hint.blocked and not current.blocked):
            official[athlete_id] = hint
    for athlete_id, hint in official.items():
        if athlete_id not in real_ids:
            found[athlete_id] = hint
    # Espulso nell'ultima partita: rosso, anche senza stima; non batte una formazione reale.
    if targets:
        for athlete_id in sent_off_in_last_match(session, targets, last_by_club, wanted):
            if athlete_id not in real_ids:
                found[athlete_id] = _absence_hint(EstimatedAbsence("red_card", None, True))
    return found


def _absence_hint(absence: EstimatedAbsence, *, source: str | None = None) -> AthleteProbable:
    label = absence.label or _absence_label(absence.kind)
    return AthleteProbable(
        hint="unavailable",
        note=label,
        blocked=absence.blocks_selection,
        absence=absence_category(absence.kind, label),
        doubtful=is_doubtful_absence(absence.kind, absence.label, blocked=absence.blocks_selection),
        source=source,
    )


def _official_absence_hints(
    session: Session, fixture_ids: list[UUID], wanted: set[UUID]
) -> dict[UUID, AthleteProbable]:
    """Infortuni e squalifiche segnalati dal fornitore per la partita (``player_availabilities``):
    stato quasi ufficiale, vale SEMPRE, con o senza snapshot di formazione. «Questionable» = in
    dubbio (non blocca)."""
    hints: dict[UUID, AthleteProbable] = {}
    for athlete_id, category, status in session.execute(
        select(
            PlayerAvailability.athlete_id,
            PlayerAvailability.category,
            PlayerAvailability.status_type_raw,
        ).where(
            PlayerAvailability.fixture_id.in_(fixture_ids),
            PlayerAvailability.athlete_id.in_(wanted),
            PlayerAvailability.category.in_(("injury", "suspension", "illness")),
        )
    ).all():
        doubtful = (status or "").strip().lower() == "questionable"
        hint = _absence_hint(
            EstimatedAbsence(category, "In dubbio" if doubtful else None, not doubtful)
        )
        current = hints.get(athlete_id)
        if current is None or (hint.blocked and not current.blocked):
            hints[athlete_id] = hint
    return hints


def _sportapi_absence_hints(
    absence_only: dict[UUID, PredictedLineupSnapshot],
    usable_latest: dict[UUID, PredictedLineupSnapshot],
    wanted: set[UUID],
) -> dict[UUID, AthleteProbable]:
    """Assenti di SportAPI7 da snapshot «solo assenti» (nessun titolare, scartato come formazione).

    Colorano l'alone (infortunio, squalifica, «Con la nazionale», in dubbio) ma NON fanno da
    formazione: la stima dall'ultima partita e la panchina dedotta restano come prima. Si usa il
    più recente per partita, e solo se non c'è una formazione utilizzabile più nuova.
    """
    hints: dict[UUID, AthleteProbable] = {}
    for fixture_id, snapshot in absence_only.items():
        usable = usable_latest.get(fixture_id)
        if usable is not None and usable.fetched_at >= snapshot.fetched_at:
            continue
        for player in snapshot.players:
            if player.athlete_id not in wanted or not player.is_unavailable:
                continue
            hint = _hint_for(player)
            current = hints.get(player.athlete_id)
            if hint is not None and (current is None or (hint.blocked and not current.blocked)):
                hints[player.athlete_id] = hint
    return hints


def _estimated_hints(session: Session, side: EstimatedSide) -> dict[UUID, AthleteProbable]:
    """Aloni di una squadra stimata, con gli STESSI enum e testi di sempre: titolari «starter»,
    panchina «bench», assenti col loro «unavailable» (rosso, grigio, arancione)."""
    bench = set(side.bench)
    absences = dict(side.absences)
    if not bench:
        # Nei dati dell'ultima partita non c'è la panchina: la solita deduzione dalla rosa.
        inferred = _inferred_bench_ids(
            session,
            fixture=side.fixture,
            lineup_type="predicted",
            club_id=side.club_id,
            known_ids=set(side.starters),
        )
        bench = inferred - set(side.starters)
        absences.update(
            absences_for(session, side.club_id, bench, last=side.last, target=side.fixture)
        )
    hints: dict[UUID, AthleteProbable] = {}
    for athlete_id in bench:
        hints[athlete_id] = AthleteProbable(
            hint="bench", note="Possibile panchina", blocked=False, source=ESTIMATED_SOURCE
        )
    for athlete_id in side.starters:
        hints[athlete_id] = AthleteProbable(
            hint="starter", note="Titolare probabile", blocked=False, source=ESTIMATED_SOURCE
        )
    for athlete_id, absence in absences.items():
        if athlete_id in hints:
            hints[athlete_id] = _absence_hint(absence, source=ESTIMATED_SOURCE)
    return hints


def _not_in_squad_ids(
    session: Session,
    snapshot: PredictedLineupSnapshot,
    fixture: Fixture | None,
) -> set[UUID]:
    """Chi della rosa reale non è tra i convocati della formazione ufficiale.

    Solo con formazione ufficiale validata, panchina pubblicata e ogni giocatore elencato già
    collegato alla rosa: se anche uno solo non è collegato non si esclude nessuno, per non
    bloccare per errore chi in realtà è convocato. Chi non è convocato non prende il voto,
    quindi non deve poter entrare tra i titolari.
    """
    if (
        fixture is None
        or snapshot.lineup_type != "confirmed"
        or snapshot.reliability != RELIABILITY_VALIDATED
    ):
        return set()
    excluded: set[UUID] = set()
    for side, club_id in (("home", fixture.home_club_id), ("away", fixture.away_club_id)):
        rows = [row for row in snapshot.players if row.side == side]
        listed = [row for row in rows if not row.is_unavailable]
        has_bench = any(not row.is_starter for row in listed)
        if club_id is None or not has_bench or any(row.athlete_id is None for row in listed):
            continue
        known_ids = {row.athlete_id for row in rows if row.athlete_id is not None}
        squad_ids = set(
            session.scalars(
                select(SquadMembership.athlete_id).where(
                    SquadMembership.club_id == club_id,
                    SquadMembership.sport_season_id == fixture.sport_season_id,
                    SquadMembership.is_active.is_(True),
                )
            ).all()
        )
        excluded |= squad_ids - known_ids
    return excluded


def _inferred_bench_ids(
    session: Session,
    *,
    fixture: Fixture | None,
    lineup_type: str,
    club_id: UUID | None,
    known_ids: set[UUID],
    has_unmatched: bool = False,
) -> set[UUID]:
    """Panchina dedotta quando il provider non la pubblica (EP-panchina-dedotta).

    FotMob a volte restituisce solo titolari e indisponibili, senza panchina.
    In quel caso chi è in rosa reale (``SquadMembership`` attiva) e non
    rientra in nessuno dei due gruppi è *probabilmente* panchina. Vale solo
    finché la formazione non è ufficiale (``lineup_type == "predicted"``) e
    la partita non è iniziata — da lì in poi il provider pubblica sempre la
    panchina vera, quindi l'inferenza non serve più.

    Se nella squadra c'è anche un solo giocatore del provider che non si abbina alla rosa
    (``has_unmatched``), la differenza «rosa meno noti» includerebbe titolari previsti o assenti
    non riconosciuti come panchina: in quel caso non si deduce nulla.
    """
    if lineup_type != "predicted" or fixture is None or club_id is None or has_unmatched:
        return set()
    if (fixture.status_short or "").strip().upper() in STARTED_FIXTURE_STATUSES:
        return set()
    squad_ids = set(
        session.scalars(
            select(SquadMembership.athlete_id).where(
                SquadMembership.club_id == club_id,
                SquadMembership.sport_season_id == fixture.sport_season_id,
                SquadMembership.is_active.is_(True),
            )
        ).all()
    )
    return squad_ids - known_ids


def _side(
    session: Session,
    snapshot: PredictedLineupSnapshot,
    side: str,
    formation: str | None,
    coach: str | None,
    note: str,
    roles: dict[UUID, str],
    *,
    fixture: Fixture | None,
    club_id: UUID | None,
) -> PredictedViewSide | None:
    rows = [
        player for player in snapshot.players if player.side == side and not player.is_unavailable
    ]
    if not rows and not formation:
        return None
    ordered = sorted(rows, key=lambda player: player.sort_order)

    def view(player: PredictedLineupPlayer, *, bench_order: int | None) -> PredictedViewPlayer:
        return PredictedViewPlayer(
            athlete_id=None if player.athlete_id is None else str(player.athlete_id),
            name=player.display_name,
            shirt_number=player.shirt_number,
            grid=player.grid,
            role=None if player.athlete_id is None else roles.get(player.athlete_id),
            bench_order=bench_order,
        )

    starters = tuple(view(player, bench_order=None) for player in ordered if player.is_starter)
    # L'ordine di panchina è relativo alla panchina stessa (1 = primo cambio
    # probabile), non il ``sort_order`` grezzo che conta anche i titolari.
    bench = tuple(
        view(player, bench_order=index)
        for index, player in enumerate(
            (player for player in ordered if not player.is_starter), start=1
        )
    )
    if not bench:
        known_ids = {
            player.athlete_id
            for player in snapshot.players
            if player.side == side and player.athlete_id is not None
        }
        inferred_ids = _inferred_bench_ids(
            session,
            fixture=fixture,
            lineup_type=snapshot.lineup_type,
            club_id=club_id,
            known_ids=known_ids,
            has_unmatched=any(
                player.side == side and player.athlete_id is None for player in snapshot.players
            ),
        )
        if inferred_ids:
            inferred_roles = _athlete_roles(session, inferred_ids)
            names = dict(
                session.execute(
                    select(Athlete.id, Athlete.canonical_name).where(Athlete.id.in_(inferred_ids))
                ).all()
            )
            inferred_players = sorted(
                ((athlete_id, name) for athlete_id, name in names.items() if name),
                key=lambda item: item[1],
            )
            bench = tuple(
                PredictedViewPlayer(
                    athlete_id=str(athlete_id),
                    name=name,
                    shirt_number=None,
                    grid=None,
                    role=inferred_roles.get(athlete_id),
                    bench_order=index,
                )
                for index, (athlete_id, name) in enumerate(inferred_players, start=1)
            )
    if not starters and not bench:
        return None
    return PredictedViewSide(
        formation=formation,
        coach_name=coach,
        note=note,
        starters=starters,
        bench=bench,
    )


def athlete_fantasy_roles(session: Session, athlete_ids: set[UUID]) -> dict[UUID, str]:
    """Ruolo reale P/D/C/A dalla rosa del provider, per gli atleti indicati."""
    return _athlete_roles(session, athlete_ids)


def _athlete_roles(session: Session, athlete_ids: set[UUID]) -> dict[UUID, str]:
    """Ruolo fantacalcistico (P/D/C/A) per gli atleti abbinati in questo snapshot.

    Deriva dalla posizione grezza del provider in rosa (``SquadMembership``),
    la stessa fonte già usata per il listone: non inventiamo un ruolo che il
    provider delle formazioni probabili non fornisce.
    """
    if not athlete_ids:
        return {}
    rows = session.execute(
        select(SquadMembership.athlete_id, SquadMembership.provider_position_raw).where(
            SquadMembership.athlete_id.in_(athlete_ids),
            SquadMembership.is_active.is_(True),
        )
    ).all()
    roles: dict[UUID, str] = {}
    for athlete_id, position_raw in rows:
        if athlete_id in roles:
            continue
        role = map_provider_position_to_role(position_raw)
        if role is not None:
            roles[athlete_id] = role.value
    return roles


def _hint_for(player: PredictedLineupPlayer) -> AthleteProbable | None:
    if player.is_unavailable:
        label = player.unavailability_label or _absence_label(player.unavailability_type)
        return AthleteProbable(
            hint="unavailable",
            note=label,
            blocked=player.blocks_selection,
            absence=absence_category(player.unavailability_type, label),
            doubtful=is_doubtful_absence(
                player.unavailability_type,
                player.unavailability_label,
                blocked=player.blocks_selection,
            ),
        )
    if player.is_starter:
        return AthleteProbable(hint="starter", note="Titolare probabile", blocked=False)
    return AthleteProbable(hint="bench", note="Possibile panchina", blocked=False)


def _hint_rank(hint: str) -> int:
    if hint == "unavailable":
        return 3
    if hint == "starter":
        return 2
    return 1


def absence_category(
    kind: str | None, label: str | None
) -> Literal["suspended", "injured", "other"]:
    normalized = (kind or "").strip().lower()
    if normalized in {"suspension", "suspended", "red", "red_card", "redcard"}:
        return "suspended"
    if normalized == "injury":
        return "injured"
    text = (label or "").lower()
    if "espuls" in text or "squalific" in text or "red card" in text or "suspen" in text:
        return "suspended"
    return "other"


def _absence_label(kind: str | None) -> str:
    normalized = (kind or "").lower()
    if normalized in {"suspension", "suspended"}:
        return "Squalificato"
    if normalized in {"red", "red_card", "redcard"}:
        return "Espulso"
    if normalized == "injury":
        return "Infortunato"
    return "Indisponibile"


def _note(lineup_type: str, reliability: str) -> str:
    if lineup_type == "confirmed":
        prefix = "Formazione confermata dal provider"
    else:
        prefix = "Formazione probabile"
    if reliability == RELIABILITY_VALIDATED:
        return prefix
    if reliability == RELIABILITY_PARTIAL:
        return f"{prefix} · verifica parziale sulla rosa"
    return f"{prefix} · non verificata sulla rosa, non usata in formazione"


@dataclass(frozen=True)
class HintDiagnosis:
    """Perché un atleta ha (o non ha) un indizio di formazione probabile.

    Solo per diagnosi operatore (pannello admin): non è sul percorso usato
    dalla formazione vera e propria, quindi può permettersi query più
    costose di ``hints_for_fixtures``.
    """

    athlete_id: UUID
    athlete_name: str
    club_name: str | None
    fixture_id: UUID | None
    hint: Literal["starter", "bench", "unavailable"] | None
    reason: Literal[
        "hinted",
        "no_active_squad",
        "no_fixture_in_round",
        "no_snapshot_yet",
        "snapshot_not_usable",
        "unmapped_in_snapshot",
    ]
    detail: str
    #: Nomi non abbinati nello snapshot che finiscono con lo stesso cognome
    #: dell'atleta — spesso è proprio lui, scaricato con un nome diverso.
    similar_unmatched_names: tuple[str, ...] = ()


def diagnose_hints(
    session: Session,
    round_id: UUID,
    athlete_ids: list[UUID],
) -> tuple[HintDiagnosis, ...]:
    if not athlete_ids:
        return ()

    athletes = {
        row.id: row
        for row in session.scalars(select(Athlete).where(Athlete.id.in_(athlete_ids))).all()
    }

    fixture_rows = session.execute(
        select(FantasyRoundFixture.fixture_id, Fixture.home_club_id, Fixture.away_club_id)
        .join(Fixture, Fixture.id == FantasyRoundFixture.fixture_id)
        .where(
            FantasyRoundFixture.round_id == round_id,
            FantasyRoundFixture.excluded_at.is_(None),
        )
    ).all()
    fixture_by_club: dict[UUID, UUID] = {}
    fixture_ids: list[UUID] = []
    for fixture_id, home_club_id, away_club_id in fixture_rows:
        fixture_by_club[home_club_id] = fixture_id
        fixture_by_club[away_club_id] = fixture_id
        fixture_ids.append(fixture_id)

    memberships = session.scalars(
        select(SquadMembership).where(
            SquadMembership.athlete_id.in_(athlete_ids),
            SquadMembership.is_active.is_(True),
        )
    ).all()
    club_by_athlete = {row.athlete_id: row.club_id for row in memberships}

    club_ids = set(fixture_by_club) | set(club_by_athlete.values())
    club_names: dict[UUID, str] = {}
    if club_ids:
        for row in session.scalars(select(Club).where(Club.id.in_(club_ids))).all():
            club_names[row.id] = row.name

    latest_by_fixture: dict[UUID, PredictedLineupSnapshot] = {}
    if fixture_ids:
        snapshots = session.scalars(
            select(PredictedLineupSnapshot)
            .where(PredictedLineupSnapshot.fixture_id.in_(fixture_ids))
            .options(selectinload(PredictedLineupSnapshot.players))
            .order_by(PredictedLineupSnapshot.fetched_at.desc())
        ).all()
        for snapshot in snapshots:
            latest_by_fixture.setdefault(snapshot.fixture_id, snapshot)

    results: list[HintDiagnosis] = []
    for athlete_id in athlete_ids:
        athlete = athletes.get(athlete_id)
        athlete_name = athlete.canonical_name if athlete is not None else str(athlete_id)
        club_id = club_by_athlete.get(athlete_id)
        club_name = club_names.get(club_id) if club_id is not None else None

        if club_id is None:
            results.append(
                HintDiagnosis(
                    athlete_id=athlete_id,
                    athlete_name=athlete_name,
                    club_name=None,
                    fixture_id=None,
                    hint=None,
                    reason="no_active_squad",
                    detail="Nessuna rosa attiva trovata per questo atleta nella stagione corrente.",
                )
            )
            continue

        fixture_id = fixture_by_club.get(club_id)
        if fixture_id is None:
            results.append(
                HintDiagnosis(
                    athlete_id=athlete_id,
                    athlete_name=athlete_name,
                    club_name=club_name,
                    fixture_id=None,
                    hint=None,
                    reason="no_fixture_in_round",
                    detail=(
                        f"Il club ({club_name or club_id}) non ha una partita collegata a "
                        "questo turno: o è fuori dalla finestra sincronizzata, o la fixture "
                        "non è ancora linkata al turno."
                    ),
                )
            )
            continue

        snapshot = latest_by_fixture.get(fixture_id)
        if snapshot is None:
            results.append(
                HintDiagnosis(
                    athlete_id=athlete_id,
                    athlete_name=athlete_name,
                    club_name=club_name,
                    fixture_id=fixture_id,
                    hint=None,
                    reason="no_snapshot_yet",
                    detail=(
                        "La partita è collegata al turno ma non è ancora stata scaricata "
                        "nessuna formazione (né FotMob né Soccer-Oracle)."
                    ),
                )
            )
            continue

        if snapshot.reliability not in USABLE_RELIABILITY:
            results.append(
                HintDiagnosis(
                    athlete_id=athlete_id,
                    athlete_name=athlete_name,
                    club_name=club_name,
                    fixture_id=fixture_id,
                    hint=None,
                    reason="snapshot_not_usable",
                    detail=(
                        f"L'ultimo snapshot ha affidabilità '{snapshot.reliability}' "
                        f"(fonte: {snapshot.source or 'sconosciuta'}), troppo bassa per "
                        "mostrare indizi su nessun giocatore di questa partita."
                    ),
                )
            )
            continue

        player_row = next(
            (player for player in snapshot.players if player.athlete_id == athlete_id),
            None,
        )
        if player_row is None:
            candidates = () if athlete is None else _similar_unmatched_names(snapshot, athlete)
            detail = "Il giocatore non è stato abbinato in questo snapshot."
            if candidates:
                detail += f" Nomi non abbinati che somigliano: {', '.join(candidates)}."
            results.append(
                HintDiagnosis(
                    athlete_id=athlete_id,
                    athlete_name=athlete_name,
                    club_name=club_name,
                    fixture_id=fixture_id,
                    hint=None,
                    reason="unmapped_in_snapshot",
                    detail=detail,
                    similar_unmatched_names=candidates,
                )
            )
            continue

        hint = _hint_for(player_row)
        hint_value = None if hint is None else hint.hint
        results.append(
            HintDiagnosis(
                athlete_id=athlete_id,
                athlete_name=athlete_name,
                club_name=club_name,
                fixture_id=fixture_id,
                hint=hint_value,
                reason="hinted" if hint_value is not None else "unmapped_in_snapshot",
                detail=(
                    f"Indizio presente: {hint_value} (fonte: {snapshot.source or 'sconosciuta'})."
                    if hint_value is not None
                    else "Il giocatore è nello snapshot ma senza un indizio derivabile."
                ),
            )
        )
    return tuple(results)


def _similar_unmatched_names(
    snapshot: PredictedLineupSnapshot, athlete: Athlete
) -> tuple[str, ...]:
    target = normalize_person(athlete.last_name or athlete.canonical_name).split()
    last = target[-1] if target else ""
    if not last:
        return ()
    seen: list[str] = []
    for player in snapshot.players:
        if player.athlete_id is not None:
            continue
        tokens = normalize_person(player.display_name).split()
        if tokens and tokens[-1] == last and player.display_name not in seen:
            seen.append(player.display_name)
    return tuple(seen)
