/**
 * Barra delle azioni in Formazione (scelta di stile 11 di Rosario, 2/12/2026): in basso resta fisso
 * solo «Salva formazione»; tutto il resto (Salva bozza, Formazione migliore, Svuota, Cambia turno…)
 * sta dietro un pulsante «Altre azioni» che apre il foglio degli strumenti. Se il turno è concluso
 * e tutti i pulsanti sono spenti, la barra non si vede.
 *
 * Solo logica pura (nessun import di React Native): gira nei test `node:test`.
 */

/** Nome del pulsante che apre il foglio con le altre azioni (e titolo del foglio). */
export const FORMATION_OTHER_ACTIONS_LABEL = "Altre azioni";

/** Nome del pulsante fisso. */
export const FORMATION_SAVE_LABEL = "Salva formazione";

export type FormationActionBarInput = {
  /** Il turno si può ancora modificare (non concluso, non bloccato). */
  editable: boolean;
  /** Chi può cambiare turno (admin di lega o operatore) e almeno un turno tra cui scegliere. */
  canChangeTurn: boolean;
  turnCount: number;
  /** Operatore con squadre da schierare al posto di altri fantallenatori. */
  isOperator: boolean;
  teamCount: number;
  /** C'è una bozza o una modifica da riportare alla formazione salvata. */
  resetAvailable?: boolean;
  /** L'admin ha le «Formazioni IA» nel foglio. */
  aiAdminTool?: boolean;
};

/**
 * Nel foglio delle altre azioni c'è qualcosa che si può ancora fare anche a turno concluso?
 * (Salva bozza, Formazione migliore, Copia e Svuota servono solo a turno aperto.)
 */
export function formationOtherActionsAvailable(input: FormationActionBarInput): boolean {
  if (input.editable) {
    return true;
  }
  return (
    (input.canChangeTurn && input.turnCount > 0) ||
    (input.isOperator && input.teamCount > 0) ||
    input.resetAvailable === true ||
    input.aiAdminTool === true
  );
}

/**
 * La barra si vede se c'è qualcosa da premere: a turno aperto sempre; a turno concluso solo se
 * «Altre azioni» ha ancora una voce utile (altrimenti anche «Salva formazione» è spento e la
 * barra, vuota, sparisce).
 */
export function formationActionBarVisible(input: FormationActionBarInput): boolean {
  return input.editable || formationOtherActionsAvailable(input);
}
