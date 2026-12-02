import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  BRAND_GRADIENT,
  brandGradientFor,
  brandGradientMid,
  selectedChipStyle,
} from "./brandGradient.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function channels(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16)) as [number, number, number];
}
function luminance(hex: string): number {
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = channels(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Valore di un colore della palette (`palette.ts`). */
function paletteColor(name: string): string {
  const palette = read("../../../../packages/ui/src/tokens/palette.ts");
  const value = new RegExp(`${name}:\\s*"(#[0-9a-fA-F]{6})"`).exec(palette)?.[1];
  assert.ok(value, `${name} in palette.ts`);
  return value!.toLowerCase();
}

describe("app: sfumatura indaco → viola di marca (scelta di stile 4)", () => {
  it("i colori coincidono con la palette e con --fa-gradient-accent del sito, nei due temi", () => {
    assert.deepEqual(BRAND_GRADIENT.dark, { start: paletteColor("brand600"), end: paletteColor("violet500") });
    assert.deepEqual(BRAND_GRADIENT.light, { start: paletteColor("cobalt600"), end: paletteColor("violet600") });
    const css = read("../../../../packages/ui/src/css/tokens.css");
    assert.ok(css.includes("--fa-gradient-accent: linear-gradient(135deg, var(--fa-brand-600), var(--fa-violet-500));"));
    assert.ok(css.includes("--fa-gradient-accent: linear-gradient(135deg, var(--fa-cobalt-600), var(--fa-violet-600));"));
    assert.ok(css.includes(`--fa-brand-600: ${BRAND_GRADIENT.dark.start};`));
    assert.ok(css.includes(`--fa-violet-500: ${BRAND_GRADIENT.dark.end};`));
    assert.ok(css.includes(`--fa-cobalt-600: ${BRAND_GRADIENT.light.start};`));
    assert.ok(css.includes(`--fa-violet-600: ${BRAND_GRADIENT.light.end};`));
  });

  it("il testo bianco sopra (onBrand) fa almeno 4,5:1 su inizio, fine e metà, in tutti e due i temi", () => {
    const onBrand = paletteColor("onBrand");
    assert.equal(onBrand, "#ffffff");
    for (const scheme of ["dark", "light"] as const) {
      const { start, end } = brandGradientFor(scheme);
      for (const color of [start, end, brandGradientMid(scheme)]) {
        assert.ok(contrast(onBrand, color) >= 4.5, `${scheme} ${color}: ${contrast(onBrand, color).toFixed(2)}`);
      }
    }
  });

  it("la metà della sfumatura sta fra i due colori; lo stile selezionato non cambia le misure", () => {
    assert.equal(brandGradientMid("dark"), "#5857f8");
    assert.equal(brandGradientMid("light"), "#454fe3");
    for (const scheme of ["dark", "light"] as const) {
      const style = selectedChipStyle(scheme);
      assert.equal(style.overflow, "hidden");
      assert.equal(style.backgroundColor, style.borderColor);
      assert.deepEqual(Object.keys(style).sort(), ["backgroundColor", "borderColor", "overflow"]);
    }
  });
});
