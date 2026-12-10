"""SportAPI7: client, lettura delle risposte, abbinamenti e punti di controllo (senza db né rete).

Le risposte in ``tests/fixtures/sportapi7`` sono quelle vere del 6/12/2026 (Serie A 26/27),
ridotte ai soli campi usati.
"""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

from sports_data.predicted.sportapi_client import SportApiClient, SportApiError
from sports_data.predicted.sportapi_match import (
    DEFAULT_TOURNAMENT_MAP,
    SquadEntry,
    match_event,
    match_player,
    parse_tournament_map,
    sportapi_clubs_match,
    unmatched_reason,
)
from sports_data.predicted.sportapi_parse import (
    absence_type_and_label,
    parse_events_payload,
    parse_lineup_payload,
)
from sports_data.predicted.sportapi_sync import CHECKPOINTS_MINUTES, due_checkpoint, pick_season_id
from sports_data.predicted.tasks import _build_sportapi_client
from sports_data.predicted.validate import blocks_selection

_FIX = Path(__file__).resolve().parents[2] / "fixtures" / "sportapi7"


def _load(name: str):
    return json.loads((_FIX / name).read_text(encoding="utf-8"))


def _client(handler, **kwargs) -> SportApiClient:
    return SportApiClient(
        "key-di-prova-1234567890",
        base_url="https://sportapi7.test",
        transport=httpx.MockTransport(handler),
        sleep=lambda _s: None,
        **kwargs,
    )


# --- client ---------------------------------------------------------------------------------


def test_client_headers_path_and_request_count() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"events": []})

    with _client(handler) as client:
        client.tournament_seasons(23)
        client.tournament_events(23, 95836, page=1)
        assert client.requests_made == 2
    first, second = seen
    assert first.url.path == "/api/v1/unique-tournament/23/seasons"
    assert second.url.path == "/api/v1/unique-tournament/23/season/95836/events/next/1"
    assert first.headers["x-rapidapi-host"] == "sportapi7.p.rapidapi.com"
    assert first.headers["x-rapidapi-key"] == "key-di-prova-1234567890"
    assert "key-di-prova" not in str(first.url)


def test_lineups_404_is_none_and_still_counts_as_a_request() -> None:
    with _client(lambda r: httpx.Response(404, json={"error": "Not found"})) as client:
        assert client.lineups(16285107) is None
        assert client.requests_made == 1


def test_429_retries_once_then_fails_without_leaking_the_key() -> None:
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(429, text="api_key=" + "key-di-prova-1234567890 quota")

    with _client(handler, max_retries=1) as client:
        with pytest.raises(SportApiError) as raised:
            client.lineups(1)
    assert raised.value.status == 429
    assert "key-di-prova" not in str(raised.value)
    assert calls["n"] == 2


def test_auth_error_and_network_error_are_sportapi_errors() -> None:
    with _client(lambda r: httpx.Response(403)) as client, pytest.raises(SportApiError) as denied:
        client.tournament_seasons(23)
    assert denied.value.status == 403

    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no")

    with _client(boom, max_retries=0) as client, pytest.raises(SportApiError) as down:
        client.lineups(1)
    assert down.value.status is None


def test_without_key_the_source_is_off() -> None:
    off = SimpleNamespace(resolved_sportapi7_key=lambda: None)
    assert _build_sportapi_client(off) is None
    on = SimpleNamespace(
        resolved_sportapi7_key=lambda: "segnaposto",
        sportapi7_base_url="https://sportapi7.p.rapidapi.com",
        sportapi7_timeout_seconds=5.0,
        sportapi7_max_retries=1,
    )
    built = _build_sportapi_client(on)
    assert built is not None
    built.close()


# --- lettura risposte -----------------------------------------------------------------------


