"""«Gol annullato» e «Assist annullato»: la notifica dopo un gol o assist ritirato (28/11).

Si usa la partita del corpus 1035055 (West Ham 3–1 Chelsea): il gol di Antonio al 53' con
assist di Ward-Prowse (e il gol di Aguerd al 7' con assist dello stesso Ward-Prowse) viene
notificato mentre la partita è in corso («Gol di…», «Assist di…») e poi annullato, in due
modi: il fornitore toglie il gol dagli eventi, oppure lascia il gol e aggiunge un evento
«Var» «Goal Disallowed - offside».

Ogni proprietario sta in una sua lega (un utente, una lega, una squadra): così lo stesso
calciatore può stare in rosa di più persone, come in produzione.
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
from sports_data.roster.models import Athlete

DATASET = Path(__file__).resolve().parents[2] / "fixtures" / "api_football"
FIXTURE_ID = 1035055
ANTONIO = 18819  # gol al 53', assist di Ward-Prowse
WARD_PROWSE = 2938  # assist al 7' (gol di Aguerd) e al 53' (gol di Antonio)
FORNALS = 1697
AGUERD = 21694  # nelle prove sul modello di Inter–Genoa: il «Dimarco» del gol annullato
GOAL_INDEX = 8  # Antonio 53'

GOAL = "risultati.gol"
ASSIST = "risultati.assist"
GOAL_RETRACTED = "risultati.gol_annullato"
ASSIST_RETRACTED = "risultati.assist_annullato"


#: Gli utenti creati dalla prova: alla prima sincronizzazione la partita entra nel turno della
#: loro lega (senza, l'avviso dal vivo non parte: 2/12, Rosario).
_OWNERS: list[_Owner] = []


@pytest.fixture(autouse=True)
def clean_tables(db_session: Session) -> None:
    _OWNERS.clear()
    db_session.execute(update(FantasyRosterSlot).values(athlete_id=None))
    db_session.execute(delete(FantasyRoundFixture))
    db_session.execute(delete(OfficialLineupEntry))
    db_session.execute(delete(OfficialLineup))
    db_session.execute(delete(PlayerMatchStat))
    db_session.execute(delete(MatchEvent))
    db_session.execute(delete(Fixture))
    db_session.execute(delete(Athlete))
    db_session.commit()


# -- Dati del fornitore -----------------------------------------------------------------------


def _load(name: str) -> dict:
    path = DATASET / "matches" / "39" / str(FIXTURE_ID) / name
    return json.loads(path.read_text(encoding="utf-8"))


def _fixtures(*, status: str = "2H", hours_since_kickoff: float = 1.0):
    """La partita del corpus, in corso (o come si vuole) e con l'inizio quando serve."""
    data = copy.deepcopy(_load("fixtures.json"))
    fixture = data["response"][0]["fixture"]
    fixture["status"] = {"short": status, "long": status, "elapsed": 60, "extra": None}
    kickoff = datetime.now(UTC) - timedelta(hours=hours_since_kickoff)
    fixture["date"] = kickoff.isoformat()
    fixture["timestamp"] = int(kickoff.timestamp())
    return parse_envelope(data, endpoint="/fixtures", http_status=200)


def _events(
    *,
    without_goal: bool = False,
    var: str | None = None,
    goal_minute: int | None = None,
    goal_assist: dict | None = None,
) -> dict:
    events = copy.deepcopy(_load("fixtures_events.json"))
    goal = events["response"][GOAL_INDEX]
    assert goal["player"]["id"] == ANTONIO and goal["assist"]["id"] == WARD_PROWSE
    if goal_minute is not None:
        goal["time"]["elapsed"] = goal_minute
    if goal_assist is not None:
        goal["assist"] = goal_assist
    if without_goal:
        events["response"].pop(GOAL_INDEX)
    if var is not None:
        events["response"].insert(
            GOAL_INDEX + 1,
            {
                "assist": {"id": None, "name": None},
                "comments": None,
                "detail": var,
                "player": {"id": ANTONIO, "name": "Michail Antonio"},
                "team": {"id": 48, "name": "West Ham"},
                "time": {"elapsed": 54, "extra": None},
                "type": "Var",
            },
        )
    return events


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


def _sync(db_session: Session, *, events: dict, fixtures=None) -> None:
    """Una sincronizzazione della partita (solo calendario ed eventi, come il giro dal vivo)."""
    _link_pending_owners(db_session, fixtures=fixtures)
    batch = FixtureDetailBatch(
        fixture_provider_id=FIXTURE_ID,
        events_envelope=parse_envelope(events, endpoint="/fixtures/events", http_status=200),
    )
    sync_fixtures(
        db_session,
        fixtures_envelopes=[fixtures or _fixtures()],
        detail_batches=[batch],
    )
    db_session.commit()


def _link_pending_owners(db_session: Session, *, fixtures=None) -> None:
    """Mette la partita nel turno della lega di chi non ce l'ha ancora (una volta sola)."""
    pending = [owner for owner in _OWNERS if owner.round_id is None]
    if not pending:
        return
    # Il calendario prima degli eventi: la partita deve esistere per entrare in un turno.
    sync_fixtures(db_session, fixtures_envelopes=[fixtures or _fixtures()], detail_batches=[])
    db_session.commit()
    fixture = db_session.scalars(select(Fixture).where(Fixture.provider_id == FIXTURE_ID)).one()
    now = datetime.now(UTC)
    for owner in pending:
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
        owner.round_id = fantasy_round.id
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
        ANTONIO: Athlete(provider_id=ANTONIO, canonical_name="Michail Antonio"),
        WARD_PROWSE: Athlete(provider_id=WARD_PROWSE, canonical_name="James Ward-Prowse"),
        FORNALS: Athlete(provider_id=FORNALS, canonical_name="Pablo Fornals"),
        AGUERD: Athlete(provider_id=AGUERD, canonical_name="Nayef Aguerd"),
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
        self.round_id: UUID | None = None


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
    _OWNERS.append(owner)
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


