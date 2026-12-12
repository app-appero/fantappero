"""Versioned in-app notification template registry (EP09-01).

Each template is keyed by ``(template_key, template_version)`` so a stored
notification always renders the same content it was created with, even if a
newer template version is registered later. EP09-02/03/04 add their own
templates here as they wire real triggers (kickoff reminders, market/result
events); EP09-01 only ships the registry itself plus one generic system
template used to exercise the platform end-to-end.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime
from zoneinfo import ZoneInfo

from app.text_credits import credits_text
from notifications.absence_text import is_absence_reason, italian_absence_text

NotificationParams = dict[str, object]

_MONTHS_IT = ("gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic")


@dataclass(frozen=True)
class NotificationContent:
    title: str
    body: str
    deep_link: str | None = None


NotificationRenderer = Callable[[NotificationParams], NotificationContent]

_TEMPLATES: dict[tuple[str, int], NotificationRenderer] = {}


def register_template(
    template_key: str, version: int
) -> Callable[[NotificationRenderer], NotificationRenderer]:
    def _decorator(renderer: NotificationRenderer) -> NotificationRenderer:
        _TEMPLATES[(template_key, version)] = renderer
        return renderer

    return _decorator


def render_notification(
    template_key: str, template_version: int, params: NotificationParams
) -> NotificationContent:
    renderer = _TEMPLATES.get((template_key, template_version))
    if renderer is None:
        msg = f"Nessun template registrato per {template_key} v{template_version}"
        raise KeyError(msg)
    return renderer(params)


def _league_round(params: NotificationParams) -> int | None:
    """«Giornata» della lega del turno citato, se nota (parametro ``league_round_number``)."""
    value = params.get("league_round_number")
    if isinstance(value, int) and not isinstance(value, bool) and value > 0:
        return value
    return None


def _is_league_round_text(params: NotificationParams) -> bool:
    """Vero se ``_turn_text`` scrive «giornata» (femminile) invece di «turno» (maschile)."""
    number = params.get("round_number", params.get("number"))
    return number is not None and _league_round(params) is not None


def _turn_text(params: NotificationParams, *, capital: bool = False, article: bool = False) -> str:
    """Come i messaggi citano un turno: «Giornata 2 (turno europeo 13)» se la lega ha una giornata
    per quel turno (come sito e app), altrimenti «turno 13». ``capital``: iniziale maiuscola;
    ``article``: con l'articolo («La giornata 2 (…)» / «Il turno 13»), per le frasi che lo usano.
    Il numero è ``round_number`` (promemoria, omologazione) o ``number`` (turno aperto, saltato,
    partite spostate)."""
    number = params.get("round_number", params.get("number"))
    league_round = _league_round(params)
    if league_round is not None and number is not None:
        text = f"giornata {league_round} (turno europeo {number})"
        noun_article = "la"
    else:
        text = f"turno {number}"
        noun_article = "il"
    if article:
        text = f"{noun_article} {text}"
    return text[0].upper() + text[1:] if capital else text


def _league_link(path: str, params: NotificationParams) -> str:
    """Aggiunge ``lega=<id>`` al link, così chi è in più leghe apre quella giusta."""
    league_id = params.get("league_id")
    if not league_id:
        return path
    separator = "&" if "?" in path else "?"
    return f"{path}{separator}lega={league_id}"


def _league_body(body: str, params: NotificationParams) -> str:
    """Prefissa il nome della lega al testo: «Lega» · …"""
    name = params.get("league_name")
    return f"«{name}» · {body}" if name and body else body


@register_template("sistema.generico", 1)
def _render_sistema_generico(params: NotificationParams) -> NotificationContent:
    title = str(params.get("title", "Notifica"))
    body = str(params.get("body", ""))
    deep_link = params.get("deep_link")
    return NotificationContent(
        title=title,
        body=body,
        deep_link=str(deep_link) if deep_link is not None else None,
    )


@register_template("sistema.invito_lega", 1)
def _render_sistema_invito_lega(params: NotificationParams) -> NotificationContent:
    """Invito nominativo ricevuto (EP13-P07).

    Il deep link porta agli inviti, non alla lega: finché l'invito non è
    accettato il destinatario non ha accesso alla lega.
    """
    league_name = params.get("league_name", "una lega")
    inviter = params.get("inviter_name")
    body = (
        f"{inviter} ti ha invitato a «{league_name}»."
        if inviter
        else f"Hai ricevuto un invito per «{league_name}»."
    )
    return NotificationContent(
        title="Nuovo invito a una lega",
        body=f"{body} Accetta o rifiuta dagli inviti ricevuti.",
        deep_link="/inviti",
    )


@register_template("sistema.invito_lega_esito", 1)
def _render_sistema_invito_lega_esito(params: NotificationParams) -> NotificationContent:
    """Esito di un invito nominativo per chi l'ha inviato (EP13-P07)."""
    league_name = params.get("league_name", "una lega")
    coach_name = params.get("coach_name", "Il fantallenatore invitato")
    if params.get("outcome") == "accepted":
        return NotificationContent(
            title="Invito accettato",
            body=f"{coach_name} ha accettato l'invito a «{league_name}».",
            deep_link=_league_link("/fantallenatori", params),
        )
    return NotificationContent(
        title="Invito rifiutato",
        body=f"{coach_name} ha rifiutato l'invito a «{league_name}».",
        deep_link=_league_link("/fantallenatori", params),
    )


@register_template("formazione.scadenza_turno", 1)
def _render_formazione_scadenza_turno(params: NotificationParams) -> NotificationContent:
    cutoff_local = params.get("cutoff_local")
    return NotificationContent(
        title="Scadenza formazione in arrivo",
        body=_league_body(
            f"{_turn_text(params, capital=True, article=True)} chiude alle {cutoff_local}. "
            "Salva la formazione prima del fischio d'inizio.",
            params,
        ),
        deep_link=_league_link("/formazione", params),
    )