def test_parse_events_from_the_real_serie_a_response() -> None:
    events = parse_events_payload(_load("events_next_serie_a.json"))
    assert len(events) == 30
    assert {e.tournament_id for e in events} == {23}
    first = next(e for e in events if e.event_id == 16285116)
    assert (first.home_name, first.away_name) == ("Lazio", "Atalanta")
    assert first.start_at is not None and first.start_at.tzinfo is not None
    assert parse_events_payload({"events": "x"}) == []
    assert parse_events_payload(None) == []


def test_parse_predicted_lineup_fiorentina_cagliari() -> None:
    lineup = parse_lineup_payload(_load("lineups_16285107.json"))
    assert lineup is not None
    assert lineup.confirmed is False
    assert (len(lineup.home.starters), len(lineup.away.starters)) == (11, 11)
    assert lineup.home.bench == ()
    assert lineup.home.formation == "4-3-3"
    kinds = {a.kind for side in (lineup.home, lineup.away) for a in side.absences}
    assert kinds == {"missing"}
    croci = next(a for a in lineup.home.absences if a.name == "Federico Croci")
    assert (croci.reason_code, croci.description) == (4, "national_team")
    assert croci.expected_end == datetime(2026, 12, 13, 20, 0, tzinfo=UTC)
    assert croci.birth_date == date(2010, 7, 1)


def test_parse_confirmed_lineup_has_a_bench() -> None:
    lineup = parse_lineup_payload(_load("lineups_16285116.json"))
    assert lineup is not None and lineup.confirmed is True
    assert (len(lineup.home.players), len(lineup.away.players)) == (25, 23)
    assert (len(lineup.home.starters), len(lineup.home.bench)) == (11, 14)
    assert (len(lineup.away.starters), len(lineup.away.bench)) == (11, 12)


def test_parse_only_absences_far_from_the_match() -> None:
    lineup = parse_lineup_payload(_load("lineups_16285120.json"))
    assert lineup is not None
    assert lineup.has_starters is False
    assert lineup.home.formation is None
    assert (len(lineup.home.absences), len(lineup.away.absences)) == (3, 1)


def test_parse_rejects_unexpected_shapes() -> None:
    assert parse_lineup_payload({"error": "x"}) is None
    assert parse_lineup_payload([]) is None


def test_absence_types_come_from_the_provider_text_not_the_number() -> None:
    udinese = parse_lineup_payload(_load("lineups_16285113.json"))
    assert udinese is not None
    by_name = {a.name: a for side in (udinese.home, udinese.away) for a in side.absences}
    assert absence_type_and_label(by_name["Randal Kolo Muani"]) == ("suspension", "Squalificato")
    assert absence_type_and_label(by_name["Juan Cabal"]) == ("injury", "Hamstring Injury")
    kind, label = absence_type_and_label(by_name["Jeff Ekhator"])
    assert kind == "doubtful" and label == "In dubbio (Knee Injury)"
    fiorentina = parse_lineup_payload(_load("lineups_16285107.json"))
    assert fiorentina is not None
    croci = next(a for a in fiorentina.home.absences if a.name == "Federico Croci")
    assert absence_type_and_label(croci) == ("internationalDuty", "Con la nazionale")


def test_national_team_absence_blocks_selection_and_doubtful_stays_doubtful() -> None:
    fiorentina = parse_lineup_payload(_load("lineups_16285107.json"))
    assert fiorentina is not None
    croci = next(a for a in fiorentina.home.absences if a.name == "Federico Croci")
    kind, _ = absence_type_and_label(croci)
    assert blocks_selection(
        mapped=True,
        unavailability_type=kind,
        uncertain=False,
        expected_return_at=None,
        kickoff_at=None,
    )
    doubtful = replace(croci, kind="doubtful")
    assert absence_type_and_label(doubtful) == ("doubtful", "Con la nazionale")
    # «Broken Leg» è un infortunio (pillola «Infortunio»); una frase sconosciuta resta «absent».
    assert absence_type_and_label(replace(croci, description="Broken Leg")) == (
        "injury",
        "Broken Leg",
    )
    assert absence_type_and_label(replace(croci, description="Personal reasons"))[0] == "absent"


