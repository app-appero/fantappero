"""«Infortunio» anche in settimana, dalle probabili formazioni (29/11).

Il giro delle probabili formazioni (Soccer-Oracle o FotMob) salva ogni volta uno snapshot con
titolari, panchina e assenti di una partita. Quando un calciatore passa da «nessuna assenza» (o
altra assenza) a «infortunato», chi lo ha in rosa riceve «Infortunio». Nessuna chiamata nuova al
fornitore: le prove passano dalla sincronizzazione vera con un fornitore finto, senza rete.

Partita del corpus 1035055 (West Ham–Chelsea). Il calciatore che si fa male è «P. Fornals»
(West Ham), con «N. Aguerd» e «A. Disasi» titolari per tenere valido lo snapshot. Ogni prova
«niente» ha anche un avviso di controllo che invece parte: senza la funzione nuova non passa.
"""

from __future__ import annotations

import copy
import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from database.enums import FantasyTurnKind, FantasyTurnStatus
from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from leagues.models.competition import Competition
from mail.capture import get_captured_emails
from notifications.match_events import notify_availability
from notifications.models import Notification
from notifications.service import NotificationService
from sports_data.availability.models import PlayerAvailability
from sports_data.catalog.models import Club
from sports_data.catalog.sync import TeamsBatch, sync_catalog
from sports_data.fixtures.models import Fixture, MatchEvent, OfficialLineup, OfficialLineupEntry
from sports_data.fixtures.sync import sync_fixtures
from sports_data.predicted.models import (
    FotmobFixtureLink,
    PredictedLineupPlayer,
    PredictedLineupSnapshot,
)
from sports_data.predicted.sync import sync_predicted_lineups
from sports_data.provider.envelope import parse_envelope
from sports_data.roster.models import Athlete, SquadMembership

DATASET = Path(__file__).resolve().parents[2] / "fixtures" / "api_football"
FIXTURE_ID = 1035055
WEST_HAM, CHELSEA = 48, 49
AGUERD = 21694  # West Ham, titolare
DISASI = 21998  # Chelsea, titolare
FORNALS = 1697  # West Ham: il calciatore che si fa male
OTHER = 999003  # un calciatore qualsiasi, per chi non ha Fornals

INJURY = "risultati.infortunio"
BASE = datetime.now(UTC).replace(microsecond=0)
#: La partita si gioca fra 4 giorni: dentro la finestra di 4 giorni del giro delle formazioni.
KICKOFF = BASE + timedelta(days=4)
RETURN_DATE = (BASE + timedelta(days=30)).isoformat().replace("+00:00", "Z")


@pytest.fixture(autouse=True)
def clean_tables(db_session: Session) -> None:
    db_session.execute(update(FantasyRosterSlot).values(athlete_id=None))
    db_session.execute(delete(FantasyRoundFixture))
    db_session.execute(delete(PredictedLineupPlayer))
    db_session.execute(delete(PredictedLineupSnapshot))
    db_session.execute(delete(FotmobFixtureLink))
    db_session.execute(delete(PlayerAvailability))
    db_session.execute(delete(OfficialLineupEntry))
    db_session.execute(delete(OfficialLineup))
    db_session.execute(delete(MatchEvent))
    db_session.execute(delete(SquadMembership))
    db_session.execute(delete(Fixture))
    db_session.execute(delete(Athlete))
    db_session.commit()


# -- Partita, snapshot e fornitore finto ----------------------------------------------------------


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


def _calendar(db_session: Session, *, kickoff: datetime = KICKOFF) -> Fixture:
    """La partita del corpus, non ancora iniziata, con il calcio d'inizio detto."""
    path = DATASET / "matches" / "39" / str(FIXTURE_ID) / "fixtures.json"
    data = copy.deepcopy(json.loads(path.read_text(encoding="utf-8")))
    info = data["response"][0]["fixture"]
    info["status"] = {"short": "NS", "long": "Not Started", "elapsed": None, "extra": None}
    info["date"] = kickoff.isoformat()
    info["timestamp"] = int(kickoff.timestamp())
    envelope = parse_envelope(data, endpoint="/fixtures", http_status=200)
    sync_fixtures(db_session, fixtures_envelopes=[envelope], detail_batches=[])
    db_session.commit()
    return db_session.scalars(select(Fixture).where(Fixture.provider_id == FIXTURE_ID)).one()


