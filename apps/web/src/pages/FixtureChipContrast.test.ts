import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// QA 29/11 (M3 sul telefono): nella scheda Partita la pillola «Infortunio» aveva contrasto 1,25:1 nel
// tema chiaro. I colori chiari delle pillole sono per il tema scuro: nel tema chiaro servono testi
// scuri, almeno 4,5:1 sul fondo (trasparente) della pillola sopra la pagina.

const CSS = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");

function channel(hex: string): number[] {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
}
function luminance(rgb: number[]): number {
  const [r = 0, g = 0, b = 0] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: number[], b: number[]): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
function over(fg: string, alpha: number, page: string): number[] {
  const f = channel(fg);
  const p = channel(page);
  return f.map((v, i) => Math.round(v * alpha + (p[i] ?? 0) * (1 - alpha)));
}
function lightColor(modifier: string): string {
  const m = CSS.match(new RegExp(`\\[data-color-scheme="light"\\] \\.fa-mrow__chip${modifier} \\{ color: (#[0-9a-f]{6}); \\}`));
  const color = m?.[1];
  if (!color) throw new Error(`regola del tema chiaro mancante per ${modifier || "base"}`);
  return color;
}

describe("Pillole della scheda Partita nel tema chiaro (QA 29/11)", () => {
  const cases: Array<[string, string, number, string]> = [
    ["--in", "#34d399", 0.15, "in campo"],
    ["--out", "#ef4444", 0.2, "squalifica"],
    ["--gone", "#9ca3af", 0.2, "infortunio e altre assenze"],
  ];
  for (const [modifier, bg, alpha, label] of cases) {
    it(`${label}: testo scuro con almeno 4,5:1 su pagina bianca e grigio chiaro`, () => {
      const text = channel(lightColor(modifier));
      for (const page of ["#ffffff", "#f3f4f8"]) {
        expect(ratio(text, over(bg, alpha, page))).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
  it("il colore base della pillola nel tema chiaro è scuro", () => {
    expect(ratio(channel(lightColor("")), channel("#ffffff"))).toBeGreaterThanOrEqual(4.5);
  });
});
