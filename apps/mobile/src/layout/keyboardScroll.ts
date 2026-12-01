/**
 * Tastiera e campi di testo (secondo giro dell'agente design dell'app, 1/12): sull'emulatore
 * Android la tastiera copriva il campo «Cosa è successo?» di Segnalazioni mentre si scriveva: la
 * finestra non si ridimensiona (schermo a bordo a bordo) e la pagina non scorreva da sola.
 *
 * Qui il calcolo, senza React Native (gira nei test `node:test`): di quanto va fatta scorrere la
 * pagina perché il campo che ha il fuoco resti sopra la tastiera, con un po' d'aria.
 */

/** Aria fra il fondo del campo e la tastiera, in dp. */
export const KEYBOARD_FIELD_MARGIN_DP = 24;

/**
 * @param inputBottom   fondo del campo con il fuoco, nelle coordinate della finestra (dp)
 * @param keyboardTop   bordo alto della tastiera, nelle stesse coordinate (dp)
 * @returns di quanto scorrere in basso (0 se il campo si vede già, mai negativo)
 */
export function keyboardScrollDelta(
  inputBottom: number,
  keyboardTop: number,
  margin: number = KEYBOARD_FIELD_MARGIN_DP,
): number {
  if (!Number.isFinite(inputBottom) || !Number.isFinite(keyboardTop)) return 0;
  const overlap = inputBottom + margin - keyboardTop;
  return overlap > 0 ? Math.ceil(overlap) : 0;
}

/** Spazio da aggiungere in fondo alla pagina quando c'è la tastiera, perché si possa scorrere oltre l'ultimo campo. */
export function keyboardBottomInset(keyboardHeight: number): number {
  return Number.isFinite(keyboardHeight) && keyboardHeight > 0 ? Math.ceil(keyboardHeight) : 0;
}
