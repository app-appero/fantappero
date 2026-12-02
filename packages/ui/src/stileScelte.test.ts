import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./accessibility/contrast.js";

/**
 * «Scelte di stile» del sito (2/12): le regole dei fogli di stile condivisi. Un blocco per scelta,
 * con il numero della scelta nel titolo. Contrasti calcolati sui token come in `graphicFixes.test.ts`.
 */

const readCss = (name: string) => readFileSync(new URL(`./css/${name}`, import.meta.url), "utf8");
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

function customProperties(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/(--fa-[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], (match[2] ?? "").trim()]),
  );
}

/** Token come li vede il browser: nel tema chiaro prima il blocco chiaro, poi quello di base. */
function tokenResolver(scheme: "light" | "dark") {
  const tokensCss = readCss("tokens.css");
  const base = customProperties(/\[data-theme="fantappero"\]\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? "");
  const light =
    scheme === "light"
      ? customProperties(/\[data-color-scheme="light"\]\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? "")
      : {};
  const raw = (name: string): string => light[name] ?? base[name] ?? "";
  const resolve = (value: string): string => {
    const reference = /^var\((--fa-[\w-]+)\)$/.exec(value.trim())?.[1];
    if (!reference) {
      return value.trim();
    }
    return resolve(raw(reference));
  };
  return { resolve, raw };
}

/** I corpi di TUTTE le regole con quel selettore esatto (anche in una lista), senza commenti, uno dopo l'altro. */
function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>~]/g, "\\$&");
  const bodies = [
    ...stripComments(css).matchAll(
      new RegExp(`(?:^|[}\\n])\\s*(?:[^{}]*,\\s*)?${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, "gm"),
    ),
  ].map((match) => match[1] ?? "");
  if (bodies.length === 0) {
    throw new Error(`regola «${selector}» non trovata`);
  }
  return bodies.join("\n");
}

describe("Stile n. 4: un solo «selezionato» per filtri, schede e pillole", () => {
  const tokens = readCss("tokens.css");
  const components = readCss("components.css");
  const layout = readCss("layout.css");

  it("i token del selezionato esistono: sfumatura dei pulsanti principali + colore pieno di riserva, testo bianco", () => {
    expect(tokens).toMatch(/--fa-selected-bg:\s*var\(--fa-gradient-accent\),\s*var\(--fa-color-accent\);/);
    expect(tokens).toMatch(/--fa-selected-fg:\s*var\(--fa-color-on-brand\);/);
    expect(tokens).toMatch(/--fa-pill-height:\s*2\.75rem;/);
  });

  for (const scheme of ["dark", "light"] as const) {
    it(`tema ${scheme === "dark" ? "scuro" : "chiaro"}: il testo del selezionato fa almeno 4,5:1 su entrambi gli estremi della sfumatura`, () => {
      const { resolve, raw } = tokenResolver(scheme);
      const gradient = raw("--fa-gradient-accent");
      const stops = [...gradient.matchAll(/var\((--fa-[\w-]+)\)/g)].map((match) => resolve(`var(${match[1]})`));
      expect(stops.length).toBe(2);
      const text = resolve("var(--fa-selected-fg)");
      for (const stop of stops) {
        expect(contrastRatio(text, stop), `${text} su ${stop}`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it("scheda (Tabs), pillola condivisa, voce attiva del menù laterale e della barra in basso usano gli stessi token", () => {
    for (const body of [
      ruleBody(components, '.fa-tab[aria-selected="true"]'),
      ruleBody(components, ".fa-is-selected"),
      ruleBody(layout, ".fa-sidebar-nav__link--active"),
      ruleBody(layout, ".fa-bottom-nav__link--active"),
    ]) {
      expect(body).toContain("background: var(--fa-selected-bg)");
      expect(body).toContain("color: var(--fa-selected-fg)");
    }
  });

  it("le schede sono alte 44 px come le pillole", () => {
    expect(ruleBody(components, ".fa-tab")).toContain("min-height: var(--fa-pill-height, 2.75rem)");
  });
});

describe("Stile n. 5: schede (card) con un solo raggio (24 px) e un'ombra leggera uguale ovunque", () => {
  const tokens = readCss("tokens.css");
  const components = readCss("components.css");
  const layout = readCss("layout.css");
  const theme = readCss("theme.css");

  it("i token: raggio 24 px e ombra piccola del tema (chiaro e scuro)", () => {
    expect(tokens).toMatch(/--fa-card-radius:\s*var\(--fa-radius-xl\);/);
    expect(tokens).toMatch(/--fa-card-shadow:\s*var\(--fa-shadow-sm\);/);
    expect(tokenResolver("dark").resolve("var(--fa-card-radius)")).toBe("24px");
    expect(tokenResolver("light").resolve("var(--fa-card-radius)")).toBe("24px");
    // L'ombra è davvero «leggera»: stessa del token piccolo, mai quelle grandi.
    expect(tokens).not.toMatch(/--fa-card-shadow:\s*var\(--fa-shadow-(md|lg)\)/);
  });

  const SHARED_CARDS: Array<[string, string, string]> = [
    ["components.css", ".fa-card", components],
    ["components.css", ".fa-podium__card", components],
    ["components.css", ".fa-standings-card", components],
    ["theme.css", ".fa-state-panel", theme],
    ["layout.css", ".fa-lhome__card", layout],
    ["layout.css", ".fa-lhome__next", layout],
    ["layout.css", ".fa-lhome__hero", layout],
    ["layout.css", ".fa-login__panel .fa-card", layout],
  ];

  for (const [file, selector, css] of SHARED_CARDS) {
    it(`${selector} (${file}) usa il raggio e l'ombra delle schede, senza valori propri`, () => {
      const body = ruleBody(css, selector);
      expect(body).toContain("border-radius: var(--fa-card-radius)");
      expect(body).toContain("box-shadow: var(--fa-card-shadow)");
      expect(body).not.toMatch(/border-radius:\s*(\d|var\(--fa-radius-(sm|md|lg|xl)\))/);
      expect(body).not.toMatch(/box-shadow:\s*(\d|0 |var\(--fa-shadow)/);
    });
  }
});