@register_template("formazione.blocco_imminente", 1)
def _render_formazione_blocco_imminente(params: NotificationParams) -> NotificationContent:
    """Prossimo istante di lock progressivo (non lo stesso di scadenza_turno,
    che è il cutoff del turno): può riguardare uno o più calciatori insieme
    (stesso kickoff). Riusa il conteggio già calcolato dal chiamante —
    nessun nome di calciatore, solo quanti."""
    kickoff_local = params.get("kickoff_local")
    player_count = int(params.get("player_count") or 1)
    subject = "1 calciatore" if player_count == 1 else f"{player_count} calciatori"
    verb = "si blocca" if player_count == 1 else "si bloccano"
    pronoun = "il suo" if player_count == 1 else "il loro"
    return NotificationContent(
        title="Blocco formazione in arrivo",
        body=_league_body(
            f"Tra poco {verb} {subject} della tua formazione: "
            f"{pronoun} turno inizia alle {kickoff_local}.",
            params,
        ),
        deep_link=_league_link("/formazione", params),
    )


@register_template("formazione.scadenza_turno", 2)
def _render_formazione_scadenza_turno_v2(params: NotificationParams) -> NotificationContent:
    """Promemoria del turno con l'orario del primo blocco reale (QA 20-21/11).

    ``lock_local`` è il primo calcio d'inizio del turno meno il margine di blocco della lega
    (decisione del 16/11): la v1 diceva l'orario del calcio d'inizio, un quarto d'ora dopo
    il blocco vero.
    """
    lock_local = params.get("lock_local")
    return NotificationContent(
        title="Scadenza formazione in arrivo",
        body=_league_body(
            f"{_turn_text(params, capital=True)}: la formazione si blocca alle {lock_local}. "
            "Salvala prima del blocco.",
            params,
        ),
        deep_link=_league_link("/formazione", params),
    )


@register_template("formazione.blocco_imminente", 2)
def _render_formazione_blocco_imminente_v2(params: NotificationParams) -> NotificationContent:
    """Prossimo blocco progressivo, con l'orario del blocco vero (QA 20-21/11).

    Il conteggio è sui calciatori della rosa, non della formazione: il blocco vale per ogni
    calciatore della rosa (chi è bloccato non si schiera più né si sposta), e l'avviso serve
    anche a chi non l'ha ancora schierato. ``lock_local`` è il calcio d'inizio meno il margine
    di lega, ``kickoff_time`` l'ora della partita.
    """
    lock_local = params.get("lock_local")
    kickoff_time = params.get("kickoff_time")
    player_count = int(params.get("player_count") or 1)
    single = player_count == 1
    subject = "1 calciatore" if single else f"{player_count} calciatori"
    verb = "si blocca" if single else "si bloccano"
    owner = "sua" if single else "loro"
    if not kickoff_time or str(lock_local).endswith(f" {kickoff_time}"):
        detail = f", al calcio d'inizio della {owner} partita."
    else:
        detail = f": la {owner} partita inizia alle {kickoff_time}."
    return NotificationContent(
        title="Blocco formazione in arrivo",
        body=_league_body(f"{subject} della tua rosa {verb} alle {lock_local}{detail}", params),
        deep_link=_league_link("/formazione", params),
    )


# Percorsi web delle due sotto-schede di Asta: «/mercato» apre invece la scheda Scambi.
_AUCTION_PATH = "/asta"
_LIVE_AUCTION_PATH = "/asta-live"
# Mercato svincolati: la pagina web e la schermata dell'app che lo mostrano.
_WAIVER_PATH = "/svincolati"


@register_template("mercato.esito_busta", 1)
def _render_mercato_esito_busta(params: NotificationParams) -> NotificationContent:
    """Esito di un'offerta a buste chiuse: asta iniziale oppure mercato svincolati.

    ``session_kind`` dice da quale sessione arriva l'offerta. Le notifiche salvate prima
    di questo parametro non lo hanno e restano quelle dell'asta a buste.
    """
    if params.get("session_kind") == "waiver":
        return _render_esito_svincolati(params)
    athlete_name = params.get("athlete_name", "un giocatore")
    if params.get("outcome") == "tiebreak":
        return NotificationContent(
            title="Spareggio aperto",
            body=_league_body(
                f"Parità su {athlete_name}: sei ammesso allo spareggio, hai 24 ore per rilanciare.",
                params,
            ),
            deep_link=_league_link(_AUCTION_PATH, params),
        )
    if params.get("outcome") == "assigned":
        amount = params.get("amount_credits")
        return NotificationContent(
            title="Busta aggiudicata",
            body=_league_body(
                f"Hai aggiudicato {athlete_name} per {credits_text(amount)}.", params
            ),
            deep_link=_league_link(_AUCTION_PATH, params),
        )
    if params.get("tiebreak_cancelled"):
        return NotificationContent(
            title="Spareggio annullato",
            body=_league_body(
                f"Lo spareggio su {athlete_name} è annullato: il calciatore non è più disponibile.",
                params,
            ),
            deep_link=_league_link(_AUCTION_PATH, params),
        )
    if params.get("lost_on_tie"):
        # Spareggio finito di nuovo in parità: vince l'offerta inviata per prima.
        reason = "a parità d'importo nello spareggio vince l'offerta inviata per prima"
    elif params.get("not_assignable"):
        reason = "non è stato possibile assegnarlo (crediti insufficienti o rosa non valida)"
    else:
        reason = "offerta inferiore"
    return NotificationContent(
        title="Busta non aggiudicata",
        body=_league_body(f"Non hai aggiudicato {athlete_name}: {reason}.", params),
        deep_link=_league_link(_AUCTION_PATH, params),
    )