def _link_to_a_round(db_session: Session, league_id: UUID, fixture: Fixture) -> None:
    """Il giro delle formazioni considera solo le partite di un turno di una lega."""
    now = datetime.now(UTC)
    fantasy_round = FantasyRound(
        league_id=league_id,
        number=1,
        kind=FantasyTurnKind.WEEKEND,
        window_start_at=now - timedelta(days=1),
        window_end_at=now + timedelta(days=9),
        status=FantasyTurnStatus.OPEN,
        generated_at=now,
    )
    db_session.add(fantasy_round)
    db_session.flush()
    db_session.add(
        FantasyRoundFixture(
            round_id=fantasy_round.id,
            league_id=league_id,
            fixture_id=fixture.id,
            observed_kickoff_at=fixture.kickoff_at,
        )
    )
    db_session.commit()


def _player(api_id: int, name: str) -> dict:
    return {
        "name": name,
        "api_sports_id": api_id,
        "fotmob_id": api_id + 1_000_000,
        "mapped": True,
        "confidence": 1.0,
        "shirt_number": 7,
    }


def _injury(*, kind: str = "injury", label: str | None = "Mid December 2026", **extra) -> dict:
    return {
        "type": kind,
        "expected_return": label,
        "expected_return_date": RETURN_DATE,
        "certainty": "confirmed",
        **extra,
    }


class _FakeOracle:
    """Soccer-Oracle finto: risponde con il payload messo da ``set`` (nessuna rete)."""

    def __init__(self) -> None:
        self.payload: dict = {"fixtures": []}

    def set(self, fornals: str, *, absence: dict | None = None, starters: bool = True) -> None:
        """``fornals``: ``bench`` (disponibile), ``out`` (assente con ``absence``) o ``none``."""
        west_ham = {
            "team_api_id": WEST_HAM,
            "formation": "4-3-3",
            "starters": [_player(AGUERD, "N. Aguerd")] if starters else [],
            "bench": [_player(FORNALS, "P. Fornals")] if fornals == "bench" else [],
            "unavailable": (
                [{**_player(FORNALS, "P. Fornals"), "absence": absence or _injury()}]
                if fornals == "out"
                else []
            ),
        }
        chelsea = {
            "team_api_id": CHELSEA,
            "formation": "4-3-3",
            "starters": [_player(DISASI, "A. Disasi")] if starters else [],
            "bench": [],
            "unavailable": [],
        }
        self.payload = {
            "fixtures": [
                {
                    "fixture_id": FIXTURE_ID,
                    "lineup_type": "predicted",
                    "source": "fotmob",
                    "unmapped_starters": 0,
                    "teams": [west_ham, chelsea],
                }
            ]
        }

    def lineups(self, fixture_ids, prefer=None):  # noqa: ANN001, ANN201
        return self.payload

    def links_bulk(self, links):  # noqa: ANN001, ANN201
        return None


def _sync(db_session: Session, oracle: _FakeOracle, *, day: int) -> None:
    """Un giro delle formazioni probabili, ``day`` giorni dopo l'inizio della prova."""
    sync_predicted_lineups(
        db_session,
        None,
        now=BASE + timedelta(days=day),
        oracle=oracle,  # type: ignore[arg-type]
        min_age=timedelta(0),
    )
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
    rows = {
        AGUERD: Athlete(provider_id=AGUERD, canonical_name="N. Aguerd"),
        DISASI: Athlete(provider_id=DISASI, canonical_name="A. Disasi"),
        FORNALS: Athlete(provider_id=FORNALS, canonical_name="P. Fornals"),
        OTHER: Athlete(provider_id=OTHER, canonical_name="X. Altrove"),
    }
    db_session.add_all(rows.values())
    db_session.commit()
    return rows


class _Owner:
    def __init__(self, user_id: UUID, team_id: UUID, team_name: str, league_id: UUID) -> None:
        self.user_id = user_id
        self.team_id = team_id
        self.team_name = team_name
        self.league_id = league_id


def _owner(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    email: str,
    players: list[Athlete],
) -> _Owner:
    token, user_id = _register_and_login(client, email)
    created = client.post(
        "/leagues",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "name": f"Lega {email.split('@')[0]}",
            "seasonYear": 2026,
            "competitionIds": competition_ids,
        },
    )
    assert created.status_code == 201
    league_id = UUID(created.json()["id"])
    team = db_session.scalars(select(FantasyTeam).where(FantasyTeam.league_id == league_id)).one()
    owner = _Owner(user_id, team.id, team.name, league_id)
    _give(db_session, owner, players)
    return owner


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


