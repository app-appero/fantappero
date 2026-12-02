import { describe, expect, it } from "vitest";
import panelSource from "../pages/LeagueMovedFixturesPanel.tsx?raw";
import stylesCss from "../styles.css?raw";
import { cssRuleBody, declared, textContrast, type Scheme } from "../test/cssContrast";

// «Partite spostate» (1.6): le regole di `styles.css` per la scheda dell'admin, l'avviso ai membri e la
// «i». Solo token del tema (nessun colore fisso), raggio e ombra delle schede dalle variabili comuni,
// bersagli da 44px e contrasto di almeno 4,5:1 nei due temi, calcolati sulle regole vere del foglio.

const MARKER = "«Partite spostate» fuori dal turno (1.6)";
const block = stylesCss.slice(stylesCss.indexOf(MARKER));
const SCHEMES: Scheme[] = ["dark", "light"];
const MIN = 4.5;

describe("«Partite spostate»: stile della scheda, dell'avviso e della «i»", () => {
  it("il blocco di regole c'è ed è l'ultimo del foglio", () => {
    expect(stylesCss.indexOf(MARKER)).toBeGreaterThan(0);
    expect(block).toContain(".fa-moved-case");
    expect(block).toContain(".fa-moved-notice");
    expect(block).toContain(".fa-moved-info__text");
  });

  it("nessun colore fisso: né #esadecimali né rgb()/hsl() (si usano i token del sito)", () => {
    // Via i commenti: il testo spiega, non colora.
    const rules = block.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rules).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(rules).not.toMatch(/\b(?:rgb|rgba|hsl|hsla|oklch|lab)\(/);
  });

  it("le schede dei casi non ridefiniscono raggio e ombra: restano quelli di tutte le schede (24px, ombra leggera)", () => {
    const rule = cssRuleBody(block, ".fa-moved-case");
    expect(rule).not.toMatch(/border-radius|box-shadow/);
    // Il raggio e l'ombra vengono dalla classe `fa-card` (token `--fa-card-radius` e `--fa-card-shadow`).
    expect(panelSource).toContain('className="fa-card fa-moved-case"');
  });

  it("i pulsanti delle scelte e la «i» hanno area di tocco di almeno 44px", () => {
    expect(declared(cssRuleBody(block, ".fa-moved-option .fa-btn"), "min-height")).toBe("2.75rem");
    // La «i» riusa il «?» delle domande frequenti (44×44) e qui perde solo i margini negativi.
    expect(declared(cssRuleBody(stylesCss, ".fa-faq-help"), "min-width")).toBe("44px");
    expect(declared(cssRuleBody(stylesCss, ".fa-faq-help"), "min-height")).toBe("44px");
    expect(declared(cssRuleBody(block, ".fa-moved-info-wrap__row > .fa-moved-info"), "margin")).toBe("0");
  });

  it("le tre scelte stanno in colonna e si affiancano solo se la scheda è larga (container query)", () => {
    // Di base una colonna; le tre colonne stanno solo dentro la container query.
    expect(block).toMatch(/\n\.fa-moved-case__options \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
    expect(block).toMatch(
      /@container fa-moved-case \(min-width: 42rem\) \{\s*\.fa-moved-case__options \{[^}]*repeat\(3, minmax\(0, 1fr\)\)/,
    );
    expect(declared(cssRuleBody(block, ".fa-moved-case"), "container-type")).toBe("inline-size");
  });

  for (const scheme of SCHEMES) {
    describe(`tema ${scheme === "dark" ? "scuro" : "chiaro"}`, () => {
      const ELEVATED = "var(--fa-color-background-elevated)";

      it("i riquadri (avviso, nota, motivo, errore, esito) hanno testo leggibile (4,5:1)", () => {
        for (const selector of [".fa-moved-notice", ".fa-moved-case__note", ".fa-moved-case__done", ".fa-moved-case__error"]) {
          const body = cssRuleBody(block, selector);
          const ratio = textContrast(declared(body, "color"), declared(body, "background"), scheme, ELEVATED);
          expect(ratio, selector).toBeGreaterThanOrEqual(MIN);
        }
      });

      it("testo secondario (descrizioni, date, competizione) e testo della «i» sulla scheda: almeno 4,5:1", () => {
        for (const selector of [".fa-moved-option__text", ".fa-moved-case__muted", ".fa-moved__intro"]) {
          const body = cssRuleBody(block, selector);
          const ratio = textContrast(declared(body, "color"), "transparent", scheme, ELEVATED);
          expect(ratio, selector).toBeGreaterThanOrEqual(MIN);
        }
        const info = cssRuleBody(block, ".fa-moved-info__text");
        expect(
          textContrast(declared(info, "color"), declared(info, "background"), scheme, ELEVATED),
        ).toBeGreaterThanOrEqual(MIN);
      });
    });
  }
});
