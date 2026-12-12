"""Stato e rientro di un'assenza, dal fornitore in inglese a un testo italiano (notifiche).

Copia in Python di ``italianAbsenceText`` di ``packages/contracts/src/providerAbsence.ts``, la
funzione che sito e app usano per mostrare lo stesso testo. Qui serve perché il testo di una
notifica si genera sul server. Le due devono dare lo stesso risultato: se cambi una (un mese, una
frase nuova), cambia anche l'altra e i test delle due (stessi casi). Un testo che non si
riconosce torna com'è: meglio l'originale di un testo inventato.
"""

from __future__ import annotations

import re

_MONTHS: dict[str, str] = {
    "january": "gennaio",
    "jan": "gennaio",
    "february": "febbraio",
    "feb": "febbraio",
    "march": "marzo",
    "mar": "marzo",
    "april": "aprile",
    "apr": "aprile",
    "may": "maggio",
    "june": "giugno",
    "jun": "giugno",
    "july": "luglio",
    "jul": "luglio",
    "august": "agosto",
    "aug": "agosto",
    "september": "settembre",
    "sept": "settembre",
    "sep": "settembre",
    "october": "ottobre",
    "oct": "ottobre",
    "november": "novembre",
    "nov": "novembre",
    "december": "dicembre",
    "dec": "dicembre",
}
_MONTH_NAMES = "|".join(sorted(_MONTHS, key=len, reverse=True))

#: «early / mid / late» davanti al mese: «inizio», «metà», «fine».
_PERIOD_WORDS: dict[str, str] = {
    "early": "inizio",
    "beginning": "inizio",
    "beginning of": "inizio",
    "start of": "inizio",
    "mid": "metà",
    "middle": "metà",
    "middle of": "metà",
    "late": "fine",
    "end": "fine",
    "end of": "fine",
}
_PERIOD_ALTERNATION = "early|beginning of|beginning|start of|mid|middle of|middle|late|end of|end"

_SEASON = "Fuori per tutta la stagione"
_REST_OF_SEASON = "Fuori fino a fine stagione"

#: Stati e frasi intere (confronto in minuscolo, trattini e spazi doppi ridotti a uno spazio).
_PHRASES: dict[str, str] = {
    "doubtful": "Dubbio",
    "questionable": "Dubbio",
    "uncertain": "Dubbio",
    "doubt": "Dubbio",
    "in doubt": "Dubbio",
    "50 50": "Dubbio",
    "out": "Fuori",
    "ruled out": "Fuori",
    "missing fixture": "Assente",
    "absent": "Assente",
    "suspended": "Squalificato",
    "suspension": "Squalificato",
    "banned": "Squalificato",
    "injured": "Infortunato",
    "injury": "Infortunato",
    "red card": "Espulso",
    "red": "Espulso",
    "sent off": "Espulso",
    "day to day": "Giorno per giorno",
    "week to week": "Settimana per settimana",
    "unavailable": "Indisponibile",
    "available": "Disponibile",
    "fit": "Disponibile",
    "illness": "Malattia",
    "ill": "Malattia",
    "sick": "Malattia",
    "personal reasons": "Motivi personali",
    "international duty": "Impegno con la nazionale",
    "rest": "Riposo",
    "rested": "Riposo",
    "unknown": "rientro non noto",
    "back in training": "di nuovo in allenamento",
    "back in team training": "di nuovo in allenamento",
    "a few days": "qualche giorno",
    "few days": "qualche giorno",
    "a few weeks": "qualche settimana",
    "few weeks": "qualche settimana",
    "a few months": "qualche mese",
    "few months": "qualche mese",
    "several weeks": "diverse settimane",
    "several months": "diversi mesi",
    "next week": "prossima settimana",
    "this week": "questa settimana",
    "next match": "prossima partita",
    "next game": "prossima partita",
    "end of season": "fine stagione",
    "end of the season": "fine stagione",
    "out for season": _SEASON,
    "out for the season": _SEASON,
    "out for entire season": _SEASON,
    "out for the entire season": _SEASON,
    "out for whole season": _SEASON,
    "out for the whole season": _SEASON,
    "out for the year": _SEASON,
    "out for the campaign": _SEASON,
    "season ending": _SEASON,
    "season ending injury": _SEASON,
    "out for rest of season": _REST_OF_SEASON,
    "out for the rest of season": _REST_OF_SEASON,
    "out for the rest of the season": _REST_OF_SEASON,
    "out for remainder of season": _REST_OF_SEASON,
    "out for the remainder of the season": _REST_OF_SEASON,
    "out for rest of the season": _REST_OF_SEASON,
    "out until further notice": "Fuori fino a nuovo avviso",
    "out indefinitely": "Fuori a tempo indeterminato",
    "indefinitely": "a tempo indeterminato",
    "until further notice": "fino a nuovo avviso",
    "next season": "prossima stagione",
    "after the international break": "dopo la sosta",
    "after international break": "dopo la sosta",
    # Allineate a packages/contracts/src/providerAbsence.ts (QA 11-12/12).
    "broken leg": "Frattura alla gamba",
    "physical discomfort": "Fastidio fisico",
    "knock injury": "Contusione",
    "appendicitis": "Appendicite",
}