def _render_esito_svincolati(params: NotificationParams) -> NotificationContent:
    """Esito di un'offerta del mercato svincolati: stessi casi dell'asta a buste, con titoli
    e testi propri e il link alla pagina degli svincolati (non all'asta)."""
    athlete_name = params.get("athlete_name", "un giocatore")
    if params.get("outcome") == "tiebreak":
        return NotificationContent(
            title="Spareggio svincolati aperto",
            body=_league_body(
                f"Parità su {athlete_name} negli svincolati: sei ammesso allo spareggio, "
                "hai 24 ore per rilanciare.",
                params,
            ),
            deep_link=_league_link(_WAIVER_PATH, params),
        )
    if params.get("outcome") == "assigned":
        amount = params.get("amount_credits")
        return NotificationContent(
            title="Svincolato aggiudicato",
            body=_league_body(
                f"Hai aggiudicato {athlete_name} dagli svincolati per {credits_text(amount)}.",
                params,
            ),
            deep_link=_league_link(_WAIVER_PATH, params),
        )
    if params.get("tiebreak_cancelled"):
        return NotificationContent(
            title="Spareggio svincolati annullato",
            body=_league_body(
                f"Lo spareggio degli svincolati su {athlete_name} è annullato: "
                "il calciatore non è più disponibile.",
                params,
            ),
            deep_link=_league_link(_WAIVER_PATH, params),
        )
    if params.get("lost_on_tie"):
        reason = "a parità d'importo nello spareggio vince l'offerta inviata per prima"
    elif params.get("not_assignable"):
        reason = (
            "non è stato possibile assegnarlo (crediti insufficienti, giocatore da svincolare "
            "non più in rosa o rosa non valida)"
        )
    else:
        reason = "offerta inferiore"
    return NotificationContent(
        title="Svincolato perso",
        body=_league_body(
            f"Non hai aggiudicato {athlete_name} dagli svincolati: {reason}.", params
        ),
        deep_link=_league_link(_WAIVER_PATH, params),
    )


@register_template("mercato.esito_busta", 2)
def _render_mercato_esito_busta_v2(params: NotificationParams) -> NotificationContent:
    """Come la v1, più il rimborso di chi esce dalla rosa per uno svincolato vinto (24/11).

    Chi lascia il posto è rimborsato come uno svincolo volontario (KI-23):
    ``release_refund_credits`` e ``released_athlete_name`` arrivano solo con un rimborso
    maggiore di 0 e aggiungono «+12 crediti di rimborso per Rossi.» a «Svincolato
    aggiudicato». Senza rimborso, e per ogni altro esito o per l'asta a buste, il testo è
    quello della v1. Push ed email usano titolo e testo salvati con la notifica.
    """
    content = _render_mercato_esito_busta(params)
    refund = params.get("release_refund_credits")
    if (
        params.get("session_kind") != "waiver"
        or params.get("outcome") != "assigned"
        or not isinstance(refund, int)
        or refund <= 0
    ):
        return content
    released = params.get("released_athlete_name") or "il calciatore svincolato"
    return replace(
        content,
        body=f"{content.body} +{credits_text(refund)} di rimborso per {released}.",
    )


@register_template("mercato.asta_live_aggiudicato", 1)
def _render_mercato_asta_live_aggiudicato(params: NotificationParams) -> NotificationContent:
    athlete_name = params.get("athlete_name", "un giocatore")
    amount = params.get("amount_credits")
    return NotificationContent(
        title="Lotto aggiudicato",
        body=_league_body(f"Hai aggiudicato {athlete_name} per {credits_text(amount)}.", params),
        deep_link=_league_link(_LIVE_AUCTION_PATH, params),
    )


@register_template("mercato.asta_live_sorpassato", 1)
def _render_mercato_asta_live_sorpassato(params: NotificationParams) -> NotificationContent:
    """Solo la modalità live può notificare un sorpasso: nelle buste chiuse gli
    importi restano nascosti fino alla risoluzione, quindi non esiste un
    concetto di "sorpasso" da comunicare in tempo reale."""
    athlete_name = params.get("athlete_name", "un giocatore")
    return NotificationContent(
        title="Sei stato sorpassato",
        body=_league_body(f"Un altro fantallenatore ha rilanciato su {athlete_name}.", params),
        deep_link=_league_link(_LIVE_AUCTION_PATH, params),
    )


@register_template("mercato.asta_live_scambio_richiesto", 1)
def _render_mercato_asta_live_scambio_richiesto(params: NotificationParams) -> NotificationContent:
    athlete_name = params.get("athlete_name", "un giocatore")
    return NotificationContent(
        title="Scelta richiesta: rosa al completo",
        body=_league_body(
            f"Hai aggiudicato {athlete_name} ma la tua rosa in quel ruolo è al completo: "
            "scegli chi scambiare.",
            params,
        ),
        deep_link=_league_link(_LIVE_AUCTION_PATH, params),
    )


