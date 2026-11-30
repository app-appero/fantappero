/**
 * Scorrimento della partita alle formazioni in campo quando si arriva dalla notifica «Formazioni
 * ufficiali» (Rosario, 30/11): il deep link porta `?vai=formazioni`.
 */
export const FIXTURE_FOCUS_LINEUPS = "formazioni";

/** Margine lasciato sopra il blocco delle formazioni dopo lo scorrimento. */
const TOP_GAP = 8;

/** Posizione verticale in cui portare la pagina: blocco nella colonna + colonna nella pagina. */
export function lineupsScrollY(stackY: number, lineupsYInStack: number): number {
  return Math.max(0, Math.round(stackY + lineupsYInStack - TOP_GAP));
}