# Frasi tradotte che dicono il motivo dell'assenza, non il rientro: nella notifica
# d'infortunio non diventano «Ritorno previsto: …» (QA 11-12/12; prima restavano in
# inglese e le riconosceva «injury»).
ABSENCE_REASON_PHRASES: frozenset[str] = frozenset(
    {"broken leg", "physical discomfort", "knock injury", "appendicitis"}
)


def is_absence_reason(text: str | None) -> bool:
    """Il testo del fornitore è un motivo d'assenza tradotto (``ABSENCE_REASON_PHRASES``)."""
    return isinstance(text, str) and " ".join(text.lower().split()) in ABSENCE_REASON_PHRASES


_DURATION_UNIT: dict[str, tuple[str, str]] = {
    "day": ("giorno", "giorni"),
    "week": ("settimana", "settimane"),
    "month": ("mese", "mesi"),
}


def _split_camel_case(text: str) -> str:
    """«internationalDuty» → «international Duty» (il fornitore scrive i tipi in camelCase)."""
    return re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)


def _normalize(text: str) -> str:
    lowered = _split_camel_case(text.strip()).lower()
    return re.sub(r"[.!]+$", "", re.sub(r"\s+", " ", re.sub(r"[_-]+", " ", lowered)))


def _translate_date(raw: str) -> str | None:
    iso = re.match(r"^(\d{4})-(\d{2})-(\d{2})(?:[t ].*)?$", raw.strip(), re.IGNORECASE)
    if iso:
        iso_year, iso_month, iso_day = int(iso.group(1)), int(iso.group(2)), int(iso.group(3))
        if 1 <= iso_month <= 12 and 1 <= iso_day <= 31:
            return f"{iso_day:02d}/{iso_month:02d}/{iso_year}"
        return None
    text = re.sub(r"[.!]+$", "", re.sub(r"\s+", " ", raw.strip().lower()))
    day_first = re.match(
        rf"^(\d{{1,2}})(?:st|nd|rd|th)?\s+({_MONTH_NAMES})\.?(?:,?\s+(\d{{4}}))?$", text
    )
    if day_first:
        month = _MONTHS.get(day_first.group(2))
        year = day_first.group(3)
        return f"{int(day_first.group(1))} {month}{f' {year}' if year else ''}" if month else None
    month_first = re.match(
        rf"^({_MONTH_NAMES})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s+(\d{{4}}))?$", text
    )
    if month_first:
        month = _MONTHS.get(month_first.group(1))
        year = month_first.group(3)
        return f"{int(month_first.group(2))} {month}{f' {year}' if year else ''}" if month else None
    return None


