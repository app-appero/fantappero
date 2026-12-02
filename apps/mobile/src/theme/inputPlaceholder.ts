/**
 * Testo d'esempio (placeholder) dei campi (verifica grafica del 2/12): nel tema scuro il token
 * `inputPlaceholder` è bianco puro, quindi il testo d'esempio si leggeva forte quanto quello
 * scritto e non si capiva se il campo fosse già compilato. Il sito ha già il grigio tenue
 * (`#8a93b0`, 6,4:1); qui, SENZA toccare il token condiviso, l'app usa `foregroundSubtle`
 * (≥ 5,9:1 sui fondi dei campi, ma ben sotto i 17:1 del testo scritto). Nel tema chiaro resta il
 * token (`#4f5c78`, già grigio scuro).
 *
 * Solo logica pura: gira nei test `node:test`.
 */
export function inputPlaceholderColor(
  scheme: "light" | "dark",
  colors: { inputPlaceholder: string; foregroundSubtle: string },
): string {
  return scheme === "dark" ? colors.foregroundSubtle : colors.inputPlaceholder;
}
