/**
 * Ombra leggera delle schede (scelta di stile 5 di Rosario, 2/12/2026): una sola per tutte le
 * schede dell'app, nel tema chiaro e in quello scuro. Solo numeri (nessun import): gira nei test
 * `node:test`. Il raggio delle schede NON è qui: viene dal token `radius.xl` (24 dp), letto da
 * `cardStyle.ts`.
 */

export type CardShadowScheme = "light" | "dark";

export type CardShadow = {
  shadowColor: string;
  shadowOffset: { width: number; height: number };
  shadowOpacity: number;
  shadowRadius: number;
  /** Android: l'ombra leggera ha bisogno di un fondo pieno, che le schede hanno (`backgroundElevated`). */
  elevation: number;
};

export const CARD_SHADOW: Record<CardShadowScheme, CardShadow> = {
  dark: {
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 2,
  },
  light: {
    shadowColor: "#0b162b",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 2,
  },
};

export function cardShadowFor(scheme: CardShadowScheme): CardShadow {
  return scheme === "light" ? CARD_SHADOW.light : CARD_SHADOW.dark;
}