# --- abbinamento partite --------------------------------------------------------------------


def test_club_names_and_aliases() -> None:
    pairs = [
        ("Napoli", "SSC Napoli"),
        ("AC Milan", "Milan"),
        ("Hellas Verona", "Verona"),
        ("AS Roma", "Roma"),
        ("Inter", "Internazionale"),
        ("Atlético Madrid", "Atletico Madrid"),
        ("Borussia Mönchengladbach", "Borussia M'gladbach"),
        ("Olympique Lyonnais", "Lyon"),
        ("Brighton & Hove Albion", "Brighton"),
        ("RB Leipzig", "RasenBallsport Leipzig"),
    ]
    for ours, theirs in pairs:
        assert sportapi_clubs_match(ours, theirs), (ours, theirs)
    assert not sportapi_clubs_match("Inter", "AC Milan")
    assert not sportapi_clubs_match("Manchester City", "Manchester United")


def test_all_real_serie_a_events_match_our_style_names() -> None:
    """Nomi come li scrive il fornitore principale → tutti e 30 gli eventi si abbinano."""
    ours = {"SSC Napoli": "Napoli", "AC Milan": "AC Milan", "AS Roma": "AS Roma"}
    events = parse_events_payload(_load("events_next_serie_a.json"))
    hits = 0
    for event in events:
        home = ours.get(event.home_name, event.home_name)
        away = ours.get(event.away_name, event.away_name)
        found = match_event(home, away, event.start_at, events)
        assert found is not None and found.event.event_id == event.event_id
        assert found.reason == "names+time"
        hits += 1
    assert hits == 30


def test_match_event_time_tolerance_and_ambiguity() -> None:
    events = parse_events_payload(_load("events_next_serie_a.json"))
    lazio = next(e for e in events if e.event_id == 16285116)
    assert lazio.start_at is not None
    shifted = match_event("Lazio", "Atalanta", lazio.start_at + timedelta(hours=11), events)
    assert shifted is not None and shifted.reason == "names+time_shift"
    assert match_event("Lazio", "Atalanta", lazio.start_at + timedelta(hours=13), events) is None
    # Casa e trasferta invertite: non è la stessa partita.
    assert match_event("Atalanta", "Lazio", lazio.start_at, events) is None
    assert match_event("Lazio", "Atalanta", None, events) is None
    twin = parse_events_payload({"events": [_raw_event(1, "Lazio", "Atalanta", 1_800_000_000)] * 2})
    assert match_event("Lazio", "Atalanta", twin[0].start_at, twin) is None


def _raw_event(event_id: int, home: str, away: str, start: int) -> dict:
    return {
        "id": event_id,
        "homeTeam": {"name": home},
        "awayTeam": {"name": away},
        "startTimestamp": start,
        "status": {"type": "notstarted"},
        "tournament": {"uniqueTournament": {"id": 23}},
    }


def test_tournament_map_parsing() -> None:
    assert parse_tournament_map(None) == DEFAULT_TOURNAMENT_MAP
    assert parse_tournament_map("135:23, 39:17") == {135: 23, 39: 17}
    assert parse_tournament_map("x:1,2:y") == DEFAULT_TOURNAMENT_MAP


# --- abbinamento giocatori ------------------------------------------------------------------


def _entry(name, first=None, last=None, shirt=None, birth=None) -> SquadEntry:
    return SquadEntry(uuid4(), name, first, last, shirt, birth)


def test_player_match_by_birth_date_and_surname() -> None:
    thuram = _entry("K. Thuram", "Khéphren", "Thuram", 19, date(2001, 3, 26))
    marcus = _entry("M. Thuram", "Marcus", "Thuram", 9, date(1997, 8, 6))
    result = match_player(
        name="Khéphren Thuram",
        short_name="K. Thuram",
        shirt_number=None,
        birth_date=date(2001, 3, 26),
        squad=[marcus, thuram],
    )
    assert result is not None
    assert (result.athlete_id, result.method) == (thuram.athlete_id, "birth_surname")


