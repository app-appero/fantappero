"""«Formazioni ufficiali»: la notifica quando escono le formazioni di una partita (29/11).

Si usa la partita del corpus 1035055 (West Ham–Chelsea, giro «Pre-partita»): le formazioni
ufficiali del fornitore (`/fixtures/lineups`) entrano in `sync_fixtures`, e chi ha in rosa
calciatori di una delle due squadre riceve UNA notifica per squadra fantasy con i suoi
calciatori divisi in titolari, panchina e non convocati.

Ogni prova «niente» ha anche un proprietario di controllo che la notifica la riceve: senza la
funzione nuova la prova non passerebbe.
"""

from __future__ import annotations

import copy
import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnKind,
    FantasyTurnStatus,
    NotificationCategory,
)
from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from leagues.models.competition import Competition
from mail.capture import get_captured_emails
from notifications.models import Notification
from notifications.service import NotificationService
from sports_data.catalog.models import Club
from sports_data.catalog.sync import TeamsBatch, sync_catalog
from sports_data.fixtures.models import (
    Fixture,
    MatchEvent,
    OfficialLineup,
    OfficialLineupEntry,
    PlayerMatchStat,
)
from sports_data.fixtures.sync import FixtureDetailBatch, sync_fixtures
from sports_data.provider.envelope import parse_envelope
from sports_data.roster.models import Athlete, SquadMembership

DATASET = Path(__file__).resolve().parents[2] / "fixtures" / "api_football"
FIXTURE_ID = 1035055
WEST_HAM, CHELSEA = 48, 49
AGUERD = 21694  # West Ham, titolare
FORNALS = 1697  # West Ham, panchina
DISASI = 21998  # Chelsea, titolare
MUDRYK = 63577  # Chelsea, panchina
CONTI = 999001  # in rosa del West Ham, ma non nelle formazioni
OUTSIDER = 999002  # di un'altra squadra

LINEUPS = "risultati.formazioni_ufficiali"


@pytest.fixture(autouse=True)
def clean_tables(db_session: Session) -> None:
    db_session.execute(update(FantasyRosterSlot).values(athlete_id=None))
    db_session.execute(delete(FantasyRoundFixture))
    db_session.execute(delete(OfficialLineupEntry))
    db_session.execute(delete(OfficialLineup))
    db_session.execute(delete(PlayerMatchStat))
    db_session.execute(delete(MatchEvent))
    db_session.execute(delete(SquadMembership))
    db_session.execute(delete(Fixture))
    db_session.execute(delete(Athlete))
    db_session.commit()


# -- Dati del fornitore -----------------------------------------------------------------------


def _load(name: str) -> dict:
    path = DATASET / "matches" / "39" / str(FIXTURE_ID) / name
    return json.loads(path.read_text(encoding="utf-8"))


def _fixtures(*, status: str = "NS", hours_to_kickoff: float = 1.0):
    """La partita del corpus, non ancora iniziata (o come si vuole)."""
    data = copy.deepcopy(_load("fixtures.json"))
    fixture = data["response"][0]["fixture"]
    fixture["status"] = {"short": status, "long": status, "elapsed": None, "extra": None}
    kickoff = datetime.now(UTC) + timedelta(hours=hours_to_kickoff)
    fixture["date"] = kickoff.isoformat()
    fixture["timestamp"] = int(kickoff.timestamp())
    return parse_envelope(data, endpoint="/fixtures", http_status=200)


def _lineups(*, clubs: tuple[int, ...] = (WEST_HAM, CHELSEA), bench_without: int | None = None):
    """Le formazioni del corpus, solo delle squadre dette e, se serve, senza un panchinaro."""
    data = copy.deepcopy(_load("fixtures_lineups.json"))
    data["response"] = [row for row in data["response"] if row["team"]["id"] in clubs]
    if bench_without is not None:
        for row in data["response"]:
            row["substitutes"] = [
                item for item in row["substitutes"] if item["player"]["id"] != bench_without
            ]
    return parse_envelope(data, endpoint="/fixtures/lineups", http_status=200)


