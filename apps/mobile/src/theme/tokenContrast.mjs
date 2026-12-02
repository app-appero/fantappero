/**
 * Aiuto SOLO per i test `node:test` (non fa parte dell'app): legge i colori dei due temi dai
 * file dei token (`palette.ts`, `colorSchemes.ts`) e calcola il contrasto fra due colori
 * (formula WCAG). Serve a provare che testi e fondi dell'app restano ≥ 4,5:1 in tema chiaro e
 * scuro senza ricopiare gli esadecimali nei test.
 */
import { readFileSync } from "node:fs";

const TOKENS = new URL("../../../../packages/ui/src/tokens/", import.meta.url);

function palette() {
  const source = readFileSync(new URL("palette.ts", TOKENS), "utf8");
  const colors = {};
  for (const match of source.matchAll(/(\w+):\s*"(#[0-9a-fA-F]{6})"/g)) {
    colors[match[1]] = match[2];
  }
  return colors;
}

/** I colori di un tema (`"light"` o `"dark"`), già risolti in `#rrggbb`: `{ background, foregroundMuted, ... }`. */
export function schemeColors(scheme) {
  const pal = palette();
  const source = readFileSync(new URL("colorSchemes.ts", TOKENS), "utf8");
  const name = scheme === "light" ? "lightColors" : "darkColors";
  const start = source.indexOf(`export const ${name}`);
  const end = source.indexOf("\n};", start);
  if (start < 0 || end < 0) throw new Error(`tema ${scheme} non trovato nei token`);
  const colors = {};
  for (const match of source.slice(start, end).matchAll(/^\s*(\w+):\s*(?:palette\.(\w+)|"(#[0-9a-fA-F]{6})")/gm)) {
    const value = match[3] ?? pal[match[2]];
    if (value) colors[match[1]] = value;
  }
  return colors;
}

function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

function luminance([r, g, b]) {
  const lin = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Rapporto di contrasto WCAG fra due colori `#rrggbb` (da 1 a 21). */
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