def test_player_match_initial_accents_and_compound_surnames() -> None:
    squad = [
        _entry("K. Thuram", None, None),
        _entry("R. Kolo Muani", "Randal", "Kolo Muani"),
        _entry("D. De Gea", "David", "De Gea"),
        _entry("H. Çalhanoğlu", None, None),
        _entry("Viery"),
    ]
    by_name = {e.canonical_name: e.athlete_id for e in squad}

    def find(name: str):
        result = match_player(
            name=name, short_name=None, shirt_number=None, birth_date=None, squad=squad
        )
        return None if result is None else result.athlete_id

    assert find("Khéphren Thuram") == by_name["K. Thuram"]
    assert find("Randal Kolo Muani") == by_name["R. Kolo Muani"]
    assert find("David De Gea") == by_name["D. De Gea"]
    assert find("Hakan Çalhanoğlu") == by_name["H. Çalhanoğlu"]
    assert find("Viery") == by_name["Viery"]
    assert find("Mario Sconosciuto") is None


def test_player_match_never_guesses_between_namesakes() -> None:
    squad = [
        _entry("M. Thuram", "Marcus", "Thuram", 9),
        _entry("K. Thuram", "Khéphren", "Thuram", 19),
    ]
    assert (
        match_player(
            name="Thuram", short_name=None, shirt_number=None, birth_date=None, squad=squad
        )
        is None
    )
    by_shirt = match_player(
        name="Thuram", short_name=None, shirt_number=19, birth_date=None, squad=squad
    )
    assert by_shirt is not None and by_shirt.athlete_id == squad[1].athlete_id


def test_player_match_nickname_needs_prefix_and_same_shirt() -> None:
    chupe = _entry("Chupe", shirt=9)
    squad = [chupe, _entry("Rafita", shirt=31), _entry("Pote", shirt=28)]

    def find(name: str, shirt: int | None):
        result = match_player(
            name=name, short_name=name, shirt_number=shirt, birth_date=None, squad=squad
        )
        return None if result is None else result.athlete_id

    assert find("Chupete", 9) == chupe.athlete_id
    assert find("Chupete", 10) is None  # maglia diversa
    assert find("Chupete", None) is None  # senza maglia mai
    assert find("Pedro Gonçalves", 28) is None  # nessuna parentela di nome: non si abbina
    assert find("Rafa Garrido", 31) is None  # due parole: non è un soprannome
    twin = squad + [_entry("Chupa", shirt=9)]
    result = match_player(
        name="Chupete", short_name=None, shirt_number=9, birth_date=None, squad=twin
    )
    assert result is not None and result.athlete_id == chupe.athlete_id  # «Chupa» non è prefisso


def test_unmatched_reason_explains_and_lists_near_players() -> None:
    squad = [_entry("Pote", shirt=28, birth=date(1998, 6, 28))]
    text = unmatched_reason(name="Pedro Gonçalves", birth_date=None, squad=squad, shirt_number=28)
    assert text.startswith("nessun_cognome_in_rosa") and "Pote" in text
    assert unmatched_reason(name="X Y", birth_date=None, squad=[]) == "rosa_vuota"


# --- punti di controllo ---------------------------------------------------------------------


def test_checkpoints_are_the_agreed_ones() -> None:
    assert CHECKPOINTS_MINUTES == (2880, 1440, 180, 90, 60, 45, 30)


