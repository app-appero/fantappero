"""Abbinamenti SportAPI7 → nostre partite e nostri giocatori. Funzioni pure, senza db né rete.

Non dipende da Soccer-Oracle né da FotMob: usa solo nomi, orari, date di nascita e maglie.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from uuid import UUID

from sports_data.predicted.names import (
    SquadPlayer,
    clubs_match,
    match_squad_player,
    normalize_club,
    normalize_person,
)
from sports_data.predicted.sportapi_parse import SportApiEvent

#: Tolleranza sull'orario d'inizio (rinvii/anticipi nello stesso giorno o poco più).
KICKOFF_TOLERANCE = timedelta(hours=12)
#: Entro questo scarto l'orario è «lo stesso» (motivo `names+time`, altrimenti `names+time_shift`).
_SAME_TIME = timedelta(minutes=30)

#: Lega del nostro fornitore (API-Sports) → uniqueTournament Sofascore. 23 verificato con
#: chiamata reale (Serie A); gli altri sono quelli pubblici di Sofascore, da convalidare.
DEFAULT_TOURNAMENT_MAP: dict[int, int] = {135: 23, 39: 17, 140: 8, 78: 35, 61: 34}

#: Alias dei nomi squadra già normalizzati (``normalize_club``): chiave → forma canonica.
#: Si aggiungono a quelli di ``names.py``; qui solo i nomi diversi tra Sofascore e il nostro
#: fornitore. Tabella piccola e da ampliare man mano che compaiono partite non abbinate.
SPORTAPI_CLUB_ALIASES: dict[str, str] = {
    "athletic club": "athletic bilbao",
    "m gladbach": "borussia monchengladbach",
    "borussia mgladbach": "borussia monchengladbach",
    "borussia m gladbach": "borussia monchengladbach",
    "gladbach": "borussia monchengladbach",
    "olympique lyonnais": "lyon",
    "lyonnais": "lyon",
    "olympique marseille": "marseille",
    "rasenballsport leipzig": "rb leipzig",
    "rasenballsport": "rb leipzig",
    "hellas verona": "verona",
    "brighton hove albion": "brighton",
    "west ham united": "west ham",
    "leeds united": "leeds",
    "ac milan": "milan",
    "internazionale milano": "inter",
    "spal 2013": "spal",
    "paris saint germain": "paris saint germain",
    "celta vigo": "celta",
    "real betis balompie": "real betis",
    "deportivo alaves": "alaves",
    "rayo vallecano": "rayo vallecano",
    "stade rennais": "rennes",
    "stade brestois": "brest",
    "stade reims": "reims",
    "as saint etienne": "saint etienne",
    "saint etienne": "saint etienne",
    # «Paris FC» perde «FC» nella pulizia e diventa «paris», che il confronto per sottostringa
    # prende per «Paris Saint-Germain»: PSG riceveva la rosa del Paris FC (misura dev 7/12,
    # 26 su 26 non abbinati). Forma canonica senza spazi, che non è contenuta in nessun altro nome.
    "paris": "parisfc",
}


#: Legami certi a mano, per i soprannomi senza alcuna parentela di nome (o con un nome nostro
#: che il fornitore scrive diverso). Si applicano SOLO se il club coincide, il nome SportAPI7 è
#: esattamente quello indicato e (quando indicata) la maglia coincide; nella rosa deve esserci
#: un solo giocatore con quel nome nostro. Si amplia a mano, una riga per caso verificato.
#: ``shirt=None`` = maglia non verificata: bastano club e i due nomi esatti.
#: ``our_name=None`` = non si conosce il nome nostro: si cerca per club + maglia e/o data di nascita
#: (``shirt`` e ``birth_date`` verificati su SportAPI7), purché nella rosa ne risulti uno solo.
@dataclass(frozen=True)
class ManualPlayerLink:
    club: str  # confronto con sportapi_clubs_match
    sportapi_name: str  # nome SportAPI7 esatto
    our_name: str | None  # nome nella nostra rosa (canonical_name); None = per maglia/nascita
    shirt: int | None
    source: str  # da dove viene la certezza (resta nel codice)
    birth_date: date | None = None


MANUAL_PLAYER_LINKS: tuple[ManualPlayerLink, ...] = (
    # Rosario, 7/12: «Pote» è il soprannome di Pedro Gonçalves (maglia 28, Fiorentina).
    ManualPlayerLink("Fiorentina", "Pedro Gonçalves", "Pote", 28, "indicazione di Rosario 7/12"),
    # Rosario, 7/12: «Valde» è Valdepeñas (Málaga). Maglia non verificata.
    ManualPlayerLink("Málaga", "Valdepeñas", "Valde", None, "indicazione di Rosario 7/12"),
    # Rosario, 10/12: Chuki gioca nel Werder Brema. Verificato su SportAPI7 (giocatore 1137584,
    # squadra 2534): maglia 20, nato il 29/04/2004. Nome nostro non noto: club + maglia/nascita.
    ManualPlayerLink(
        "Werder Bremen",
        "Chuki",
        None,
        20,
        "indicazione di Rosario 10/12, verificato su SportAPI7",
        birth_date=date(2004, 4, 29),
    ),
)


def parse_tournament_map(raw: str | None) -> dict[int, int]:
    """«135:23,39:17» → {135: 23, 39: 17}. Voci non valide ignorate; vuoto = predefinita."""
    if not raw or not raw.strip():
        return dict(DEFAULT_TOURNAMENT_MAP)
    out: dict[int, int] = {}
    for part in raw.split(","):
        left, sep, right = part.partition(":")
        if sep and left.strip().isdigit() and right.strip().isdigit():
            out[int(left)] = int(right)
    return out or dict(DEFAULT_TOURNAMENT_MAP)


def find_our_club(ours: Sequence[str], theirs: str) -> str | None:
    """Nome club nostro per un club SportAPI7: prima l'uguaglianza esatta (dopo gli alias), poi
    il confronto largo. Evita che un nome contenuto in un altro («Paris FC» in «Paris
    Saint-Germain») prenda il posto di quello giusto."""
    canonical = _canonical_club(theirs)
    for name in ours:
        if _canonical_club(name) == canonical:
            return name
    return next((name for name in ours if sportapi_clubs_match(name, theirs)), None)


def _canonical_club(name: str | None) -> str:
    normalized = normalize_club(name)
    return SPORTAPI_CLUB_ALIASES.get(normalized, normalized)


def sportapi_clubs_match(ours: str | None, theirs: str | None) -> bool:
    return clubs_match(_canonical_club(ours), _canonical_club(theirs))


@dataclass(frozen=True)
class EventMatch:
    event: SportApiEvent
    reason: str


def match_event(
    home_name: str,
    away_name: str,
    kickoff: datetime | None,
    events: Sequence[SportApiEvent],
) -> EventMatch | None:
    """Evento con stessa casa e trasferta, orario entro ±12 ore. Ambiguo = nessun abbinamento."""
    if kickoff is None:
        return None
    candidates: list[tuple[timedelta, SportApiEvent]] = []
    for event in events:
        if event.start_at is None:
            continue
        diff = abs(event.start_at - kickoff)
        if diff > KICKOFF_TOLERANCE:
            continue
        if sportapi_clubs_match(home_name, event.home_name) and sportapi_clubs_match(
            away_name, event.away_name
        ):
            candidates.append((diff, event))
    if not candidates:
        return None
    candidates.sort(key=lambda item: item[0])
    if len(candidates) > 1 and candidates[0][0] == candidates[1][0]:
        return None
    diff, event = candidates[0]
    return EventMatch(event, "names+time" if diff <= _SAME_TIME else "names+time_shift")


@dataclass(frozen=True)
class SquadEntry:
    athlete_id: UUID
    canonical_name: str
    first_name: str | None
    last_name: str | None
    shirt_number: int | None
    birth_date: date | None

    def as_squad_player(self) -> SquadPlayer:
        return SquadPlayer(self.athlete_id, self.canonical_name, self.first_name, self.last_name)


@dataclass(frozen=True)
class PlayerMatch:
    athlete_id: UUID
    method: str
    confidence: float


_APOSTROPHES = str.maketrans("", "", "´’ʼ`'")


def _fold(value: str | None) -> str:
    """``normalize_person`` ma con gli apostrofi tolti (non sostituiti da uno spazio):
    «N´Guessan» = «N'Guessan» = «NGuessan»."""
    return normalize_person(value.translate(_APOSTROPHES) if value else value)


