"""Stato e rientro di un'assenza in italiano, sul server (29/11).

Stessi casi di ``packages/contracts/src/providerAbsence.test.ts``: la funzione Python è una copia di
quella che usano sito e app, e le due devono dire la stessa cosa.
"""

from __future__ import annotations

import pytest

from notifications.absence_text import italian_absence_text

_CASES: list[tuple[str, str]] = [
    # I casi dello schermo «Partita».
    ("Mid December 2026", "metà dicembre 2026"),
    ("Early December 2026", "inizio dicembre 2026"),
    ("Early January 2027", "inizio gennaio 2027"),
    ("Late February 2027", "fine febbraio 2027"),
    ("Sept 2027", "settembre 2027"),
    ("Mid-December", "metà dicembre"),
    ("EARLY JANUARY", "inizio gennaio"),
    ("  late   March 2027  ", "fine marzo 2027"),
    ("End of May 2027", "fine maggio 2027"),
    ("Beginning of April", "inizio aprile"),
    ("Early 2027", "inizio 2027"),
    # Le date precise restano precise.
    ("2026-12-12", "12/12/2026"),
    ("2026-12-05T00:00:00Z", "05/12/2026"),
    ("12 Dec 2026", "12 dicembre 2026"),
    ("1st January 2027", "1 gennaio 2027"),
    ("Dec 12, 2026", "12 dicembre 2026"),
    ("March 3rd", "3 marzo"),
    ("12/12/2026", "12/12/2026"),
    ("2026-13-45", "2026-13-45"),
    # Durate.
    ("1 week", "1 settimana"),
    ("3 weeks", "3 settimane"),
    ("2-3 weeks", "2-3 settimane"),
    ("2 to 3 months", "2-3 mesi"),
    ("Around 4 months", "circa 4 mesi"),
    ("1 day", "1 giorno"),
    ("A few weeks", "qualche settimana"),
    ("a few days", "qualche giorno"),
    ("Back in training", "di nuovo in allenamento"),
    # Stati.
    ("Doubtful", "Dubbio"),
    ("Questionable", "Dubbio"),
    ("Out", "Fuori"),
    ("Suspended", "Squalificato"),
    ("Injured", "Infortunato"),
    ("Red card", "Espulso"),
    ("Day to day", "Giorno per giorno"),
    ("Day-to-day", "Giorno per giorno"),
    ("Unknown", "rientro non noto"),
    ("Missing Fixture", "Assente"),
    ("Illness", "Malattia"),
    ("Personal reasons", "Motivi personali"),
    # Più parti insieme, una parte non riconosciuta resta com'è.
    ("Doubtful, Mid December 2026", "Dubbio, metà dicembre 2026"),
    ("Out - Late February 2027", "Fuori, fine febbraio 2027"),
    ("Hamstring, Early March", "Hamstring, inizio marzo"),
    # «Out for season» e frasi vicine.
    ("Out for season", "Fuori per tutta la stagione"),
    ("OUT FOR SEASON", "Fuori per tutta la stagione"),
    ("Out for the whole season.", "Fuori per tutta la stagione"),
    ("Season-ending injury", "Fuori per tutta la stagione"),
    ("Out for the rest of the season", "Fuori fino a fine stagione"),
    ("Out until mid December", "Fuori fino a metà dicembre"),
    ("Out until Early January 2027", "Fuori fino a inizio gennaio 2027"),
    ("Out until April 2027", "Fuori fino ad aprile 2027"),
    ("Out until 2026-12-12", "Fuori fino al 12/12/2026"),
    ("Out until 12 Dec 2026", "Fuori fino al 12 dicembre 2026"),
    ("Out until end of season", "Fuori fino a fine stagione"),
    ("Out until the next match", "Fuori fino alla prossima partita"),
    ("Out until further notice", "Fuori fino a nuovo avviso"),
    ("Out indefinitely", "Fuori a tempo indeterminato"),
    ("Out for 3 weeks", "Fuori per 3 settimane"),
    ("Out for 2-3 months", "Fuori per 2-3 mesi"),
    # Allineate al sito e all'app (QA 11-12/12).
    ("Broken Leg", "Frattura alla gamba"),
    ("Physical Discomfort", "Fastidio fisico"),
    ("Knock Injury", "Contusione"),
    ("Appendicitis", "Appendicite"),
    ("Out for a few days", "Fuori per qualche giorno"),
    # Una frase che non si riconosce resta com'è.
    ("Out until the cows come home", "Out until the cows come home"),
    ("Out for 2026-12-12", "Out for 2026-12-12"),
]


@pytest.mark.parametrize(("text", "expected"), _CASES)
def test_same_translation_as_the_site_and_the_app(text: str, expected: str) -> None:
    assert italian_absence_text(text) == expected


def test_empty_text_is_none() -> None:
    assert italian_absence_text(None) is None
    assert italian_absence_text("") is None
    assert italian_absence_text("   ") is None


def test_translating_twice_gives_the_same_text() -> None:
    for text in ("Out for season", "Out until mid December", "Out for 3 weeks", "Mid December"):
        once = italian_absence_text(text)
        assert italian_absence_text(once) == once
