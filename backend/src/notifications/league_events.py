"""Notifiche di lega e di turno: nuovo membro, lega al completo, lega attivata, turno aperto."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from database.enums import LeagueMemberRole, NamedInviteStatus, NotificationCategory
from leagues.models.league import League
from leagues.models.league_membership import LeagueMembership
from leagues.models.league_rules import LeagueRules
from leagues.models.named_league_invite import NamedLeagueInvite
from notifications.league_context import league_round_params
from notifications.service import NotificationService

# Un turno si notifica solo se il blocco è vicino: la sincronizzazione può aprire mesi di turni
# in un colpo solo e non deve riempire di avvisi.
# "Turno aperto" arriva un giorno prima del blocco reale (calcio d'inizio meno il margine).
TURN_NOTIFY_WINDOW = timedelta(days=1)


def _member_user_ids(session: Session, league_id: UUID) -> list[UUID]:
    return list(
        session.scalars(
            select(LeagueMembership.user_id).where(LeagueMembership.league_id == league_id)
        ).all()
    )


def notify_member_joined(
    session: Session, *, league: League, membership_id: UUID, member_name: str, member_user_id: UUID
) -> None:
    """Avvisa i proprietari che qualcuno è entrato in lega."""
    owner_ids = session.scalars(
        select(LeagueMembership.user_id).where(
            LeagueMembership.league_id == league.id,
            LeagueMembership.role == LeagueMemberRole.OWNER,
        )
    ).all()
    service = NotificationService(session)
    for owner_id in owner_ids:
        if owner_id == member_user_id:
            continue
        service.create_notification(
            user_id=owner_id,
            category=NotificationCategory.SISTEMA,
            template_key="lega.nuovo_membro",
            template_version=1,
            params={
                "member_name": member_name,
                "league_name": league.name,
                "league_id": str(league.id),
            },
            dedup_key=f"league_joined:{membership_id}:{owner_id}",
        )


def league_full_dedup_key(league_id: UUID, owner_id: UUID) -> str:
    return f"league_full:{league_id}:{owner_id}"


def notify_league_full_if_needed(session: Session, *, league: League) -> None:
    """La lega è appena diventata al completo: gli amministratori possono aprire il mercato.

    Decisione del 20/11: il mercato non si apre da solo. Si chiama dopo ogni ingresso (invito,
    invito nominativo, codice, sostituzione); l'avviso parte solo se la lega è al completo e
    l'interruttore è spento, e una sola volta per amministratore (``dedup_key``).
    """
    from leagues.capacity import league_is_full
    from leagues.market_open import read_market_open

    session.flush()
    if not league_is_full(session, league.id) or read_market_open(session, league.id):
        return
    owner_ids = session.scalars(
        select(LeagueMembership.user_id).where(
            LeagueMembership.league_id == league.id,
            LeagueMembership.role == LeagueMemberRole.OWNER,
        )
    ).all()
    service = NotificationService(session)
    for owner_id in owner_ids:
        service.create_notification(
            user_id=owner_id,
            category=NotificationCategory.SISTEMA,
            template_key="lega.al_completo",
            template_version=1,
            params={"league_name": league.name, "league_id": str(league.id)},
            dedup_key=league_full_dedup_key(league.id, owner_id),
        )


def notify_league_activated(session: Session, *, league: League) -> None:
    """La stagione è partita: avvisa tutti i partecipanti."""
    service = NotificationService(session)
    for user_id in _member_user_ids(session, league.id):
        service.create_notification(
            user_id=user_id,
            category=NotificationCategory.SISTEMA,
            template_key="lega.attivata",
            template_version=1,
            params={"league_name": league.name, "league_id": str(league.id)},
            dedup_key=f"league_activated:{league.id}:{user_id}",
        )


def notify_league_deleted(
    session: Session, *, league: League, deleted_by_user_id: UUID | None = None
) -> None:
    """La lega è stata eliminata: avvisa tutti i partecipanti.

    Senza ``deleted_by_user_id`` l'ha eliminata un operatore e l'avviso va a tutti.
    Con ``deleted_by_user_id`` l'ha eliminata l'amministratore della lega: lui non
    riceve l'avviso della propria azione e il testo dice chi l'ha eliminata (QA 19/11).
    Vale per entrambe le eliminazioni anche la chiusura degli inviti nominativi in
    attesa (QA 21→22/11, vedi ``_close_pending_named_invites``).
    """
    params: dict[str, object] = {"league_name": league.name}
    if deleted_by_user_id is not None:
        params["by_league_admin"] = True
    service = NotificationService(session)
    already_told: set[UUID] = set()
    if deleted_by_user_id is not None:
        already_told.add(deleted_by_user_id)
    for user_id in _member_user_ids(session, league.id):
        if user_id in already_told:
            continue
        _notify_deleted(service, league=league, user_id=user_id, params=params)
        already_told.add(user_id)
    _close_pending_named_invites(
        session, service, league=league, params=params, skip_user_ids=already_told
    )


def _notify_deleted(
    service: NotificationService, *, league: League, user_id: UUID, params: dict[str, object]
) -> None:
    service.create_notification(
        user_id=user_id,
        category=NotificationCategory.SISTEMA,
        template_key="lega.eliminata",
        template_version=1,
        params=params,
        dedup_key=f"league_deleted:{league.id}:{user_id}",
    )


def _close_pending_named_invites(
    session: Session,
    service: NotificationService,
    *,
    league: League,
    params: dict[str, object],
    skip_user_ids: set[UUID],
) -> None:
    """Inviti nominativi in attesa di una lega che sta per essere eliminata (QA 21→22/11).

    La notifica «Nuovo invito» restava in campanella e portava a «Inviti ricevuti» vuoti,
    e l'invitato non sapeva che la lega non c'era più. Come per «Annulla invito» la
    notifica si toglie; chi aveva un invito ancora valido riceve «Lega eliminata», lo
    stesso avviso dei partecipanti. Va fatto prima di eliminare la lega: gli inviti
    spariscono con lei (ON DELETE CASCADE).
    """
    # Import qui: named_invite_service importa già questo modulo.
    from leagues.named_invite_service import invite_notification_dedup_key

    now = datetime.now(UTC)
    # Tutti gli inviti della lega, non solo quelli in attesa: la notifica «Nuovo invito» di un
    # invito già accettato o rifiutato restava in campanella dopo l'eliminazione (QA 5→6/12).
    invites = session.execute(
        select(
            NamedLeagueInvite.id,
            NamedLeagueInvite.recipient_id,
            NamedLeagueInvite.expires_at,
            NamedLeagueInvite.status,
        ).where(NamedLeagueInvite.league_id == league.id)
    ).all()
    for invite_id, recipient_id, expires_at, status in invites:
        service.delete_notification_by_dedup_key(
            user_id=recipient_id, dedup_key=invite_notification_dedup_key(invite_id)
        )
        if (
            status != NamedInviteStatus.PENDING
            or expires_at <= now
            or recipient_id in skip_user_ids
        ):
            continue
        _notify_deleted(service, league=league, user_id=recipient_id, params=params)
        skip_user_ids.add(recipient_id)


def _resting_membership_ids(session: Session, *, league_id: UUID, round_id: UUID) -> set[UUID]:
    """Partecipanti che riposano nel turno (riposo del calendario H2H). Senza turno trovato,
    senza calendario o con un turno che non ospita nessuna giornata non riposa nessuno."""
    # Import qui: il modulo dei turni importa già questo.
    from fantasy_turns.models import FantasyRound
    from leagues.calendar_round_mapping import resting_membership_ids

    fantasy_round = session.get(FantasyRound, round_id)
    if fantasy_round is None:
        return set()
    return resting_membership_ids(session, league_id=league_id, fantasy_round=fantasy_round)


def turn_opened_dedup_key(round_id: UUID, user_id: UUID) -> str:
    """Chiave di «Turno aperto»: la legge anche il promemoria della formazione per partire dopo."""
    return f"turn_opened:{round_id}:{user_id}"


def notify_turn_opened(
    session: Session,
    *,
    league_id: UUID,
    round_id: UUID,
    number: int,
    cutoff_at: datetime | None,
    now: datetime | None = None,
) -> None:
    """Turno aperto: avvisa quando manca al più un giorno al blocco reale.

    Chiamata all'apertura e dal batch orario (``notify_turns_locking_soon``): il dedup
    garantisce un solo avviso per turno e partecipante.

    Non lo riceve chi riposa nel turno (decisione di Rosario del 29/11, come per «Blocco
    formazione in arrivo»): nelle leghe con un numero dispari di squadre, ogni turno una squadra
    non ha uno scontro da giocare e non c'è una formazione da preparare. L'esclusione è per
    lega e per turno: chi riposa in una lega e gioca in un'altra riceve l'avviso nell'altra.
    """
    moment = now or datetime.now(UTC)
    margin = session.scalar(
        select(LeagueRules.lineup_lock_margin_minutes).where(LeagueRules.league_id == league_id)
    )
    lock_at = cutoff_at - timedelta(minutes=margin or 0) if cutoff_at is not None else None
    if lock_at is None or lock_at > moment + TURN_NOTIFY_WINDOW or lock_at <= moment:
        return
    # Un blocco fuori dalle date del turno viene da una partita spostata fuori turno dal
    # fornitore («Partite spostate», 2/12/2026): non è il blocco vero, nessun avviso.
    from fantasy_turns.models import FantasyRound
    from fantasy_turns.rules import cutoff_inside_window

    fantasy_round = session.get(FantasyRound, round_id)
    if fantasy_round is not None and not cutoff_inside_window(
        cutoff_at, fantasy_round.window_start_at, fantasy_round.window_end_at
    ):
        return
    league = session.get(League, league_id)
    if league is None:
        return
    service = NotificationService(session)
    resting = _resting_membership_ids(session, league_id=league_id, round_id=round_id)
    members = session.execute(
        select(LeagueMembership.id, LeagueMembership.user_id).where(
            LeagueMembership.league_id == league_id
        )
    ).all()
    for membership_id, user_id in members:
        if membership_id in resting:
            continue
        service.create_notification(
            user_id=user_id,
            category=NotificationCategory.FORMAZIONE,
            template_key="turni.aperto",
            template_version=1,
            params={
                "league_name": league.name,
                "league_id": str(league.id),
                "number": number,
                **league_round_params(session, league_id, number),
                # Il blocco vero arriva prima del calcio d'inizio, del margine scelto dalla lega.
                "cutoff_iso": lock_at.isoformat() if lock_at is not None else None,
            },
            dedup_key=turn_opened_dedup_key(round_id, user_id),
        )


def _league_admin_user_ids(session: Session, league_id: UUID) -> list[UUID]:
    """Chi amministra la lega: i proprietari (come per «La lega è al completo»)."""
    return list(
        session.scalars(
            select(LeagueMembership.user_id).where(
                LeagueMembership.league_id == league_id,
                LeagueMembership.role == LeagueMemberRole.OWNER,
            )
        ).all()
    )


def moved_fixtures_detected_dedup_key(round_id: UUID, user_id: UUID) -> str:
    return f"moved_fixtures:{round_id}:{user_id}"


def moved_fixtures_decided_dedup_key(round_id: UUID, user_id: UUID) -> str:
    return f"moved_fixtures_decided:{round_id}:{user_id}"


def notify_moved_fixtures_detected(
    session: Session,
    *,
    league_id: UUID,
    round_id: UUID,
    number: int,
    fixtures_label: str,
    deadline_at: datetime,
    now: datetime | None = None,
) -> None:
    """«Partite spostate: scegli cosa fare»: agli admin della lega, una sola volta per caso.

    ``fixtures_label`` nomina le partite («Real Sociedad–Real Madrid, Barcellona–Atletico»);
    ``deadline_at`` è la scadenza della scelta, detta in ore (arrotondate per eccesso).
    Stessa categoria e stesso schema di dedup di ``notify_turn_opened``: un solo avviso per
    caso e admin, qualunque sia il giro che ha rilevato le partite spostate.
    """
    moment = now or datetime.now(UTC)
    league = session.get(League, league_id)
    if league is None:
        return
    seconds_left = (deadline_at - moment).total_seconds()
    hours_left = max(0, int(-(-seconds_left // 3600)))
    service = NotificationService(session)
    for user_id in _league_admin_user_ids(session, league_id):
        service.create_notification(
            user_id=user_id,
            category=NotificationCategory.FORMAZIONE,
            template_key="lega.partite_spostate",
            template_version=1,
            params={
                "league_name": league.name,
                "league_id": str(league.id),
                "number": number,
                **league_round_params(session, league_id, number),
                "fixtures_label": fixtures_label,
                "hours_left": hours_left,
                "deadline_iso": deadline_at.isoformat(),
            },
            dedup_key=moved_fixtures_detected_dedup_key(round_id, user_id),
        )


def notify_moved_fixtures_decided(
    session: Session,
    *,
    league_id: UUID,
    round_id: UUID,
    number: int,
    policy_label: str,
    by_system: bool,
    decided_by_user_id: UUID | None = None,
    decided_by_name: str | None = None,
    replaces_automatic: bool = False,
) -> None:
    """Scelta fatta: «deciso dal sistema» a tutti gli admin, o «scelta fatta» agli altri admin.

    ``replaces_automatic``: l'admin ha scelto dopo che il sistema aveva già applicato la scelta di
    sicurezza («Salta il turno» dopo la scadenza): ha un suo dedup, così gli altri admin ricevono
    anche questo avviso, una sola volta.
    """
    league = session.get(League, league_id)
    if league is None:
        return
    service = NotificationService(session)
    for user_id in _league_admin_user_ids(session, league_id):
        if not by_system and user_id == decided_by_user_id:
            continue
        dedup_key = moved_fixtures_decided_dedup_key(round_id, user_id)
        if replaces_automatic:
            dedup_key = f"{dedup_key}:admin"
        service.create_notification(
            user_id=user_id,
            category=NotificationCategory.FORMAZIONE,
            template_key="lega.partite_spostate_deciso",
            template_version=1,
            params={
                "league_name": league.name,
                "league_id": str(league.id),
                "number": number,
                **league_round_params(session, league_id, number),
                "policy_label": policy_label,
                "by_system": by_system,
                "decided_by_name": decided_by_name,
            },
            dedup_key=dedup_key,
        )


def turn_skipped_by_admin_dedup_key(round_id: UUID, user_id: UUID) -> str:
    return f"turn_skipped_by_admin:{round_id}:{user_id}"


def notify_turn_skipped_by_admin(
    session: Session,
    *,
    league_id: UUID,
    round_id: UUID,
    number: int,
) -> None:
    """«Turno N saltato»: a tutti i membri della lega.

    Una sola volta per turno e membro (dedup), qualunque cosa riprovi a mandarla. Il link porta
    a Turni. Il turno non si gioca e non conta per nessuno; non scala nessuna giornata.
    """
    league = session.get(League, league_id)
    if league is None:
        return
    service = NotificationService(session)
    for user_id in _member_user_ids(session, league_id):
        service.create_notification(
            user_id=user_id,
            category=NotificationCategory.FORMAZIONE,
            template_key="turni.saltato_admin",
            template_version=1,
            params={
                "league_name": league.name,
                "league_id": str(league.id),
                "number": number,
                **league_round_params(session, league_id, number),
            },
            dedup_key=turn_skipped_by_admin_dedup_key(round_id, user_id),
        )


def notify_turns_locking_soon(session: Session, *, now: datetime | None = None) -> int:
    """Batch: avvisa "Turno aperto" per i turni aperti il cui blocco è entro un giorno."""
    from database.enums import FantasyTurnStatus
    from fantasy_turns.models import FantasyRound

    moment = now or datetime.now(UTC)
    # Il margine di lega anticipa il blocco: si guarda un po' oltre e si filtra in notify.
    rounds = session.scalars(
        select(FantasyRound).where(
            FantasyRound.status == FantasyTurnStatus.OPEN,
            FantasyRound.cutoff_at.is_not(None),
            FantasyRound.cutoff_at > moment,
            FantasyRound.cutoff_at <= moment + TURN_NOTIFY_WINDOW + timedelta(days=1),
        )
    ).all()
    for fantasy_round in rounds:
        notify_turn_opened(
            session,
            league_id=fantasy_round.league_id,
            round_id=fantasy_round.id,
            number=fantasy_round.number,
            cutoff_at=fantasy_round.cutoff_at,
            now=moment,
        )
    return len(rounds)
