/**
 * Sfumatura sul bordo delle file che scorrono di lato (scelta di stile 9 di Rosario, 2/12/2026):
 * dice a chi la guarda che c'è altro da scorrere. Solo logica pura (nessun import di React Native):
 * gira nei test `node:test`.
 *
 * - bordo DESTRO: solo se il contenuto è più largo del contenitore e non si è già in fondo;
 * - bordo SINISTRO: solo quando si è scorsi di lato.
 * Niente di tutto questo cambia altezza o area di tocco: le sfumature stanno sopra la riga e non
 * ricevono tocchi.
 */

/** Larghezza della sfumatura (dp). */
export const SCROLL_FADE_WIDTH_DP = 28;

/** Tolleranza (dp) per arrotondamenti e rimbalzi: sotto questa distanza si considera «arrivati». */
export const SCROLL_FADE_EPSILON_DP = 2;

export type ScrollFadeInput = {
  /** Larghezza visibile della riga (0 finché non è misurata). */
  containerWidth: number;
  /** Larghezza di tutto il contenuto che scorre (0 finché non è misurata). */
  contentWidth: number;
  /** Quanto si è scorsi da sinistra (`contentOffset.x`). */
  offsetX: number;
};

export type ScrollFadeState = { left: boolean; right: boolean };

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function scrollFadeState({ containerWidth, contentWidth, offsetX }: ScrollFadeInput): ScrollFadeState {
  const container = finite(containerWidth);
  const content = finite(contentWidth);
  const offset = Math.max(0, finite(offsetX));
  if (container <= 0 || content <= container + SCROLL_FADE_EPSILON_DP) {
    return { left: false, right: false };
  }
  const maxOffset = content - container;
  return {
    left: offset > SCROLL_FADE_EPSILON_DP,
    right: offset < maxOffset - SCROLL_FADE_EPSILON_DP,
  };
}
