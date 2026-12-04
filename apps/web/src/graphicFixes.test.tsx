import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import componentsCss from "../../../packages/ui/src/css/components.css?raw";
import layoutCss from "../../../packages/ui/src/css/layout.css?raw";
import stylesCss from "./styles.css?raw";
import { AuthProvider } from "./auth/AuthContext";
import { leagueStateChipClass } from "./leagues/leagueLabels";
import { AppRoutes } from "./routes";
import { MemoryRouter } from "./router/simpleRouter";

// Verifica grafica del sito (1/12): le correzioni che si leggono nei testi e nei fogli di stile.
// I contrasti dei colori sono in `packages/ui/src/graphicFixes.test.ts`.

vi.mock("./api/auth", () => ({
  login: vi.fn(),
  register: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  verifyEmail: vi.fn(),
  fetchMe: vi.fn(),
  refresh: vi.fn(),
  logout: vi.fn(),
  resendVerification: vi.fn(),
}));

vi.mock("./api/leagues", () => ({
  fetchCompetitions: vi.fn(),
  fetchMyLeagues: vi.fn(),
  createLeague: vi.fn(),
  fetchLeague: vi.fn(),
  fetchLeagueMembersPublic: vi.fn(),
  fetchLeagueCalendar: vi.fn(),
  deleteLeague: vi.fn(),
  fetchLeagueAdminPanel: vi.fn(),
  updateLeagueRules: vi.fn(),
  transitionLeagueState: vi.fn(),
  fetchLeagueMembers: vi.fn(),
  transferLeagueAdmin: vi.fn(),
  removeLeagueMember: vi.fn(),
  fetchLeagueInvites: vi.fn(),
  createLeagueInvite: vi.fn(),
  revokeLeagueInvite: vi.fn(),
  acceptLeagueInvite: vi.fn(),
  fetchLeagueCalendarAdmin: vi.fn(),
  generateLeagueCalendar: vi.fn(),
  confirmLeagueCalendar: vi.fn(),
}));

function renderRoute(path: string) {
  return renderToStaticMarkup(
    createElement(MemoryRouter, {
      initialEntries: [path],
      children: createElement(AuthProvider, {
        children: createElement(AppRoutes),
      }),
    }),
  );
}

/** Tutti i blocchi `@media (...) { ... }` con quella condizione, uno dopo l'altro. */
function mediaBlock(css: string, query: string): string {
  const marker = `@media (${query}) {`;
  const blocks: string[] = [];
  let from = css.indexOf(marker);
  expect(from, `@media (${query})`).toBeGreaterThanOrEqual(0);
  while (from >= 0) {
    let depth = 0;
    let close = -1;
    for (let i = css.indexOf("{", from); i < css.length; i += 1) {
      if (css[i] === "{") depth += 1;
      if (css[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          close = i;
          break;
        }
      }
    }
    expect(close, `@media (${query}) non chiusa`).toBeGreaterThan(from);
    blocks.push(css.slice(from, close + 1));
    from = css.indexOf(marker, close);
  }
  return blocks.join("\n");
}

/** Solo il testo che si legge nella pagina, senza tag né nomi di classe. */
function visibleText(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

describe("testi in italiano, stessi termini ovunque (verifica grafica 1/12)", () => {
  it("la pagina Fantallenatori si chiama così nel titolo e nel percorso, non «Directory»", () => {
    const html = renderRoute("/fantallenatori?persona=admin&stato=success");
    expect(html).toContain('<h1 class="fa-page-container__title">Fantallenatori</h1>');
    expect(html).toContain("Fantallenatori");
    expect(visibleText(html)).not.toMatch(/directory/i);
  });

  it("«Invia il link per la nuova password», non «Invia link di reset»", () => {
    const html = renderRoute("/accedi/recupera");
    expect(html).toContain("Invia il link per la nuova password");
    expect(html).not.toContain("Invia link di reset");
  });

  it("«Crea lega»: i paesi dei campionati sono in italiano", () => {
    const html = renderRoute("/leghe/crea?persona=admin");
    for (const country of ["Inghilterra", "Spagna", "Italia", "Germania", "Francia"]) {
      expect(html, country).toContain(country);
    }
    for (const country of ["England", "Spain", "Italy", "Germany", "France"]) {
      expect(html, country).not.toContain(country);
    }
  });

  it("la classifica non ha più «Ranking lega»", () => {
    const html = renderRoute("/classifica?persona=member&stato=success");
    expect(html).not.toContain("Ranking");
  });

  it("nel Profilo «Elimina il mio account» è un pulsante rosso di pericolo e «Carica avatar» uno secondario", () => {
    const html = renderRoute("/profilo?persona=member&stato=success");
    expect(html).toMatch(/<button[^>]*class="fa-btn fa-btn--danger"[^>]*data-testid="profile-delete-submit"/);
    expect(html).toMatch(/<label class="fa-btn fa-btn--secondary"[^>]*>(?:Carica avatar|Caricamento…)/);
    expect(html).not.toContain("fa-button");
  });
});

describe("bollino di stato della Home lega", () => {
  it("«Attiva» ha la variante verde, gli altri stati restano come prima", () => {
    expect(leagueStateChipClass("active")).toContain("fa-lhome__chip--active");
    for (const state of ["draft", "configuring", "auction", "concluded", "archived"] as const) {
      expect(leagueStateChipClass(state)).toBe("fa-lhome__chip fa-lhome__chip--state");
    }
    expect(leagueStateChipClass(null)).toBe("fa-lhome__chip fa-lhome__chip--state");
  });

  it("la media della stagione passata è grigia, non più rossa", () => {
    const dark = /:root\s*\{[^}]*--fa-market-previous-color:\s*([^;]+);/.exec(stylesCss)?.[1];
    const light = /\[data-color-scheme="light"\]\s*\{[^}]*--fa-market-previous-color:\s*([^;]+);/.exec(stylesCss)?.[1];
    expect(dark).toBe("var(--fa-color-foreground-muted)");
    expect(light).toBe("var(--fa-color-foreground-muted)");
  });
});

describe("pagina non trovata (404)", () => {
  it("ha i margini di 16px a ogni larghezza, il logo e il pulsante da 44px", () => {
    const html = renderRoute("/percorso-che-non-esiste");
    expect(html).toContain('<main class="fa-not-found"');
    expect(html).toContain("fa-brand-logo");
    expect(html).toMatch(/class="fa-btn fa-btn--primary"[^>]*data-testid="not-found-home"/);
    const rule = /\.fa-not-found\s*\{([^}]*)\}/.exec(stylesCss)?.[1] ?? "";
    expect(rule).toContain("var(--fa-space-md) + env(safe-area-inset-left, 0px)");
    expect(rule).toContain("var(--fa-space-md) + env(safe-area-inset-right, 0px)");
    // «.fa-btn» ha altezza minima 2,75rem (44px).
    expect(/\.fa-btn\s*\{[^}]*min-height:\s*2\.75rem/.test(componentsCss)).toBe(true);
  });
});

