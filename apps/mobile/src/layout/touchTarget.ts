/**
 * Area di tocco minima (secondo giro dell'agente design dell'app, 1/12): i pulsanti piccoli
 * (chip dei filtri, schede, icone dell'intestazione, nomi dei giocatori) si vedevano alti 28-36 dp.
 * Android consiglia almeno 48 dp, WCAG 2.5.8 almeno 24 e Apple 44: qui si arriva a circa 44 dp
 * allargando solo l'area che risponde al tocco (`hitSlop`), SENZA cambiare l'aspetto.
 *
 * Solo logica pura (nessun import di React Native): gira nei test `node:test`.
 */

export const MIN_TOUCH_TARGET_DP = 44;

export type HitSlop = { top: number; bottom: number; left: number; right: number };

/** Quanto allargare un lato che misura `size` dp perché arrivi a `MIN_TOUCH_TARGET_DP` (mai negativo). */
export function hitSlopForSize(size: number, min: number = MIN_TOUCH_TARGET_DP): number {
  if (!Number.isFinite(size) || size >= min) return 0;
  return Math.ceil((min - size) / 2);
}

/** Chip, pillole dei filtri, schede: alti 28-34 dp, larghi abbastanza. Si allarga solo in verticale (e un po' di lato). */
export const HIT_SLOP_CHIP: HitSlop = { top: 8, bottom: 8, left: 4, right: 4 };

/** Pulsanti tondi o icone da 36 dp (profilo, campanello, «+» della lega): 36 + 4 + 4 = 44. */
export const HIT_SLOP_ICON: HitSlop = { top: 4, bottom: 4, left: 4, right: 4 };

/** Collegamenti dentro il testo o su una riga (nomi dei calciatori, «Chiudi»): ne cresce l'altezza. */
export const HIT_SLOP_LINK: HitSlop = { top: 10, bottom: 10, left: 6, right: 6 };

/** Selettore della lega nell'intestazione: già alto 40 dp, bastano 2 dp sopra e sotto. */
export const HIT_SLOP_PILL: HitSlop = { top: 2, bottom: 2, left: 0, right: 0 };

/** Nome di un calciatore toccabile dentro una riga di elenco: sopra e sotto poco, per non rubare il tocco alla riga vicina. */
export const HIT_SLOP_NAME: HitSlop = { top: 6, bottom: 6, left: 4, right: 4 };
