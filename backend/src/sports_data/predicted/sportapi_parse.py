"""Lettura delle risposte SportAPI7 (eventi e formazioni). Nessuna rete, nessun db."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any


@dataclass(frozen=True)
class SportApiEvent:
    event_id: int
    home_name: str
    away_name: str
    start_at: datetime | None
    tournament_id: int | None
    status_type: str | None


@dataclass(frozen=True)
class SportApiPlayer:
    sofa_id: int
    name: str
    short_name: str | None
    shirt_number: int | None
    birth_date: date | None
    position: str | None
    is_substitute: bool


@dataclass(frozen=True)
class SportApiAbsence:
    sofa_id: int
    name: str
    short_name: str | None
    shirt_number: int | None
    birth_date: date | None
    #: «missing» (assente) o «doubtful» (in dubbio), come scritto dal fornitore.
    kind: str
    #: Codice numerico NON documentato dal fornitore: si conserva grezzo.
    reason_code: int | None
    #: Testo del fornitore («Thigh Injury», «red_card_suspension», «national_team»).
    description: str | None
    expected_end: datetime | None


@dataclass(frozen=True)
class SportApiSide:
    formation: str | None
    players: tuple[SportApiPlayer, ...] = ()
    absences: tuple[SportApiAbsence, ...] = ()

    @property
    def starters(self) -> tuple[SportApiPlayer, ...]:
        return tuple(player for player in self.players if not player.is_substitute)

    @property
    def bench(self) -> tuple[SportApiPlayer, ...]:
        return tuple(player for player in self.players if player.is_substitute)


@dataclass(frozen=True)
class SportApiLineup:
    confirmed: bool
    home: SportApiSide
    away: SportApiSide
    warnings: tuple[str, ...] = field(default=())

    @property
    def has_starters(self) -> bool:
        return bool(self.home.starters or self.away.starters)


def _int(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return int(value.strip())
    return None


def _dt(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def _birth(value: Any) -> date | None:
    ts = _int(value)
    if ts is None:
        return None
    try:
        return datetime.fromtimestamp(ts, tz=UTC).date()
    except (OverflowError, OSError, ValueError):
        return None


def parse_events_payload(payload: Any) -> list[SportApiEvent]:
    events = payload.get("events") if isinstance(payload, dict) else None
    out: list[SportApiEvent] = []
    for raw in events or []:
        if not isinstance(raw, dict):
            continue
        event_id = _int(raw.get("id"))
        home = (raw.get("homeTeam") or {}).get("name")
        away = (raw.get("awayTeam") or {}).get("name")
        if event_id is None or not isinstance(home, str) or not isinstance(away, str):
            continue
        timestamp = _int(raw.get("startTimestamp"))
        tournament = (raw.get("tournament") or {}).get("uniqueTournament") or {}
        out.append(
            SportApiEvent(
                event_id=event_id,
                home_name=home,
                away_name=away,
                start_at=None if timestamp is None else datetime.fromtimestamp(timestamp, UTC),
                tournament_id=_int(tournament.get("id")),
                status_type=(raw.get("status") or {}).get("type"),
            )
        )
    return out


def _player_fields(
    raw: dict[str, Any],
) -> tuple[int, str, str | None, int | None, date | None] | None:
    player = raw.get("player")
    if not isinstance(player, dict):
        return None
    sofa_id = _int(player.get("id"))
    name = player.get("name")
    if sofa_id is None or not isinstance(name, str) or not name.strip():
        return None
    short = player.get("shortName")
    shirt = _int(raw.get("shirtNumber"))
    if shirt is None:
        shirt = _int(player.get("jerseyNumber"))
    return (
        sofa_id,
        name.strip(),
        short if isinstance(short, str) else None,
        shirt,
        _birth(player.get("dateOfBirthTimestamp")),
    )


def _parse_side(raw: Any) -> SportApiSide:
    if not isinstance(raw, dict):
        return SportApiSide(formation=None)
    players: list[SportApiPlayer] = []
    seen: set[int] = set()
    for item in raw.get("players") or []:
        fields = _player_fields(item) if isinstance(item, dict) else None
        if fields is None or fields[0] in seen:
            continue
        seen.add(fields[0])
        sofa_id, name, short, shirt, birth = fields
        position = item.get("position") or (item.get("player") or {}).get("position")
        players.append(
            SportApiPlayer(
                sofa_id=sofa_id,
                name=name,
                short_name=short,
                shirt_number=shirt,
                birth_date=birth,
                position=position if isinstance(position, str) else None,
                is_substitute=bool(item.get("substitute")),
            )
        )
    absences: list[SportApiAbsence] = []
    for item in raw.get("missingPlayers") or []:
        fields = _player_fields(item) if isinstance(item, dict) else None
        if fields is None or fields[0] in seen:
            continue
        seen.add(fields[0])
        sofa_id, name, short, shirt, birth = fields
        kind = str(item.get("type") or "missing").strip().lower()
        description = item.get("description")
        absences.append(
            SportApiAbsence(
                sofa_id=sofa_id,
                name=name,
                short_name=short,
                shirt_number=shirt,
                birth_date=birth,
                kind=kind,
                reason_code=_int(item.get("reason")),
                description=description if isinstance(description, str) else None,
                expected_end=_dt(item.get("expectedEndDate")),
            )
        )
    formation = raw.get("formation")
    return SportApiSide(
        formation=formation if isinstance(formation, str) and formation else None,
        players=tuple(players),
        absences=tuple(absences),
    )


def parse_lineup_payload(payload: Any) -> SportApiLineup | None:
    """``None`` se la risposta non ha la forma attesa (es. senza ``home``/``away``)."""
    if not isinstance(payload, dict) or "home" not in payload or "away" not in payload:
        return None
    return SportApiLineup(
        confirmed=payload.get("confirmed") is True,
        home=_parse_side(payload.get("home")),
        away=_parse_side(payload.get("away")),
    )


def absence_type_and_label(absence: SportApiAbsence) -> tuple[str, str | None]:
    """Tipo e testo dell'assenza, SOLO dal testo del fornitore (``description``).

    Il codice numerico ``reason`` non è documentato: non si interpreta (si conserva come
    ``sportapi_reason:N`` nelle avvertenze). Dal confronto con i casi reali (1 = «Thigh
    Injury», 13 = «red_card_suspension», 4 = «national_team») è solo un'ipotesi, da convalidare.
    """
    description = (absence.description or "").strip()
    lowered = description.lower()
    if "suspension" in lowered or "red_card" in lowered or "yellow_card" in lowered:
        return "suspension", "Squalificato"
    if lowered == "national_team":
        # Stesso tipo che FotMob manda per la nazionale («internationalDuty»): sito e app lo
        # mostrano «Impegno con la nazionale» con pillola «Nazionale» (non «Assente»).
        kind = "doubtful" if absence.kind == "doubtful" else "internationalDuty"
        return kind, "Con la nazionale"
    if absence.kind == "doubtful":
        return "doubtful", f"In dubbio ({description})" if description else "In dubbio"
    # «Broken Leg» (visto su dati reali, 9/12) è un infortunio: pillola «Infortunio», non «Assente».
    # Solo frasi viste davvero: niente varianti indovinate (come in `availability/classify.py`).
    if "injury" in lowered or "surgery" in lowered or lowered == "broken leg":
        return "injury", description
    return "absent", description or None


@dataclass(frozen=True)
class SportApiGoal:
    """Un gol della cronologia SportAPI7 (``/event/{id}/incidents``)."""

    minute: int
    added_time: int | None
    side: str  # "home" | "away"
    kind: str  # regular | penalty | ownGoal | …
    player: str | None

    @property
    def minute_label(self) -> str:
        return f"{self.minute}+{self.added_time}'" if self.added_time else f"{self.minute}'"


def parse_incident_goals(payload: Any) -> tuple[SportApiGoal, ...] | None:
    """Gol in ordine di tempo; ``None`` se la risposta non è leggibile.

    Il lato viene dal punteggio che sale dopo il gol (vale anche per gli autogol), e solo se
    manca da ``isHome``. I gol annullati dal VAR non compaiono come ``goal``.
    """
    if not isinstance(payload, dict) or not isinstance(payload.get("incidents"), list):
        return None
    rows = [
        row
        for row in payload["incidents"]
        if isinstance(row, dict) and row.get("incidentType") == "goal" and _int(row.get("time"))
    ]
    rows.sort(key=lambda row: (_int(row.get("time")) or 0, _int(row.get("addedTime")) or 0))
    goals: list[SportApiGoal] = []
    home_before, away_before = 0, 0
    for row in rows:
        home, away = _int(row.get("homeScore")), _int(row.get("awayScore"))
        if home is not None and away is not None and (home, away) != (home_before, away_before):
            side = "home" if home > home_before else "away"
            home_before, away_before = home, away
        else:
            side = "home" if row.get("isHome") else "away"
            if side == "home":
                home_before += 1
            else:
                away_before += 1
        player = row.get("player") if isinstance(row.get("player"), dict) else {}
        goals.append(
            SportApiGoal(
                minute=_int(row.get("time")) or 0,
                added_time=_int(row.get("addedTime")) or None,
                side=side,
                kind=str(row.get("incidentClass") or "regular"),
                player=player.get("name") if isinstance(player.get("name"), str) else None,
            )
        )
    return tuple(goals)
