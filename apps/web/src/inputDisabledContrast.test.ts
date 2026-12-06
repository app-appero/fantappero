import { describe, expect, it } from "vitest";
import componentsCss from "../../../packages/ui/src/css/components.css?raw";
import { cssRuleBody, declared, textContrast, type Scheme } from "./test/cssContrast";

// 6/12 (notte di test): il campo Email spento (Profilo) nel tema scuro si leggeva male
// (testo slate-500 su pitch-700, circa 2,7:1). Ora il testo spento arriva ai token e fa almeno 4,5:1.
describe("campi spenti del sito (Email nel Profilo)", () => {
  const body = cssRuleBody(componentsCss, ".fa-input:disabled,\n.fa-select:disabled");
  for (const scheme of ["dark", "light"] as Scheme[]) {
    it(`tema ${scheme === "dark" ? "scuro" : "chiaro"}: testo spento su fondo spento almeno 4,5:1`, () => {
      const ratio = textContrast(declared(body, "color"), declared(body, "background-color"), scheme, "var(--fa-color-background)");
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
  }
});