def test_due_checkpoint_rules() -> None:
    kickoff = datetime(2026, 12, 12, 20, 45, tzinfo=UTC)

    def at(minutes_before: float) -> datetime:
        return kickoff - timedelta(minutes=minutes_before)

    # Prima del primo punto (48 ore) e a partita iniziata: mai.
    assert not due_checkpoint(kickoff, at(3000), None)
    assert not due_checkpoint(kickoff, kickoff, None)
    assert not due_checkpoint(kickoff, kickoff + timedelta(minutes=5), None)
    # Primo controllo dopo il punto a 48 ore; poi più nulla fino al punto successivo.
    assert due_checkpoint(kickoff, at(2800), None)
    assert not due_checkpoint(kickoff, at(2000), at(2800))
    assert due_checkpoint(kickoff, at(1430), at(2800))
    # Controllato dopo T-90: non serve di nuovo fino a T-60.
    assert not due_checkpoint(kickoff, at(70), at(85))
    assert due_checkpoint(kickoff, at(58), at(85))
    # Recupero dopo un fermo: un solo controllo per l'ultimo punto passato.
    assert due_checkpoint(kickoff, at(20), at(100))
    assert not due_checkpoint(kickoff, at(20), at(29))


def test_season_pick_uses_our_year_then_falls_back_to_the_newest() -> None:
    seasons = _load("seasons_serie_a.json")
    assert pick_season_id(seasons, 2026) == 95836
    assert pick_season_id(seasons, 2025) == 76457
    assert pick_season_id(seasons, 2031) == 95836  # nessuna corrispondenza: la più recente
    assert pick_season_id({"seasons": []}, 2026) is None
    assert pick_season_id(None, 2026) is None


def _find(squad, name, shirt, club=None, short=None):
    result = match_player(
        name=name,
        short_name=short,
        shirt_number=shirt,
        birth_date=None,
        squad=squad,
        club_name=club,
    )
    return None if result is None else result.athlete_id


def test_paris_fc_is_not_paris_saint_germain() -> None:
    from sports_data.predicted.sportapi_match import find_our_club, sportapi_clubs_match

    assert not sportapi_clubs_match("Paris FC", "Paris Saint-Germain")
    assert not sportapi_clubs_match("Paris Saint-Germain", "Paris FC")
    assert sportapi_clubs_match("Paris FC", "Paris FC")
    assert sportapi_clubs_match("Paris Saint Germain", "Paris Saint-Germain")
    assert sportapi_clubs_match("PSG", "Paris Saint-Germain")
    ours = ["Paris FC", "Paris Saint Germain", "Lyon"]
    assert find_our_club(ours, "Paris Saint-Germain") == "Paris Saint Germain"
    assert find_our_club(ours, "Paris FC") == "Paris FC"
    assert find_our_club(ours, "Olympique Lyonnais") == "Lyon"
    assert find_our_club(["Paris FC", "Paris SG"], "Paris Saint-Germain") == "Paris SG"


def test_single_word_name_inside_full_name_needs_same_shirt_and_one_candidate() -> None:
    fermin = _entry("Fermín", shirt=16)
    kepa = _entry("Kepa", shirt=13)
    squad = [fermin, kepa, _entry("Rafita", shirt=7)]
    assert _find(squad, "Fermín López", 16) == fermin.athlete_id
    assert _find(squad, "Kepa Arrizabalaga", 13) == kepa.athlete_id
    assert _find(squad, "Fermín López", 17) is None  # maglia diversa
    assert _find(squad, "Fermín López", None) is None  # senza maglia mai
    twin = [*squad, _entry("Fermín", shirt=16)]
    assert _find(twin, "Fermín López", 16) is None  # due candidati
    assert _find([_entry("Rui", shirt=5)], "Rui Silva", 5) is None  # tre lettere: troppo corto


