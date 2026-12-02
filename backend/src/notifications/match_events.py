"""Notifiche live per gol, espulsioni e indisponibilità (EP09-05).

Avvisa solo chi ha il giocatore in rosa (non tutta la lega, sarebbe spam).
Mai bloccante: un errore qui non deve far fallire la sincronizzazione dei
dati partita, che è il lavoro vero. Riusa la categoria ``risultati``.

Se poi un gol o un assist già notificato viene ritirato dalla sincronizzazione (VAR,
fuorigioco), ``notify_match_event_retracted`` manda «Gol annullato» / «Assist annullato»
a chi aveva ricevuto l'originale, una volta sola per evento.

Un solo «Gol di…» (e un solo «Assist di…») per destinatario e per gol vero (QA 28/11, pilota):
il fornitore non ha un id dell'evento, quindi se aggiunge o cambia l'assistente, il tempo di
recupero o il minuto di un gol già dato, la riga cambia chiave e ne nasce una nuova (un nuovo
id, quindi un nuovo codice anti-duplicato). Prima di avvisare si salta chi ha già ricevuto
l'avviso di un'altra riga della stessa partita con lo stesso marcatore (per l'assist: lo stesso
assistente) a non più di ``GOAL_RECODE_WINDOW_MINUTES`` minuti, anche se quella riga è già
ritirata. Le stesse righe «sorelle» contano anche per «aveva ricevuto l'originale»: un gol
ricodificato e poi annullato dal VAR avvisa chi aveva ricevuto il «Gol di…» della riga vecchia.
Due gol veri dello stesso giocatore, a minuti lontani, restano due avvisi.

``notify_official_lineups`` manda «Formazioni ufficiali» (29/11): quando escono le formazioni
ufficiali di una partita, chi ha in rosa calciatori delle due squadre riceve un solo avviso per
squadra fantasy, con i suoi calciatori divisi in titolari, panchina e non convocati.

``notify_predicted_injuries`` manda «Infortunio» anche in settimana (29/11): quando uno snapshot
delle probabili formazioni (giro orario FotMob / Soccer-Oracle) dice che un calciatore in rosa è
infortunato e prima non lo era, senza chiamate nuove al fornitore.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from database.enums import (
    FantasyRoundHomologationStatus,
    FantasyTurnStatus,
    NotificationCategory,
)
from fantasy_teams.models import FantasyRosterSlot, FantasyTeam
from fantasy_turns.models import FantasyRound, FantasyRoundFixture
from notifications.league_context import league_params
from notifications.matchup_links import (
    FIXTURE_SECTION_LINEUPS,
    resolve_fixture_deep_link,
    resolve_matchup_deep_link,
)
from notifications.models import Notification
from notifications.recipients import user_ids_for_teams
from notifications.service import NotificationService
from observability.logging import get_logger
from sports_data.availability.models import PlayerAvailability
from sports_data.catalog.models import Club
from sports_data.fixtures.models import Fixture, MatchEvent, OfficialLineup, OfficialLineupEntry
from sports_data.normalization.keys import same_goal_minute, total_minute
from sports_data.predicted.models import PredictedLineupPlayer, PredictedLineupSnapshot
from sports_data.predicted.read import absence_category
from sports_data.predicted.validate import USABLE_RELIABILITY
from sports_data.roster.models import Athlete, SquadMembership

logger = get_logger(__name__)

LIVE_STATUSES = frozenset({"1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT"})
FINISHED_STATUSES = frozenset({"FT", "AET", "PEN"})
_GOAL_KINDS = frozenset({"goal", "penalty_scored"})
#: Oltre questo tempo dal calcio d'inizio un gol ritirato non fa più notizia: la correzione
#: tardiva del fornitore (fino a 72 ore) o una riconciliazione di partite vecchie non deve
#: mandare avvisi a distanza di giorni.
RETRACTION_NOTIFY_WINDOW = timedelta(hours=24)


def _owners(session: Session, athlete_id: UUID) -> dict[UUID, UUID]:
    """``fantasy_team_id -> user_id`` di chi ha il giocatore in rosa."""
    team_ids = session.scalars(
        select(FantasyRosterSlot.fantasy_team_id).where(FantasyRosterSlot.athlete_id == athlete_id)
    ).all()
    return dict(user_ids_for_teams(session, team_ids))


def _owners_with_notification(
    session: Session, owners: dict[UUID, UUID], dedup_prefixes: Sequence[str]
) -> dict[UUID, UUID]:
    """I proprietari (squadra -> utente) che hanno già una notifica con il codice
    anti-duplicato ``{prefisso}:{utente}:{squadra}`` di uno qualsiasi dei prefissi."""
    if not owners or not dedup_prefixes:
        return {}
    keys = {
        f"{prefix}:{user_id}:{team_id}": team_id
        for prefix in dedup_prefixes
        for team_id, user_id in owners.items()
    }
    found = session.scalars(
        select(Notification.dedup_key).where(
            Notification.user_id.in_(set(owners.values())),
            Notification.dedup_key.in_(list(keys)),
        )
    ).all()
    return {keys[key]: owners[keys[key]] for key in found}


def _owners_with_original(
    session: Session,
    owners: dict[UUID, UUID],
    original_dedup_prefix: str,
    extra_prefixes: Sequence[str] = (),
) -> dict[UUID, UUID]:
    """I proprietari (squadra -> utente) che hanno davvero ricevuto la notifica originale,
    riconosciuta dal suo codice anti-duplicato ``{prefisso}:{utente}:{squadra}``.
    ``extra_prefixes``: i codici delle righe «sorelle» dello stesso gol ricodificato."""
    return _owners_with_notification(session, owners, [original_dedup_prefix, *extra_prefixes])


def _same_goal_event_ids(
    session: Session,
    *,
    event_id: UUID | None,
    fixture_id: UUID | None,
    minute: int | None,
    scorer_id: UUID | None = None,
    assistant_id: UUID | None = None,
) -> list[UUID]:
    """Le ALTRE righe gol (o rigore segnato) della stessa partita che sono lo stesso gol
    ricodificato dal fornitore: stesso marcatore (``scorer_id``) o stesso assistente
    (``assistant_id``), a non più di ``GOAL_RECODE_WINDOW_MINUTES`` minuti totali. Contano
    le righe attive e quelle già ritirate. Senza minuto, partita o riga non si dice nulla.

    Il legame si trasmette fra righe vicine: un gol corretto di un minuto per volta in tre giri
    (53', 54', 55') è sempre lo stesso gol, anche se la prima e l'ultima riga distano due minuti
    (la riga di mezzo, soppressa, non ha un suo avviso a cui appoggiarsi). Due gol veri a
    minuti lontani non si toccano: il legame non salta una distanza maggiore della finestra."""
    if event_id is None or fixture_id is None or minute is None:
        return []
    if scorer_id is None and assistant_id is None:
        return []
    statement = select(MatchEvent.id, MatchEvent.minute_elapsed, MatchEvent.minute_extra).where(
        MatchEvent.fixture_id == fixture_id,
        MatchEvent.id != event_id,
        MatchEvent.scoring_kind.in_(_GOAL_KINDS),
    )
    if scorer_id is not None:
        statement = statement.where(MatchEvent.athlete_id == scorer_id)
    if assistant_id is not None:
        statement = statement.where(MatchEvent.related_athlete_id == assistant_id)
    candidates = [
        (row_id, row_minute)
        for row_id, elapsed, extra in session.execute(statement).all()
        if (row_minute := total_minute(elapsed, extra)) is not None
    ]
    linked: dict[UUID, int] = {}
    minutes = [minute]
    grew = True
    while grew:
        grew = False
        for row_id, row_minute in candidates:
            if row_id not in linked and any(same_goal_minute(row_minute, m) for m in minutes):
                linked[row_id] = row_minute
                minutes.append(row_minute)
                grew = True
    return list(linked)


def _round_homologated(session: Session, *, team_id: UUID, fixture_id: UUID | None) -> bool:
    """Il turno della lega di ``team_id`` che comprende la partita è già omologato.

    Allora i punti sono definitivi e una correzione passa dal suo percorso
    (``risultati.correzione``), non da un avviso dal vivo."""
    if fixture_id is None:
        return False
    status = session.scalar(
        select(FantasyRound.homologation_status)
        .join(FantasyRoundFixture, FantasyRoundFixture.round_id == FantasyRound.id)
        .join(FantasyTeam, FantasyTeam.league_id == FantasyRoundFixture.league_id)
        .where(
            FantasyTeam.id == team_id,
            FantasyRoundFixture.fixture_id == fixture_id,
            FantasyRoundFixture.excluded_at.is_(None),
        )
    )
    return status == FantasyRoundHomologationStatus.HOMOLOGATED


def _fixture_in_league_turn(session: Session, *, team_id: UUID, fixture_id: UUID | None) -> bool:
    """La partita fa parte di un turno della lega di ``team_id``, e quel turno la tiene dentro.

    Gli avvisi «dal vivo» (formazioni ufficiali, gol, assist, cartellini, cambi) parlano di una
    partita che chi li riceve deve poter aprire nel suo turno. Non lo sono, e quindi non partono
    (2/12, Rosario): la partita di un turno infrasettimanale che la lega non ha registrato (nessun
    ``FantasyRoundFixture``), la partita tolta dal turno (``excluded_at``), quella spostata fuori
    dalle sue date (``moved_out_at``, «Partite spostate») e quella di un turno saltato.
    Senza partita nota non si può dire nulla e non si toglie nessuno."""
    if fixture_id is None:
        return True
    link_id = session.scalar(
        select(FantasyRoundFixture.id)
        .join(FantasyRound, FantasyRound.id == FantasyRoundFixture.round_id)
        .join(FantasyTeam, FantasyTeam.league_id == FantasyRoundFixture.league_id)
        .where(
            FantasyTeam.id == team_id,
            FantasyRoundFixture.fixture_id == fixture_id,
            FantasyRoundFixture.excluded_at.is_(None),
            FantasyRoundFixture.moved_out_at.is_(None),
            FantasyRound.status != FantasyTurnStatus.SKIPPED,
        )
        .limit(1)
    )
    return link_id is not None


def _fixture_context(event: object) -> dict[str, object]:
    """Squadre e risultato della partita, se disponibili (mai bloccante)."""
    fixture = getattr(event, "fixture", None)
    if fixture is None:
        return {}
    context: dict[str, object] = {}
    home = getattr(getattr(fixture, "home_club", None), "name", None)
    away = getattr(getattr(fixture, "away_club", None), "name", None)
    if isinstance(home, str) and isinstance(away, str):
        context["fixture_label"] = f"{home}–{away}"
    home_goals = getattr(fixture, "home_goals", None)
    away_goals = getattr(fixture, "away_goals", None)
    if isinstance(home_goals, int) and isinstance(away_goals, int):
        context["score_label"] = f"{home_goals}–{away_goals}"
    return context


def _notify_owners(
    session: Session,
    *,
    athlete_id: UUID,
    template_key: str,
    params: dict[str, object],
    dedup_prefix: str,
    template_version: int = 1,
    fixture_id: UUID | None = None,
    deep_link_fallback: str = "/turni",
    original_dedup_prefix: str | None = None,
    original_extra_prefixes: Sequence[str] = (),
    skip_dedup_prefixes: Sequence[str] = (),
    require_fixture_in_turn: bool = False,
) -> int:
    """Notifica ogni proprietario, con un deep link allo scontro H2H del
    destinatario (EP09-05 / TASK4): per squadre diverse la stessa fixture può
    cadere in scontri diversi (lega diversa, avversario diverso), quindi il
    link va calcolato per destinatario e non una volta per l'evento.

    Con ``original_dedup_prefix`` (la notifica di annullamento) si avvisa solo chi aveva
    ricevuto l'originale di quell'evento (o di una riga sorella, ``original_extra_prefixes``),
    e non chi ha il turno già omologato. Con ``skip_dedup_prefixes`` si salta chi ha già
    ricevuto l'avviso di una riga sorella (lo stesso gol ricodificato dal fornitore).
    Con ``require_fixture_in_turn`` (gli avvisi dal vivo di gol, assist, cartellini e cambi) si
    avvisa solo chi ha la partita dentro un turno della sua lega (``_fixture_in_league_turn``)."""
    athlete = session.get(Athlete, athlete_id)
    if athlete is None:
        return 0
    params = {**params, "player": athlete.canonical_name}
    service = NotificationService(session)
    sent = 0
    owners = _owners(session, athlete_id)
    if original_dedup_prefix is not None:
        owners = _owners_with_original(
            session, owners, original_dedup_prefix, original_extra_prefixes
        )
        owners = {
            team_id: user_id
            for team_id, user_id in owners.items()
            if not _round_homologated(session, team_id=team_id, fixture_id=fixture_id)
        }
    if require_fixture_in_turn and fixture_id is not None:
        owners = {
            team_id: user_id
            for team_id, user_id in owners.items()
            if _fixture_in_league_turn(session, team_id=team_id, fixture_id=fixture_id)
        }
    if skip_dedup_prefixes:
        already = _owners_with_notification(session, owners, skip_dedup_prefixes)
        owners = {team_id: user_id for team_id, user_id in owners.items() if team_id not in already}
    for team_id, user_id in owners.items():
        team = session.get(FantasyTeam, team_id)
        team_name = getattr(team, "name", None)
        deep_link = resolve_matchup_deep_link(
            session, team_id=team_id, fixture_id=fixture_id, fallback=deep_link_fallback
        )
        team_league_id = getattr(team, "league_id", None)
        recipient_params = {
            **params,
            **({"team_name": team_name} if team_name else {}),
            **(league_params(session, team_league_id) if team_league_id else {}),
            "deep_link": deep_link,
        }
        with session.begin_nested():
            _, created = service.create_notification(
                user_id=user_id,
                category=NotificationCategory.RISULTATI,
                template_key=template_key,
                template_version=template_version,
                params=recipient_params,
                dedup_key=f"{dedup_prefix}:{user_id}:{team_id}",
            )
        sent += 1 if created else 0
    return sent


def notify_match_event(session: Session, *, event: object, fixture_status: str | None) -> int:
    """Chiamata alla creazione di un ``MatchEvent``. Ritorna le notifiche create."""
    athlete_id = getattr(event, "athlete_id", None)
    if athlete_id is None or fixture_status not in LIVE_STATUSES:
        return 0
    scoring_kind = getattr(event, "scoring_kind", None)
    event_type = (getattr(event, "event_type", "") or "").lower()
    detail = (getattr(event, "event_detail", "") or "").lower()
    minute = getattr(event, "minute_elapsed", None)
    base: dict[str, object] = {"minute": minute, **_fixture_context(event)}
    event_id = getattr(event, "id", None)
    related_id = getattr(event, "related_athlete_id", None)
    # Serve a risalire, per destinatario, allo scontro H2H preciso (TASK4):
    # senza questo id il deep link resta sulla pagina Turni generica.
    fixture_id = getattr(event, "fixture_id", None)

    try:
        sent = 0
        if scoring_kind in _GOAL_KINDS:
            total = total_minute(minute, getattr(event, "minute_extra", None))
            # Lo stesso gol già avvisato con un'altra riga (ricodificata dal fornitore): chi
            # ha già ricevuto quell'avviso non ne riceve un secondo.
            same_goal_ids = _same_goal_event_ids(
                session,
                event_id=event_id,
                fixture_id=fixture_id,
                minute=total,
                scorer_id=athlete_id,
            )
            sent += _notify_owners(
                session,
                athlete_id=athlete_id,
                template_key="risultati.gol",
                template_version=2,
                params=base,
                dedup_prefix=f"match_event:{event_id}",
                fixture_id=fixture_id,
                require_fixture_in_turn=True,
                skip_dedup_prefixes=[f"match_event:{other}" for other in same_goal_ids],
            )
            if related_id is not None:
                scorer = session.get(Athlete, athlete_id)
                same_assist_ids = _same_goal_event_ids(
                    session,
                    event_id=event_id,
                    fixture_id=fixture_id,
                    minute=total,
                    assistant_id=related_id,
                )
                sent += _notify_owners(
                    session,
                    athlete_id=related_id,
                    template_key="risultati.assist",
                    template_version=1,
                    params={**base, "scorer": getattr(scorer, "canonical_name", None)},
                    dedup_prefix=f"match_event_assist:{event_id}",
                    fixture_id=fixture_id,
                    require_fixture_in_turn=True,
                    skip_dedup_prefixes=[
                        f"match_event_assist:{other}" for other in same_assist_ids
                    ],
                )
        elif event_type == "card" and ("red" in detail or "second yellow" in detail):
            sent += _notify_owners(
                session,
                athlete_id=athlete_id,
                template_key="risultati.espulsione",
                template_version=2,
                params=base,
                dedup_prefix=f"match_event:{event_id}",
                fixture_id=fixture_id,
                require_fixture_in_turn=True,
            )
        elif event_type == "card" and "yellow" in detail:
            sent += _notify_owners(
                session,
                athlete_id=athlete_id,
                template_key="risultati.ammonizione",
                template_version=1,
                params=base,
                dedup_prefix=f"match_event:{event_id}",
                fixture_id=fixture_id,
                require_fixture_in_turn=True,
            )
        elif event_type == "subst":
            # Il provider indica in «player» chi esce e in «assist» chi entra.
            entering = session.get(Athlete, related_id) if related_id is not None else None
            leaving = session.get(Athlete, athlete_id)
            params = {
                **base,
                "player_out": getattr(leaving, "canonical_name", None),
                "player_in": getattr(entering, "canonical_name", None),
            }
            # Chiave stabile per la sostituzione, non per la riga dell'evento (QA 20-21/11):
            # il provider non ha un id dell'evento e la chiave della riga cambia quando
            # corregge minuto o dettaglio («Substitution 2» → «Substitution 3»), creando una
            # riga nuova e un secondo avviso. Un calciatore esce una volta sola per partita,
            # quindi partita + chi esce identificano la sostituzione. La stessa chiave vale
            # per chi esce e per chi entra: chi li ha entrambi in rosa riceve un solo avviso.
            dedup_prefix = (
                f"match_event_subst:{fixture_id}:{athlete_id}"
                if fixture_id is not None
                else f"match_event_subst:{event_id}"
            )
            for owned_id in (athlete_id, related_id):
                if owned_id is None:
                    continue
                sent += _notify_owners(
                    session,
                    athlete_id=owned_id,
                    template_key="risultati.sostituzione",
                    template_version=1,
                    params=params,
                    dedup_prefix=dedup_prefix,
                    fixture_id=fixture_id,
                    require_fixture_in_turn=True,
                )
        return sent
    except Exception:
        logger.warning("match_event_notification_failed", exc_info=True)
        return 0


def _recent_enough_for_retraction(fixture: object, now: datetime) -> bool:
    """Partita in corso o finita da poco (``RETRACTION_NOTIFY_WINDOW`` dal calcio d'inizio)."""
    status = getattr(fixture, "status_short", None)
    if status not in LIVE_STATUSES and status not in FINISHED_STATUSES:
        return False
    kickoff = getattr(fixture, "kickoff_at", None)
    if not isinstance(kickoff, datetime):
        return False
    if kickoff.tzinfo is None:
        kickoff = kickoff.replace(tzinfo=UTC)
    return now - kickoff <= RETRACTION_NOTIFY_WINDOW


def notify_match_event_retracted(
    session: Session,
    *,
    event: object,
    fixture: object,
    reason: str | None = None,
    goal_still_valid: bool = False,
    assist_still_valid: bool = False,
    now: datetime | None = None,
) -> int:
    """Chiamata quando la sincronizzazione ritira un gol già salvato (VAR, fuorigioco, il
    fornitore lo toglie). Manda «Gol annullato» a chi aveva ricevuto «Gol di…» e «Assist
    annullato» a chi aveva ricevuto «Assist di…» di quello stesso gol; ritorna le notifiche
    create.

    Solo per le righe gol/rigore segnato (le righe ``assist`` non hanno notifica propria:
    quella dell'assist è legata al gol). Non manda nulla se la partita non è in corso o
    finita da poco, se il destinatario non aveva ricevuto l'originale (anche perché la
    partita era già finita quando il gol è arrivato) o se il suo turno è già omologato.
    ``goal_still_valid`` / ``assist_still_valid``: lo stesso gol (o assist) c'è ancora con una
    chiave nuova del fornitore, cioè è stato solo corretto (minuto, assist), non annullato.
    La sincronizzazione li passa entrambi veri quando trova il gol sostituto: se nella
    correzione è cambiato l'assistente, chi aveva il vecchio non riceve «Assist annullato»
    (scelta semplice e sicura: l'assist «cambia assistente», non è un annullamento), e chi ha il
    nuovo ha già ricevuto il suo «Assist di…» alla comparsa della riga nuova.

    «Aveva ricevuto l'originale» vale anche per le righe sorelle (lo stesso gol ricodificato,
    ``GOAL_RECODE_WINDOW_MINUTES``): un gol avvisato con la riga A, ricodificato nella riga B e
    poi davvero annullato, avvisa chi aveva ricevuto il «Gol di…» della riga A.

    Un solo avviso per evento e destinatario (``match_event_retracted:{evento}:{utente}:
    {squadra}``, e ``…_assist``), e uno solo anche fra le righe sorelle: se il gol torna valido
    e viene annullato di nuovo, non si rimanda. Mai bloccante, come ``notify_match_event``.
    """
    athlete_id = getattr(event, "athlete_id", None)
    event_id = getattr(event, "id", None)
    if (
        athlete_id is None
        or event_id is None
        or getattr(event, "scoring_kind", None) not in _GOAL_KINDS
        or not _recent_enough_for_retraction(fixture, now or datetime.now(UTC))
    ):
        return 0
    related_id = getattr(event, "related_athlete_id", None)
    fixture_id = getattr(event, "fixture_id", None)
    club_name = getattr(getattr(event, "club", None), "name", None)
    base: dict[str, object] = {
        "minute": getattr(event, "minute_elapsed", None),
        **({"club_name": club_name} if isinstance(club_name, str) and club_name else {}),
        **({"reason": reason} if reason else {}),
    }

    total = total_minute(
        getattr(event, "minute_elapsed", None), getattr(event, "minute_extra", None)
    )
    try:
        sent = 0
        if not goal_still_valid:
            same_goal_ids = _same_goal_event_ids(
                session,
                event_id=event_id,
                fixture_id=fixture_id,
                minute=total,
                scorer_id=athlete_id,
            )
            sent += _notify_owners(
                session,
                athlete_id=athlete_id,
                template_key="risultati.gol_annullato",
                template_version=1,
                params=base,
                dedup_prefix=f"match_event_retracted:{event_id}",
                fixture_id=fixture_id,
                original_dedup_prefix=f"match_event:{event_id}",
                original_extra_prefixes=[f"match_event:{other}" for other in same_goal_ids],
                skip_dedup_prefixes=[f"match_event_retracted:{other}" for other in same_goal_ids],
            )
        if related_id is not None and not assist_still_valid:
            scorer = session.get(Athlete, athlete_id)
            same_assist_ids = _same_goal_event_ids(
                session,
                event_id=event_id,
                fixture_id=fixture_id,
                minute=total,
                assistant_id=related_id,
            )
            sent += _notify_owners(
                session,
                athlete_id=related_id,
                template_key="risultati.assist_annullato",
                template_version=1,
                params={**base, "scorer": getattr(scorer, "canonical_name", None)},
                dedup_prefix=f"match_event_retracted_assist:{event_id}",
                fixture_id=fixture_id,
                original_dedup_prefix=f"match_event_assist:{event_id}",
                original_extra_prefixes=[
                    f"match_event_assist:{other}" for other in same_assist_ids
                ],
                skip_dedup_prefixes=[
                    f"match_event_retracted_assist:{other}" for other in same_assist_ids
                ],
            )
        return sent
    except Exception:
        logger.warning("match_event_retraction_notification_failed", exc_info=True)
        return 0


def notify_availability(session: Session, *, availability: object) -> int:
    """Chiamata alla creazione di una ``PlayerAvailability`` (infortunio/squalifica)."""
    athlete_id = getattr(availability, "athlete_id", None)
    # La riga vera tiene la categoria come testo («injury»), le prove come enum: vale per entrambi.
    raw_category = getattr(availability, "category", None)
    category = getattr(raw_category, "value", raw_category)
    if athlete_id is None or category not in {"injury", "suspension"}:
        return 0
    template_key = "risultati.infortunio" if category == "injury" else "risultati.squalifica"
    # Se l'indisponibilità è legata a una fixture precisa, punta allo scontro
    # H2H di quella giornata (TASK4); altrimenti resta su «/formazione»
    # (fallback di default dei template v2), che è comunque il posto giusto
    # da cui togliere il giocatore infortunato/squalificato.
    fixture_id = getattr(availability, "fixture_id", None)
    try:
        return _notify_owners(
            session,
            athlete_id=athlete_id,
            template_key=template_key,
            template_version=2,
            params={},
            dedup_prefix=f"availability:{availability.id}",  # type: ignore[attr-defined]
            fixture_id=fixture_id,
            deep_link_fallback="/formazione",
        )
    except Exception:
        logger.warning("availability_notification_failed", exc_info=True)
        return 0


#: Prefisso del codice anti-duplicato: ``lineups_official:{partita}:{utente}:{squadra}``.
_LINEUPS_DEDUP_PREFIX = "lineups_official"


def _official_lineup_roles(session: Session, fixture: Fixture) -> dict[UUID, str] | None:
    """``athlete_id -> "starter" | "bench"`` dalle formazioni ufficiali della partita.

    ``None`` se non ci sono ancora le formazioni di tutte e due le squadre (ognuna con almeno un
    titolare): il «non convocato» ha senso solo quando si conoscono entrambe."""
    rows = session.execute(
        select(
            OfficialLineup.club_id,
            OfficialLineupEntry.athlete_id,
            OfficialLineupEntry.is_starter,
        )
        .join(OfficialLineupEntry, OfficialLineupEntry.lineup_id == OfficialLineup.id)
        .where(OfficialLineup.fixture_id == fixture.id)
    ).all()
    clubs_with_starters = {club_id for club_id, _, is_starter in rows if is_starter}
    if not {fixture.home_club_id, fixture.away_club_id} <= clubs_with_starters:
        return None
    roles: dict[UUID, str] = {}
    for _, athlete_id, is_starter in rows:
        if athlete_id is not None:
            roles[athlete_id] = "starter" if is_starter else "bench"
    return roles


def _names_with_role(
    mine: set[UUID], roles: dict[UUID, str], names: dict[UUID, str], role: str | None
) -> list[str]:
    """I nomi (in ordine alfabetico) dei calciatori ``mine`` con quel ruolo nella formazione
    ufficiale; ``None`` = in nessuna formazione (non convocati)."""
    return sorted(
        (names[athlete_id] for athlete_id in mine if roles.get(athlete_id) == role),
        key=str.casefold,
    )


def notify_official_lineups(session: Session, *, fixture: Fixture) -> int:
    """Chiamata quando la sincronizzazione crea la formazione ufficiale di una squadra della
    partita (giro «Pre-partita»). Ritorna le notifiche create.

    Parte solo quando ci sono le formazioni di tutte e due le squadre: se ne esce una sola, si
    aspetta l'altra (la sincronizzazione richiama questa funzione alla comparsa della seconda).
    Ogni utente e squadra fantasy che ha in rosa almeno un calciatore delle due squadre riceve UNA
    notifica per partita (``lineups_official:{partita}:{utente}:{squadra}``): se il fornitore
    corregge una formazione dopo, non si rimanda. Il calciatore è «titolare» o «in panchina» se sta
    nella formazione ufficiale, «non convocato» se è nella rosa reale di una delle due squadre
    (appartenenza attiva nella stagione della partita) ma in nessuna formazione.

    Non per partite già finite; non a chi ha già omologato il turno che comprende la partita; solo
    a chi ha il calciatore in rosa adesso; non a chi non ha la partita in un turno della sua lega
    (turno non registrato, partita spostata fuori o turno saltato). Mai bloccante, come le altre
    notifiche di partita."""
    if fixture.status_short in FINISHED_STATUSES:
        return 0
    try:
        roles = _official_lineup_roles(session, fixture)
        if roles is None:
            return 0
        squad_ids = set(
            session.scalars(
                select(SquadMembership.athlete_id).where(
                    SquadMembership.club_id.in_([fixture.home_club_id, fixture.away_club_id]),
                    SquadMembership.sport_season_id == fixture.sport_season_id,
                    SquadMembership.is_active.is_(True),
                    SquadMembership.ended_at.is_(None),
                )
            ).all()
        )
        candidates = set(roles) | squad_ids
        if not candidates:
            return 0
        athletes_by_team: dict[UUID, set[UUID]] = defaultdict(set)
        for team_id, athlete_id in session.execute(
            select(FantasyRosterSlot.fantasy_team_id, FantasyRosterSlot.athlete_id).where(
                FantasyRosterSlot.athlete_id.in_(candidates)
            )
        ).all():
            athletes_by_team[team_id].add(athlete_id)
        owners = user_ids_for_teams(session, athletes_by_team)
        if not owners:
            return 0
        rostered_ids: set[UUID] = set().union(*athletes_by_team.values())
        names: dict[UUID, str] = {
            athlete_id: name
            for athlete_id, name in session.execute(
                select(Athlete.id, Athlete.canonical_name).where(Athlete.id.in_(rostered_ids))
            ).all()
        }
        fixture_label = f"{fixture.home_club.name}–{fixture.away_club.name}"
        service = NotificationService(session)
        sent = 0
        for team_id, user_id in owners.items():
            if _round_homologated(session, team_id=team_id, fixture_id=fixture.id):
                continue
            # Solo se la partita è in un turno della sua lega (2/12): il turno infrasettimanale
            # non registrato, la partita spostata fuori o il turno saltato non mandano l'avviso.
            if not _fixture_in_league_turn(session, team_id=team_id, fixture_id=fixture.id):
                continue
            mine = athletes_by_team[team_id]
            team = session.get(FantasyTeam, team_id)
            team_name = getattr(team, "name", None)
            league_id = getattr(team, "league_id", None)
            params: dict[str, object] = {
                "fixture_label": fixture_label,
                "starters": _names_with_role(mine, roles, names, "starter"),
                "bench": _names_with_role(mine, roles, names, "bench"),
                "absent": _names_with_role(mine, roles, names, None),
                **({"team_name": team_name} if team_name else {}),
                **(league_params(session, league_id) if league_id else {}),
                # La notifica parla delle formazioni della partita vera: il tocco apre la
                # partita nel suo turno europeo (30/11), non lo scontro diretto.
                "deep_link": resolve_fixture_deep_link(
                    session,
                    team_id=team_id,
                    fixture_id=fixture.id,
                    fallback="/turni",
                    section=FIXTURE_SECTION_LINEUPS,
                ),
            }
            with session.begin_nested():
                _, created = service.create_notification(
                    user_id=user_id,
                    category=NotificationCategory.RISULTATI,
                    template_key="risultati.formazioni_ufficiali",
                    template_version=1,
                    params=params,
                    dedup_key=f"{_LINEUPS_DEDUP_PREFIX}:{fixture.id}:{user_id}:{team_id}",
                )
            sent += 1 if created else 0
        return sent
    except Exception:
        logger.warning("official_lineups_notification_failed", exc_info=True)
        return 0


#: Una partita non ancora iniziata del club entro questo tempo rende utile l'avviso di infortunio.
PREDICTED_INJURY_HORIZON = timedelta(days=10)
#: Partite «da giocare»: si esclude chi è già iniziata, finita o rinviata senza data.
_NOT_STARTED_STATUSES = ("NS", "TBD")


def _is_confirmed_injury(player: PredictedLineupPlayer) -> bool:
    """Infortunio confermato: lo stato dice «infortunio» e tiene fuori il calciatore dalla partita.

    È la stessa condizione per cui l'app lo blocca in formazione (``blocks_selection``): un «dubbio»
    (``Doubtful``, ``Day to day``…) o un rientro previsto prima del calcio d'inizio non lo sono."""
    return bool(
        player.is_unavailable
        and player.blocks_selection
        and absence_category(player.unavailability_type, player.unavailability_label) == "injured"
    )


def _previous_state(
    session: Session, *, athlete_id: UUID, snapshot: PredictedLineupSnapshot
) -> PredictedLineupPlayer | None:
    """L'ultima volta che il calciatore compare in uno snapshot usabile PRIMA di questo (di
    qualsiasi partita): titolare, panchina o assente. ``None`` se non compariva mai."""
    return session.scalars(
        select(PredictedLineupPlayer)
        .join(
            PredictedLineupSnapshot,
            PredictedLineupSnapshot.id == PredictedLineupPlayer.snapshot_id,
        )
        .where(
            PredictedLineupPlayer.athlete_id == athlete_id,
            PredictedLineupSnapshot.id != snapshot.id,
            PredictedLineupSnapshot.fetched_at < snapshot.fetched_at,
            PredictedLineupSnapshot.reliability.in_(USABLE_RELIABILITY),
        )
        .order_by(PredictedLineupSnapshot.fetched_at.desc())
        .limit(1)
    ).first()


def _next_fixture_of_club(session: Session, *, club_id: UUID, moment: datetime) -> Fixture | None:
    """La prossima partita non ancora iniziata del club, entro ``PREDICTED_INJURY_HORIZON``."""
    return session.scalars(
        select(Fixture)
        .where(
            or_(Fixture.home_club_id == club_id, Fixture.away_club_id == club_id),
            Fixture.status_short.in_(_NOT_STARTED_STATUSES),
            Fixture.kickoff_at.is_not(None),
            Fixture.kickoff_at > moment,
            Fixture.kickoff_at <= moment + PREDICTED_INJURY_HORIZON,
        )
        .order_by(Fixture.kickoff_at.asc())
        .limit(1)
    ).first()


def notify_predicted_injuries(
    session: Session, *, snapshot: PredictedLineupSnapshot, now: datetime | None = None
) -> int:
    """Chiamata dopo ogni snapshot delle probabili formazioni salvato. Ritorna le notifiche create.

    Manda «Infortunio» ai proprietari di un calciatore che nello snapshot risulta infortunato
    (confermato, non «dubbio») e che nell'ultimo snapshot precedente in cui compariva non lo era
    (titolare, panchina, altra assenza, dubbio): è un passaggio visto, non uno stato. Un calciatore
    visto per la prima volta già infortunato non avvisa (non si sa se è appena successo). Finché
    resta infortunato negli snapshot dopo, niente di nuovo; se torna disponibile in uno snapshot e
    poi si fa male ancora, nuovo avviso. Codice anti-duplicato
    ``predicted_injury:{atleta}:{data}:{utente}:{squadra}`` (data del giorno dell'avviso).

    Solo con snapshot usabili (validati o parziali, come le indicazioni in formazione), solo per
    calciatori in rosa adesso e solo se il club ha una partita non ancora iniziata nei prossimi
    ``PREDICTED_INJURY_HORIZON``. Non avvisa chi ha già ricevuto «Infortunio» da
    ``notify_availability`` per lo stesso calciatore e la stessa partita. Mai bloccante."""
    if snapshot.reliability not in USABLE_RELIABILITY:
        return 0
    moment = now or snapshot.fetched_at
    try:
        # Le sessioni non fanno autoflush: lo snapshot e i suoi calciatori, appena aggiunti, devono
        # essere nel DB prima delle letture qui sotto.
        session.flush()
        sent = 0
        done: set[UUID] = set()
        injured = session.scalars(
            select(PredictedLineupPlayer).where(
                PredictedLineupPlayer.snapshot_id == snapshot.id,
                PredictedLineupPlayer.is_unavailable.is_(True),
                PredictedLineupPlayer.blocks_selection.is_(True),
                PredictedLineupPlayer.athlete_id.is_not(None),
            )
        ).all()
        for player in injured:
            athlete_id = player.athlete_id
            if athlete_id is None or athlete_id in done or not _is_confirmed_injury(player):
                continue
            done.add(athlete_id)
            if not _owners(session, athlete_id):
                continue
            previous = _previous_state(session, athlete_id=athlete_id, snapshot=snapshot)
            if previous is None or _is_confirmed_injury(previous) or player.club_id is None:
                continue
            fixture = _next_fixture_of_club(session, club_id=player.club_id, moment=moment)
            if fixture is None:
                continue
            # «Infortunio» già mandato da ``notify_availability`` per questo calciatore e questa
            # giornata (o senza partita nota, di recente): non si manda il doppione.
            already_told = session.scalars(
                select(PlayerAvailability.id).where(
                    PlayerAvailability.athlete_id == athlete_id,
                    PlayerAvailability.category == "injury",
                    or_(
                        PlayerAvailability.fixture_id == fixture.id,
                        and_(
                            PlayerAvailability.fixture_id.is_(None),
                            PlayerAvailability.synced_at >= moment - PREDICTED_INJURY_HORIZON,
                        ),
                    ),
                )
            ).all()
            club = session.get(Club, player.club_id)
            sent += _notify_owners(
                session,
                athlete_id=athlete_id,
                template_key="risultati.infortunio",
                template_version=3,
                params={
                    **({"club_name": club.name} if club is not None else {}),
                    "absence_label": player.unavailability_label,
                },
                dedup_prefix=f"predicted_injury:{athlete_id}:{moment.date().isoformat()}",
                fixture_id=fixture.id,
                deep_link_fallback="/formazione",
                skip_dedup_prefixes=[f"availability:{row}" for row in already_told],
            )
        return sent
    except Exception:
        logger.warning("predicted_injury_notification_failed", exc_info=True)
        return 0
