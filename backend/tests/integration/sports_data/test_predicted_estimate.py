"""Stima della formazione probabile dall'ultima partita (6/12): rete di sicurezza senza snapshot.

Stessi aloni di sempre: i titolari stimati hanno ``hint="starter"`` e la nota «Titolare
probabile»; il solo campo in più è ``source="estimated_last_match"``.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from itertools import count
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from leagues.models.competition import Competition
from sports_data.availability.models import PlayerAvailability
from sports_data.catalog.models import Club, SportSeason
from sports_data.fixtures.models import (
    Fixture,
    MatchEvent,
    OfficialLineup,
    OfficialLineupEntry,
    PlayerMatchStat,
)
from sports_data.predicted.estimate import ESTIMATED_SOURCE
from sports_data.predicted.models import PredictedLineupPlayer, PredictedLineupSnapshot
from sports_data.predicted.read import hints_for_fixtures
from sports_data.roster.models import Athlete, SquadMembership

_ids = count(970_000)


@pytest.fixture
def world(session: Session) -> dict[str, Any]:
    serie_a = session.scalar(select(Competition).where(Competition.provider_id == 135))
    assert serie_a is not None
    season = session.scalar(
        select(SportSeason).where(
            SportSeason.competition_id == serie_a.id, SportSeason.year == 2026
        )
    )
    if season is None:
        season = SportSeason(competition_id=serie_a.id, year=2026, is_current=True)
        session.add(season)
        session.flush()
    home = Club(provider_id=next(_ids), name="Casa FC")
    away = Club(provider_id=next(_ids), name="Ospiti FC")
    other = Club(provider_id=next(_ids), name="Altri FC")
    session.add_all([home, away, other])
    session.flush()
    now = datetime.now(UTC)
    last = Fixture(
        provider_id=next(_ids),
        sport_season_id=season.id,
        home_club_id=home.id,
        away_club_id=other.id,
        kickoff_at=now - timedelta(days=7),
        status_short="FT",
    )
    upcoming = Fixture(
        provider_id=next(_ids),
        sport_season_id=season.id,
        home_club_id=home.id,
        away_club_id=away.id,
        kickoff_at=now + timedelta(days=2),
        status_short="NS",
    )
    session.add_all([last, upcoming])
    session.flush()
    players = []
    for number in range(13):
        athlete = Athlete(provider_id=next(_ids), canonical_name=f"Giocatore {number}")
        session.add(athlete)
        players.append(athlete)
    session.flush()
    for athlete in players:
        session.add(
            SquadMembership(
                athlete_id=athlete.id,
                club_id=home.id,
                sport_season_id=season.id,
                is_active=True,
                provider_position_raw="Midfielder",
            )
        )
    session.flush()
    return {
        "season": season,
        "home": home,
        "last": last,
        "upcoming": upcoming,
        "players": players,
    }


def _official_lineup(session: Session, world: dict[str, Any], *, bench: bool = True) -> None:
    lineup = OfficialLineup(fixture_id=world["last"].id, club_id=world["home"].id)
    session.add(lineup)
    session.flush()
    for index, athlete in enumerate(world["players"]):
        if index >= 11 and not bench:
            continue
        session.add(
            OfficialLineupEntry(
                lineup_id=lineup.id,
                athlete_id=athlete.id,
                athlete_provider_id=athlete.provider_id,
                is_starter=index < 11,
                sort_order=index,
            )
        )
    session.flush()


def _hints(session: Session, world: dict[str, Any]) -> dict:
    ids = [athlete.id for athlete in world["players"]]
    return hints_for_fixtures(session, [world["upcoming"].id], ids)


def _starters(hints: dict) -> set:
    return {athlete_id for athlete_id, hint in hints.items() if hint.hint == "starter"}


def test_no_snapshot_uses_the_starters_of_the_last_match(session, world) -> None:
    _official_lineup(session, world)
    hints = _hints(session, world)
    expected = {athlete.id for athlete in world["players"][:11]}
    assert _starters(hints) == expected
    sample = hints[world["players"][0].id]
    assert (sample.hint, sample.note, sample.blocked) == ("starter", "Titolare probabile", False)
    assert sample.source == ESTIMATED_SOURCE
    # La panchina dell'ultima partita è «possibile panchina», con lo stesso testo di sempre.
    for athlete in world["players"][11:]:
        assert (hints[athlete.id].hint, hints[athlete.id].note) == ("bench", "Possibile panchina")


def test_stats_are_used_when_the_official_lineup_is_missing(session, world) -> None:
    for index, athlete in enumerate(world["players"]):
        session.add(
            PlayerMatchStat(
                fixture_id=world["last"].id,
                athlete_id=athlete.id,
                athlete_provider_id=athlete.provider_id,
                club_id=world["home"].id,
                minutes=90,
                is_substitute=index >= 11,
                stats_hash="x",
            )
        )
    session.flush()
    assert _starters(_hints(session, world)) == {a.id for a in world["players"][:11]}


def test_a_real_snapshot_takes_precedence(session, world) -> None:
    _official_lineup(session, world)
    chosen = world["players"][12]
    snapshot = PredictedLineupSnapshot(
        fixture_id=world["upcoming"].id,
        lineup_type="predicted",
        source="oracle",
        reliability="validated",
        warning_codes=[],
        fetched_at=datetime.now(UTC),
        players=[
            PredictedLineupPlayer(
                athlete_id=chosen.id,
                club_id=world["home"].id,
                side="home",
                display_name="Scelto",
                is_starter=True,
                is_unavailable=False,
                sort_order=1,
            )
        ],
    )
    session.add(snapshot)
    session.flush()
    hints = _hints(session, world)
    assert _starters(hints) == {chosen.id}
    assert hints[chosen.id].source is None


def test_absent_players_stay_in_the_estimate_with_their_own_halo(session, world) -> None:
    _official_lineup(session, world)
    p = world["players"]
    # p[0] infortunato, p[1] squalificato, p[5] in dubbio (fornitore); p[2] espulso nell'ultima
    # partita; p[4] assente certo in una formazione letta dopo la partita; p[3] non più in rosa;
    # p[11] (panchina) infortunato.
    for athlete, reason, category, status in (
        (p[0], "Knee injury", "injury", "Missing Fixture"),
        (p[1], "Suspended", "suspension", "Missing Fixture"),
        (p[5], "Knock", "injury", "Questionable"),
        (p[11], "Ankle injury", "injury", "Missing Fixture"),
    ):
        session.add(
            PlayerAvailability(
                athlete_id=athlete.id,
                athlete_provider_id=athlete.provider_id,
                fixture_id=world["upcoming"].id,
                competition_provider_id=135,
                season_year=2026,
                status_type_raw=status,
                reason_raw=reason,
                category=category,
                provider_key=f"k-{athlete.provider_id}",
                synced_at=datetime.now(UTC),
            )
        )
    session.add(
        MatchEvent(
            provider_event_key=f"red-{p[2].provider_id}",
            fixture_id=world["last"].id,
            athlete_id=p[2].id,
            event_type="Card",
            event_detail="Red Card",
        )
    )
    membership = session.scalar(
        select(SquadMembership).where(SquadMembership.athlete_id == p[3].id)
    )
    membership.is_active = False
    session.add(
        PredictedLineupSnapshot(
            fixture_id=world["last"].id,
            lineup_type="predicted",
            source="oracle",
            reliability="validated",
            warning_codes=[],
            fetched_at=datetime.now(UTC) - timedelta(days=1),
            players=[
                PredictedLineupPlayer(
                    athlete_id=p[4].id,
                    club_id=world["home"].id,
                    side="home",
                    display_name="Fermo",
                    is_unavailable=True,
                    blocks_selection=True,
                    unavailability_type="injury",
                    sort_order=1,
                )
            ],
        )
    )
    session.flush()
    hints = _hints(session, world)

    def shape(athlete):
        h = hints[athlete.id]
        return (h.hint, h.blocked, h.absence, h.doubtful)

    assert shape(p[0]) == ("unavailable", True, "injured", False)
    assert shape(p[1]) == ("unavailable", True, "suspended", False)
    assert shape(p[2]) == ("unavailable", True, "suspended", False)
    assert shape(p[4]) == ("unavailable", True, "injured", False)
    assert shape(p[5]) == ("unavailable", False, "injured", True)
    assert shape(p[11]) == ("unavailable", True, "injured", False)
    assert shape(p[6]) == ("starter", False, None, False)
    assert shape(p[12])[0] == "bench"
    # Fuori rosa: nessun alone stimato.
    assert p[3].id not in hints


def test_bench_is_inferred_from_the_squad_when_the_last_match_has_none(session, world) -> None:
    _official_lineup(session, world, bench=False)
    hints = _hints(session, world)
    assert _starters(hints) == {a.id for a in world["players"][:11]}
    assert {a.id for a in world["players"][11:]} == {
        athlete_id for athlete_id, h in hints.items() if h.hint == "bench"
    }


def test_last_match_without_known_starters_gives_no_estimate(session, world) -> None:
    assert _hints(session, world) == {}


def test_no_estimate_for_a_match_already_started(session, world) -> None:
    _official_lineup(session, world)
    world["upcoming"].status_short = "1H"
    session.flush()
    assert _hints(session, world) == {}


def _availability(session, world, athlete, category, status="Missing Fixture") -> None:
    session.add(
        PlayerAvailability(
            athlete_id=athlete.id,
            athlete_provider_id=athlete.provider_id,
            fixture_id=world["upcoming"].id,
            competition_provider_id=135,
            season_year=2026,
            status_type_raw=status,
            reason_raw="x",
            category=category,
            provider_key=f"o-{athlete.provider_id}",
            synced_at=datetime.now(UTC),
        )
    )
    session.flush()


def test_official_absence_colors_the_halo_even_without_snapshot_or_estimate(session, world) -> None:
    """Nessuno snapshot e nessun titolare noto nell'ultima partita: infortunio, squalifica e
    dubbio del fornitore colorano comunque l'alone."""
    p = world["players"]
    _availability(session, world, p[0], "injury")
    _availability(session, world, p[1], "suspension")
    _availability(session, world, p[2], "injury", status="Questionable")
    hints = _hints(session, world)
    assert (hints[p[0].id].hint, hints[p[0].id].absence, hints[p[0].id].blocked) == (
        "unavailable",
        "injured",
        True,
    )
    assert (hints[p[1].id].absence, hints[p[1].id].blocked) == ("suspended", True)
    assert (hints[p[2].id].hint, hints[p[2].id].blocked, hints[p[2].id].doubtful) == (
        "unavailable",
        False,
        True,
    )
    assert p[3].id not in hints


