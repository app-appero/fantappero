/**
 * Vinte, pareggiate e perse nella classifica (richiesta di Rosario del 29/11): al posto di «Gare»
 * ci sono i tre numeri V · N · P. Le gare giocate sono la loro somma.
 *
 * Solo logica pura, condivisa da sito e app: stessi testi, stessa etichetta per lo screen reader.
 */

/** Titolo della casella (schede del sito su telefono e schede dell'app). */
export const STANDING_RECORD_LABEL = "V · N · P";

/** Dato che manca (il server non lo ha mandato): si vede un trattino, mai «0». */
export const STANDING_RECORD_MISSING = "—";

export type StandingRecordInput = {
  won?: number | null;
  drawn?: number | null;
  lost?: number | null;
};

function hasCount(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Un solo numero: «0» resta «0», un dato mancante diventa «—». */
export function standingRecordCount(value: number | null | undefined): string {
  return hasCount(value) ? String(value) : STANDING_RECORD_MISSING;
}

/** I tre numeri della casella: «7 · 3 · 1». */
export function standingRecordValue(record: StandingRecordInput): string {
  return [record.won, record.drawn, record.lost].map(standingRecordCount).join(" · ");
}

/** Versione corta del podio: «7V 3N 1P». */
export function standingRecordShort(record: StandingRecordInput): string {
  return `${standingRecordCount(record.won)}V ${standingRecordCount(record.drawn)}N ${standingRecordCount(record.lost)}P`;
}

function part(value: number | null | undefined, one: string, many: string): string {
  if (!hasCount(value)) {
    return `${many} non disponibili`;
  }
  return `${value} ${value === 1 ? one : many}`;
}

/**
 * Etichetta per lo screen reader: «7 vinte, 3 pareggiate, 1 persa». Un dato mancante si dice
 * a parole («perse non disponibili») invece di leggere un trattino.
 */
export function standingRecordA11yLabel(record: StandingRecordInput): string {
  return [
    part(record.won, "vinta", "vinte"),
    part(record.drawn, "pareggiata", "pareggiate"),
    part(record.lost, "persa", "perse"),
  ].join(", ");
}
