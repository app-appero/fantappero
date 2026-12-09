import { describe, expect, it } from "vitest";
import componentsCss from "../../../packages/ui/src/css/components.css?raw";
import { cssRuleBody, declared, textContrast, type Scheme } from "./test/cssContrast";

// 2/12 (Rosario): il pulsante principale spento (bianco su indaco con opacità .55) faceva circa 2,3:1
// nel tema chiaro e 3,2:1 nello scuro. Ora i pulsanti spenti hanno testo attenuato su fondo tenue
// con bordo netto, almeno 4,5:1 nei due temi, come «Salva formazione» spento dell'app.

const SCHEMES: Scheme[] = ["dark", "light"];
const VARIANTS = ["primary", "danger", "secondary", "ghost"] as const;
const GROUNDS = ["--fa-color-background", "--fa-color-background-subtle", "--fa-color-background-elevated"] as const;

describe("pulsanti spenti del sito", () => {
  for (const variant of VARIANTS) {
    const body = cssRuleBody(componentsCss, `.fa-btn.fa-btn--${variant}:disabled`);

    it(`${variant}: non resta attenuato con l'opacità e non ha più il gradiente`, () => {
      expect(declared(body, "opacity")).toBe("1");
      expect(declared(body, "background-image")).toBe("none");
      expect(declared(body, "box-shadow")).toBe("none");
    });

    it(`${variant}: anche con aria-disabled ha lo stesso aspetto`, () => {
      expect(cssRuleBody(componentsCss, `.fa-btn.fa-btn--${variant}[aria-disabled="true"]`)).toBe(body);
    });

    for (const scheme of SCHEMES) {
      it(`${variant}, tema ${scheme === "dark" ? "scuro" : "chiaro"}: testo e fondo fanno almeno 4,5:1`, () => {
        const background = declared(body, "background-color");
        const color = declared(body, "color");
        for (const ground of GROUNDS) {
          const ratio = textContrast(color, background, scheme, `var(${ground})`);
          expect(ratio, `${variant} ${color} su ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      });
    }
  }
});