def _surname_tokens(entry: SquadEntry) -> list[str]:
    explicit = _fold(entry.last_name).split()
    return explicit or _fold(entry.canonical_name).split()[-1:]


def _given_initial(entry: SquadEntry) -> str:
    given = _fold(entry.first_name)
    if given:
        return given[0]
    parts = _fold(entry.canonical_name).split()
    return parts[0][0] if len(parts) > 1 else ""


def _surname_fits(target: list[str], entry: SquadEntry) -> bool:
    """Il cognome della rosa compare come ultime parole del nome SportAPI7 (o è lo stesso)."""
    surname = _surname_tokens(entry)
    if not surname or not target:
        return False
    if target[-len(surname) :] == surname:
        return True
    # «Kolo Muani» in rosa come «Muani»: basta l'ultima parola se è lunga abbastanza.
    return len(target[-1]) >= 4 and target[-1] == surname[-1]


def match_player(
    *,
    name: str,
    short_name: str | None,
    shirt_number: int | None,
    birth_date: date | None,
    squad: Sequence[SquadEntry],
    club_name: str | None = None,
) -> PlayerMatch | None:
    """Collega un giocatore SportAPI7 a uno della rosa del club. Mai a forza: se ambiguo, None."""
    target = _fold(name).split()
    if not target or not squad:
        return None

    manual = _match_manual(name, shirt_number, club_name, squad)
    if manual is not None:
        return manual

    if birth_date is not None:
        same_birth = [entry for entry in squad if entry.birth_date == birth_date]
        fitting = [entry for entry in same_birth if _surname_fits(target, entry)]
        if len(fitting) == 1:
            return PlayerMatch(fitting[0].athlete_id, "birth_surname", 0.97)

    fitting = [entry for entry in squad if _surname_fits(target, entry)]
    if len(target) > 1 and fitting:
        initial = target[0][0]
        compatible = [e for e in fitting if _given_initial(e) in {"", initial}]
        fitting = compatible
    if len(fitting) == 1:
        return PlayerMatch(fitting[0].athlete_id, "name", 0.88)
    if len(fitting) > 1 and shirt_number is not None:
        by_shirt = [entry for entry in fitting if entry.shirt_number == shirt_number]
        if len(by_shirt) == 1:
            return PlayerMatch(by_shirt[0].athlete_id, "name+shirt", 0.9)
    if fitting:
        return None

    # Nome unico (es. «Viery») o forme che la logica storica sa leggere.
    by_squad = {entry.athlete_id: entry for entry in squad}
    for candidate in (name, short_name):
        found = match_squad_player(candidate, [entry.as_squad_player() for entry in squad])
        if found is not None and found in by_squad:
            return PlayerMatch(found, "name_legacy", 0.8)
    if shirt_number is not None and len(target[-1]) >= 4:
        by_shirt = [
            entry
            for entry in squad
            if entry.shirt_number == shirt_number
            and target[-1] in normalize_person(entry.canonical_name).split()
        ]
        if len(by_shirt) == 1:
            return PlayerMatch(by_shirt[0].athlete_id, "shirt_surname", 0.8)
    return (
        _match_reordered_name(target, shirt_number, squad)
        or _match_nickname_by_shirt(target, shirt_number, squad)
        or _match_short_name_in_full_name(target, shirt_number, squad)
        or _match_partial_surname(target, shirt_number, squad)
    )


