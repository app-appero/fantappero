/** Spazio tra il fondo della fascia fissa in cima e la barra delle mosse agganciata, in px. */
export const MOVES_DOCK_GAP = 8;

/** Valore di riserva quando nella pagina non c'è né la fascia né l'intestazione (prove, demo). */
const FALLBACK_BOTTOM = 64;

/**
 * Fondo (in px, rispetto alla finestra) di tutta la fascia fissa in cima alla pagina, cioè
 * `.fa-app-chrome`: l'intestazione più, su telefono, la striscia del «Prossimo blocco» sotto le icone.
 * La striscia, quando la barra delle mosse è agganciata, è nascosta (`visibility: hidden`) ma tiene
 * il suo spazio, così la pagina non salta: misurare solo il `<header>` metteva la barra delle mosse a
 * metà della fascia, e l'intestazione la copriva quasi tutta (QA 30/11, a 390 px).
 * Senza la fascia (pagine di prova) si ripiega sul solo `<header>`.
 */
export function stickyChromeBottom(root: ParentNode = document): number {
  const chrome = root.querySelector(".fa-app-chrome") ?? root.querySelector("header");
  return chrome?.getBoundingClientRect().bottom ?? FALLBACK_BOTTOM;
}

/** Distanza dall'alto della finestra a cui sta la barra delle mosse agganciata (px interi). */
export function movesDockTop(root: ParentNode = document): number {
  return Math.round(stickyChromeBottom(root)) + MOVES_DOCK_GAP;
}
