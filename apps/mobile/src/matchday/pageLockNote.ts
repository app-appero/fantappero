/**
 * Testo di stato del blocco nelle schermate Formazione e Turni (28/11, decisione di Rosario;
 * corretto il 29/11 dopo la corsa QA).
 *
 * Con il conto alla rovescia in corso c'è una sola riga «Prossimo blocco»: la fascia sotto
 * l'intestazione (`LockCountdownBar`), e la schermata non la ripete. Senza conto («Turno non
 * ancora aperto», «Turno saltato», «Formazione confermata», «Rosa non ancora assegnata»,
 * «Nessun turno attivo») il testo di stato c'era due volte, nella fascia e nella schermata: ora
 * sta solo nella schermata, per il turno a cui il conto si riferisce, e la fascia (come sul sito
 * su telefono, scelta di design del 21/11) si vede soltanto con il conto in corso.
 *
 * Solo logica pura e import di tipo, così gira nei test `node:test`.
 */
import type { LineupLockCountdown } from "@fantappero/contracts";

/** La fascia sotto l'intestazione (e la barra delle mosse) mostra il testo solo con il conto in corso. */
export function showsLockStrip(countdown: Pick<LineupLockCountdown, "state"> | null): boolean {
  return countdown != null && countdown.state === "counting_down";
}

export function showsPageLockNote(
  countdown: Pick<LineupLockCountdown, "roundId" | "state"> | null,
  roundId: string,
): boolean {
  return countdown != null && countdown.roundId === roundId && !showsLockStrip(countdown);
}
