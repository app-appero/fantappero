/**
 * Lucchetti sui moduli della pagina Formazione (3-4-3, 3-5-2, …): stessa regola su sito e app.
 *
 * Due casi, prima c'era solo il secondo (Rosario, 30/11: «perché io con il mio profilo non vedo i
 * lucchetti nei moduli ma in altri utenti sì»):
 * - formazione NON modificabile (tutto bloccato, mosse finite, modifica non consentita): nessun
 *   modulo si può più scegliere, quindi tutti i moduli diversi da quello in uso hanno il lucchetto;
 * - formazione modificabile con alcuni titolari già bloccati: lucchetto solo sui moduli che non si
 *   raggiungono senza spostare i bloccati (`isUnreachable`, calcolato dalla pagina).
 * Il modulo in uso non ha mai il lucchetto. Senza titolari bloccati non c'è nessun lucchetto.
 */
export function blockedModuleCodes<T extends string>(input: {
  /** Moduli approvati, nell'ordine mostrato. */
  modules: readonly T[];
  /** Modulo in uso: mai bloccato. */
  current: T;
  /** Formazione modificabile da questo utente (turno aperto, permesso, mosse non finite). */
  editable: boolean;
  /** Quanti calciatori della rosa sono già bloccati (partita iniziata). */
  lockedCount: number;
  /** Solo se modificabile con bloccati: il modulo non è più raggiungibile senza spostarli. */
  isUnreachable: (code: T) => boolean;
}): Set<T> {
  if (!input.editable) {
    return new Set(input.modules.filter((code) => code !== input.current));
  }
  if (input.lockedCount <= 0) {
    return new Set();
  }
  return new Set(input.modules.filter((code) => code !== input.current && input.isUnreachable(code)));
}