@register_template("mercato.asta_live_perso", 1)
def _render_mercato_asta_live_perso(params: NotificationParams) -> NotificationContent:
    """Il capofila non ha potuto prendere il calciatore alla chiusura del lotto: il calciatore
    è andato all'offerta successiva valida (``reassigned``) oppure il lotto è passato.

    Con la rosa al completo il motivo può essere anche lo scambio rifiutato
    (``swap_declined``) o non scelto prima della fine della sessione (``session_ended``)."""
    athlete_name = params.get("athlete_name", "un giocatore")
    reason = params.get("reason")
    if reason == "assignment_failed":
        title = "Lotto perso: rosa al completo"
        cause = f"Alla chiusura non c'era posto nella tua rosa per {athlete_name}"
    elif reason == "swap_declined":
        title = "Lotto perso: rosa al completo"
        cause = f"Hai rinunciato allo scambio per {athlete_name} con la rosa al completo"
    elif reason == "session_ended":
        title = "Lotto perso: rosa al completo"
        cause = f"L'asta è terminata prima che scegliessi chi scambiare con {athlete_name}"
    else:
        title = "Lotto perso: crediti insufficienti"
        amount = params.get("amount_credits")
        cause = f"Alla chiusura non avevi più i crediti per {athlete_name} ({credits_text(amount)})"
    outcome = (
        "il calciatore va all'offerta successiva."
        if params.get("reassigned")
        else "nessun'altra offerta valida, il calciatore resta svincolato."
    )
    return NotificationContent(
        title=title,
        body=_league_body(f"{cause}: {outcome}", params),
        deep_link=_league_link(_LIVE_AUCTION_PATH, params),
    )


@register_template("mercato.asta_live_iniziata", 1)
def _render_mercato_asta_live_iniziata(params: NotificationParams) -> NotificationContent:
    return NotificationContent(
        title="Asta a rilanci iniziata",
        body=_league_body(
            "La sessione d'asta a rilanci è aperta: raggiungi la lega per partecipare.", params
        ),
        deep_link=_league_link(_LIVE_AUCTION_PATH, params),
    )


_TRADE_STATUS_MESSAGES: dict[str, tuple[str, str]] = {
    "proposed": (
        "Nuova proposta di scambio",
        "Hai ricevuto una proposta di scambio. Aprila dal mercato.",
    ),
    "accepted": ("Scambio accettato", "La tua proposta di scambio è stata accettata."),
    "pending_approval": (
        "Scambio in attesa di approvazione",
        "Lo scambio accettato è in attesa di approvazione dell'amministratore.",
    ),
    "rejected": ("Scambio rifiutato", "La tua proposta di scambio è stata rifiutata."),
    "countered": ("Controproposta ricevuta", "Hai ricevuto una controproposta di scambio."),
    "executed": ("Scambio approvato", "Lo scambio è stato approvato ed eseguito."),
    "rejected_by_admin": (
        "Scambio rifiutato dall'amministratore",
        "Lo scambio approvato dalle parti è stato rifiutato dall'amministratore.",
    ),
}


@register_template("mercato.scambio", 1)
def _render_mercato_scambio(params: NotificationParams) -> NotificationContent:
    status = str(params.get("status"))
    title, body = _TRADE_STATUS_MESSAGES.get(status, ("Aggiornamento scambio", "Stato aggiornato."))
    proposal_id = params.get("proposal_id")
    deep_link = f"/mercato?scambio={proposal_id}" if proposal_id else "/mercato"
    return NotificationContent(
        title=title,
        body=_league_body(body, params),
        deep_link=_league_link(deep_link, params),
    )


@register_template("risultati.omologazione", 1)
def _render_risultati_omologazione(params: NotificationParams) -> NotificationContent:
    verb = "stata omologata" if _is_league_round_text(params) else "stato omologato"
    return NotificationContent(
        title="Turno omologato",
        body=_league_body(
            f"{_turn_text(params, capital=True, article=True)} è {verb}: "
            "il risultato è definitivo.",
            params,
        ),
        deep_link=_league_link("/classifica", params),
    )


@register_template("risultati.omologazione", 2)
def _render_risultati_omologazione_v2(params: NotificationParams) -> NotificationContent:
    """Come la v1, più il turno iniziato prima della creazione della lega (24/11).

    Quel turno non ha scontri diretti: «il risultato è definitivo» e il link alla classifica
    non dicevano nulla.
    """
    if not params.get("before_league_creation"):
        return _render_risultati_omologazione(params)
    verb = "conclusa" if _is_league_round_text(params) else "concluso"
    return NotificationContent(
        title="Turno concluso",
        body=_league_body(
            f"{_turn_text(params, capital=True, article=True)} è {verb}. "
            "La lega è nata a turno già iniziato: "
            "nessuno scontro diretto, la classifica non cambia.",
            params,
        ),
        deep_link=_league_link("/turni", params),
    )


@register_template("risultati.correzione", 1)
def _render_risultati_correzione(params: NotificationParams) -> NotificationContent:
    verb = "stata riaperta" if _is_league_round_text(params) else "stato riaperto"
    return NotificationContent(
        title="Correzione al turno omologato",
        body=_league_body(
            f"{_turn_text(params, capital=True, article=True)} è {verb} per una correzione: "
            "il punteggio sarà ricalcolato.",
            params,
        ),
        deep_link=_league_link("/classifica", params),
    )


def _live_content(title_fmt: str, body_fmt: str, params: NotificationParams) -> NotificationContent:
    minute = params.get("minute")
    suffix = f" al {minute}'" if minute is not None else ""
    player = params.get("player", "Un tuo giocatore")
    return NotificationContent(
        title=title_fmt,
        body=body_fmt.format(player=player, suffix=suffix),
        deep_link=_league_link("/turni", params),
    )


@register_template("risultati.gol", 1)
def _render_risultati_gol(params: NotificationParams) -> NotificationContent:
    return _live_content("Gol!", "{player} ha segnato{suffix}.", params)


@register_template("risultati.espulsione", 1)
def _render_risultati_espulsione(params: NotificationParams) -> NotificationContent:
    return _live_content("Espulsione", "{player} è stato espulso{suffix}.", params)


@register_template("risultati.infortunio", 1)
def _render_risultati_infortunio(params: NotificationParams) -> NotificationContent:
    return _live_content("Giocatore infortunato", "{player} risulta infortunato.", params)


