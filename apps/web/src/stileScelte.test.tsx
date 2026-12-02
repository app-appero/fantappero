import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import stylesCss from "./styles.css?raw";
import { cssRuleBody } from "./test/cssContrast";

/**
 * «Scelte di stile» del sito (2/12): le regole di `styles.css` e i testi che si leggono. Un blocco
 * per scelta, con il numero della scelta nel titolo. I contrasti dei token stanno in
 * `packages/ui/src/stileScelte.test.ts`.
 */

const rule = (selector: string) => cssRuleBody(stylesCss, selector);

describe("Stile n. 4: ogni filtro, scheda o pillola selezionata usa lo stesso «selezionato»", () => {
  const SELECTED = [
    ".fa-trade-tabs__tab--active",
    ".fa-athlete-chooser__pill--active",
    ".fa-bench-picker__tab--active",
    ".fa-mview__btn--active",
    ".fa-mtabs__tab--active",
    ".fa-nop-pill--on",
    ".fa-nop-pill--sel",
  ];

  for (const selector of SELECTED) {
    it(`${selector} prende fondo e testo dai token condivisi, senza colori fissi`, () => {
      const body = rule(selector);
      expect(body).toContain("var(--fa-selected-bg)");
      expect(body).toContain("var(--fa-selected-fg)");
      expect(body).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
      expect(body).not.toContain("--fa-color-accent-contrast");
      expect(body).not.toMatch(/rgba?\(/);
    });
  }

  it("non resta nessuno stile «azzurro» per il selezionato (accento al 14% o rgba blu)", () => {
    expect(stylesCss).not.toContain(".fa-nop .fa-nop-pill--sel");
    expect(stylesCss).not.toContain("rgba(76, 134, 255, 0.25)");
  });

  it("le pillole e le schede hanno tutte la stessa altezza minima (token --fa-pill-height, 44 px)", () => {
    for (const selector of [
      ".fa-trade-tabs__tab",
      ".fa-athlete-chooser__pill",
      ".fa-bench-picker__tab",
      ".fa-mview__btn",
      ".fa-mtabs__tab",
      ".fa-nop-pill",
    ]) {
      expect(rule(selector), selector).toContain("min-height: var(--fa-pill-height)");
    }
  });
});