def _seed_catalog(session: Session) -> None:
    ref = DATASET / "reference"
    leagues = parse_envelope(
        json.loads((ref / "leagues.json").read_text(encoding="utf-8")),
        endpoint="/leagues",
        http_status=200,
    )
    teams = parse_envelope(
        json.loads((ref / "teams.json").read_text(encoding="utf-8")),
        endpoint="/teams",
        http_status=200,
    )
    sync_catalog(
        session,
        leagues_envelope=leagues,
        teams_batches=[TeamsBatch(envelope=teams, competition_provider_id=39, season_year=2026)],
    )
    session.commit()


def _calendar(db_session: Session, *, status: str = "NS") -> Fixture:
    """Solo il calendario: la partita c'è, le formazioni non ancora."""
    sync_fixtures(db_session, fixtures_envelopes=[_fixtures(status=status)], detail_batches=[])
    db_session.commit()
    return db_session.scalars(select(Fixture).where(Fixture.provider_id == FIXTURE_ID)).one()


def _sync(db_session: Session, *, lineups, fixtures=None) -> None:
    """Una sincronizzazione della partita con le formazioni (come il giro «Pre-partita»)."""
    batch = FixtureDetailBatch(fixture_provider_id=FIXTURE_ID, lineups_envelope=lineups)
    sync_fixtures(db_session, fixtures_envelopes=[fixtures or _fixtures()], detail_batches=[batch])
    db_session.commit()


# -- Utenti, leghe e rose ---------------------------------------------------------------------


def _register_and_login(client: TestClient, email: str) -> tuple[str, UUID]:
    client.post(
        "/auth/register",
        json={"email": email, "password": "Password123!", "displayName": email.split("@")[0]},
    )
    match = re.search(r"token=([A-Za-z0-9_-]+)", get_captured_emails()[-1].message.text_body)
    assert match
    client.post("/auth/verify-email", json={"token": match.group(1)})
    login = client.post("/auth/login", json={"email": email, "password": "Password123!"})
    assert login.status_code == 200
    return login.json()["accessToken"], UUID(login.json()["user"]["id"])


@pytest.fixture
def competition_ids(db_session: Session) -> list[str]:
    rows = db_session.scalars(select(Competition).order_by(Competition.name.asc())).all()
    assert len(rows) >= 3
    return [str(row.id) for row in rows[:3]]


@pytest.fixture
def athletes(db_session: Session) -> dict[int, Athlete]:
    """I calciatori delle prove: i nomi sono quelli che compaiono nel testo."""
    rows = {
        AGUERD: Athlete(provider_id=AGUERD, canonical_name="N. Aguerd"),
        FORNALS: Athlete(provider_id=FORNALS, canonical_name="P. Fornals"),
        DISASI: Athlete(provider_id=DISASI, canonical_name="A. Disasi"),
        MUDRYK: Athlete(provider_id=MUDRYK, canonical_name="M. Mudryk"),
        CONTI: Athlete(provider_id=CONTI, canonical_name="G. Conti"),
        OUTSIDER: Athlete(provider_id=OUTSIDER, canonical_name="X. Altrove"),
    }
    db_session.add_all(rows.values())
    db_session.commit()
    return rows


def _squads(db_session: Session, fixture: Fixture, athletes: dict[int, Athlete]) -> None:
    """Conti è nella rosa reale del West Ham; Altrove in quella di un'altra squadra."""
    west_ham = db_session.scalars(select(Club).where(Club.provider_id == WEST_HAM)).one()
    other = db_session.scalars(
        select(Club).where(Club.provider_id.notin_([WEST_HAM, CHELSEA])).limit(1)
    ).one()
    for provider_id, club in ((CONTI, west_ham), (OUTSIDER, other)):
        db_session.add(
            SquadMembership(
                athlete_id=athletes[provider_id].id,
                club_id=club.id,
                sport_season_id=fixture.sport_season_id,
                is_active=True,
            )
        )
    db_session.commit()


class _Owner:
    def __init__(self, user_id: UUID, team_id: UUID, team_name: str, league_id: UUID) -> None:
        self.user_id = user_id
        self.team_id = team_id
        self.team_name = team_name
        self.league_id = league_id
        self.round_id: UUID | None = None