@register_template("risultati.squalifica", 1)
def _render_risultati_squalifica(params: NotificationParams) -> NotificationContent:
    return _live_content("Giocatore squalificato", "{player} risulta squalificato.", params)


# -- Versione 2: testi specifici (chi, cosa, dove) -------------------------------------------------


def _join(*parts: object, sep: str = " · ") -> str:
    return sep.join(str(part) for part in parts if part)


def _minute_suffix(params: NotificationParams) -> str:
    minute = params.get("minute")
    return f" al {minute}'" if minute is not None else ""


def _match_line(params: NotificationParams) -> str:
    """«Inter–Juventus 1–0» (solo ciò che si conosce)."""
    return _join(params.get("fixture_label"), params.get("score_label"), sep=" ")


def _team_note(params: NotificationParams) -> str:
    team = params.get("team_name")
    return f"nel tuo {team}" if team else ""


def _live_content_v2(
    title: str, detail: str, params: NotificationParams, *, deep_link: str = "/turni"
) -> NotificationContent:
    """``deep_link`` è il fallback: se il produttore (``notifications/match_
    events.py``) è riuscito a risalire allo scontro H2H del destinatario
    (TASK4) lo passa già risolto in ``params["deep_link"]`` e questo vince
    sul generico ``/turni``/``/formazione`` passato come default qui sotto."""
    body = _join(
        _match_line(params) and f"{_match_line(params)}{detail}" or detail.lstrip(" ·"),
        _team_note(params),
    )
    return NotificationContent(
        title=title, body=body, deep_link=_resolved_deep_link(params, deep_link)
    )


def _resolved_deep_link(params: NotificationParams, fallback: str) -> str:
    """Il link già risolto dal produttore (scontro H2H del destinatario) o ``fallback``,
    sempre con ``?lega=`` per chi è in più leghe."""
    resolved = params.get("deep_link")
    return _league_link(
        str(resolved) if isinstance(resolved, str) and resolved else fallback, params
    )


def _player(params: NotificationParams) -> str:
    return str(params.get("player", "Un tuo giocatore"))


@register_template("risultati.gol", 2)
def _render_risultati_gol_v2(params: NotificationParams) -> NotificationContent:
    return _live_content_v2(f"Gol di {_player(params)}", _minute_suffix(params), params)


@register_template("risultati.assist", 1)
def _render_risultati_assist(params: NotificationParams) -> NotificationContent:
    scorer = params.get("scorer")
    detail = f" · assist per il gol di {scorer}" if scorer else " · assist"
    return _live_content_v2(f"Assist di {_player(params)}", detail, params)


def _retracted_content(title: str, subject: str, params: NotificationParams) -> NotificationContent:
    """«Gol annullato» / «Assist annullato»: dice cosa è stato tolto, il motivo solo se noto
    (``reason``, già in italiano) e a quale squadra. Stesso tipo e stesso link delle notifiche
    di partita (schermata «Partita» dello scontro): niente campi nuovi per l'app già installata."""
    reason = params.get("reason")
    team = params.get("team_name")
    body = (
        f"{subject} è stato annullato"
        + (f" ({reason})" if reason else "")
        + ". Il bonus è stato tolto"
        + (f" a {team}" if team else "")
        + "."
    )
    return NotificationContent(
        title=title, body=body, deep_link=_resolved_deep_link(params, "/turni")
    )


def _with_club(subject: str, params: NotificationParams) -> str:
    club = params.get("club_name")
    return f"{subject} ({club})" if club else subject


@register_template("risultati.gol_annullato", 1)
def _render_risultati_gol_annullato(params: NotificationParams) -> NotificationContent:
    return _retracted_content(
        "Gol annullato", _with_club(f"Il gol di {_player(params)}", params), params
    )


@register_template("risultati.assist_annullato", 1)
def _render_risultati_assist_annullato(params: NotificationParams) -> NotificationContent:
    scorer = params.get("scorer")
    subject = _with_club(f"L'assist di {_player(params)}", params)
    return _retracted_content(
        "Assist annullato", f"{subject} sul gol di {scorer}" if scorer else subject, params
    )


@register_template("risultati.ammonizione", 1)
def _render_risultati_ammonizione(params: NotificationParams) -> NotificationContent:
    return _live_content_v2(
        f"Ammonito {_player(params)}", f" · giallo{_minute_suffix(params)}", params
    )


@register_template("risultati.espulsione", 2)
def _render_risultati_espulsione_v2(params: NotificationParams) -> NotificationContent:
    return _live_content_v2(
        f"Espulso {_player(params)}", f" · rosso{_minute_suffix(params)}", params
    )


@register_template("risultati.sostituzione", 1)
def _render_risultati_sostituzione(params: NotificationParams) -> NotificationContent:
    out_player = params.get("player_out", "un giocatore")
    in_player = params.get("player_in", "un compagno")
    return _live_content_v2(
        f"Esce {out_player}, entra {in_player}", f" · cambio{_minute_suffix(params)}", params
    )


@register_template("risultati.infortunio", 2)
def _render_risultati_infortunio_v2(params: NotificationParams) -> NotificationContent:
    return _live_content_v2(
        f"Infortunio per {_player(params)}",
        " · controlla la formazione",
        params,
        deep_link="/formazione",
    )


@register_template("risultati.squalifica", 2)
def _render_risultati_squalifica_v2(params: NotificationParams) -> NotificationContent:
    return _live_content_v2(
        f"{_player(params)} squalificato", " · non schierarlo", params, deep_link="/formazione"
    )


