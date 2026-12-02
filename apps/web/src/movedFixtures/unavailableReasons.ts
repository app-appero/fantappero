import { MOVED_FIXTURE_UNAVAILABLE_CODE } from "@fantappero/contracts";

/**
 * Il perché un giocatore non è inseribile: la risposta di Formazione porta, accanto a
 * `unavailableAthleteIds`, un campo opzionale `unavailableReasons` (id del giocatore → motivo).
 * Per ora vale solo `"fixture_moved"` (la partita del suo club è stata spostata fuori dal turno).
 *
 * Il tipo TypeScript del campo lo aggiunge il server in `LineupContext`; finché non c'è lo si
 * legge da qui, in un solo punto, senza cambiare i contratti.
 */
export function readUnavailableReasons(payload: unknown): Record<string, string> {
  const raw = (payload as { unavailableReasons?: Record<string, string> } | null | undefined)
    ?.unavailableReasons;
  return raw && typeof raw === "object" ? raw : {};
}

const NO_IDS: ReadonlySet<string> = new Set();

/** I giocatori non inseribili perché la loro partita è stata spostata fuori dal turno. */
export function movedFixtureAthleteIds(payload: unknown): ReadonlySet<string> {
  const reasons = readUnavailableReasons(payload);
  const ids = Object.keys(reasons).filter((id) => reasons[id] === MOVED_FIXTURE_UNAVAILABLE_CODE);
  return ids.length === 0 ? NO_IDS : new Set(ids);
}

/**
 * Chi ha la partita spostata fuori dal turno non si può schierare: per il resto della pagina
 * (giocatore spento, fuori dall'elenco «Seleziona calciatore») conta come `selectionBlocked`,
 * anche se il server non lo ha già segnato. Senza spostate restituisce la stessa lista.
 */
export function withMovedFixtureBlocked<T extends { athleteId: string; selectionBlocked?: boolean }>(
  roster: T[],
  movedIds: ReadonlySet<string>,
): T[] {
  if (movedIds.size === 0) {
    return roster;
  }
  return roster.map((row) =>
    movedIds.has(row.athleteId) && row.selectionBlocked !== true
      ? { ...row, selectionBlocked: true }
      : row,
  );
}