def _match_nickname_by_shirt(
    target: list[str], shirt_number: int | None, squad: Sequence[SquadEntry]
) -> PlayerMatch | None:
    """Soprannome a una parola in due forme («Chupete» / «Chupe»): una è l'inizio dell'altra
    (almeno 4 lettere) e la maglia è la stessa. Serve entrambi i segnali e un solo candidato."""
    if shirt_number is None or len(target) != 1 or len(target[0]) < 4:
        return None
    found: list[SquadEntry] = []
    for entry in squad:
        parts = normalize_person(entry.canonical_name).split()
        if entry.shirt_number != shirt_number or len(parts) != 1:
            continue
        short, long_ = sorted((parts[0], target[0]), key=len)
        if len(short) >= 4 and long_.startswith(short):
            found.append(entry)
    if len(found) == 1:
        return PlayerMatch(found[0].athlete_id, "nickname_shirt", 0.8)
    return None


def _match_manual(
    name: str, shirt_number: int | None, club_name: str | None, squad: Sequence[SquadEntry]
) -> PlayerMatch | None:
    """Tabella ``MANUAL_PLAYER_LINKS``: solo con club, nome SportAPI7 e (se noto) maglia uguali."""
    if not club_name:
        return None
    for link in MANUAL_PLAYER_LINKS:
        if _fold(link.sportapi_name) != _fold(name) or not sportapi_clubs_match(
            link.club, club_name
        ):
            continue
        if link.shirt is not None and shirt_number != link.shirt:
            continue
        if link.our_name is None:
            found = [
                e
                for e in squad
                if (link.shirt is not None and e.shirt_number == link.shirt)
                or (link.birth_date is not None and e.birth_date == link.birth_date)
            ]
        else:
            found = [e for e in squad if _fold(e.canonical_name) == _fold(link.our_name)]
            if link.shirt is not None:
                found = [e for e in found if e.shirt_number in (None, link.shirt)]
        if len(found) == 1:
            return PlayerMatch(found[0].athlete_id, "manual_table", 0.95)
    return None


