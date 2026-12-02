/**
 * Sfumatura indaco → viola di marca (scelta di stile 4 di Rosario, 2/12/2026): è la stessa dei
 * pulsanti principali del sito (`--fa-gradient-accent` in `packages/ui/src/css/tokens.css`) e si
 * usa per ogni filtro, scheda e pillola SELEZIONATA dell'app, e per il pulsante principale.
 *
 * Solo logica pura (nessun import di React Native): gira nei test `node:test`. I due colori sono
 * quelli della palette (`brand600` → `violet500` nel tema scuro, `cobalt600` → `violet600` nel
 * chiaro); `brandGradient.test.ts` controlla che coincidano con `palette.ts` e `tokens.css`, e che
 * il testo bianco (`onBrand`) sopra faccia almeno 4,5:1 su tutti e due.
 */

export type BrandGradientScheme = "light" | "dark";

export type BrandGradientColors = { start: string; end: string };

export const BRAND_GRADIENT: Record<BrandGradientScheme, BrandGradientColors> = {
  dark: { start: "#3560f0", end: "#7a4dff" },
  light: { start: "#1f5ee6", end: "#6a3fe0" },
};

export function brandGradientFor(scheme: BrandGradientScheme): BrandGradientColors {
  return scheme === "light" ? BRAND_GRADIENT.light : BRAND_GRADIENT.dark;
}

function toChannels(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16)) as [number, number, number];
}

/** Colore a metà sfumatura: serve da fondo e da bordo sotto la sfumatura (un solo colore pieno, per i punti dove la sfumatura non arriva). */
export function brandGradientMid(scheme: BrandGradientScheme): string {
  const { start, end } = brandGradientFor(scheme);
  const a = toChannels(start);
  const b = toChannels(end);
  const mixed = a.map((channel, index) => Math.round((channel + b[index]!) / 2));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Stile condiviso di un chip, una scheda o una pillola selezionata: fondo e bordo a metà sfumatura
 * (la sfumatura vera la disegna `GradientFill` dentro) e `overflow: "hidden"` perché la sfumatura
 * segua l'angolo arrotondato. Non cambia né larghezza né altezza né area di tocco.
 */
export function selectedChipStyle(scheme: BrandGradientScheme): {
  backgroundColor: string;
  borderColor: string;
  overflow: "hidden";
} {
  const mid = brandGradientMid(scheme);
  return { backgroundColor: mid, borderColor: mid, overflow: "hidden" };
}