#: Stati che non dicono quando torna: dopo la traduzione non si scrive «Ritorno previsto: Fuori».
_NO_RETURN_INFO = frozenset(
    {
        "dubbio",
        "fuori",
        "assente",
        "infortunato",
        "indisponibile",
        "squalificato",
        "espulso",
        "malattia",
        "motivi personali",
        "rientro non noto",
    }
)


def _is_injury_reason(text: str) -> bool:
    """Il motivo dell'infortunio («Muscle Injury», «Knee Surgery», «Broken Leg»), non il rientro.

    Stessa regola di ``absence_type_and_label`` in ``sports_data/predicted/sportapi_parse.py``:
    SportAPI7 manda il motivo nello stesso campo in cui FotMob manda il rientro (QA 11/12)."""
    lowered = text.strip().lower()
    return "injury" in lowered or "surgery" in lowered or lowered == "broken leg"


def _return_sentence(params: NotificationParams) -> str:
    """«Ritorno previsto: metà dicembre 2026.» dal testo del fornitore (``absence_label``),
    tradotto come sul sito e nell'app. Vuoto se il fornitore non dice nulla sul rientro o se il
    testo è il motivo dell'infortunio rimasto in inglese («Muscle Injury»): niente «Ritorno
    previsto: muscle Injury». «Season ending injury» si traduce e resta un rientro."""
    raw = params["absence_label"] if isinstance(params.get("absence_label"), str) else None
    text = italian_absence_text(raw)
    if (
        text is None
        or text.lower() in _NO_RETURN_INFO
        or _is_injury_reason(text)
        or is_absence_reason(raw)
    ):
        return ""
    if text[:1].isupper() and text[1:2].islower():
        text = text[0].lower() + text[1:]
    return f"Ritorno previsto: {text}."


@register_template("risultati.infortunio", 3)
def _render_risultati_infortunio_v3(params: NotificationParams) -> NotificationContent:
    """Infortunio di un calciatore in rosa saputo dalle probabili formazioni, anche in
    settimana (29/11): «A. Neri (Inter) è infortunato. Ritorno previsto: metà dicembre 2026.
    Controlla la formazione del tuo Rossi FC.» La v2 (disponibilità del fornitore) resta com'era."""
    club = params.get("club_name")
    team = params.get("team_name")
    sentences = [
        f"{_player(params)}{f' ({club})' if club else ''} è infortunato.",
        _return_sentence(params),
        f"Controlla la formazione del tuo {team}." if team else "Controlla la formazione.",
    ]
    return NotificationContent(
        title=f"Infortunio per {_player(params)}",
        body=" ".join(sentence for sentence in sentences if sentence),
        deep_link=_resolved_deep_link(params, "/formazione"),
    )


#: Quanti nomi per gruppo nel testo delle formazioni ufficiali, poi «e altri N».
_LINEUP_NAMES_PER_GROUP = 5


def _lineup_group(one: str, many: str, names: object) -> str:
    """«titolari A, B, C» (al massimo 5 nomi, poi «e altri N»); vuoto se non ci sono nomi."""
    if not isinstance(names, list) or not names:
        return ""
    shown = ", ".join(str(name) for name in names[:_LINEUP_NAMES_PER_GROUP])
    hidden = len(names) - _LINEUP_NAMES_PER_GROUP
    if hidden > 0:
        shown += " e un altro" if hidden == 1 else f" e altri {hidden}"
    return f"{one if len(names) == 1 else many} {shown}"


@register_template("risultati.formazioni_ufficiali", 1)
def _render_risultati_formazioni_ufficiali(params: NotificationParams) -> NotificationContent:
    """«Formazioni ufficiali: Inter–Genoa» · «Nel tuo Rossi FC: titolari A, B · panchina C ·
    non convocato D.» Solo i calciatori del destinatario, i gruppi vuoti non si scrivono."""
    match = params.get("fixture_label")
    team = params.get("team_name")
    groups = _join(
        _lineup_group("titolare", "titolari", params.get("starters")),
        _lineup_group("panchina", "panchina", params.get("bench")),
        _lineup_group("non convocato", "non convocati", params.get("absent")),
    )
    lead = f"Nel tuo {team}" if team else "Nella tua squadra"
    return NotificationContent(
        title=f"Formazioni ufficiali: {match}" if match else "Formazioni ufficiali",
        body=f"{lead}: {groups}." if groups else "Sono uscite le formazioni ufficiali.",
        deep_link=_resolved_deep_link(params, "/turni"),
    )


def _credits(value: object) -> str:
    return f"{value} cr." if value else ""


def _names(value: object) -> str:
    if isinstance(value, list):
        return " + ".join(str(name) for name in value)
    return ""


_TRADE_V2_TITLES: dict[str, str] = {
    "proposed": "{team} ti propone uno scambio",
    "accepted": "{team} ha accettato lo scambio",
    "rejected": "{team} ha rifiutato lo scambio",
    "countered": "{team} ti ha fatto una controproposta",
    "pending_approval": "Scambio con {team} in attesa dell'amministratore",
    "admin_review": "Scambio tra {team} e {second_team} da approvare",
    "cancelled": "{team} ha annullato la proposta di scambio",
    "expired": "La proposta di scambio con {team} è scaduta",
    "no_longer_valid": (
        "La proposta di scambio con {team} non è più valida: un calciatore non è più in rosa"
    ),
    "executed": "Scambio con {team} approvato",
    "rejected_by_admin": "Scambio con {team} rifiutato dall'amministratore",
}