def _entry_tokens(entry: SquadEntry) -> list[str]:
    if entry.first_name and entry.last_name:
        return _fold(f"{entry.first_name} {entry.last_name}").split()
    return _fold(entry.canonical_name).split()


def _match_reordered_name(
    target: list[str], shirt_number: int | None, squad: Sequence[SquadEntry]
) -> PlayerMatch | None:
    """Stesse parole in ordine diverso («Lee Jae-Sung» / «Jae-sung Lee», nomi asiatici).
    Almeno due parole, un solo candidato; se le maglie sono entrambe note devono coincidere."""
    if len(target) < 2:
        return None
    found = [
        e
        for e in squad
        if len(_entry_tokens(e)) == len(target)
        and sorted(_entry_tokens(e)) == sorted(target)
        and (shirt_number is None or e.shirt_number in (None, shirt_number))
    ]
    if len(found) == 1:
        return PlayerMatch(found[0].athlete_id, "name_reordered", 0.85)
    return None


def _match_partial_surname(
    target: list[str], shirt_number: int | None, squad: Sequence[SquadEntry]
) -> PlayerMatch | None:
    """Cognome nostro = parte intera (spesso l'inizio) del cognome composto SportAPI7 («H.
    Nicolussi» / «Hans Nicolussi Caviglia», «C. Cásseres» / «Cásseres Jr.»), oppure scritto
    attaccato («Del Prato» / «Delprato»). Servono la stessa maglia (nota), l'iniziale compatibile
    (se la abbiamo) e un solo candidato in rosa."""
    if shirt_number is None or len(target) < 2:
        return None
    found: list[SquadEntry] = []
    for entry in squad:
        if entry.shirt_number != shirt_number:
            continue
        surname = _surname_tokens(entry)
        n = len(surname)
        if not surname:
            continue
        parts = _fold(entry.canonical_name).split()
        if len(parts) < 2:
            continue  # nome di una parola: ci pensano le altre regole
        initial = _given_initial(entry)
        # Se il cognome apre il nome SportAPI7 («Fatawu Issahaku») il nome di battesimo non c'è:
        # l'iniziale si controlla solo quando c'è una parola prima del cognome.
        inside = any(
            target[i : i + n] == surname and (i == 0 or initial in {"", target[0][0]})
            for i in range(len(target) - n + 1)
        )
        squashed = "".join(parts)
        glued = len(squashed) >= 6 and squashed in target
        if inside or glued:
            found.append(entry)
    if len(found) == 1:
        return PlayerMatch(found[0].athlete_id, "partial_surname_shirt", 0.8)
    return None


def _match_short_name_in_full_name(
    target: list[str], shirt_number: int | None, squad: Sequence[SquadEntry]
) -> PlayerMatch | None:
    """Nostro nome di una sola parola contenuto nel nome completo SportAPI7 («Fermín» in
    «Fermín López», «Kepa», «Yuri»…): serve la stessa maglia e un solo candidato."""
    if shirt_number is None or len(target) < 2:
        return None
    found = [
        e
        for e in squad
        if e.shirt_number == shirt_number
        and len(parts := _fold(e.canonical_name).split()) == 1
        and len(parts[0]) >= 4
        and parts[0] in target
    ]
    if len(found) == 1:
        return PlayerMatch(found[0].athlete_id, "short_name_shirt", 0.8)
    return None


def unmatched_reason(
    *,
    name: str,
    birth_date: date | None,
    squad: Sequence[SquadEntry],
    shirt_number: int | None = None,
) -> str:
    """Motivo (solo per il log) per cui un giocatore SportAPI7 non ha trovato un abbinamento."""
    target = normalize_person(name).split()
    if not squad:
        return "rosa_vuota"
    if not target:
        return "nome_vuoto"
    fitting = [entry for entry in squad if _surname_fits(target, entry)]
    if len(fitting) > 1:
        reason = f"ambiguo:{len(fitting)}_con_stesso_cognome"
    elif len(fitting) == 1:
        reason = "cognome_ok_ma_iniziale_diversa"
    elif birth_date is not None and any(entry.birth_date == birth_date for entry in squad):
        reason = "stessa_data_nascita_ma_cognome_diverso"
    else:
        reason = "nessun_cognome_in_rosa"
    tokens = {token for token in target if len(token) >= 3}
    near = [
        entry
        for entry in squad
        if (shirt_number is not None and entry.shirt_number == shirt_number)
        or tokens & set(normalize_person(entry.canonical_name).split())
    ]
    hints = "; ".join(
        f"{entry.canonical_name}/{entry.birth_date}/#{entry.shirt_number}" for entry in near[:3]
    )
    return f"{reason} rosa={len(squad)} vicini=[{hints}]"
