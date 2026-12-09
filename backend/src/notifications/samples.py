"""Notifiche di prova: un esempio per ogni tipo, per vedere testi, icone e push senza aspettare un evento."""  # noqa: E501

from __future__ import annotations

from dataclasses import dataclass

from database.enums import NotificationCategory


@dataclass(frozen=True)
class SampleNotification:
    key: str
    category: NotificationCategory
    template_key: str
    template_version: int
    params: dict[str, object]


_MATCH = {"fixture_label": "Inter–Juventus", "score_label": "1–0", "team_name": "La tua squadra"}

SAMPLES: tuple[SampleNotification, ...] = (
    SampleNotification(
        "gol",
        NotificationCategory.RISULTATI,
        "risultati.gol",
        2,
        {**_MATCH, "player": "Lautaro Martinez", "minute": 23},
    ),
    SampleNotification(
        "assist",
        NotificationCategory.RISULTATI,
        "risultati.assist",
        1,
        {**_MATCH, "player": "Dumfries", "scorer": "Lautaro Martinez", "minute": 23},
    ),
    SampleNotification(
        "gol-annullato",
        NotificationCategory.RISULTATI,
        "risultati.gol_annullato",
        1,
        {**_MATCH, "player": "Lautaro Martinez", "club_name": "Inter", "reason": "fuorigioco"},
    ),
    SampleNotification(
        "assist-annullato",
        NotificationCategory.RISULTATI,
        "risultati.assist_annullato",
        1,
        {
            **_MATCH,
            "player": "Dumfries",
            "club_name": "Inter",
            "scorer": "Lautaro Martinez",
            "reason": "fuorigioco",
        },
    ),
    SampleNotification(
        "ammonizione",
        NotificationCategory.RISULTATI,
        "risultati.ammonizione",
        1,
        {**_MATCH, "player": "Barella", "minute": 41},
    ),
    SampleNotification(
        "espulsione",
        NotificationCategory.RISULTATI,
        "risultati.espulsione",
        2,
        {**_MATCH, "player": "Bastoni", "minute": 61},
    ),
    SampleNotification(
        "sostituzione",
        NotificationCategory.RISULTATI,
        "risultati.sostituzione",
        1,
        {**_MATCH, "player_out": "Leao", "player_in": "Chiesa", "minute": 70},
    ),
    SampleNotification(
        "infortunio",
        NotificationCategory.RISULTATI,
        "risultati.infortunio",
        2,
        {"player": "Lookman", "team_name": "La tua squadra"},
    ),
    SampleNotification(
        "squalifica",
        NotificationCategory.RISULTATI,
        "risultati.squalifica",
        2,
        {"player": "Acerbi", "team_name": "La tua squadra"},
    ),
    SampleNotification(
        "infortunio-settimana",
        NotificationCategory.RISULTATI,
        "risultati.infortunio",
        3,
        {
            "player": "A. Neri",
            "club_name": "Inter",
            "team_name": "La tua squadra",
            "absence_label": "Mid December 2026",
        },
    ),
    SampleNotification(
        "formazioni-ufficiali",
        NotificationCategory.RISULTATI,
        "risultati.formazioni_ufficiali",
        1,
        {
            "fixture_label": "Inter–Genoa",
            "team_name": "La tua squadra",
            "starters": ["L. Esposito", "M. Ricci"],
            "bench": ["A. Neri"],
            "absent": ["G. Conti"],
        },
    ),
    SampleNotification(
        "scambio-proposta",
        NotificationCategory.MERCATO,
        "mercato.scambio",
        2,
        {
            "status": "proposed",
            "other_team": "Giulia United",
            "offered": ["Tonali"],
            "requested": ["Lookman"],
            "offered_credits": 5,
            "expires_label": "domani alle 20:00",
        },
    ),
    SampleNotification(
        "scambio-accettato",
        NotificationCategory.MERCATO,
        "mercato.scambio",
        2,
        {
            "status": "accepted",
            "other_team": "Giulia United",
            "offered": ["Tonali"],
            "requested": ["Lookman"],
        },
    ),
    SampleNotification(
        "scambio-sostituto",
        NotificationCategory.MERCATO,
        "mercato.sostituto_scambio",
        1,
        {"other_team": "Giulia United", "missing_label": "1 Difensore", "count": 1},
    ),
    SampleNotification(
        "asta-sorpasso",
        NotificationCategory.MERCATO,
        "mercato.asta_live_sorpassato",
        1,
        {"athlete_name": "Y. Diouf"},
    ),
    SampleNotification(
        "formazione",
        NotificationCategory.FORMAZIONE,
        "formazione.scadenza_turno",
        2,
        {"round_number": 8, "league_round_number": 2, "lock_local": "20/11/2026 20:45"},
    ),
    SampleNotification(
        "formazione-blocco",
        NotificationCategory.FORMAZIONE,
        "formazione.blocco_imminente",
        2,
        {
            "round_number": 8,
            "league_round_number": 2,
            "lock_local": "20/11/2026 20:45",
            "kickoff_time": "21:00",
            "player_count": 3,
        },
    ),
    SampleNotification(
        "turno",
        NotificationCategory.RISULTATI,
        "risultati.omologazione",
        1,
        {"round_number": 7, "league_round_number": 1},
    ),
)
