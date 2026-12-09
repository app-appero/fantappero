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

describe("N12: bollini «Valore» e «Media» (Nuova proposta di scambio, Rosa, asta)", () => {
  /** I tre colori dei bollini come li dichiara `styles.css` (`:root` per lo scuro, il blocco chiaro per il chiaro). */
  function marketColors(scheme: Scheme): { value: string; current: string; previous: string } {
    const root = /:root\s*\{([^}]*--fa-market-value-color[^}]*)\}/.exec(stylesCss)?.[1] ?? "";
    const lightBlock = /\[data-color-scheme="light"\]\s*\{([^}]*--fa-market-value-color[^}]*)\}/.exec(stylesCss)?.[1] ?? "";
    const pick = (property: string): string => {
      if (scheme === "light") {
        try {
          return declared(lightBlock, property);
        } catch {
          // il chiaro non lo ridefinisce: vale lo scuro
        }
      }
      return declared(root, property);
    };
    return {
      value: pick("--fa-market-value-color"),
      current: pick("--fa-market-current-color"),
      previous: pick("--fa-market-previous-color"),
    };
  }

  /** Fondi su cui stanno i bollini: pagina, fondo tenue, scheda e le righe scelte/passate col mouse nelle liste. */
  const GROUNDS = [
    ...TEXT_GROUNDS.map((ground) => `var(${ground})`),
    "color-mix(in srgb, var(--fa-color-accent) 8%, var(--fa-color-background-elevated))",
    "color-mix(in srgb, var(--fa-color-foreground) 4%, var(--fa-color-background-elevated))",
    "color-mix(in srgb, var(--fa-color-foreground) 4%, var(--fa-color-background))",
  ];

  for (const scheme of SCHEMES) {
    for (const kind of ["value", "current", "previous"] as const) {
      it(`${kind} (tema ${scheme === "dark" ? "scuro" : "chiaro"}): testo da 11px con almeno 4,5:1 sul suo fondo tenue, su ogni fondo`, () => {
        const color = marketColors(scheme)[kind];
        // Il fondo del bollino è il suo colore al 14% (regole `.fa-market-value` e `.fa-season-avg--*`).
        const background = `color-mix(in srgb, ${color} 14%, transparent)`;
        for (const ground of GROUNDS) {
          const ratio = textContrast(color, background, scheme, ground);
          expect(ratio, `${kind} ${color} su ${ground}`).toBeGreaterThanOrEqual(MIN);
        }
      });
    }
  }

  it("la tinta dei bollini nelle regole è davvero il 14% del colore (il test sopra misura quella)", () => {
    expect(declared(cssRuleBody(stylesCss, ".fa-market-value"), "background")).toBe(
      "color-mix(in srgb, var(--fa-market-value-color) 14%, transparent)",
    );
    expect(declared(cssRuleBody(stylesCss, ".fa-season-avg--current"), "background")).toBe(
      "color-mix(in srgb, var(--fa-market-current-color) 14%, transparent)",
    );
  });
});