def _notes(db_session: Session, owner: _Owner, version: int | None = 3) -> list[Notification]:
    """Le notifiche «Infortunio» (v3 = dalle probabili formazioni) di un proprietario."""
    db_session.expire_all()
    statement = select(Notification).where(
        Notification.user_id == owner.user_id, Notification.template_key == INJURY
    )
    if version is not None:
        statement = statement.where(Notification.template_version == version)
    return list(db_session.scalars(statement.order_by(Notification.created_at.asc())).all())


@pytest.fixture
def world(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> SimpleNamespace:
    """Catalogo, partita, rose reali, un proprietario di Fornals e il fornitore finto."""
    _seed_catalog(db_session)
    fixture = _calendar(db_session)
    owner = _owner(
        client,
        db_session,
        competition_ids,
        f"inj-owner-{uuid4().hex[:8]}@example.com",
        [athletes[FORNALS]],
    )
    _link_to_a_round(db_session, owner.league_id, fixture)
    return SimpleNamespace(
        fixture=fixture,
        owner=owner,
        oracle=_FakeOracle(),
        athletes=athletes,
        client=client,
        competition_ids=competition_ids,
    )


# -- Prove ------------------------------------------------------------------------------------


def test_new_injury_alerts_the_owner_with_the_return_date(
    db_session: Session, world: SimpleNamespace
) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    assert _notes(db_session, world.owner, version=None) == []

    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)

    (note,) = _notes(db_session, world.owner)
    assert note.title == "Infortunio per P. Fornals"
    assert note.body == (
        "P. Fornals (West Ham) è infortunato. Ritorno previsto: metà dicembre 2026. "
        f"Controlla la formazione del tuo {world.owner.team_name}."
    )
    assert note.deep_link == f"/formazione?lega={world.owner.league_id}"
    athlete = world.athletes[FORNALS]
    day = (BASE + timedelta(days=1)).date().isoformat()
    assert note.dedup_key == (
        f"predicted_injury:{athlete.id}:{day}:{world.owner.user_id}:{world.owner.team_id}"
    )


def test_injury_without_a_return_text_has_a_shorter_message(
    db_session: Session, world: SimpleNamespace
) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    world.oracle.set("out", absence=_injury(label=None))
    _sync(db_session, world.oracle, day=1)

    (note,) = _notes(db_session, world.owner)
    assert note.body == (
        f"P. Fornals (West Ham) è infortunato. Controlla la formazione del tuo "
        f"{world.owner.team_name}."
    )


def test_same_state_in_the_next_snapshot_sends_nothing_new(
    db_session: Session, world: SimpleNamespace
) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)
    assert len(_notes(db_session, world.owner)) == 1

    _sync(db_session, world.oracle, day=2)
    _sync(db_session, world.oracle, day=3)

    assert len(_notes(db_session, world.owner)) == 1


def test_back_available_and_injured_again_sends_a_new_notice(
    db_session: Session, world: SimpleNamespace
) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=2)
    assert len(_notes(db_session, world.owner)) == 1

    world.oracle.set("out")
    _sync(db_session, world.oracle, day=3)

    notes = _notes(db_session, world.owner)
    assert len(notes) == 2
    assert notes[0].dedup_key != notes[1].dedup_key


def test_a_player_not_listed_for_a_while_is_not_a_new_injury(
    db_session: Session, world: SimpleNamespace
) -> None:
    """Non essere nell'elenco non vuol dire essere tornato disponibile."""
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)
    world.oracle.set("none")
    _sync(db_session, world.oracle, day=2)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=3)

    assert len(_notes(db_session, world.owner)) == 1


def test_who_does_not_own_the_player_gets_nothing(
    client: TestClient, db_session: Session, world: SimpleNamespace
) -> None:
    other = _owner(
        client,
        db_session,
        world.competition_ids,
        "inj-other@example.com",
        [world.athletes[OTHER]],
    )
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)

    assert len(_notes(db_session, world.owner)) == 1
    assert _notes(db_session, other, version=None) == []


def test_player_released_before_the_injury_is_not_notified(
    client: TestClient, db_session: Session, world: SimpleNamespace
) -> None:
    sold = _owner(
        client,
        db_session,
        world.competition_ids,
        "inj-sold@example.com",
        [world.athletes[FORNALS]],
    )
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    db_session.execute(
        update(FantasyRosterSlot)
        .where(FantasyRosterSlot.fantasy_team_id == sold.team_id)
        .values(athlete_id=None)
    )
    db_session.commit()
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)

    assert len(_notes(db_session, world.owner)) == 1
    assert _notes(db_session, sold, version=None) == []