def _link_turn(
    db_session: Session,
    owner: _Owner,
    *,
    status: FantasyTurnStatus = FantasyTurnStatus.OPEN,
    moved_out: bool = False,
    excluded: bool = False,
) -> FantasyRound:
    """La partita del corpus dentro un turno europeo della lega di ``owner`` (come nel gioco vero:
    senza questo legame la partita non è di nessun turno della lega e l'avviso non parte)."""
    fixture = db_session.scalars(select(Fixture).where(Fixture.provider_id == FIXTURE_ID)).one()
    now = datetime.now(UTC)
    fantasy_round = FantasyRound(
        league_id=owner.league_id,
        number=1,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=now - timedelta(days=1),
        window_end_at=now + timedelta(days=1),
        status=status,
        generated_at=now,
    )
    db_session.add(fantasy_round)
    db_session.flush()
    db_session.add(
        FantasyRoundFixture(
            round_id=fantasy_round.id,
            league_id=owner.league_id,
            fixture_id=fixture.id,
            observed_kickoff_at=fixture.kickoff_at,
            moved_out_at=now if moved_out else None,
            excluded_at=now if excluded else None,
        )
    )
    db_session.commit()
    owner.round_id = fantasy_round.id
    return fantasy_round


def _league(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    token: str,
    user_id: UUID,
    name: str,
    players: list[Athlete],
    *,
    in_turn: bool = True,
) -> _Owner:
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {token}"},
        json={"name": name, "seasonYear": 2026, "competitionIds": competition_ids},
    )
    assert created.status_code == 201
    league_id = UUID(created.json()["id"])
    team = db_session.scalars(select(FantasyTeam).where(FantasyTeam.league_id == league_id)).one()
    owner = _Owner(user_id, team.id, team.name, league_id)
    _give(db_session, owner, players)
    if in_turn:
        _link_turn(db_session, owner)
    return owner


def _owner(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    email: str,
    players: list[Athlete],
    *,
    in_turn: bool = True,
) -> _Owner:
    token, user_id = _register_and_login(client, email)
    return _league(
        client,
        db_session,
        competition_ids,
        token,
        user_id,
        f"Lega {email.split('@')[0]}",
        players,
        in_turn=in_turn,
    )


def _give(db_session: Session, owner: _Owner, players: list[Athlete]) -> None:
    slots = db_session.scalars(
        select(FantasyRosterSlot)
        .where(FantasyRosterSlot.fantasy_team_id == owner.team_id)
        .order_by(FantasyRosterSlot.slot_index.asc())
    ).all()
    for slot, athlete in zip(slots, players, strict=False):
        slot.athlete_id = athlete.id
        slot.purchase_credits = 1
    db_session.commit()


def _notes(db_session: Session, owner: _Owner) -> list[Notification]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Notification)
            .where(Notification.user_id == owner.user_id, Notification.template_key == LINEUPS)
            .order_by(Notification.created_at.asc())
        ).all()
    )


# -- Prove ------------------------------------------------------------------------------------