describe("Stile n. 7: «S.V.» (senza voto) in grigio neutro", () => {
  const layout = readCss("layout.css");

  for (const scheme of ["dark", "light"] as const) {
    it(`tema ${scheme === "dark" ? "scuro" : "chiaro"}: testo e fondo del «S.V.» fanno almeno 4,5:1`, () => {
      const { resolve } = tokenResolver(scheme);
      const background = resolve("var(--fa-sv-bg)");
      const text = resolve("var(--fa-sv-fg)");
      expect(contrastRatio(text, background), `${text} su ${background}`).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("il fondo è un grigio neutro dei token (ardesia), non rosso né viola", () => {
    const tokens = readCss("tokens.css");
    expect(tokens).toMatch(/--fa-sv-bg:\s*var\(--fa-slate-500\);/);
    for (const scheme of ["dark", "light"] as const) {
      const hex = tokenResolver(scheme).resolve("var(--fa-sv-bg)");
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
      // Né rosso (r molto sopra b e g) né viola (r e b molto sopra g): poca saturazione, sfumatura verso il blu.
      expect(r, `${hex} rosso?`).toBeLessThanOrEqual(b);
      expect(Math.max(r, g, b) - Math.min(r, g, b), `${hex} troppo saturo`).toBeLessThanOrEqual(80);
    }
  });

  it("sul campo il «S.V.» (cartellino, nome, bollino) usa i token e non ha più viola né alone", () => {
    for (const selector of [
      ".fa-pitch-player--sv .fa-pitch-player__card",
      ".fa-pitch-player--sv .fa-pitch-player__name",
      ".fa-pitch-player__score--sv",
    ]) {
      const body = ruleBody(layout, selector);
      expect(body, selector).toContain("var(--fa-sv-bg)");
      expect(body, selector).not.toMatch(/#[0-9a-fA-F]{3,6}\b|rgba?\(/);
    }
    expect(ruleBody(layout, ".fa-pitch-player__score--sv")).toContain("color: var(--fa-sv-fg)");
    expect(ruleBody(layout, ".fa-pitch-player--sv .fa-pitch-player__name")).toContain("color: var(--fa-sv-fg)");
  });
});

describe("Stile n. 9: sfumatura sul bordo delle file che scorrono di lato", () => {
  const components = readCss("components.css");

  it("la classe condivisa fa-scroll-fade ha le sfumature a destra, a sinistra e su entrambi i lati, senza barra di scorrimento", () => {
    expect(ruleBody(components, ".fa-scroll-fade")).toContain("scrollbar-width: none");
    expect(ruleBody(components, ".fa-scroll-fade::-webkit-scrollbar")).toContain("display: none");
    const end = ruleBody(components, '.fa-scroll-fade[data-fade="end"]');
    expect(end).toContain("mask-image: linear-gradient(to right, #000 calc(100% - var(--fa-fade-size)), transparent)");
    expect(end).toContain("-webkit-mask-image");
    const start = ruleBody(components, '.fa-scroll-fade[data-fade="start"]');
    expect(start).toContain("mask-image: linear-gradient(to left, #000 calc(100% - var(--fa-fade-size)), transparent)");
    const both = ruleBody(components, '.fa-scroll-fade[data-fade="start end"]');
    expect(both).toContain("transparent,");
    expect(both).toContain("#000 var(--fa-fade-size)");
    expect(both).toContain("#000 calc(100% - var(--fa-fade-size))");
  });

  it("senza data-fade (contenuto che ci sta tutto) nessuna sfumatura: la maschera è solo sui tre stati", () => {
    const withoutMask = components.replace(/\.fa-scroll-fade\[data-fade="[^"]+"\]\s*\{[^}]*\}/g, "");
    expect(withoutMask).not.toMatch(/mask-image/);
  });
});

describe("Stile n. 3: tre soli tipi di pulsante, alti 44 px", () => {
  const components = readCss("components.css");
  const layout = readCss("layout.css");

  it("il pulsante normale è alto 44 px", () => {
    expect(ruleBody(components, ".fa-btn")).toContain("min-height: 2.75rem");
  });

  it("il «piccolo» è alto 44 px fino a 1279 px e compatto (32 px) solo da 1280 px in su", () => {
    const base = /\n\.fa-btn--sm\s*\{([^}]*)\}/.exec(stripComments(components))?.[1] ?? "";
    expect(base).toContain("min-height: 2.75rem");
    const wide = /@media \(min-width: 80rem\)\s*\{\s*\.fa-btn--sm:not\(\.fa-btn--primary\)\s*\{([^}]*)\}/.exec(
      stripComments(components),
    )?.[1];
    expect(wide, "regola del piccolo da 1280 px").toBeDefined();
    expect(wide).toContain("min-height: 2rem");
  });

  it("il «piccolo» non è mai l'azione principale: il compatto esclude il principale", () => {
    expect(stripComments(components)).toMatch(/\.fa-btn--sm:not\(\.fa-btn--primary\)/);
    expect(stripComments(components)).not.toMatch(/\.fa-btn--primary\s*\{[^}]*min-height:\s*2(?:rem|\.\d)/);
  });

  it("«ghost» non è un quarto stile: sta nella stessa lista di selettori del secondario", () => {
    expect(stripComments(components)).toMatch(/\.fa-btn--secondary,\s*\.fa-btn--ghost\s*\{/);
    expect(ruleBody(components, ".fa-btn--ghost")).not.toContain("color: var(--fa-color-accent)");
  });

  it("il pericolo è rosso pieno con testo bianco, senza varianti", () => {
    const body = ruleBody(components, ".fa-btn--danger");
    expect(body).toContain("background-color: var(--fa-danger-600)");
    expect(body).toContain("color: #ffffff");
  });

  it("«Chiudi» del cassetto non ha più uno stile suo da testo semplice", () => {
    const body = ruleBody(layout, ".fa-nav-drawer__close");
    expect(body).not.toMatch(/background:\s*transparent/);
    expect(body).not.toMatch(/border:\s*0/);
  });
});
