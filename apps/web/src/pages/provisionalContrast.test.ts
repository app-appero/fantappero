import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import stylesCss from "../styles.css?raw";

// QA 12/12 (decisione di Rosario): il bianco sulle pastiglie «provvisorio» e del voto live era 3,68:1
// sul colore chiaro della sfumatura (#3b82f6). Ogni colore delle due sfumature deve dare almeno 4,5:1.
const uiLayoutCss = readFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), "../../../../packages/ui/src/css/layout.css"),
  "utf8",
);

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function whiteContrast(hex: string): number {
  return 1.05 / (luminance(hex) + 0.05);
}

function gradientColors(css: string, selector: string): string[] {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const block = css.slice(start, css.indexOf("}", start));
  const gradient = /linear-gradient\(([^)]*)\)/.exec(block)?.[1] ?? "";
  return gradient.match(/#[0-9a-fA-F]{6}/g) ?? [];
}

describe("Pastiglie blu con testo bianco: contrasto almeno 4,5:1 (QA 12/12)", () => {
  it.each([
    ["«provvisorio» in campo", uiLayoutCss, ".fa-pitch-player__score--provisional"],
    ["voto live nelle righe", stylesCss, ".fa-mrow__vote--live"],
  ])("%s", (_label, css, selector) => {
    const colors = gradientColors(css, selector);
    expect(colors.length).toBeGreaterThanOrEqual(2);
    for (const color of colors) {
      expect(whiteContrast(color)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
