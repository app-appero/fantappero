import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import stylesCss from "./styles.css?raw";
import { AuthProvider } from "./auth/AuthContext";
import { AppRoutes } from "./routes";
import { MemoryRouter } from "./router/simpleRouter";
import { cssRuleBody } from "./test/cssContrast";

// Verifica grafica del sito, «dopo» le correzioni del 1/12 (rapporto del 2/12): le regole dei fogli di
// stile e i testi che si leggono. I contrasti dei colori sono in `statusBadgeContrast.test.ts` e in
// `packages/ui/src/graphicFixes.dopo.test.ts`.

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

const ruleBody = (selector: string, css = stylesCss) => cssRuleBody(css, selector);

describe("Ricalcola turno: intestazione e piede sempre in vista (N3)", () => {
  const dialog = ruleBody(".fa-modal__dialog.fa-recalc-dialog");

  it("la finestra è una colonna con altezza massima e senza scorrimento proprio", () => {
    expect(dialog).toContain("display: flex");
    expect(dialog).toContain("flex-direction: column");
    expect(dialog).toContain("overflow: hidden");
    expect(dialog).toMatch(/max-height:\s*calc\(100dvh/);
    // Ripiego per i browser senza `dvh`.
    expect(dialog).toMatch(/max-height:\s*calc\(100vh/);
  });

  it("scorre solo il corpo; intestazione e piede non si riducono", () => {
    const body = ruleBody(".fa-recalc-dialog .fa-modal__body");
    expect(body).toContain("overflow-y: auto");
    expect(body).toContain("min-height: 0");
    expect(body).toContain("flex: 1 1 auto");
    const bars = ruleBody(".fa-recalc-dialog .fa-modal__header");
    expect(bars).toContain("flex: 0 0 auto");
  });

  it("il piede non usa «fixed» né «sticky»: sta nella colonna e a telefono non copre la tastiera", () => {
    const footer = ruleBody(".fa-recalc-dialog .fa-modal__footer");
    expect(footer).not.toMatch(/position:\s*(fixed|sticky)/);
    const fixedRules = [...stylesCss.matchAll(/([^{}]*\.fa-recalc[^{}]*)\{[^}]*position:\s*fixed/g)];
    expect(fixedRules).toHaveLength(0);
  });
});

describe("Ricalcola turno: anello di focus visibile nel tema chiaro (N17)", () => {
  it("le scelte (formule e turni) hanno un anello pieno col token di focus, non l'alone chiaro", () => {
    const ring = ruleBody(".fa-recalc-card:has(input:focus-visible)");
    expect(ring).toContain("outline: 3px solid var(--fa-color-focus-ring)");
    expect(ring).not.toContain("--fa-shadow-focus");
  });
});

describe("Profilo di un fantallenatore a 390px (voce 29 e N7)", () => {
  it("la colonna della griglia si può restringere e i blocchi non superano la pagina", () => {
    expect(ruleBody(".fa-coach-profile")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(ruleBody(".fa-coach-profile")).toContain("min-width: 0");
    expect(ruleBody(".fa-coach-profile > *")).toContain("max-width: 100%");
    expect(ruleBody(".fa-coach-profile > *")).toContain("min-width: 0");
    expect(ruleBody(".fa-coach-profile__header > div")).toContain("min-width: 0");
  });

  it("nomi, frase finale e avviso vanno a capo invece di uscire", () => {
    expect(ruleBody(".fa-coach-profile__title")).toContain("overflow-wrap: anywhere");
    expect(ruleBody(".fa-coach-profile__hint")).toContain("overflow-wrap: anywhere");
  });

  it("a telefono i tre numeri stanno su una riga se ci stanno (colonne da almeno 6,5rem che si adattano)", () => {
    const phone = mediaBlock(stylesCss, "max-width: 767px");
    expect(phone).toMatch(/\.fa-coach-profile__tiles\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fit, minmax\(6\.5rem, 1fr\)\)/);
    // Non più una colonna sola (un numero per riga).
    expect(phone).not.toMatch(/\.fa-coach-profile__tiles\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/);
  });

  it("il nome compare una sola volta: il titolo della pagina è fisso, il nome sta nell'intestazione del profilo", () => {
    const html = renderRoute("/fantallenatori/manager-lucia?persona=admin&stato=success");
    expect(html).toContain('<h1 class="fa-page-container__title">Profilo fantallenatore</h1>');
    const headings = [...html.matchAll(/<h[1-3][^>]*>([^<]*)<\/h[1-3]>/g)].map((match) => match[1]);
    expect(headings.filter((text) => text === "Lucia Bianchi")).toHaveLength(1);
  });
});