def _notes(db_session: Session, owner: _Owner, template_key: str) -> list[Notification]:
    db_session.expire_all()
    return list(
        db_session.scalars(
            select(Notification)
            .where(Notification.user_id == owner.user_id, Notification.template_key == template_key)
            .order_by(Notification.created_at.asc())
        ).all()
    )


def _retraction_count(db_session: Session, owners: list[_Owner]) -> int:
    db_session.expire_all()
    return len(
        db_session.scalars(
            select(Notification.id).where(
                Notification.user_id.in_([owner.user_id for owner in owners]),
                Notification.template_key.in_([GOAL_RETRACTED, ASSIST_RETRACTED]),
            )
        ).all()
    )


def _goal_event_id(db_session: Session) -> UUID:
    return db_session.scalars(
        select(MatchEvent.id).where(
            MatchEvent.scoring_kind == "goal", MatchEvent.athlete_provider_id == ANTONIO
        )
    ).one()


# -- Prove ------------------------------------------------------------------------------------


def test_cancelled_goal_and_assist_reach_only_who_got_the_original(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    antonio, ward = athletes[ANTONIO], athletes[WARD_PROWSE]
    both = _owner(client, db_session, competition_ids, "ret-both@example.com", [antonio, ward])
    scorer_only = _owner(client, db_session, competition_ids, "ret-scorer@example.com", [antonio])
    # Ha l'interruttore «Gol» spento fin dall'inizio: l'originale non gli è mai arrivata.
    switched_off = _owner(client, db_session, competition_ids, "ret-off@example.com", [antonio])
    NotificationService(db_session).update_event_preference(
        user_id=switched_off.user_id,
        event_key="calciatori.gol",
        in_app_enabled=False,
        push_enabled=None,
    )
    # Compra Antonio dopo il gol: non aveva l'originale.
    latecomer = _owner(client, db_session, competition_ids, "ret-late@example.com", [])
    db_session.commit()

    _sync(db_session, events=_events())

    assert len(_notes(db_session, both, "risultati.gol")) == 1
    assert len(_notes(db_session, both, "risultati.assist")) == 2  # gol di Aguerd e di Antonio
    assert len(_notes(db_session, scorer_only, "risultati.gol")) == 1
    assert _notes(db_session, switched_off, "risultati.gol") == []
    goal_id = _goal_event_id(db_session)
    _give(db_session, latecomer, [antonio])

    # Il fornitore toglie il gol di Antonio (e con lui l'assist di Ward-Prowse).
    _sync(db_session, events=_events(without_goal=True))

    goal_notes = _notes(db_session, both, GOAL_RETRACTED)
    assert len(goal_notes) == 1
    note = goal_notes[0]
    assert note.category == NotificationCategory.RISULTATI
    assert note.template_version == 1
    assert note.title == "Gol annullato"
    assert note.body == (
        "Il gol di Michail Antonio (West Ham) è stato annullato. "
        f"Il bonus è stato tolto a {both.team_name}."
    )
    assert note.deep_link == f"/turni?lega={both.league_id}"
    assert note.dedup_key == f"match_event_retracted:{goal_id}:{both.user_id}:{both.team_id}"

    assist_notes = _notes(db_session, both, ASSIST_RETRACTED)
    assert len(assist_notes) == 1  # solo quello del gol annullato, non l'assist del 7'
    assert assist_notes[0].title == "Assist annullato"
    assert assist_notes[0].body == (
        "L'assist di James Ward-Prowse (West Ham) sul gol di Michail Antonio è stato annullato. "
        f"Il bonus è stato tolto a {both.team_name}."
    )
    assert assist_notes[0].dedup_key == (
        f"match_event_retracted_assist:{goal_id}:{both.user_id}:{both.team_id}"
    )

    assert len(_notes(db_session, scorer_only, GOAL_RETRACTED)) == 1
    assert _notes(db_session, scorer_only, ASSIST_RETRACTED) == []
    # Nessuna originale, nessun avviso di annullamento.
    for outsider in (switched_off, latecomer):
        assert _notes(db_session, outsider, GOAL_RETRACTED) == []
        assert _notes(db_session, outsider, ASSIST_RETRACTED) == []

    everyone = [both, scorer_only, switched_off, latecomer]
    # «Gol annullato» a chi ha Antonio (2), «Assist annullato» a chi ha Ward-Prowse (1).
    assert _retraction_count(db_session, everyone) == 3

    # La stessa sincronizzazione ripetuta non rimanda nulla.
    _sync(db_session, events=_events(without_goal=True))
    assert _retraction_count(db_session, everyone) == 3

    # Il gol torna valido e viene annullato di nuovo: un solo avviso per evento (limite noto).
    _sync(db_session, events=_events())
    assert _retraction_count(db_session, everyone) == 3
    _sync(db_session, events=_events(without_goal=True))
    assert _retraction_count(db_session, everyone) == 3


def test_goal_cancelled_by_a_var_event_tells_the_reason(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    owner = _owner(
        client,
        db_session,
        competition_ids,
        "ret-var@example.com",
        [athletes[ANTONIO], athletes[WARD_PROWSE]],
    )
    _sync(db_session, events=_events())
    assert _notes(db_session, owner, GOAL_RETRACTED) == []

    # Il gol resta fra gli eventi, ma segue «Goal Disallowed - offside».
    _sync(db_session, events=_events(var="Goal Disallowed - offside"))

    (goal_note,) = _notes(db_session, owner, GOAL_RETRACTED)
    assert goal_note.body == (
        "Il gol di Michail Antonio (West Ham) è stato annullato (fuorigioco). "
        f"Il bonus è stato tolto a {owner.team_name}."
    )
    (assist_note,) = _notes(db_session, owner, ASSIST_RETRACTED)
    assert "(fuorigioco)" in assist_note.body
    assert "sul gol di Michail Antonio" in assist_note.body

    # Lo stesso Var visto di nuovo non manda altro.
    _sync(db_session, events=_events(var="Goal Disallowed - offside"))
    assert len(_notes(db_session, owner, GOAL_RETRACTED)) == 1


def test_goal_cancelled_by_a_var_without_a_known_reason_has_no_reason(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    owner = _owner(
        client, db_session, competition_ids, "ret-cancel@example.com", [athletes[ANTONIO]]
    )
    _sync(db_session, events=_events())
    _sync(db_session, events=_events(var="Goal cancelled"))
    (goal_note,) = _notes(db_session, owner, GOAL_RETRACTED)
    assert goal_note.body == (
        "Il gol di Michail Antonio (West Ham) è stato annullato. "
        f"Il bonus è stato tolto a {owner.team_name}."
    )


def test_preferences_gol_and_assist_switches_decide_each_cancellation(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Stessi interruttori delle notifiche originali, nessuna voce nuova: spegnere «Gol» dopo
    aver ricevuto «Gol di…» zittisce solo «Gol annullato», e così per «Assist»."""
    _seed_catalog(db_session)
    players = [athletes[ANTONIO], athletes[WARD_PROWSE]]
    gol_off = _owner(client, db_session, competition_ids, "ret-goloff@example.com", players)
    assist_off = _owner(client, db_session, competition_ids, "ret-assistoff@example.com", players)
    _sync(db_session, events=_events())

    service = NotificationService(db_session)
    service.update_event_preference(
        user_id=gol_off.user_id, event_key="calciatori.gol", in_app_enabled=False, push_enabled=None
    )
    service.update_event_preference(
        user_id=assist_off.user_id,
        event_key="calciatori.assist",
        in_app_enabled=False,
        push_enabled=None,
    )
    db_session.commit()

    _sync(db_session, events=_events(without_goal=True))

    assert _notes(db_session, gol_off, GOAL_RETRACTED) == []
    assert len(_notes(db_session, gol_off, ASSIST_RETRACTED)) == 1
    assert len(_notes(db_session, assist_off, GOAL_RETRACTED)) == 1
    assert _notes(db_session, assist_off, ASSIST_RETRACTED) == []


def test_push_and_quiet_hours_work_like_the_other_match_notifications(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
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
    antonio = athletes[ANTONIO]
    normal = _owner(client, db_session, competition_ids, "ret-push@example.com", [antonio])
    quiet = _owner(client, db_session, competition_ids, "ret-quiet@example.com", [antonio])
    push_off = _owner(client, db_session, competition_ids, "ret-nopush@example.com", [antonio])

    # Orari di silenzio intorno all'ora attuale (a Roma): niente push, la campanella sì.
    from zoneinfo import ZoneInfo

    local_hour = datetime.now(ZoneInfo("Europe/Rome")).hour
    profile = db_session.get(UserProfile, quiet.user_id)
    assert profile is not None
    profile.timezone = "Europe/Rome"
    profile.quiet_hours_start_hour = (local_hour - 1) % 24
    profile.quiet_hours_end_hour = (local_hour + 2) % 24
    NotificationService(db_session).update_event_preference(
        user_id=push_off.user_id,
        event_key="calciatori.gol",
        in_app_enabled=None,
        push_enabled=False,
    )
    db_session.commit()

    _sync(db_session, events=_events())
    pushes.clear()
    _sync(db_session, events=_events(without_goal=True))

    for owner in (normal, quiet, push_off):
        assert len(_notes(db_session, owner, GOAL_RETRACTED)) == 1
    cancelled_pushes = [p for p in pushes if p["title"] == "Gol annullato"]
    assert [p["user_id"] for p in cancelled_pushes] == [str(normal.user_id)]
    assert cancelled_pushes[0]["category"] == "risultati"
    assert str(cancelled_pushes[0]["deep_link"]).startswith("/turni")


def test_cancellation_is_not_sent_when_the_round_is_already_homologated(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    antonio = athletes[ANTONIO]
    open_round = _owner(client, db_session, competition_ids, "ret-open@example.com", [antonio])
    homologated = _owner(client, db_session, competition_ids, "ret-omo@example.com", [antonio])
    _sync(db_session, events=_events())
    assert len(_notes(db_session, homologated, "risultati.gol")) == 1

    # Il turno della sua lega viene omologato dopo il gol.
    db_session.execute(
        update(FantasyRound)
        .where(FantasyRound.id == homologated.round_id)
        .values(
            status=FantasyTurnStatus.LOCKED,
            homologation_status=FantasyRoundHomologationStatus.HOMOLOGATED,
            homologated_at=datetime.now(UTC),
        )
    )
    db_session.commit()

    _sync(db_session, events=_events(without_goal=True))

    assert len(_notes(db_session, open_round, GOAL_RETRACTED)) == 1
    assert _notes(db_session, homologated, GOAL_RETRACTED) == []


def test_cancellation_is_not_sent_for_a_match_finished_long_ago(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    _seed_catalog(db_session)
    owner = _owner(client, db_session, competition_ids, "ret-old@example.com", [athletes[ANTONIO]])
    _sync(db_session, events=_events())
    assert len(_notes(db_session, owner, "risultati.gol")) == 1

    # Una correzione tardiva, a più di un giorno dall'inizio della partita.
    _sync(
        db_session,
        events=_events(without_goal=True),
        fixtures=_fixtures(status="FT", hours_since_kickoff=30),
    )

    assert _notes(db_session, owner, GOAL_RETRACTED) == []
    # Il gol è comunque ritirato: il bonus c'è finché il fornitore non lo ricorregge.
    goal = db_session.scalars(
        select(MatchEvent).where(
            MatchEvent.scoring_kind == "goal", MatchEvent.athlete_provider_id == ANTONIO
        )
    ).one()
    assert goal.is_active is False


def test_cancellation_is_not_sent_when_the_goal_never_had_a_live_notification(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Partita già finita quando il gol è stato registrato (riempimento di una partita
    passata): nessun «Gol di…», quindi nessun «Gol annullato»."""
    _seed_catalog(db_session)
    owner = _owner(
        client,
        db_session,
        competition_ids,
        "ret-backfill@example.com",
        [athletes[ANTONIO], athletes[WARD_PROWSE]],
    )
    finished = _fixtures(status="FT", hours_since_kickoff=3)
    _sync(db_session, events=_events(), fixtures=finished)
    assert _notes(db_session, owner, "risultati.gol") == []

    _sync(db_session, events=_events(without_goal=True), fixtures=finished)

    assert _notes(db_session, owner, GOAL_RETRACTED) == []
    assert _notes(db_session, owner, ASSIST_RETRACTED) == []


def test_goal_only_recoded_by_the_provider_is_not_announced_as_cancelled(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Il fornitore corregge il minuto (o l'assist) del gol: la riga cambia chiave, la vecchia
    si ritira e ne compare una nuova, ma il gol c'è ancora. Non è un gol annullato."""
    _seed_catalog(db_session)
    owner = _owner(
        client,
        db_session,
        competition_ids,
        "ret-recode@example.com",
        [athletes[ANTONIO], athletes[WARD_PROWSE]],
    )
    new_assistant = _owner(
        client, db_session, competition_ids, "ret-recode-new@example.com", [athletes[FORNALS]]
    )
    _sync(db_session, events=_events())

    # Minuto 53 -> 54: stesso gol e stesso assist.
    _sync(db_session, events=_events(goal_minute=54))
    assert _notes(db_session, owner, GOAL_RETRACTED) == []
    assert _notes(db_session, owner, ASSIST_RETRACTED) == []

    # Assist cambiato da Ward-Prowse a Fornals: il gol resta. Chi ha il vecchio assistente non
    # riceve «Assist annullato» per colpa della ricodifica (l'assist «cambia assistente»); chi
    # ha il nuovo riceve il suo «Assist di…», che per lui è un'informazione nuova.
    _sync(
        db_session,
        events=_events(goal_minute=54, goal_assist={"id": FORNALS, "name": "Pablo Fornals"}),
    )
    assert _notes(db_session, owner, GOAL_RETRACTED) == []
    assert _notes(db_session, owner, ASSIST_RETRACTED) == []
    (new_assist,) = _notes(db_session, new_assistant, "risultati.assist")
    assert "assist per il gol di Michail Antonio" in new_assist.body
    # E «Gol di Antonio» è arrivato una volta sola nei tre giri.
    assert len(_notes(db_session, owner, "risultati.gol")) == 1


# -- «Gol di…» e «Assist di…» una volta sola per gol vero (29/11, pilota) ---------------------
#
# Il fornitore non ha un id dell'evento: se aggiunge l'assistente, cambia il tempo di recupero
# o corregge il minuto di un gol già dato, la riga cambia chiave e ne nasce una nuova. Prima
# partiva un secondo «Gol di…» (Calvert-Lewin, Leeds–Coventry: 16:41 e 16:43, stesso testo).
# Qui gli eventi sono scritti a mano (solo gol e Var, tutti della squadra 48), sulla stessa
# partita 1035055.


def _goal_row(
    minute: int,
    player: int,
    name: str,
    *,
    assist: int | None = None,
    assist_name: str | None = None,
    extra: int | None = None,
    detail: str = "Normal Goal",
) -> dict:
    return {
        "assist": {"id": assist, "name": assist_name},
        "comments": None,
        "detail": detail,
        "player": {"id": player, "name": name},
        "team": {"id": 48, "name": "West Ham"},
        "time": {"elapsed": minute, "extra": extra},
        "type": "Goal",
    }


def _antonio(minute: int, *, assist: bool = True, extra: int | None = None) -> dict:
    return _goal_row(
        minute,
        ANTONIO,
        "M. Antonio",
        assist=WARD_PROWSE if assist else None,
        assist_name="J. Ward-Prowse" if assist else None,
        extra=extra,
    )


def _aguerd(minute: int) -> dict:
    return _goal_row(minute, AGUERD, "N. Aguerd", assist=WARD_PROWSE, assist_name="J. Ward-Prowse")


def _var_row(
    minute: int, player: int, name: str, detail: str = "Goal Disallowed - offside"
) -> dict:
    return {
        "assist": {"id": None, "name": None},
        "comments": None,
        "detail": detail,
        "player": {"id": player, "name": name},
        "team": {"id": 48, "name": "West Ham"},
        "time": {"elapsed": minute, "extra": None},
        "type": "Var",
    }


def _feed(*rows: dict) -> dict:
    """Gli eventi del fornitore: solo le righe date, in ordine di minuto."""
    events = copy.deepcopy(_load("fixtures_events.json"))
    events["response"] = sorted(rows, key=lambda row: row["time"]["elapsed"])
    return events


def _count(db_session: Session, owner: _Owner, template_key: str) -> int:
    return len(_notes(db_session, owner, template_key))


def test_goal_is_announced_once_when_the_assist_is_added_in_the_second_round(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Primo giro: gol senza assist. Secondo giro: lo stesso gol con l'assist (riga nuova)."""
    _seed_catalog(db_session)
    antonio, ward = athletes[ANTONIO], athletes[WARD_PROWSE]
    scorer = _owner(client, db_session, competition_ids, "once-scorer@example.com", [antonio])
    assistant = _owner(client, db_session, competition_ids, "once-assist@example.com", [ward])
    both = _owner(client, db_session, competition_ids, "once-both@example.com", [antonio, ward])

    _sync(db_session, events=_feed(_antonio(53, assist=False)))
    assert (_count(db_session, scorer, GOAL), _count(db_session, both, GOAL)) == (1, 1)
    assert _count(db_session, both, ASSIST) == 0

    _sync(db_session, events=_feed(_antonio(53)))
    _sync(db_session, events=_feed(_antonio(53)))  # e un giro ripetuto non cambia nulla

    # Un solo «Gol di…» a chi ha il marcatore; l'assist è un'informazione nuova per chi ha
    # l'assistente, e arriva una volta sola.
    assert _count(db_session, scorer, GOAL) == 1
    assert _count(db_session, both, GOAL) == 1
    assert _count(db_session, both, ASSIST) == 1
    assert _count(db_session, assistant, ASSIST) == 1
    assert _count(db_session, assistant, GOAL) == 0
    assert _retraction_count(db_session, [scorer, assistant, both]) == 0


@pytest.mark.parametrize(
    ("first", "second"),
    [
        pytest.param(
            _goal_row(90, ANTONIO, "M. Antonio", assist=WARD_PROWSE, extra=2),
            _goal_row(90, ANTONIO, "M. Antonio", assist=WARD_PROWSE, extra=3),
            id="recupero 90+2 poi 90+3",
        ),
        pytest.param(
            _goal_row(90, ANTONIO, "M. Antonio", assist=WARD_PROWSE, extra=2),
            _goal_row(92, ANTONIO, "M. Antonio", assist=WARD_PROWSE),
            id="90+2 poi 92 senza recupero",
        ),
        pytest.param(
            _goal_row(53, ANTONIO, "M. Antonio", assist=WARD_PROWSE),
            _goal_row(54, ANTONIO, "M. Antonio", assist=WARD_PROWSE),
            id="minuto corretto di 1",
        ),
        pytest.param(
            _goal_row(54, ANTONIO, "M. Antonio", assist=WARD_PROWSE),
            _goal_row(53, ANTONIO, "M. Antonio", assist=WARD_PROWSE),
            id="minuto corretto di 1 in meno",
        ),
        pytest.param(
            _goal_row(53, ANTONIO, "M. Antonio", assist=WARD_PROWSE),
            _goal_row(53, ANTONIO, "M. Antonio", assist=FORNALS),
            id="assistente cambiato",
        ),
        pytest.param(
            _goal_row(90, ANTONIO, "M. Antonio", extra=5, detail="Penalty"),
            _goal_row(90, ANTONIO, "M. Antonio", extra=6, detail="Penalty"),
            id="rigore con recupero cambiato",
        ),
    ],
)
def test_goal_recoded_by_the_provider_is_announced_once(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    first: dict,
    second: dict,
) -> None:
    _seed_catalog(db_session)
    scorer = _owner(
        client,
        db_session,
        competition_ids,
        f"recoded-scorer-{uuid4().hex[:8]}@example.com",
        [athletes[ANTONIO]],
    )
    assistant = _owner(
        client,
        db_session,
        competition_ids,
        f"recoded-assist-{uuid4().hex[:8]}@example.com",
        [athletes[WARD_PROWSE]],
    )

    _sync(db_session, events=_feed(first))
    first_assists = _count(db_session, assistant, ASSIST)
    _sync(db_session, events=_feed(second))

    assert _count(db_session, scorer, GOAL) == 1
    # Chi ha Ward-Prowse non riceve un secondo «Assist di…» (e, se l'assistente cambia, nessun
    # «Assist annullato»: il nuovo assistente qui non è in rosa a nessuno).
    assert _count(db_session, assistant, ASSIST) == first_assists
    assert _retraction_count(db_session, [scorer, assistant]) == 0


def test_goal_corrected_a_minute_at_a_time_over_three_rounds_is_announced_once(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """53' senza assist, 54' con assist, 55': la prima e l'ultima riga distano due minuti, ma
    la riga di mezzo (soppressa, senza avviso suo) le lega: sempre lo stesso gol."""
    _seed_catalog(db_session)
    scorer = _owner(
        client, db_session, competition_ids, "three-scorer@example.com", [athletes[ANTONIO]]
    )
    assistant = _owner(
        client, db_session, competition_ids, "three-assist@example.com", [athletes[WARD_PROWSE]]
    )

    _sync(db_session, events=_feed(_antonio(53, assist=False)))
    _sync(db_session, events=_feed(_antonio(54)))
    _sync(db_session, events=_feed(_antonio(55)))

    assert _count(db_session, scorer, GOAL) == 1
    assert _count(db_session, assistant, ASSIST) == 1
    assert _retraction_count(db_session, [scorer, assistant]) == 0
    rows = db_session.scalars(
        select(MatchEvent).where(MatchEvent.scoring_kind == "goal", MatchEvent.is_active.is_(True))
    ).all()
    assert [row.minute_elapsed for row in rows] == [55]


@pytest.mark.parametrize("gap", [2, 3, 5, 8, 20])
def test_two_real_goals_of_the_same_player_are_two_notices(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    gap: int,
) -> None:
    """Una doppietta vera (anche a 2, 3 o 5 minuti) dà due «Gol di…» e due «Assist di…»."""
    _seed_catalog(db_session)
    scorer = _owner(
        client, db_session, competition_ids, f"double-{gap}@example.com", [athletes[ANTONIO]]
    )
    assistant = _owner(
        client, db_session, competition_ids, f"double-a-{gap}@example.com", [athletes[WARD_PROWSE]]
    )

    _sync(db_session, events=_feed(_antonio(30)))
    _sync(db_session, events=_feed(_antonio(30), _antonio(30 + gap)))
    _sync(db_session, events=_feed(_antonio(30), _antonio(30 + gap)))

    assert _count(db_session, scorer, GOAL) == 2
    assert _count(db_session, assistant, ASSIST) == 2
    assert _retraction_count(db_session, [scorer, assistant]) == 0


def test_inter_genoa_model_double_scorer_and_a_goal_cancelled_by_the_var(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Sul modello di Inter–Genoa (28/11): «Thuram» (Antonio) segna due volte, «Dimarco»
    (Aguerd) segna e il gol viene annullato dal VAR. Chi aveva «Gol di Dimarco» riceve UN
    «Gol annullato» per Dimarco e nessuno per Thuram, anche se il gol di Thuram viene
    ricodificato (assist aggiunto) nello stesso giro in cui arriva il VAR."""
    _seed_catalog(db_session)
    antonio, aguerd = athletes[ANTONIO], athletes[AGUERD]
    both = _owner(client, db_session, competition_ids, "inter-both@example.com", [antonio, aguerd])
    thuram_only = _owner(client, db_session, competition_ids, "inter-thuram@example.com", [antonio])
    dimarco_only = _owner(
        client, db_session, competition_ids, "inter-dimarco@example.com", [aguerd]
    )
    assistant = _owner(
        client, db_session, competition_ids, "inter-assist@example.com", [athletes[WARD_PROWSE]]
    )
    everyone = [both, thuram_only, dimarco_only, assistant]

    # Primo giro: due gol di Thuram (senza assist) e il gol di Dimarco (con assist), al 40'.
    first_round = _feed(_antonio(20, assist=False), _antonio(38, assist=False), _aguerd(40))
    _sync(db_session, events=first_round)
    assert _count(db_session, both, GOAL) == 3
    assert _count(db_session, thuram_only, GOAL) == 2
    assert _count(db_session, dimarco_only, GOAL) == 1
    assert _count(db_session, assistant, ASSIST) == 1
    assert _retraction_count(db_session, everyone) == 0

    # Secondo giro: il VAR annulla il gol di Dimarco e il fornitore aggiunge l'assist al
    # secondo gol di Thuram (riga nuova, e i due gol sono nella finestra del VAR).
    second_round = _feed(
        _antonio(20, assist=False),
        _antonio(38),
        _aguerd(40),
        _var_row(41, AGUERD, "N. Aguerd"),
    )
    _sync(db_session, events=second_round)
    _sync(db_session, events=second_round)  # e un giro ripetuto non rimanda nulla

    # «Gol annullato» solo per Dimarco, una volta, a chi aveva il suo «Gol di…».
    for owner in (both, dimarco_only):
        (note,) = _notes(db_session, owner, GOAL_RETRACTED)
        assert "Nayef Aguerd" in note.body
    assert _notes(db_session, thuram_only, GOAL_RETRACTED) == []
    # Il suo assist (Ward-Prowse) è annullato; l'assist nuovo sul gol di Thuram no, e gli arriva.
    (assist_note,) = _notes(db_session, assistant, ASSIST_RETRACTED)
    assert "sul gol di Nayef Aguerd" in assist_note.body
    assert _count(db_session, assistant, ASSIST) == 2
    # Nessun terzo «Gol di Thuram» per la ricodifica.
    assert _count(db_session, both, GOAL) == 3
    assert _count(db_session, thuram_only, GOAL) == 2
    thuram_rows = db_session.scalars(
        select(MatchEvent).where(
            MatchEvent.scoring_kind == "goal",
            MatchEvent.athlete_provider_id == ANTONIO,
            MatchEvent.is_active.is_(True),
        )
    ).all()
    assert sorted(row.minute_elapsed for row in thuram_rows) == [20, 38]


@pytest.mark.parametrize("how", ["var", "gone"])
def test_goal_recoded_and_then_really_cancelled_is_announced_to_who_got_the_original(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    how: str,
) -> None:
    """«Gol di…» arriva con la riga A, il fornitore la ricodifica (riga B, nessun secondo
    avviso) e poi il gol viene davvero annullato: «Gol annullato» a chi aveva ricevuto
    l'originale (la riga A), e a chi non l'aveva mai ricevuto niente."""
    _seed_catalog(db_session)
    scorer = _owner(
        client, db_session, competition_ids, f"real-{how}@example.com", [athletes[ANTONIO]]
    )
    assistant = _owner(
        client, db_session, competition_ids, f"real-a-{how}@example.com", [athletes[WARD_PROWSE]]
    )
    latecomer = _owner(client, db_session, competition_ids, f"real-l-{how}@example.com", [])

    _sync(db_session, events=_feed(_antonio(53, assist=False)))
    _sync(db_session, events=_feed(_antonio(53)))
    assert _count(db_session, scorer, GOAL) == 1
    # Prende Antonio solo dopo la ricodifica: nessun «Gol di…» per lui, quindi nessun annullamento.
    _give(db_session, latecomer, [athletes[ANTONIO]])
    assert _retraction_count(db_session, [scorer, assistant, latecomer]) == 0

    if how == "var":
        cancelled = _feed(_antonio(53), _var_row(54, ANTONIO, "M. Antonio"))
    else:
        # Il gol sparisce senza Var (resta solo il gol dell'altra squadra, perché una risposta
        # vuota non ritira nulla).
        chelsea = _goal_row(28, 138935, "C. Chukwuemeka")
        chelsea["team"] = {"id": 49, "name": "Chelsea"}
        cancelled = _feed(chelsea)
    _sync(db_session, events=cancelled)

    (goal_note,) = _notes(db_session, scorer, GOAL_RETRACTED)
    assert "Michail Antonio" in goal_note.body
    (assist_note,) = _notes(db_session, assistant, ASSIST_RETRACTED)
    assert "James Ward-Prowse" in assist_note.body
    assert _notes(db_session, latecomer, GOAL_RETRACTED) == []
    # Una sincronizzazione ripetuta non manda altro.
    _sync(db_session, events=cancelled)
    assert _retraction_count(db_session, [scorer, assistant, latecomer]) == 2


def test_goal_given_twice_by_the_provider_for_a_round_is_not_announced_as_cancelled(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Il fornitore per un giro dà sia la riga vecchia (senza assist) sia quella ricodificata
    (con assist), e solo al giro dopo toglie la vecchia: il gol nuovo non è «nuovo» in
    quell'ultimo giro, ma il gol c'è ancora e non è annullato."""
    _seed_catalog(db_session)
    scorer = _owner(
        client, db_session, competition_ids, "twice-scorer@example.com", [athletes[ANTONIO]]
    )
    assistant = _owner(
        client, db_session, competition_ids, "twice-assist@example.com", [athletes[WARD_PROWSE]]
    )

    old = _antonio(53, assist=False)
    new = _antonio(53)
    _sync(db_session, events=_feed(old))
    _sync(db_session, events=_feed(old, new))
    assert _count(db_session, scorer, GOAL) == 1
    _sync(db_session, events=_feed(new))

    assert _retraction_count(db_session, [scorer, assistant]) == 0
    assert _count(db_session, scorer, GOAL) == 1
    assert _count(db_session, assistant, ASSIST) == 1


@pytest.mark.parametrize("gap", [3, 6])
def test_first_goal_of_a_real_double_that_disappears_is_still_announced_as_cancelled(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    gap: int,
) -> None:
    """Cautela: un secondo gol vero dello stesso giocatore, già attivo da prima, non basta a
    far passare per «ricodificato» il primo che sparisce dal fornitore."""
    _seed_catalog(db_session)
    scorer = _owner(
        client, db_session, competition_ids, f"keep-{gap}@example.com", [athletes[ANTONIO]]
    )

    first, second = _antonio(53), _antonio(53 + gap)
    _sync(db_session, events=_feed(first))
    _sync(db_session, events=_feed(first, second))
    assert _count(db_session, scorer, GOAL) == 2
    _sync(db_session, events=_feed(second))

    (note,) = _notes(db_session, scorer, GOAL_RETRACTED)
    assert "Michail Antonio" in note.body


def test_var_cancelled_goal_is_announced_even_if_the_same_player_scores_again_right_after(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Il Var annulla il gol del 53' e lo stesso giocatore ne segna un altro al 56', nello
    stesso giro: il secondo non è il «sostituto» del primo. «Gol annullato» per il primo e
    «Gol di…» per il secondo."""
    _seed_catalog(db_session)
    scorer = _owner(
        client, db_session, competition_ids, "var-again@example.com", [athletes[ANTONIO]]
    )
    _sync(db_session, events=_feed(_antonio(53)))

    _sync(
        db_session,
        events=_feed(_antonio(53), _var_row(54, ANTONIO, "M. Antonio"), _antonio(56)),
    )

    (note,) = _notes(db_session, scorer, GOAL_RETRACTED)
    assert "(fuorigioco)" in note.body
    assert _count(db_session, scorer, GOAL) == 2


# -- Il Var che nomina un calciatore il cui gol è già sparito non annulla il gol di un compagno --
#
# Inter–Genoa (28/11): Dimarco segna e il gol viene annullato, Thuram fa una doppietta. Se il
# gol di Dimarco è già sparito dagli eventi e resta solo il Var che nomina Dimarco, il ripiego
# «stessa squadra» annullava il gol valido di Thuram segnato pochi minuti prima: «Gol annullato»
# sbagliato e bonus tolto. Ora il ripiego scatta solo se il calciatore nominato non ha nessun gol
# in quella partita (righe già salvate, attive o ritirate) e c'è un solo gol candidato.


def _bonus_goals(db_session: Session) -> dict[int, int]:
    from fantasy_ratings.mapping import event_bonus_counts

    db_session.expire_all()
    return dict(event_bonus_counts(db_session.scalars(select(MatchEvent)).all()).goals)


@pytest.mark.parametrize(
    "dimarco_already_retracted", [False, True], ids=["stesso giro", "già ritirato"]
)
def test_var_naming_a_player_whose_goal_is_gone_does_not_cancel_the_goal_of_a_team_mate(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
    dimarco_already_retracted: bool,
) -> None:
    """Thuram (Antonio) segna al 38', il gol di Dimarco (Aguerd, 40') è già sparito dagli eventi
    e il Var del 41' nomina Dimarco: nessun annullamento per Thuram, né avviso né bonus tolto."""
    _seed_catalog(db_session)
    suffix = "retracted" if dimarco_already_retracted else "same"
    thuram_owner = _owner(
        client, db_session, competition_ids, f"fb-thuram-{suffix}@example.com", [athletes[ANTONIO]]
    )
    dimarco_owner = _owner(
        client, db_session, competition_ids, f"fb-dimarco-{suffix}@example.com", [athletes[AGUERD]]
    )
    assistant = _owner(
        client,
        db_session,
        competition_ids,
        f"fb-assist-{suffix}@example.com",
        [athletes[WARD_PROWSE]],
    )

    _sync(db_session, events=_feed(_antonio(38), _aguerd(40)))
    assert _count(db_session, thuram_owner, GOAL) == 1
    assert _count(db_session, dimarco_owner, GOAL) == 1
    if dimarco_already_retracted:
        # Il gol di Dimarco sparisce dagli eventi (e il suo avviso di annullamento parte).
        _sync(db_session, events=_feed(_antonio(38)))
        assert _count(db_session, dimarco_owner, GOAL_RETRACTED) == 1

    # Resta solo il Var che nomina Dimarco.
    _sync(db_session, events=_feed(_antonio(38), _var_row(41, AGUERD, "N. Aguerd")))
    _sync(db_session, events=_feed(_antonio(38), _var_row(41, AGUERD, "N. Aguerd")))

    # Thuram: nessun «Gol annullato», il gol (e l'assist) c'è ancora e il bonus è intatto.
    assert _notes(db_session, thuram_owner, GOAL_RETRACTED) == []
    (assist_note,) = _notes(db_session, assistant, ASSIST_RETRACTED)
    assert "sul gol di Nayef Aguerd" in assist_note.body
    thuram_rows = db_session.scalars(
        select(MatchEvent).where(
            MatchEvent.athlete_provider_id == ANTONIO, MatchEvent.event_type == "Goal"
        )
    ).all()
    assert thuram_rows and all(row.is_active for row in thuram_rows)
    assert _bonus_goals(db_session).get(ANTONIO) == 1
    assert AGUERD not in _bonus_goals(db_session)
    # Dimarco: il suo gol annullato avvisa una volta sola.
    assert _count(db_session, dimarco_owner, GOAL_RETRACTED) == 1


def test_var_naming_a_player_without_goals_and_two_team_goals_cancels_nothing(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Il Var nomina Fornals, che non ha nessun gol, e nella finestra ci sono due gol della
    squadra: ambiguo, non si indovina. Prima si annullava il più vicino al Var."""
    _seed_catalog(db_session)
    both = _owner(
        client,
        db_session,
        competition_ids,
        "fb-two-both@example.com",
        [athletes[ANTONIO], athletes[AGUERD]],
    )
    feed = _feed(_antonio(38), _aguerd(40), _var_row(41, FORNALS, "P. Fornals"))
    _sync(db_session, events=_feed(_antonio(38), _aguerd(40)))
    _sync(db_session, events=feed)
    _sync(db_session, events=feed)

    assert _retraction_count(db_session, [both]) == 0
    assert _bonus_goals(db_session) == {ANTONIO: 1, AGUERD: 1}


def test_var_naming_a_player_without_goals_with_a_single_team_goal_still_cancels_it(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Il ripiego «stessa squadra» resta per il caso sicuro: il Var nomina un calciatore senza
    gol (qui Fornals) e nella finestra c'è un solo gol della squadra."""
    _seed_catalog(db_session)
    scorer = _owner(
        client, db_session, competition_ids, "fb-single@example.com", [athletes[ANTONIO]]
    )
    _sync(db_session, events=_feed(_antonio(53)))
    _sync(db_session, events=_feed(_antonio(53), _var_row(54, FORNALS, "P. Fornals")))

    (note,) = _notes(db_session, scorer, GOAL_RETRACTED)
    assert "Michail Antonio" in note.body
    assert ANTONIO not in _bonus_goals(db_session)


# -- Solo chi ha la partita in un turno della sua lega (2/12, Rosario) ------------------------


def test_live_events_are_not_sent_when_the_match_is_not_in_a_turn_of_the_league(
    client: TestClient,
    db_session: Session,
    competition_ids: list[str],
    athletes: dict[int, Athlete],
) -> None:
    """Il turno infrasettimanale non registrato (nessun legame) e la partita spostata fuori dal
    turno non mandano «Gol di…» né «Assist di…»: la lega non ha una partita da aprire."""
    _seed_catalog(db_session)
    antonio, ward = athletes[ANTONIO], athletes[WARD_PROWSE]
    control = _owner(client, db_session, competition_ids, "live-ctl@example.com", [antonio, ward])
    not_registered = _owner(
        client, db_session, competition_ids, "live-none@example.com", [antonio, ward]
    )
    moved_out = _owner(client, db_session, competition_ids, "live-moved@example.com", [antonio])
    not_registered.round_id = uuid4()  # nessun turno: la prova non lo collega
    _link_pending_owners(db_session)
    fixture = db_session.scalars(select(Fixture).where(Fixture.provider_id == FIXTURE_ID)).one()
    # «Escludi quei calciatori»: la partita è spostata fuori dalle date del turno.
    db_session.execute(
        update(FantasyRoundFixture)
        .where(
            FantasyRoundFixture.league_id == moved_out.league_id,
            FantasyRoundFixture.fixture_id == fixture.id,
        )
        .values(moved_out_at=datetime.now(UTC))
    )
    db_session.commit()

    _sync(db_session, events=_events())

    assert len(_notes(db_session, control, GOAL)) == 1  # il gol di Antonio al 53'
    assert len(_notes(db_session, control, ASSIST)) == 2  # gli assist di Ward-Prowse (7' e 53')
    for owner in (not_registered, moved_out):
        assert _notes(db_session, owner, GOAL) == []
        assert _notes(db_session, owner, ASSIST) == []
