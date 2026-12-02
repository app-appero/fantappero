import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { cardShadowFor } from "./cardShadow";

/**
 * Forma unica delle schede (scelta di stile 5 di Rosario, 2/12/2026): raggio 24 dp (il token
 * `radius.xl`) e un'ombra leggera, uguali su tutte le schede, al posto dei vecchi 16/20/24 con o
 * senza ombra. Si usa dentro `lazyStyles(...)` come `...cardShape()`: la scheda tiene il suo
 * bordo, il suo fondo e il suo padding. I riquadri interni piccoli (righe, contatori, chip) NON
 * la usano e restano come sono.
 */
export const CARD_RADIUS = theme.radius.xl;

export function cardShape() {
  return { borderRadius: CARD_RADIUS, ...cardShadowFor(getActiveColorScheme()) };
}