describe("margini e scorrimento orizzontale", () => {
  it("a telefono le pagine hanno 16px ai lati (prima 8px)", () => {
    const phone = mediaBlock(layoutCss, "max-width: 767px");
    expect(/\.fa-app-shell__main\s*\{[^}]*padding-inline:\s*var\(--fa-space-md\)/.test(phone)).toBe(true);
    const phoneStyles = mediaBlock(stylesCss, "max-width: 767px");
    expect(phoneStyles).toContain("padding-left: calc(var(--fa-space-md) + env(safe-area-inset-left, 0px))");
    expect(phoneStyles).not.toMatch(/\.fa-app-shell__main\s*\{[^}]*var\(--fa-space-sm\) \+ env\(safe-area-inset-left/);
  });

  it("le colonne della pagina si possono restringere (min-width: 0), niente scorrimento di lato a 768", () => {
    expect(/\.fa-page-container__body > \*\s*\{\s*min-width:\s*0;/.test(layoutCss)).toBe(true);
  });

  it("Scontro diretto: le squadre una sotto l'altra sotto i 900px e il campo si può restringere", () => {
    expect(/\[data-testid="matchup-detail"\] \.fa-pitch-wrap\s*\{\s*min-width:\s*0;/.test(stylesCss)).toBe(true);
    const narrow = mediaBlock(stylesCss, "max-width: 899px");
    expect(narrow).toContain('[data-testid="matchup-detail"] .fa-pitch-row');
    expect(narrow).toContain("grid-template-columns: minmax(0, 1fr)");
  });

  it("Job: una sola colonna sotto i 1000px, titolo da 20px e titolo che può restringersi", () => {
    const narrow = mediaBlock(stylesCss, "max-width: 999px");
    expect(narrow).toMatch(/\.fa-jobs__grid\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\)/);
    expect(narrow).toMatch(/\.fa-job__title\s*\{\s*font-size:\s*1\.25rem/);
    // Il titolo può restringersi, ma non l'interruttore (QA 4/12: restava largo 2-8 px).
    expect(/\.fa-job__head > div:not\(\.fa-switch\)\s*\{\s*min-width:\s*0;/.test(stylesCss)).toBe(true);
    expect(/\.fa-job__head \.fa-switch\s*\{\s*flex-shrink:\s*0;/.test(stylesCss)).toBe(true);
  });
});

describe("bersagli da 44px (verifica grafica 1/12)", () => {
  it("la campanella è 44×44 a ogni larghezza e il bollino è piccolo, nell'angolo", () => {
    const trigger = /\.fa-notification-center__trigger\s*\{([^}]*)\}/.exec(stylesCss)?.[1] ?? "";
    expect(trigger).toContain("min-width: 2.75rem");
    expect(trigger).toContain("min-height: 2.75rem");
    const badge = /\.fa-notification-center__badge\s*\{([^}]*)\}/.exec(stylesCss)?.[1] ?? "";
    expect(badge).toContain("font-size: 0.625rem");
    expect(badge).toContain("top: -0.25rem");
    expect(badge).toContain("right: -0.25rem");
  });

  it("a telefono link e nomi dei giocatori crescono col padding e il margine negativo lo annulla", () => {
    const phone = mediaBlock(stylesCss, "max-width: 767px");
    const names = /\n\s*\.fa-athlete-name\s*\{([^}]*)\}/.exec(phone)?.[1] ?? "";
    expect(names).toContain("box-sizing: content-box");
    expect(names).toContain("padding-block: 14px");
    expect(names).toContain("margin-block: -14px");
    for (const selector of [
      ".fa-auth-layout__forgot a",
      ".fa-auth-layout__register a",
      ".fa-login-cards__note a",
      ".fa-privacy__back a",
      '[data-testid="fixture-back"]',
    ]) {
      expect(phone, selector).toContain(selector);
    }
    expect(phone).toMatch(/padding:\s*14px 6px;\s*margin:\s*-14px -6px;/);
  });
});

describe("barra delle azioni della Formazione", () => {
  it("la pagina si ferma sopra la barra: scroll-padding pari alla sua altezza", () => {
    expect(stylesCss).toMatch(
      /html:has\(\.fa-formation-layout__actions\)\s*\{\s*scroll-padding-bottom:\s*calc\(var\(--fa-formation-bar-h, 8\.5rem\) \+ var\(--fa-space-md\)\);/,
    );
  });
});