def _translate_period(text: str) -> str | None:
    month_match = re.match(
        rf"^(?:({_PERIOD_ALTERNATION})\s+)?(?:the\s+)?({_MONTH_NAMES})\.?(?:\s+(\d{{4}}))?$", text
    )
    if month_match:
        month = _MONTHS.get(month_match.group(2))
        if not month:
            return None
        period = _PERIOD_WORDS.get(month_match.group(1)) if month_match.group(1) else None
        return " ".join(part for part in (period, month, month_match.group(3)) if part)
    year_match = re.match(rf"^({_PERIOD_ALTERNATION})\s+(\d{{4}})$", text)
    if year_match:
        period = _PERIOD_WORDS.get(year_match.group(1))
        return f"{period} {year_match.group(2)}" if period else None
    return None


def _translate_duration(text: str) -> str | None:
    match = re.match(
        r"^(?:(around|about|approximately|approx|circa|~)\s*)?(\d{1,3})(?:\s+(?:to\s+)?(\d{1,3}))?"
        r"\s*(day|week|month)s?$",
        text,
    )
    if not match:
        return None
    unit = _DURATION_UNIT.get(match.group(4))
    if unit is None:
        return None
    first = int(match.group(2))
    second = None if match.group(3) is None else int(match.group(3))
    amount = str(first) if second is None else f"{first}-{second}"
    plural = second is not None or first != 1
    return f"{'circa ' if match.group(1) else ''}{amount} {unit[1] if plural else unit[0]}"


def _until_phrase(rest: str) -> str:
    """«fino a», «fino al», «fino alla», «fino ad»: la preposizione giusta davanti al resto."""
    if re.match(r"^\d", rest):
        return f"fino al {rest}"
    if re.match(r"^prossim[ao]\b", rest, re.IGNORECASE):
        return f"fino alla {rest}"
    if re.match(r"^a", rest, re.IGNORECASE):
        return f"fino ad {rest}"
    return f"fino a {rest}"


def _translate_out_phrase(raw: str) -> str | None:
    match = re.match(r"^out\s+(until|till|for)\s+(.+)$", raw.strip(), re.IGNORECASE)
    if not match:
        return None
    word = match.group(1).lower()
    rest = match.group(2)
    if word == "for":
        text = _normalize(rest)
        amount = _translate_duration(text) or _PHRASES.get(text)
        if amount is None or re.match(r"^fuori\b", amount, re.IGNORECASE):
            return None
        return f"Fuori per {amount}"
    until = _translate_whole(re.sub(r"^the\s+", "", rest, flags=re.IGNORECASE))
    return None if until is None else f"Fuori {_until_phrase(until)}"


def _translate_whole(raw: str) -> str | None:
    date = _translate_date(raw)
    if date is not None:
        return date
    text = _normalize(raw)
    phrase = _PHRASES.get(text)
    if phrase is not None:
        return phrase
    return _translate_period(text) or _translate_duration(text) or _translate_out_phrase(raw)


def italian_absence_text(text: str | None) -> str | None:
    """«Mid December 2026» → «metà dicembre 2026»; «Out for 3 weeks» → «Fuori per 3 settimane»;
    «2026-12-12» → «12/12/2026». Vuoto → ``None``; un testo non riconosciuto torna com'è. Più parti
    separate da virgola o trattino si traducono una per una."""
    if not isinstance(text, str):
        return None
    trimmed = text.strip()
    if not trimmed:
        return None
    whole = _translate_whole(trimmed)
    if whole is not None:
        return whole
    parts = [part for part in re.split(r"\s*[,;|·]\s*|\s+[-–]\s+", trimmed) if part != ""]
    if len(parts) > 1:
        translated = [_translate_whole(part) for part in parts]
        if any(part is not None for part in translated):
            return ", ".join(
                part if done is None else done for part, done in zip(parts, translated, strict=True)
            )
    return trimmed