def _snapshot(session, world, athlete, *, starter=True) -> None:
    session.add(
        PredictedLineupSnapshot(
            fixture_id=world["upcoming"].id,
            lineup_type="predicted",
            source="oracle",
            reliability="validated",
            warning_codes=[],
            fetched_at=datetime.now(UTC),
            players=[
                PredictedLineupPlayer(
                    athlete_id=athlete.id,
                    club_id=world["home"].id,
                    side="home",
                    display_name="Listato",
                    is_starter=starter,
                    is_unavailable=False,
                    sort_order=1,
                )
            ],
        )
    )
    session.flush()


def _red_card(session, world, athlete) -> None:
    session.add(
        MatchEvent(
            provider_event_key=f"red-{athlete.provider_id}",
            fixture_id=world["last"].id,
            athlete_id=athlete.id,
            club_id=world["home"].id,
            event_type="Card",
            event_detail="Red Card",
        )
    )
    session.flush()


def test_a_real_formation_beats_the_official_status(session, world) -> None:
    """Formazione reale > stato ufficiale: il dubbio (e anche l'infortunio) non cambia l'alone di
    chi la formazione reale elenca; chi non è elencato prende il colore dello stato ufficiale."""
    p = world["players"]
    _snapshot(session, world, p[0], starter=True)
    _availability(session, world, p[0], "injury", status="Questionable")
    hints = _hints(session, world)
    assert hints[p[0].id].hint == "starter" and hints[p[0].id].source is None
    _snapshot(session, world, p[1], starter=False)
    _availability(session, world, p[1], "injury")
    _availability(session, world, p[2], "injury", status="Questionable")
    hints = _hints(session, world)
    assert hints[p[1].id].hint == "unavailable" or hints[p[1].id].hint == "bench"
    # p[2] non è elencato dalla formazione reale: il dubbio vale (arancione).
    assert (hints[p[2].id].hint, hints[p[2].id].doubtful) == ("unavailable", True)