@register_template("mercato.scambio", 2)
def _render_mercato_scambio_v2(params: NotificationParams) -> NotificationContent:
    status = str(params.get("status"))
    team = str(params.get("other_team", "Un altro fantallenatore"))
    second_team = str(params.get("second_team", "un altro fantallenatore"))
    title_key = (
        "no_longer_valid" if status == "expired" and params.get("no_longer_valid") else status
    )
    title = _TRADE_V2_TITLES.get(title_key, "Aggiornamento scambio").format(
        team=team, second_team=second_team
    )
    gives = _join(_names(params.get("offered")), _credits(params.get("offered_credits")), sep=" + ")
    asks = _join(
        _names(params.get("requested")), _credits(params.get("requested_credits")), sep=" + "
    )
    # «offered» è ciò che dà chi ha proposto: per chi riceve è ciò che riceve.
    if status in ("proposed", "countered"):
        body = _join(
            f"Offre {gives}" if gives else "",
            f"chiede {asks}" if asks else "",
            f"scade {params['expires_label']}"
            if status == "proposed" and params.get("expires_label")
            else "",
        )
    else:
        # Esiti (accettato, rifiutato, annullato, scaduto…): il testo deve valere per
        # entrambe le parti, quindi non dice chi offre e chi chiede.
        body = _join(
            f"Scambio: {gives}" if gives else "",
            f"contro {asks}" if asks else "",
        )
    proposal_id = params.get("proposal_id")
    deep_link = f"/mercato?scambio={proposal_id}" if proposal_id else "/mercato"
    return NotificationContent(
        title=title,
        body=_league_body(body or "Apri Scambi per i dettagli.", params),
        deep_link=_league_link(deep_link, params),
    )


@register_template("mercato.sostituto_scambio", 1)
def _render_mercato_sostituto_scambio(params: NotificationParams) -> NotificationContent:
    """Uno scambio diventato effettivo ha lasciato la rosa sotto la misura (1.5, 25/11).

    La squadra deve scegliere il sostituto dagli svincolati, al suo Valore: il link apre la
    scelta (``?sostituto=1``) nella lega dello scambio.
    """
    team = params.get("other_team")
    missing = str(params.get("missing_label") or "un calciatore")
    many = int(params.get("count") or 1) > 1
    done = f"Scambio con {team} fatto" if team else "Scambio fatto"
    pick = (
        "Sceglili dagli svincolati, al loro Valore, per schierare la formazione."
        if many
        else "Sceglilo dagli svincolati, al suo Valore, per schierare la formazione."
    )
    verb = "ti mancano" if many else "ti manca"
    return NotificationContent(
        title="Scegli il sostituto dopo lo scambio",
        body=_league_body(f"{done}: {verb} {missing}. {pick}", params),
        deep_link=_league_link("/rosa?sostituto=1", params),
    )


@register_template("lega.nuovo_membro", 1)
def _render_lega_nuovo_membro(params: NotificationParams) -> NotificationContent:
    """Un partecipante è entrato nella lega: arriva ai proprietari."""
    return NotificationContent(
        title="Nuovo partecipante in lega",
        body=_league_body(f"{params.get('member_name') or 'Qualcuno'} è entrato in lega.", params),
        deep_link=_league_link("/fantallenatori", params),
    )


@register_template("lega.al_completo", 1)
def _render_lega_al_completo(params: NotificationParams) -> NotificationContent:
    """Tutti i posti sono occupati: arriva agli amministratori, che aprono il mercato (20/11)."""
    return NotificationContent(
        title="La lega è al completo: puoi aprire il mercato",
        body=_league_body(
            "Tutti i posti sono occupati. Apri il mercato da Amministrazione lega.", params
        ),
        deep_link=_league_link("/lega/amministrazione", params),
    )


@register_template("lega.attivata", 1)
def _render_lega_attivata(params: NotificationParams) -> NotificationContent:
    """La lega è partita: arriva a tutti i partecipanti."""
    return NotificationContent(
        title="La lega è partita",
        body=_league_body("La stagione è iniziata: controlla la rosa e la formazione.", params),
        deep_link=_league_link("/", params),
    )


@register_template("lega.eliminata", 1)
def _render_lega_eliminata(params: NotificationParams) -> NotificationContent:
    """La lega è stata eliminata da un operatore o dal suo amministratore."""
    name = params.get("league_name")
    # «by_league_admin» c'è solo quando l'ha eliminata l'amministratore della lega (QA 19/11);
    # senza il parametro (eliminazione da operatore) il testo resta «dall'amministrazione».
    by = (
        "dall'amministratore della lega"
        if params.get("by_league_admin")
        else "dall'amministrazione"
    )
    return NotificationContent(
        title="Lega eliminata",
        body=f"La lega {name} è stata eliminata {by}."
        if name
        else f"Una tua lega è stata eliminata {by}.",
        deep_link="/",
    )


@register_template("turni.aperto", 1)
def _render_turni_aperto(params: NotificationParams) -> NotificationContent:
    """Un turno si è aperto: si può schierare la formazione."""
    number = params.get("number")
    cutoff = params.get("cutoff_iso")
    opened = "aperta" if _is_league_round_text(params) else "aperto"
    suffix = ""
    if isinstance(cutoff, str) and cutoff:
        try:
            local = datetime.fromisoformat(cutoff).astimezone(ZoneInfo("Europe/Rome"))
            suffix = f" Blocco il {local.day} {_MONTHS_IT[local.month - 1]} alle {local:%H:%M}."
        except ValueError:
            suffix = ""
    return NotificationContent(
        title=f"{_turn_text(params, capital=True)} {opened}"
        if number is not None
        else "Nuovo turno aperto",
        body=_league_body(f"Schiera la formazione.{suffix}", params),
        deep_link=_league_link("/formazione", params),
    )