def test_owner_gets_one_notice_with_starters_bench_and_not_called_up(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    mixed = _owner(
        client,
        db_session,
        competition_ids,
        "lin-mixed@example.com",
        [athletes[AGUERD], athletes[FORNALS], athletes[CONTI]],
    )
    both_sides = _owner(
        client,
        db_session,
        competition_ids,
        "lin-both@example.com",
        [athletes[DISASI], athletes[AGUERD], athletes[MUDRYK]],
    )

    _sync(db_session, lineups=_lineups())

    (note,) = _notes(db_session, mixed)
    assert note.category == NotificationCategory.RISULTATI
    assert note.template_version == 1
    assert note.title == "Formazioni ufficiali: West Ham–Chelsea"
    assert note.body == (
        f"Nel tuo {mixed.team_name}: titolare N. Aguerd · panchina P. Fornals · "
        "non convocato G. Conti."
    )
    assert note.deep_link == (
        f"/turni/{mixed.round_id}/partite/{fixture.id}?vai=formazioni&lega={mixed.league_id}"
    )
    assert note.dedup_key == f"lineups_official:{fixture.id}:{mixed.user_id}:{mixed.team_id}"
    (other,) = _notes(db_session, both_sides)
    assert other.body == (
        f"Nel tuo {both_sides.team_name}: titolari A. Disasi, N. Aguerd · panchina M. Mudryk."
    )


def test_tap_opens_the_real_match_in_the_european_turn(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """30/11 (Rosario): «Formazioni ufficiali» porta alla partita vera nel turno europeo,
    non allo scontro diretto. Senza turno l'avviso non parte (prove in fondo)."""
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    owner = _owner(
        client,
        db_session,
        competition_ids,
        "lin-link@example.com",
        [athletes[AGUERD]],
        in_turn=False,
    )
    now = datetime.now(UTC)
    fantasy_round = FantasyRound(
        league_id=owner.league_id,
        number=1,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=now - timedelta(days=1),
        window_end_at=now + timedelta(days=1),
        status=FantasyTurnStatus.OPEN,
        generated_at=now,
    )
    db_session.add(fantasy_round)
    db_session.flush()
    db_session.add(
        FantasyRoundFixture(
            round_id=fantasy_round.id,
            league_id=owner.league_id,
            fixture_id=fixture.id,
            observed_kickoff_at=fixture.kickoff_at,
        )
    )
    db_session.commit()

    _sync(db_session, lineups=_lineups())

    (note,) = _notes(db_session, owner)
    # «?vai=formazioni»: la pagina scorre da sola alle formazioni in campo (Rosario, 30/11).
    assert note.deep_link == (
        f"/turni/{fantasy_round.id}/partite/{fixture.id}?vai=formazioni&lega={owner.league_id}"
    )


def test_user_without_players_in_the_match_gets_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    control = _owner(
        client, db_session, competition_ids, "lin-control@example.com", [athletes[AGUERD]]
    )
    elsewhere = _owner(
        client, db_session, competition_ids, "lin-elsewhere@example.com", [athletes[OUTSIDER]]
    )
    empty = _owner(client, db_session, competition_ids, "lin-empty@example.com", [])

    _sync(db_session, lineups=_lineups())

    assert len(_notes(db_session, control)) == 1
    assert _notes(db_session, elsewhere) == []
    assert _notes(db_session, empty) == []


def test_second_identical_sync_and_a_correction_do_not_send_again(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    owner = _owner(
        client,
        db_session,
        competition_ids,
        "lin-once@example.com",
        [athletes[AGUERD], athletes[FORNALS]],
    )
    _sync(db_session, lineups=_lineups())
    assert len(_notes(db_session, owner)) == 1

    # Stessa risposta del fornitore: nessuna riga nuova, nessun avviso.
    _sync(db_session, lineups=_lineups())
    # Il fornitore corregge la formazione (Fornals non è più in panchina): niente di nuovo.
    _sync(db_session, lineups=_lineups(bench_without=FORNALS))
    # Anche se le righe venissero ricreate, il codice anti-duplicato regge.
    db_session.execute(delete(OfficialLineupEntry))
    db_session.execute(delete(OfficialLineup))
    db_session.commit()
    _sync(db_session, lineups=_lineups(bench_without=FORNALS))

    (note,) = _notes(db_session, owner)
    assert note.body.endswith("titolare N. Aguerd · panchina P. Fornals.")


def test_waits_for_the_lineups_of_both_teams(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Con una squadra sola non si sa chi è «non convocato»: si aspetta anche l'altra."""
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    owner = _owner(
        client,
        db_session,
        competition_ids,
        "lin-wait@example.com",
        [athletes[AGUERD], athletes[DISASI]],
    )

    _sync(db_session, lineups=_lineups(clubs=(WEST_HAM,)))
    assert _notes(db_session, owner) == []

    _sync(db_session, lineups=_lineups(clubs=(CHELSEA,)))
    (note,) = _notes(db_session, owner)
    assert note.body == f"Nel tuo {owner.team_name}: titolari A. Disasi, N. Aguerd."

    _sync(db_session, lineups=_lineups())
    assert len(_notes(db_session, owner)) == 1


def test_already_homologated_round_gets_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    open_round = _owner(
        client, db_session, competition_ids, "lin-open@example.com", [athletes[AGUERD]]
    )
    homologated = _owner(
        client,
        db_session,
        competition_ids,
        "lin-omo@example.com",
        [athletes[AGUERD]],
        in_turn=False,
    )
    now = datetime.now(UTC)
    fantasy_round = FantasyRound(
        league_id=homologated.league_id,
        number=1,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=now - timedelta(days=1),
        window_end_at=now + timedelta(days=1),
        status=FantasyTurnStatus.LOCKED,
        generated_at=now,
        homologation_status=FantasyRoundHomologationStatus.HOMOLOGATED,
        homologated_at=now,
    )
    db_session.add(fantasy_round)
    db_session.flush()
    db_session.add(
        FantasyRoundFixture(
            round_id=fantasy_round.id,
            league_id=homologated.league_id,
            fixture_id=fixture.id,
            observed_kickoff_at=fixture.kickoff_at,
        )
    )
    db_session.commit()

    _sync(db_session, lineups=_lineups())

    assert len(_notes(db_session, open_round)) == 1
    assert _notes(db_session, homologated) == []


def test_switched_off_event_gets_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    on = _owner(client, db_session, competition_ids, "lin-on@example.com", [athletes[AGUERD]])
    off = _owner(client, db_session, competition_ids, "lin-off@example.com", [athletes[AGUERD]])
    NotificationService(db_session).update_event_preference(
        user_id=off.user_id,
        event_key="calciatori.formazioni_ufficiali",
        in_app_enabled=False,
        push_enabled=None,
    )
    db_session.commit()

    _sync(db_session, lineups=_lineups())

    assert len(_notes(db_session, on)) == 1
    assert _notes(db_session, off) == []


def test_two_leagues_of_the_same_user_get_one_notice_per_team(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    token, user_id = _register_and_login(client, "lin-two-leagues@example.com")
    first = _league(
        client, db_session, competition_ids, token, user_id, "Lega Uno", [athletes[AGUERD]]
    )
    second = _league(
        client,
        db_session,
        competition_ids,
        token,
        user_id,
        "Lega Due",
        [athletes[FORNALS], athletes[CONTI]],
    )

    _sync(db_session, lineups=_lineups())

    notes = _notes(db_session, first)
    assert len(notes) == 2
    by_key = {note.dedup_key: note for note in notes}
    assert set(by_key) == {
        f"lineups_official:{fixture.id}:{user_id}:{first.team_id}",
        f"lineups_official:{fixture.id}:{user_id}:{second.team_id}",
    }
    one = by_key[f"lineups_official:{fixture.id}:{user_id}:{first.team_id}"]
    two = by_key[f"lineups_official:{fixture.id}:{user_id}:{second.team_id}"]
    assert one.body == f"Nel tuo {first.team_name}: titolare N. Aguerd."
    assert one.deep_link == (
        f"/turni/{first.round_id}/partite/{fixture.id}?vai=formazioni&lega={first.league_id}"
    )
    assert two.body == f"Nel tuo {second.team_name}: panchina P. Fornals · non convocato G. Conti."
    assert two.deep_link == (
        f"/turni/{second.round_id}/partite/{fixture.id}?vai=formazioni&lega={second.league_id}"
    )


def test_finished_match_gets_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Una partita già finita (per esempio un recupero dei dati vecchi) non manda nulla."""
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    owner = _owner(client, db_session, competition_ids, "lin-done@example.com", [athletes[AGUERD]])

    _sync(db_session, lineups=_lineups(), fixtures=_fixtures(status="FT", hours_to_kickoff=-3))
    assert _notes(db_session, owner) == []

    # Controllo: la stessa partita, non ancora finita, avvisa.
    db_session.execute(delete(OfficialLineupEntry))
    db_session.execute(delete(OfficialLineup))
    db_session.commit()
    _sync(db_session, lineups=_lineups(), fixtures=_fixtures(status="1H", hours_to_kickoff=-0.2))
    assert len(_notes(db_session, owner)) == 1


def test_no_longer_in_the_roster_gets_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    keeper = _owner(client, db_session, competition_ids, "lin-keep@example.com", [athletes[AGUERD]])
    sold = _owner(client, db_session, competition_ids, "lin-sold@example.com", [athletes[AGUERD]])
    # Lo ha svincolato prima delle formazioni: ora non è più in rosa.
    db_session.execute(
        update(FantasyRosterSlot)
        .where(FantasyRosterSlot.fantasy_team_id == sold.team_id)
        .values(athlete_id=None)
    )
    db_session.commit()

    _sync(db_session, lineups=_lineups())

    assert len(_notes(db_session, keeper)) == 1
    assert _notes(db_session, sold) == []


def test_push_and_quiet_hours_work_like_the_other_match_notifications(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from zoneinfo import ZoneInfo

    from auth.models.user_profile import UserProfile

    pushes: list[dict[str, object]] = []

    class _FakeTask:
        def apply(self, kwargs: dict[str, object]) -> None:
            pushes.append(kwargs)

    monkeypatch.setattr("notifications.tasks.send_push_task", _FakeTask())
    monkeypatch.setattr(
        "notifications.push_dispatch.get_api_settings",
        lambda: SimpleNamespace(notifications_push_enabled=True),
    )
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    normal = _owner(client, db_session, competition_ids, "lin-push@example.com", [athletes[AGUERD]])
    quiet = _owner(client, db_session, competition_ids, "lin-quiet@example.com", [athletes[AGUERD]])
    push_off = _owner(
        client, db_session, competition_ids, "lin-nopush@example.com", [athletes[AGUERD]]
    )
    local_hour = datetime.now(ZoneInfo("Europe/Rome")).hour
    profile = db_session.get(UserProfile, quiet.user_id)
    assert profile is not None
    profile.timezone = "Europe/Rome"
    profile.quiet_hours_start_hour = (local_hour - 1) % 24
    profile.quiet_hours_end_hour = (local_hour + 2) % 24
    NotificationService(db_session).update_event_preference(
        user_id=push_off.user_id,
        event_key="calciatori.formazioni_ufficiali",
        in_app_enabled=None,
        push_enabled=False,
    )
    db_session.commit()

    _sync(db_session, lineups=_lineups())

    for owner in (normal, quiet, push_off):
        assert len(_notes(db_session, owner)) == 1
    lineup_pushes = [p for p in pushes if str(p["title"]).startswith("Formazioni ufficiali")]
    assert [p["user_id"] for p in lineup_pushes] == [str(normal.user_id)]
    assert lineup_pushes[0]["category"] == "risultati"
    assert str(lineup_pushes[0]["deep_link"]).startswith("/turni")


# -- Solo chi ha la partita in un turno della sua lega (2/12, Rosario) ------------------------


def test_match_not_in_any_turn_of_the_league_gets_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Il turno infrasettimanale di un solo campionato non è registrato come turno: la partita non
    ha una pagina nella lega e l'avviso non deve partire (prima finiva su «/turni»)."""
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    registered = _owner(
        client, db_session, competition_ids, "lin-reg@example.com", [athletes[AGUERD]]
    )
    unregistered = _owner(
        client,
        db_session,
        competition_ids,
        "lin-unreg@example.com",
        [athletes[AGUERD]],
        in_turn=False,
    )

    _sync(db_session, lineups=_lineups())

    assert len(_notes(db_session, registered)) == 1
    assert _notes(db_session, unregistered) == []


@pytest.mark.parametrize(
    ("label", "kwargs"),
    [
        ("spostata fuori dal turno", {"moved_out": True}),
        ("tolta dal turno", {"excluded": True}),
        ("turno saltato", {"status": FantasyTurnStatus.SKIPPED}),
    ],
)
def test_match_moved_out_excluded_or_in_a_skipped_turn_gets_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    label: str,
    kwargs: dict[str, object],
) -> None:
    """«Escludi quei calciatori» e «Salta turno»: la partita non è più giocabile nel turno, quindi
    nessun avviso (e il tocco non portava in nessun posto utile)."""
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    _squads(db_session, fixture, athletes)
    control = _owner(
        client,
        db_session,
        competition_ids,
        f"lin-ctl-{abs(hash(label))}@example.com",
        [athletes[AGUERD]],
    )
    out = _owner(
        client,
        db_session,
        competition_ids,
        f"lin-out-{abs(hash(label))}@example.com",
        [athletes[AGUERD]],
        in_turn=False,
    )
    _link_turn(db_session, out, **kwargs)  # type: ignore[arg-type]

    _sync(db_session, lineups=_lineups())

    assert len(_notes(db_session, control)) == 1
    assert _notes(db_session, out) == [], label
