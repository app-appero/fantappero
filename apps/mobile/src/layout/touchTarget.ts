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

/**
 * Righe che scorrono di lato (tab, filtri, chip in una `ScrollView horizontal`, 2/12): `hitSlop`
 * lì NON funziona, perché il contenitore che scorre taglia i tocchi fuori dal proprio bordo
 * (provato sull'emulatore: tab Rosa/Asta/Scambi alte 29 dp e chip di Turni alti 37 dp non
 * rispondevano oltre il bordo visibile). Si risolve DENTRO il contenitore: un padding verticale
 * al contenuto che scorre e un margine negativo uguale al contenitore. Così il contenitore è più
 * alto (e riceve i tocchi fino a 44 dp attorno al chip), ma sulla pagina occupa lo spazio di
 * prima: aspetto e spaziatura non cambiano.
 */
export type ScrollRowInsets = {
  /** Padding sopra e sotto al contenuto che scorre (`contentContainerStyle`). */
  padding: number;
  /** Margine sopra e sotto al contenitore (`style`), uguale e contrario al padding. */
  margin: number;
};

/**
 * Altezza (dp) che si suppone abbia al minimo un chip di una riga che scorre, quando chi la usa
 * non la sa: i tab erano alti 29 dp, i chip dei filtri 37; con 28 dp si è sempre dalla parte sicura
 * (un chip più alto riceve qualche dp in più di tocco, non meno).
 */
export const SCROLL_ROW_CHIP_MIN_HEIGHT_DP = 28;

/**
 * Quanto padding (e margine negativo) serve a una riga che scorre con chip alti `visibleHeight` dp
 * perché la zona che risponde al tocco arrivi a `MIN_TOUCH_TARGET_DP`. Nessun valore (o non
 * valido) usa `SCROLL_ROW_CHIP_MIN_HEIGHT_DP`; 44 dp o più: nulla da aggiungere.
 */
export function scrollRowTouchInsets(
  visibleHeight: number = SCROLL_ROW_CHIP_MIN_HEIGHT_DP,
  min: number = MIN_TOUCH_TARGET_DP,
): ScrollRowInsets {
  const height = Number.isFinite(visibleHeight) ? visibleHeight : SCROLL_ROW_CHIP_MIN_HEIGHT_DP;
  const padding = hitSlopForSize(height, min);
  return { padding, margin: padding === 0 ? 0 : -padding };
}

/**
 * `hitSlop` per un chip dentro una riga che scorre di lato. Il padding del contenitore (vedi sopra)
 * allarga la zona che NON viene tagliata, ma a ricevere il tocco deve essere il chip: quindi il chip
 * ha bisogno del suo `hitSlop`, in verticale quanto il padding (oltre sarebbe fuori dal contenitore)
 * e di lato 4 dp. Senza questo, il padding da solo non cambia niente.
 */
export function scrollRowChipHitSlop(visibleHeight?: number): HitSlop {
  const { padding } = scrollRowTouchInsets(visibleHeight);
  return { top: padding, bottom: padding, left: 4, right: 4 };
}

/** Come `scrollRowTouchInsets`, già nella forma degli stili: `scroll` per il contenitore, `content` per il contenuto. */
export function scrollRowTouchStyles(visibleHeight?: number): {
  scroll: { marginTop: number; marginBottom: number };
  content: { paddingTop: number; paddingBottom: number };
} {
  const { padding, margin } = scrollRowTouchInsets(visibleHeight);
  return {
    scroll: { marginTop: margin, marginBottom: margin },
    content: { paddingTop: padding, paddingBottom: padding },
  };
}

/**
 * Chip, pillole dei filtri, schede: alti 28-34 dp, larghi abbastanza. Si allarga solo in verticale (e un po' di lato).
 * Vale fuori dalle righe che scorrono: dentro una `ScrollView horizontal` il tocco oltre il bordo viene tagliato
 * (vedi `scrollRowTouchInsets`); qui resta per l'allargamento di lato e per i chip che non scorrono.
 */
export const HIT_SLOP_CHIP: HitSlop = { top: 8, bottom: 8, left: 4, right: 4 };

/** Pulsanti tondi o icone da 36 dp (profilo, campanello, «+» della lega): 36 + 4 + 4 = 44. */
export const HIT_SLOP_ICON: HitSlop = { top: 4, bottom: 4, left: 4, right: 4 };

/** Collegamenti dentro il testo o su una riga (nomi dei calciatori, «Chiudi»): ne cresce l'altezza. */
export const HIT_SLOP_LINK: HitSlop = { top: 10, bottom: 10, left: 6, right: 6 };

/** Selettore della lega nell'intestazione: già alto 40 dp, bastano 2 dp sopra e sotto. */
export const HIT_SLOP_PILL: HitSlop = { top: 2, bottom: 2, left: 0, right: 0 };

/** Nome di un calciatore toccabile dentro una riga di elenco: sopra e sotto poco, per non rubare il tocco alla riga vicina. */
export const HIT_SLOP_NAME: HitSlop = { top: 6, bottom: 6, left: 4, right: 4 };

/**
 * «Chiudi» ed «Esci» (pulsanti secondari a pillola, ripasso del design sul 1.6 del 2/12): misurati
 * sull'emulatore alti circa 41 dp, anche se lo stile secondario dichiarava già `minHeight: 44` (la
 * causa dei 3 dp non si vede dal codice e non è stata provata sull'emulatore). Qui sono 48 dp (la
 * misura consigliata da Android): sopra i 44 anche con 3 dp di scarto nella misura. Il margine
 * negativo (-2 dp sopra e sotto) tiene lo spazio occupato a 44 dp, così le altre voci non si spostano.
 */
export const CLOSE_BUTTON_HEIGHT_DP = 48;

/** Margine (negativo) sopra e sotto una pillola alta `height` perché occupi solo `MIN_TOUCH_TARGET_DP`. */
export function closeButtonFootprintMargin(
  height: number = CLOSE_BUTTON_HEIGHT_DP,
  min: number = MIN_TOUCH_TARGET_DP,
): number {
  if (!Number.isFinite(height) || height <= min) return 0;
  return -((height - min) / 2);
}
