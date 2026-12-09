/**
 * «Partite spostate fuori dal turno» (1.6) in Formazione: chi non si può schierare perché la
 * partita del suo club è stata spostata fuori dal turno (scelta «Escludi quei giocatori») ha
 * accanto al nome una «i» che spiega il perché.
 *
 * Il server aggiunge alla risposta di Formazione `unavailableReasons?: Record<athleteId,
 * "fixture_moved">`. Finché il campo non è nel tipo `LineupContext` dei contratti lo si legge da
 * QUI e da nessun altro punto: se il campo manca (server più vecchio) non cambia niente.
 *
 * Solo logica pura e import di tipo: gira nei test `node:test`. Il codice del motivo
 * (`MOVED_FIXTURE_UNAVAILABLE_CODE`) e il testo della «i» (`MOVED_FIXTURES_TEXTS.unavailableInfo`)
 * restano in `@fantappero/contracts` e arrivano dal chiamante.
 */

/** La parte della risposta di Formazione che serve qui, col campo nuovo ancora fuori dal tipo dei contratti. */
export type LineupContextWithReasons = {
  unavailableReasons?: Record<string, string> | null;
};

/** Mappa «calciatore → motivo» dalla risposta di Formazione; vuota se il server non la manda. */
export function unavailableReasonsOf(context: unknown): Record<string, string> {
  const raw = (context as LineupContextWithReasons | null | undefined)?.unavailableReasons;
  return raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

/** I calciatori non inseribili perché la partita del loro club è stata spostata (`code` = `fixture_moved`). */
export function movedFixtureAthleteIds(context: unknown, code: string): ReadonlySet<string> {
  const reasons = unavailableReasonsOf(context);
  return new Set(Object.keys(reasons).filter((athleteId) => reasons[athleteId] === code));
}

/** Nome accessibile della «i»: dice a chi la sente di che calciatore parla. */
export function movedFixtureInfoLabel(athleteName: string): string {
  const name = athleteName.trim();
  return name ? `Perché ${name} non si può schierare` : "Perché non si può schierare";
}