@register_template("turni.saltato_admin", 1)
def _render_turni_saltato_admin(params: NotificationParams) -> NotificationContent:
    """L'admin ha saltato un turno per le partite spostate: non si gioca e non conta per nessuno."""
    number = params.get("number")
    turn = _turn_text(params, capital=True) if number is not None else "Un turno"
    skipped = "saltata" if _is_league_round_text(params) else "saltato"
    return NotificationContent(
        title=f"{turn} {skipped}",
        body=_league_body(
            "Per le partite spostate l'admin ha deciso di saltare il turno: "
            "non si gioca e non conta per nessuno.",
            params,
        ),
        deep_link=_league_link("/turni", params),
    )


def _hours_left_text(hours: object) -> str:
    """«entro 5 ore», «entro 1 ora», «a momenti»: quanto manca alla scadenza della scelta."""
    if not isinstance(hours, int) or hours <= 0:
        return "a momenti"
    return "entro 1 ora" if hours == 1 else f"entro {hours} ore"


@register_template("lega.partite_spostate", 1)
def _render_lega_partite_spostate(params: NotificationParams) -> NotificationContent:
    """Il fornitore ha spostato partite fuori dal turno: l'admin della lega sceglie (2/12/2026)."""
    number = params.get("number")
    fixtures = params.get("fixtures_label")
    turn = _turn_text(params, capital=True) if number is not None else "Un turno"
    what = f": {fixtures}" if fixtures else ""
    return NotificationContent(
        title="Partite spostate: scegli cosa fare",
        body=_league_body(
            f"{turn}, partite spostate fuori dalle date del turno{what}. "
            f"Scegli {_hours_left_text(params.get('hours_left'))}: "
            "se non scegli, i giocatori di quelle partite non si potranno schierare.",
            params,
        ),
        # `vai=partite-spostate`: il sito porta la scheda delle scelte in vista.
        deep_link=_league_link("/lega/amministrazione?vai=partite-spostate", params),
    )


@register_template("lega.partite_spostate_deciso", 1)
def _render_lega_partite_spostate_deciso(params: NotificationParams) -> NotificationContent:
    """La scelta sulle partite spostate è stata fatta, dal sistema o da un altro admin."""
    number = params.get("number")
    turn = _turn_text(params, capital=True) if number is not None else "Il turno"
    label = params.get("policy_label")
    if params.get("by_system"):
        return NotificationContent(
            title="Partite spostate: deciso dal sistema",
            body=_league_body(f"{turn}: nessuno ha scelto in tempo, vale «{label}».", params),
            deep_link=_league_link("/lega/amministrazione", params),
        )
    who = params.get("decided_by_name") or "Un altro admin"
    return NotificationContent(
        title="Partite spostate: scelta fatta",
        body=_league_body(f"{turn}: {who} ha scelto «{label}».", params),
        deep_link=_league_link("/lega/amministrazione", params),
    )


@register_template("sistema.richiesta_tester", 1)
def _render_sistema_richiesta_tester(params: NotificationParams) -> NotificationContent:
    """Nuova richiesta di accesso al pilota: arriva SOLO agli operatori."""
    return NotificationContent(
        title="Nuova richiesta di accesso al pilota",
        body=f"{params.get('name') or 'Qualcuno'} ({params.get('email')}) chiede di partecipare.",
        deep_link="/admin/utenti",
    )


@register_template("sistema.feedback_utente", 1)
def _render_sistema_feedback_utente(params: NotificationParams) -> NotificationContent:
    """Nuova segnalazione utente: arriva SOLO agli operatori (vedi `feedback.service`)."""
    author = str(params.get("author") or "Un utente")
    category = str(params.get("category") or "bug")
    label = {"bug": "bug", "suggerimento": "suggerimento", "altro": "segnalazione"}.get(
        category, "segnalazione"
    )
    excerpt = str(params.get("excerpt") or "")
    suffix = " (con allegato)" if params.get("has_media") else ""
    return NotificationContent(
        title=f"Nuovo {label} da {author}",
        body=f"{excerpt}{suffix}".strip(),
        deep_link="/admin/feedback",
    )


@register_template("sistema.feedback_stato", 1)
def _render_sistema_feedback_stato(params: NotificationParams) -> NotificationContent:
    """La segnalazione dell'utente ha cambiato stato: arriva SOLO a chi l'ha scritta."""
    status = str(params.get("status") or "")
    title = {
        "in_review": "Stiamo guardando la tua segnalazione",
        "resolved": "La tua segnalazione è stata risolta",
        "dismissed": "La tua segnalazione è stata chiusa",
    }.get(status, "Aggiornamento sulla tua segnalazione")
    excerpt = str(params.get("excerpt") or "")
    return NotificationContent(
        title=title,
        body=f"«{excerpt}»" if excerpt else "",
        deep_link="/feedback",
    )


def _display_version_name(version_name: str) -> str:
    """Come l'avviso nell'app (``displayAppVersionName``): «1.4.0» → «1.4», «1.4.1» resta."""
    parts = version_name.strip().split(".")
    while len(parts) > 2 and parts[-1] == "0":
        parts.pop()
    return ".".join(parts)


@register_template("sistema.versione_app", 1)
def _render_sistema_versione_app(params: NotificationParams) -> NotificationContent:
    """Nuova versione dell'app annunciata dall'operatore (release 1.4, Rosario 23/11).

    Il link è quello di download dell'APK (https): l'app 1.4 lo apre al tocco, il sito lo
    mostra nell'elenco.
    """
    name = _display_version_name(str(params.get("version_name") or ""))
    message = str(params.get("message") or "").strip()
    hint = "Apri la notifica per scaricare l'aggiornamento."
    link = params.get("download_url")
    return NotificationContent(
        title=f"È disponibile la versione {name} dell'app"
        if name
        else "È disponibile una nuova versione dell'app",
        body=f"{message} {hint}" if message else hint,
        deep_link=str(link) if link else None,
    )
