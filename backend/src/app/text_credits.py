"""Testo dei crediti con il numero giusto: «1 credito», «12 crediti», «0 crediti»."""

from __future__ import annotations


def credits_text(amount: object) -> str:
    """Il numero con «credito» al singolare solo se vale 1, «crediti» in ogni altro caso.

    Serve ai messaggi fissi (errori e notifiche) che scrivono una cifra di crediti: «costa 1
    crediti» è sbagliato. Un valore che non è un numero intero (assente, testo) resta come
    arriva, al plurale, come prima: il testo non cambia se non per il caso «1».
    """
    if isinstance(amount, int) and not isinstance(amount, bool) and amount == 1:
        return "1 credito"
    return f"{amount} crediti"