def test_sent_off_in_the_last_match_is_red_always(session, world) -> None:
    p = world["players"]
    _red_card(session, world, p[0])
    # Nessuno snapshot e nessuna stima (l'ultima partita non ha titolari noti): rosso lo stesso.
    hint = _hints(session, world)[p[0].id]
    assert (hint.hint, hint.absence, hint.blocked, hint.note) == (
        "unavailable",
        "suspended",
        True,
        "Espulso",
    )
    # Con uno snapshot reale che NON lo elenca resta rosso.
    _snapshot(session, world, p[5], starter=True)
    assert _hints(session, world)[p[0].id].absence == "suspended"


def test_a_real_formation_listing_the_sent_off_player_wins(session, world) -> None:
    p = world["players"]
    _red_card(session, world, p[0])
    _snapshot(session, world, p[0], starter=True)
    assert _hints(session, world)[p[0].id].hint == "starter"


def test_sent_off_beats_official_status_and_estimate(session, world) -> None:
    _official_lineup(session, world)
    p = world["players"]
    _red_card(session, world, p[0])
    _availability(session, world, p[0], "injury", status="Questionable")
    hint = _hints(session, world)[p[0].id]
    assert (hint.absence, hint.blocked, hint.doubtful) == ("suspended", True, False)


def _absences_only(session, world, rows, *, fetched_at=None, source="sportapi7") -> None:
    """Snapshot «solo assenti» come lo salva SportAPI7: scartato, senza nessun titolare."""
    session.add(
        PredictedLineupSnapshot(
            fixture_id=world["upcoming"].id,
            lineup_type="predicted",
            source=source,
            reliability="rejected",
            warning_codes=["sportapi_absences_only"],
            fetched_at=fetched_at or datetime.now(UTC),
            players=[
                PredictedLineupPlayer(
                    athlete_id=athlete.id,
                    club_id=world["home"].id,
                    side="home",
                    display_name=athlete.canonical_name,
                    is_unavailable=True,
                    blocks_selection=blocks,
                    unavailability_type=kind,
                    unavailability_label=label,
                    sort_order=index,
                )
                for index, (athlete, kind, label, blocks) in enumerate(rows)
            ],
        )
    )
    session.flush()


