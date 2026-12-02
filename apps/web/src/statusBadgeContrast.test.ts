import { describe, expect, it } from "vitest";
import stylesCss from "./styles.css?raw";
import { TEXT_GROUNDS, cssRuleBody, declared, textContrast, type Scheme } from "./test/cssContrast";

// Verifica grafica del 2/12: i bollini (pillole di stato) devono fare almeno 4,5:1 nei due temi, sul fondo
// della pagina, su quello tenue e sulla scheda. Qui i contrasti sono calcolati sui token e sulle regole vere
// di `styles.css`, non su colori copiati a mano.

const SCHEMES: Scheme[] = ["dark", "light"];
const MIN = 4.5;

describe("N1: bollini di stato di «Le tue segnalazioni» (Ricevuta, In lavorazione, Risolta, Chiusa)", () => {
  const base = cssRuleBody(stylesCss, ".fa-feedback__status");
  const STATES = ["new", "in_review", "resolved", "dismissed"] as const;

  /** Fondo e testo di uno stato come li vede l'utente (base + variante dello stato). */
  function userView(state: (typeof STATES)[number]): { background: string; color: string } {
    const own = (() => {
      try {
        return cssRuleBody(stylesCss, `.fa-feedback__status--${state}`);
      } catch {
        return "";
      }
    })();
    const pick = (property: string) => {
      try {
        return declared(own, property);
      } catch {
        return declared(base, property);
      }
    };
    return { background: pick("background"), color: pick("color") };
  }

  /** Lo stesso stato nel pannello operatore (regole `.fa-feedback-admin__head > …`). */
  function adminView(state: (typeof STATES)[number]): { background: string; color: string } {
    const own = cssRuleBody(stylesCss, `.fa-feedback-admin__head > .fa-feedback__status--${state}`);
    return { background: declared(own, "background"), color: declared(own, "color") };
  }

  for (const scheme of SCHEMES) {
    describe(`tema ${scheme === "dark" ? "scuro" : "chiaro"}`, () => {
      for (const state of STATES) {
        it(`${state}: per l'utente testo e fondo fanno almeno 4,5:1 su pagina, fondo tenue e scheda`, () => {
          const view = userView(state);
          for (const ground of TEXT_GROUNDS) {
            const ratio = textContrast(view.color, view.background, scheme, `var(${ground})`);
            expect(ratio, `${state} ${view.color} su ${view.background} (${ground})`).toBeGreaterThanOrEqual(MIN);
          }
        });

        it(`${state}: nel pannello operatore (sulla scheda) fa almeno 4,5:1`, () => {
          const view = adminView(state);
          const ratio = textContrast(view.color, view.background, scheme, "var(--fa-color-background-elevated)");
          expect(ratio, `${state} ${view.color} su ${view.background}`).toBeGreaterThanOrEqual(MIN);
        });
      }
    });
  }

  it("«Ricevuta» ha il testo «a contrasto» dell'accento sul fondo azzurro (non più il bianco del tema)", () => {
    const view = userView("new");
    expect(view.background).toBe("var(--fa-color-accent-muted)");
    expect(view.color).toBe("var(--fa-color-accent-contrast)");
  });
});