def test_reordered_asian_names_and_apostrophe_variants() -> None:
    jae = _entry("Jae-sung Lee", "Jae-sung", "Lee", 7)
    assert _find([jae], "Lee Jae-Sung", 7) == jae.athlete_id
    assert _find([jae], "Lee Jae-Sung", None) == jae.athlete_id
    assert _find([jae], "Lee Jae-Sung", 9) is None  # maglie note e diverse
    twin = [jae, _entry("Jae-sung Lee", "Jae-sung", "Lee", 7)]
    assert _find(twin, "Lee Jae-Sung", 7) is None  # ambiguo
    assert _find([jae], "Jae-sung Kim", 7) is None

    nguessan = _entry("D. N´Guessan", "Djylian", "N´Guessan", 39)
    assert _find([nguessan], "Djylian N'Guessan", 39) == nguessan.athlete_id
    assert _find([nguessan], "Djylian N’Guessan", None) == nguessan.athlete_id


def test_manual_links_apply_only_with_same_club_and_shirt() -> None:
    from sports_data.predicted.sportapi_match import MANUAL_PLAYER_LINKS

    assert {link.our_name for link in MANUAL_PLAYER_LINKS} >= {"Pote", "Valde"}
    pote = _entry("Pote", shirt=28)
    squad = [pote, _entry("Rafita", shirt=31)]
    assert _find(squad, "Pedro Gonçalves", 28, club="Fiorentina") == pote.athlete_id
    assert _find(squad, "Pedro Gonçalves", 28, club="Sporting CP") is None  # altro club
    assert _find(squad, "Pedro Gonçalves", 10, club="Fiorentina") is None  # altra maglia
    assert _find(squad, "Pedro Gonçalves", 28) is None  # club ignoto
    twin = [*squad, _entry("Pote", shirt=28)]
    assert _find(twin, "Pedro Gonçalves", 28, club="Fiorentina") is None

    valde = _entry("Valde", shirt=None)
    assert _find([valde], "Valdepeñas", 11, club="Málaga") == valde.athlete_id
    assert _find([valde], "Valdepeñas", 11, club="Cadiz") is None


def test_manual_link_without_our_name_uses_club_with_shirt_or_birth_date() -> None:
    """Chuki (Werder Brema): nome nostro non noto, si cerca per club + maglia o nascita."""
    from sports_data.predicted.sportapi_match import sportapi_clubs_match

    assert sportapi_clubs_match("Werder Bremen", "SV Werder Bremen")
    chuki = _entry("Karim Beta", shirt=20)
    squad = [chuki, _entry("Altro", shirt=7), _entry("Un Altro", shirt=9)]
    for club in ("Werder Bremen", "SV Werder Bremen"):
        assert _find(squad, "Chuki", 20, club=club) == chuki.athlete_id
    # solo la nascita, se da noi la maglia manca
    by_birth = _entry("Omar Gamma", shirt=None, birth=date(2004, 4, 29))
    assert _find([by_birth, _entry("Altro", shirt=7)], "Chuki", 20, club="Werder Bremen") == (
        by_birth.athlete_id
    )
    # altro club, altra maglia per SportAPI7, nome SportAPI7 diverso: nessun legame
    assert _find(squad, "Chuki", 20, club="Hamburger SV") is None
    assert _find(squad, "Chuki", 21, club="Werder Bremen") is None
    assert _find(squad, "Chuka", 20, club="Werder Bremen") is None
    assert _find(squad, "Chuki", 20) is None  # club ignoto
    # due candidati diversi (maglia a uno, nascita all'altro): ambiguo, niente
    other = _entry("Altro", shirt=7, birth=date(2004, 4, 29))
    assert _find([chuki, other], "Chuki", 20, club="Werder Bremen") is None
    # due con la stessa maglia: ambiguo
    assert _find([chuki, _entry("Gemello", shirt=20)], "Chuki", 20, club="Werder Bremen") is None


def _partial(name: str, shirt: int | None, squad: list[SquadEntry]):
    found = match_player(
        name=name, short_name=None, shirt_number=shirt, birth_date=None, squad=squad
    )
    return found.athlete_id if found else None


