import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import layoutCss from "../../../packages/ui/src/css/layout.css?raw";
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

describe("percorso in alto a telefono (N9)", () => {
  it("i link («Leghe», «Profilo»…) hanno un'area da 44px e il margine negativo la tiene nello stesso posto", () => {
    const phone = mediaBlock(layoutCss, "max-width: 767px");
    const link = cssRuleBody(phone, ".fa-breadcrumb__link");
    expect(link).toContain("display: inline-block");
    // Riga da 18px (12px × 1,5) + 13px sopra e sotto = 44px; 6px di lato.
    expect(link).toContain("padding: 13px 6px");
    expect(link).toContain("margin: -13px -6px");
  });

  it("la regola base del link (sopra i 767px) non ha padding: l'area più grande vale solo a telefono", () => {
    const base = /\n\.fa-breadcrumb__link\s*\{([^}]*)\}/.exec(layoutCss)?.[1] ?? "";
    expect(base).toContain("text-decoration: none");
    expect(base).not.toContain("padding");
  });
});

describe("spazi fra i blocchi (N10 e N11)", () => {
  it("N10: «113 FANTALLENATORI» ha 24px sopra e 16px sotto (era attaccato al riquadro dei filtri)", () => {
    const count = cssRuleBody(stylesCss, ".fa-manager-directory__count");
    expect(count).toContain("margin: var(--fa-space-lg) 0 var(--fa-space-md)");
    expect(count).not.toMatch(/margin:\s*0;/);
  });

  it("N11: in «Crea lega» il modulo è una griglia con 16px fra un campo e l'altro, senza margini che si sommano", () => {
    const form = cssRuleBody(stylesCss, '[data-testid="create-league-form"]');
    expect(form).toContain("display: grid");
    expect(form).toContain("gap: var(--fa-space-md)");
    expect(cssRuleBody(stylesCss, '[data-testid="create-league-form"] > .fa-competition-picker')).toContain("margin: 0");
  });

  it("N11: nel Profilo «Elimina account» ha 16px fra testo e campi, il pulsante resta largo quanto il testo", () => {
    const block = cssRuleBody(stylesCss, ".fa-profile-privacy-actions");
    expect(block).toContain("display: grid");
    expect(block).toContain("gap: var(--fa-space-md)");
    expect(cssRuleBody(stylesCss, ".fa-profile-privacy-actions > .fa-btn")).toContain("justify-self: start");
  });

  it("N11: «Crea lega» e il Profilo si disegnano con il modulo e il blocco «Elimina account»", () => {
    const create = renderRoute("/leghe/crea?persona=admin");
    expect(create).toContain('data-testid="create-league-form"');
    const profile = renderRoute("/profilo?persona=member&stato=success");
    expect(profile).toContain('class="fa-profile-privacy-actions"');
    expect(profile).toContain("Conferma digitando ELIMINA");
  });
});

describe("campi e bersagli (N14, N15 e N16)", () => {
  it("N14: il prezzo spento (rosa piena) non ha il bordo ambra", () => {
    const disabled = cssRuleBody(stylesCss, ".fa-roster-price-input--suggested:disabled");
    expect(disabled).toContain("border-color: var(--fa-color-input-border)");
    // Il bordo ambra c'è solo sul campo acceso.
    expect(cssRuleBody(stylesCss, ".fa-roster-price-input--suggested")).toContain("border-color: var(--fa-market-value-color)");
  });

  it("N15: la «i» della barra del Mercato è il pulsante stesso da 44×44, col cerchio da 24px disegnato dentro", () => {
    const badge = cssRuleBody(stylesCss, ".fa-market-gate .fa-info-badge");
    expect(badge).toContain("width: 2.75rem");
    expect(badge).toContain("height: 2.75rem");
    // Il margine negativo ((44-24)/2 = 10px) lascia lo stesso posto di prima nella riga.
    expect(badge).toContain("margin: -0.625rem");
    const ring = cssRuleBody(stylesCss, ".fa-market-gate .fa-info-badge::before");
    expect(ring).toContain("inset: 0.625rem");
    expect(ring).toContain("border-radius: 999px");
  });

  it("N16: la colonna del «+» e della ✕ nel Listone è larga 44px (era 30px, e il pulsante da 43px usciva)", () => {
    expect(stylesCss).not.toMatch(/\.fa-roster-col--action\s*\{\s*width:\s*1\.9rem/);
    const columns = [...stylesCss.matchAll(/\n  \.fa-roster-col--action \{\s*width: 2\.75rem;/g)];
    expect(columns.length).toBeGreaterThanOrEqual(2);
  });
});

describe("Classifica: «Classifica» non compare due volte (N19)", () => {
  it("la regione della tabella non ha il titoletto «Classifica» sopra: c'è già il titolo della pagina", () => {
    const html = renderRoute("/classifica?persona=member&stato=success");
    expect(html).toContain('data-testid="wireframe-region-standings"');
    expect(html).toContain('data-wireframe-region="Classifica"');
    expect(html).not.toContain('class="fa-wireframe-section__label">Classifica<');
    expect(html).toContain('<h1 class="fa-page-container__title">Classifica</h1>');
    // Il titolo resta uno solo fra quelli che si leggono (la didascalia della tabella è un'altra frase).
    // Dentro la regione della tabella nessun testo «Classifica» da solo (la didascalia è «Classifica lega»).
    const region = html.slice(html.indexOf('data-testid="wireframe-region-standings"'));
    const lines = region.replace(/<[^>]*>/g, "\n").split("\n").map((line) => line.trim());
    expect(lines.filter((line) => line === "Classifica")).toHaveLength(0);
    expect(region.indexOf("<header")).toBe(-1);
  });
});