def _shape(hints, athlete):
    h = hints[athlete.id]
    return (h.hint, h.blocked, h.absence, h.doubtful, h.note)


def test_sportapi_absences_only_colour_the_halos_and_keep_the_estimate(session, world) -> None:
    _official_lineup(session, world)
    p = world["players"]
    _absences_only(
        session,
        world,
        [
            (p[0], "injury", "Knee Injury", True),
            (p[1], "suspension", "Squalificato", True),
            (p[2], "absent", "Con la nazionale", True),
            (p[5], "doubtful", "In dubbio", False),
            (p[12], "injury", "Muscle Injury", True),
        ],
    )
    hints = _hints(session, world)
    assert _shape(hints, p[0]) == ("unavailable", True, "injured", False, "Knee Injury")
    assert _shape(hints, p[1])[:4] == ("unavailable", True, "suspended", False)
    assert _shape(hints, p[2]) == ("unavailable", True, "other", False, "Con la nazionale")
    assert _shape(hints, p[5])[:4] == ("unavailable", False, "other", True)
    assert _shape(hints, p[12])[:3] == ("unavailable", True, "injured")
    # La stima dall'ultima partita resta: titolari e panchina come prima, nessun nuovo giocatore.
    assert _starters(hints) == {a.id for a in p[3:11] if a.id != p[5].id}
    assert hints[p[3].id].source == ESTIMATED_SOURCE
    assert (hints[p[11].id].hint, hints[p[11].id].note) == ("bench", "Possibile panchina")
    assert len(hints) == 13
    # Non si scrive in player_availabilities.
    assert session.scalar(select(PlayerAvailability.id).limit(1)) is None