def test_partial_surname_matches_with_same_shirt_and_single_candidate() -> None:
    nicolussi = _entry("H. Nicolussi", shirt=8)
    mpasi = _entry("L. Mpasi", shirt=1)
    avom = _entry("A. Avom", shirt=5)
    fatawu = _entry("A. Fatawu", shirt=11)
    casseres = _entry("C. Cásseres", shirt=7)
    del_prato = _entry("Del Prato", shirt=23)
    squad = [nicolussi, mpasi, avom, fatawu, casseres, del_prato, _entry("Altro", shirt=99)]
    assert _partial("Hans Nicolussi Caviglia", 8, squad) == nicolussi.athlete_id
    assert _partial("Lionel Mpasi Nzau", 1, squad) == mpasi.athlete_id
    assert _partial("Arthur Avom Ebong", 5, squad) == avom.athlete_id
    assert _partial("Fatawu Issahaku", 11, squad) == fatawu.athlete_id
    assert _partial("Cásseres Jr.", 7, squad) == casseres.athlete_id
    assert _partial("Enrico Delprato", 23, squad) == del_prato.athlete_id


def test_partial_surname_never_guesses() -> None:
    nicolussi = _entry("H. Nicolussi", shirt=8)
    # maglia diversa o ignota
    assert _partial("Hans Nicolussi Caviglia", 9, [nicolussi]) is None
    assert _partial("Hans Nicolussi Caviglia", None, [nicolussi]) is None
    assert _partial("Del Prato Enrico", 9, [_entry("Del Prato", shirt=23)]) is None
    # iniziale diversa (Femi Azeez / O. Azeez)
    assert _partial("Femi Azeez", 17, [_entry("O. Azeez", shirt=18)]) is None
    # due candidati con la stessa maglia
    twins = [_entry("H. Nicolussi", shirt=8), _entry("H. Nicolussi", shirt=8)]
    assert _partial("Hans Nicolussi Caviglia", 8, twins) is None
    assert _partial("Jordan Henderson", 1, [_entry("J. Pickford", shirt=1)]) is None
    # iniziale diversa con cognome nel mezzo e stessa maglia
    assert _partial("Federico Nicolussi Caviglia", 8, [nicolussi]) is None


def test_incident_goals_follow_the_score_and_skip_var_decisions() -> None:
    from sports_data.predicted.sportapi_parse import parse_incident_goals

    alaves = parse_incident_goals(_load("incidents_16462485.json"))
    assert alaves is not None
    assert [(g.minute_label, g.side, g.kind, g.player) for g in alaves] == [
        ("11'", "home", "penalty", "Lucas Boyé"),
        ("43'", "away", "regular", "Clemens Riedel"),
        ("76'", "away", "regular", "Roberto Fernández"),
        ("90+4'", "home", "penalty", "Toni Martínez"),
    ]
    barca = parse_incident_goals(_load("incidents_16462494.json"))
    assert barca is not None
    assert [g.side for g in barca] == ["home"] * 4 + ["away"]
    assert parse_incident_goals({"error": "x"}) is None
    assert parse_incident_goals({"incidents": []}) == ()


def test_incident_goals_own_goal_side_comes_from_the_score() -> None:
    from sports_data.predicted.sportapi_parse import parse_incident_goals

    payload = {
        "incidents": [
            # autogol di un giocatore di casa: il punteggio sale per gli ospiti
            {
                "incidentType": "goal",
                "incidentClass": "ownGoal",
                "time": 30,
                "isHome": True,
                "homeScore": 0,
                "awayScore": 1,
                "player": {"name": "Difensore"},
            },
            {
                "incidentType": "goal",
                "incidentClass": "regular",
                "time": 50,
                "isHome": True,
                "homeScore": 1,
                "awayScore": 1,
            },
        ]
    }
    goals = parse_incident_goals(payload)
    assert goals is not None
    assert [(g.side, g.kind) for g in goals] == [("away", "ownGoal"), ("home", "regular")]