def test_without_a_match_in_the_next_ten_days_nothing_is_sent(
    db_session: Session, world: SimpleNamespace
) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)

    # La partita è già iniziata (calcio d'inizio passato, stato non ancora aggiornato): niente.
    world.fixture.kickoff_at = BASE + timedelta(days=1) - timedelta(hours=1)
    db_session.commit()
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)
    assert _notes(db_session, world.owner, version=None) == []

    # Controllo: tornato disponibile e di nuovo infortunato con una partita in arrivo, avvisa.
    world.fixture.kickoff_at = KICKOFF
    db_session.commit()
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=2)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=3)
    assert len(_notes(db_session, world.owner)) == 1


def test_doubtful_is_not_an_injury_alert(db_session: Session, world: SimpleNamespace) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)

    world.oracle.set("out", absence=_injury(label="Doubtful", certainty="doubtful"))
    _sync(db_session, world.oracle, day=1)
    assert _notes(db_session, world.owner, version=None) == []

    world.oracle.set("out", absence=_injury(kind="doubtful", label="Day to day"))
    _sync(db_session, world.oracle, day=2)
    assert _notes(db_session, world.owner, version=None) == []

    # Il dubbio diventa un infortunio certo: ora sì.
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=3)
    assert len(_notes(db_session, world.owner)) == 1


def test_suspension_is_not_an_injury_alert_but_suspension_then_injury_is(
    db_session: Session, world: SimpleNamespace
) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)

    world.oracle.set("out", absence=_injury(kind="suspension", label="Suspended"))
    _sync(db_session, world.oracle, day=1)
    assert _notes(db_session, world.owner, version=None) == []

    # Assenza di un altro tipo che diventa infortunio: è un passaggio, avvisa.
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=2)
    assert len(_notes(db_session, world.owner)) == 1


def test_player_seen_for_the_first_time_already_injured_sends_nothing(
    db_session: Session, world: SimpleNamespace
) -> None:
    """Senza uno snapshot prima non si sa se si è appena fatto male: nessun avviso."""
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=0)
    assert _notes(db_session, world.owner, version=None) == []

    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=1)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=2)
    assert len(_notes(db_session, world.owner)) == 1


def test_unusable_snapshot_is_ignored_for_alerts_and_for_the_previous_state(
    db_session: Session, world: SimpleNamespace
) -> None:
    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)

    # Senza titolari lo snapshot è «rifiutato»: come nell'app, non conta.
    world.oracle.set("out", starters=False)
    _sync(db_session, world.oracle, day=1)
    assert _notes(db_session, world.owner, version=None) == []

    # Il precedente utile resta quello in panchina: ora il passaggio c'è.
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=2)
    assert len(_notes(db_session, world.owner)) == 1


def test_no_second_notice_when_notify_availability_already_told_the_same_injury(
    client: TestClient, db_session: Session, world: SimpleNamespace
) -> None:
    fornals = world.athletes[FORNALS]
    west_ham = db_session.scalars(select(Club).where(Club.provider_id == WEST_HAM)).one()
    row = PlayerAvailability(
        athlete_id=fornals.id,
        athlete_provider_id=FORNALS,
        club_id=west_ham.id,
        club_provider_id=WEST_HAM,
        fixture_id=world.fixture.id,
        fixture_provider_id=FIXTURE_ID,
        competition_provider_id=39,
        season_year=2026,
        status_type_raw="Missing Fixture",
        reason_raw="Knee Injury",
        category="injury",
        provider_key="inj-test-1",
        synced_at=BASE,
    )
    db_session.add(row)
    db_session.flush()
    # Lo conosce già «Infortunio» della disponibilità del fornitore (versione 2, un solo avviso)...
    assert notify_availability(db_session, availability=row) == 1
    # ...e un altro proprietario si accorge solo dopo: lui non ha avuto nulla.
    late = _owner(client, db_session, world.competition_ids, "inj-late@example.com", [fornals])
    db_session.commit()

    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)

    assert len(_notes(db_session, world.owner, version=2)) == 1
    assert _notes(db_session, world.owner, version=3) == []
    assert _notes(db_session, late, version=2) == []
    assert len(_notes(db_session, late, version=3)) == 1


