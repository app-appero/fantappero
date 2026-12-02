import { describe, expect, it } from "vitest";
import stylesCss from "./styles.css?raw";

// Verifica grafica del sito, «dopo» le correzioni del 1/12 (rapporto del 2/12): le regole dei fogli di
// stile che si leggono. I contrasti dei colori sono in `packages/ui/src/graphicFixes.dopo.test.ts`.

/** Il corpo `{ ... }` della prima regola con questo selettore (esatto, con eventuali altri selettori nella lista). */
function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[},\\n])\\s*(?:[^{}]*,\\s*)?${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, "m").exec(css);
  expect(match, `regola «${selector}»`).not.toBeNull();
  return match?.[1] ?? "";
}

describe("Ricalcola turno: intestazione e piede sempre in vista (N3)", () => {
  const dialog = ruleBody(stylesCss, ".fa-modal__dialog.fa-recalc-dialog");

  it("la finestra è una colonna con altezza massima e senza scorrimento proprio", () => {
    expect(dialog).toContain("display: flex");
    expect(dialog).toContain("flex-direction: column");
    expect(dialog).toContain("overflow: hidden");
    expect(dialog).toMatch(/max-height:\s*calc\(100dvh/);
    // Ripiego per i browser senza `dvh`.
    expect(dialog).toMatch(/max-height:\s*calc\(100vh/);
  });

  it("scorre solo il corpo; intestazione e piede non si riducono", () => {
    const body = ruleBody(stylesCss, ".fa-recalc-dialog .fa-modal__body");
    expect(body).toContain("overflow-y: auto");
    expect(body).toContain("min-height: 0");
    expect(body).toContain("flex: 1 1 auto");
    const bars = ruleBody(stylesCss, ".fa-recalc-dialog .fa-modal__header");
    expect(bars).toContain("flex: 0 0 auto");
  });

  it("il piede non usa «fixed» né «sticky»: sta nella colonna e a telefono non copre la tastiera", () => {
    const footer = ruleBody(stylesCss, ".fa-recalc-dialog .fa-modal__footer");
    expect(footer).not.toMatch(/position:\s*(fixed|sticky)/);
    const fixedRules = [...stylesCss.matchAll(/([^{}]*\.fa-recalc[^{}]*)\{[^}]*position:\s*fixed/g)];
    expect(fixedRules).toHaveLength(0);
  });
});

describe("Ricalcola turno: anello di focus visibile nel tema chiaro (N17)", () => {
  it("le scelte (formule e turni) hanno un anello pieno col token di focus, non l'alone chiaro", () => {
    const ring = ruleBody(stylesCss, ".fa-recalc-card:has(input:focus-visible)");
    expect(ring).toContain("outline: 3px solid var(--fa-color-focus-ring)");
    expect(ring).not.toContain("--fa-shadow-focus");
  });
});
