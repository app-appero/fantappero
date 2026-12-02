/**
 * «S.V.» (senza voto), scelta di stile 7 di Rosario (2/12/2026): grigio neutro, non più viola né
 * rosso, in Formazione, nello Scontro e sul campo. Fondo e testo vengono dalla palette
 * (`slate500` e `onBrand`) e fanno almeno 4,5:1; `svColors.test.ts` lo controlla.
 *
 * Solo logica pura (nessun import di React Native): gira nei test `node:test`.
 */

export const SV_COLORS = {
  /** Fondo pieno della pillola «S.V.» (palette `slate500`). */
  background: "#58648a",
  /** Testo sopra il fondo (palette `onBrand`, bianco). */
  text: "#ffffff",
  /** Anello e bordo sul campo (palette `slate300`): grigio chiaro, si vede sul verde del campo. */
  ring: "#a5b0d6",
  /** Alone morbido attorno al calciatore S.V. sul campo. */
  glow: "rgba(165,176,214,0.25)",
  /** Velo della riga S.V. in un elenco (stesso grigio, più tenue). */
  rowTint: "rgba(88,100,138,0.14)",
} as const;