def test_switch_push_and_quiet_hours_work_like_the_other_player_notifications(
    client: TestClient,
    db_session: Session,
    world: SimpleNamespace,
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
    fornals = world.athletes[FORNALS]

    def other(email: str) -> _Owner:
        return _owner(client, db_session, world.competition_ids, email, [fornals])

    quiet, push_off, switched_off = (
        other("inj-quiet@example.com"),
        other("inj-nopush@example.com"),
        other("inj-off@example.com"),
    )
    local_hour = datetime.now(ZoneInfo("Europe/Rome")).hour
    profile = db_session.get(UserProfile, quiet.user_id)
    assert profile is not None
    profile.timezone = "Europe/Rome"
    profile.quiet_hours_start_hour = (local_hour - 1) % 24
    profile.quiet_hours_end_hour = (local_hour + 2) % 24
    service = NotificationService(db_session)
    service.update_event_preference(
        user_id=push_off.user_id,
        event_key="calciatori.infortunio",
        in_app_enabled=None,
        push_enabled=False,
    )
    service.update_event_preference(
        user_id=switched_off.user_id,
        event_key="calciatori.infortunio",
        in_app_enabled=False,
        push_enabled=None,
    )
    db_session.commit()

    world.oracle.set("bench")
    _sync(db_session, world.oracle, day=0)
    pushes.clear()
    world.oracle.set("out")
    _sync(db_session, world.oracle, day=1)

    for owner in (world.owner, quiet, push_off):
        assert len(_notes(db_session, owner)) == 1
    assert _notes(db_session, switched_off, version=None) == []
    injury_pushes = [p for p in pushes if str(p["title"]).startswith("Infortunio per")]
    assert [p["user_id"] for p in injury_pushes] == [str(world.owner.user_id)]
    assert injury_pushes[0]["category"] == "risultati"


class _FakeFotmob:
    """FotMob finto: una sola formazione probabile, nessuna rete."""

    requests_made = 0

    def __init__(self) -> None:
        self.payload: dict = {}

    def set(self, fornals: str) -> None:
        home: dict = {
            "name": "West Ham",
            "formation": "4-3-3",
            "starters": [{"id": 1, "name": "N. Aguerd"}],
            "substitutes": [{"id": 2, "name": "P. Fornals"}] if fornals == "bench" else [],
            "unavailable": (
                [
                    {
                        "id": 2,
                        "name": "P. Fornals",
                        "unavailability": {
                            "type": "injury",
                            "expectedReturn": "Early January 2027",
                            "expectedReturnDate": RETURN_DATE,
                        },
                    }
                ]
                if fornals == "out"
                else []
            ),
        }
        away = {
            "name": "Chelsea",
            "formation": "4-3-3",
            "starters": [{"id": 3, "name": "A. Disasi"}],
        }
        self.payload = {
            "lineup": {
                "lineupType": "predicted",
                "source": "enetpulse",
                "homeTeam": home,
                "awayTeam": away,
            }
        }

    def lineups(self, match_id: int) -> dict:
        return self.payload


def test_fotmob_snapshots_alert_too(db_session: Session, world: SimpleNamespace) -> None:
    """Stesso avviso quando la formazione probabile arriva da FotMob invece che da Soccer-Oracle."""
    for provider_id, club_provider_id in (
        (AGUERD, WEST_HAM),
        (FORNALS, WEST_HAM),
        (DISASI, CHELSEA),
    ):
        club = db_session.scalars(select(Club).where(Club.provider_id == club_provider_id)).one()
        db_session.add(
            SquadMembership(
                athlete_id=world.athletes[provider_id].id,
                club_id=club.id,
                sport_season_id=world.fixture.sport_season_id,
                is_active=True,
            )
        )
    db_session.add(
        FotmobFixtureLink(
            fixture_id=world.fixture.id,
            fotmob_match_id=4242,
            home_name="West Ham",
            away_name="Chelsea",
        )
    )
    db_session.commit()
    fotmob = _FakeFotmob()

    def run(day: int) -> None:
        sync_predicted_lineups(
            db_session,
            fotmob,  # type: ignore[arg-type]
            now=BASE + timedelta(days=day),
            min_age=timedelta(0),
        )
        db_session.commit()

    fotmob.set("bench")
    run(0)
    assert _notes(db_session, world.owner, version=None) == []
    fotmob.set("out")
    run(1)

    (note,) = _notes(db_session, world.owner)
    assert note.body.startswith(
        "P. Fornals (West Ham) è infortunato. Ritorno previsto: inizio gennaio 2027."
    )