def test_sportapi_absences_without_estimate_do_not_infer_the_whole_squad(session, world) -> None:
    p = world["players"]
    _absences_only(session, world, [(p[0], "injury", "Knee Injury", True)])
    hints = _hints(session, world)
    assert set(hints) == {p[0].id}


def test_sportapi_absences_never_beat_a_real_formation_or_a_red_card(session, world) -> None:
    _official_lineup(session, world)
    p = world["players"]
    session.add(
        MatchEvent(
            provider_event_key=f"red-{p[2].provider_id}",
            fixture_id=world["last"].id,
            athlete_id=p[2].id,
            club_id=world["home"].id,
            event_type="Card",
            event_detail="Red Card",
        )
    )
    _absences_only(
        session,
        world,
        [(p[2], "doubtful", "In dubbio", False), (p[4], "injury", "Injury", True)],
        fetched_at=datetime.now(UTC) - timedelta(hours=2),
    )
    # Formazione reale più nuova: elenca p[4] come titolare; p[2] non è elencato.
    session.add(
        PredictedLineupSnapshot(
            fixture_id=world["upcoming"].id,
            lineup_type="predicted",
            source="oracle",
            reliability="validated",
            warning_codes=[],
            fetched_at=datetime.now(UTC),
            players=[
                PredictedLineupPlayer(
                    athlete_id=p[4].id,
                    club_id=world["home"].id,
                    side="home",
                    display_name="Quattro",
                    is_starter=True,
                    is_unavailable=False,
                    sort_order=1,
                )
            ],
        )
    )
    session.flush()
    hints = _hints(session, world)
    assert hints[p[4].id].hint == "starter"
    # Snapshot assenti più vecchio della formazione reale: non si usa, ma il rosso sì.
    assert _shape(hints, p[2])[:4] == ("unavailable", True, "suspended", False)


def test_red_card_beats_sportapi_doubtful_without_a_real_formation(session, world) -> None:
    _official_lineup(session, world)
    p = world["players"]
    session.add(
        MatchEvent(
            provider_event_key=f"red-{p[2].provider_id}",
            fixture_id=world["last"].id,
            athlete_id=p[2].id,
            club_id=world["home"].id,
            event_type="Card",
            event_detail="Red Card",
        )
    )
    _absences_only(session, world, [(p[2], "doubtful", "In dubbio", False)])
    assert _shape(_hints(session, world), p[2])[:4] == ("unavailable", True, "suspended", False)


def test_sportapi_absence_vs_official_status_blocking_wins(session, world) -> None:
    _official_lineup(session, world)
    p = world["players"]
    _availability(session, world, p[0], "injury", "Questionable")  # ufficiale: in dubbio
    _availability(session, world, p[1], "injury")  # ufficiale: certo
    _absences_only(
        session,
        world,
        [(p[0], "injury", "Knee Injury", True), (p[1], "doubtful", "In dubbio", False)],
    )
    hints = _hints(session, world)
    assert _shape(hints, p[0])[1:4] == (True, "injured", False)  # SportAPI7 certo > dubbio
    assert _shape(hints, p[1])[1:4] == (True, "injured", False)  # ufficiale certo > dubbio


def test_only_sportapi_absence_snapshots_are_read_when_rejected(session, world) -> None:
    _official_lineup(session, world)
    p = world["players"]
    _absences_only(session, world, [(p[0], "injury", "Injury", True)], source="oracle")
    assert _hints(session, world)[p[0].id].hint == "starter"
