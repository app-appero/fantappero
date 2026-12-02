import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const LEAGUES = [
  { id: "lega-1", name: "QA-PREP-PARI", role: "league_admin", state: "active" },
  { id: "lega-2", name: "Amici del Bar", role: "member", state: "configuring" },
];

// La sessione è finta: bastano le leghe e quella attiva.
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    leagues: LEAGUES,
    activeLeagueId: "lega-1",
    activeLeague: LEAGUES[0],
    leaguesError: null,
    setActiveLeagueId: vi.fn(),
  }),
}));

import { MyLeaguesPage } from "../pages/MyLeaguesPage";
import { MemoryRouter } from "../router/simpleRouter";
import {
  AdminBreadcrumb,
  LEAGUE_PAGE_PATH,
  LeagueBreadcrumb,
  LeaguesBreadcrumb,
  MY_LEAGUES_PATH,
  adminBreadcrumbItems,
  leagueBreadcrumbItems,
} from "./PageBreadcrumbs";

// Stile n. 2 (2/12): il percorso in alto è sempre «Leghe › nome lega › pagina»; nel pannello «Operazioni › pagina».

function inSession(node: ReturnType<typeof createElement>, path = "/") {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path], children: node }));
}

/** Il testo del percorso: voci e separatori nell'ordine in cui si leggono. */
function trailOf(html: string): string[] {
  const nav = /<nav[^>]*class="fa-breadcrumb"[^>]*>([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
  return [...nav.matchAll(/<(?:a|span)[^>]*class="fa-breadcrumb__(?:link|current)"[^>]*>([^<]*)</g)].map((m) => m[1] ?? "");
}

describe("Stile n. 2: voci del percorso", () => {
  it("una pagina di lega è «Leghe › nome lega › pagina», con «Leghe» che porta all'elenco delle leghe", () => {
    const items = leagueBreadcrumbItems("QA-PREP-PARI", [{ label: "Turni", href: "/turni" }, { label: "Partita" }]);
    expect(items).toEqual([
      { label: "Leghe", href: MY_LEAGUES_PATH },
      { label: "QA-PREP-PARI", href: LEAGUE_PAGE_PATH },
      { label: "Turni", href: "/turni" },
      { label: "Partita" },
    ]);
    // L'elenco vero delle leghe, non la pagina della lega e non Amministrazione.
    expect(MY_LEAGUES_PATH).toBe("/leghe/elenco");
    expect(MY_LEAGUES_PATH).not.toBe(LEAGUE_PAGE_PATH);
    expect(MY_LEAGUES_PATH).not.toMatch(/admin|amministrazione/);
  });

  it("nella Home lega il nome della lega è l'ultima voce, senza link", () => {
    expect(leagueBreadcrumbItems("Amici del Bar")).toEqual([
      { label: "Leghe", href: MY_LEAGUES_PATH },
      { label: "Amici del Bar" },
    ]);
  });

  it("se il nome non è ancora noto si legge «Lega», mai una voce vuota", () => {
    expect(leagueBreadcrumbItems(null, [{ label: "Rosa" }])[1]).toEqual({ label: "Lega", href: LEAGUE_PAGE_PATH });
    expect(leagueBreadcrumbItems("  ", [{ label: "Rosa" }])[1]?.label).toBe("Lega");
  });

  it("nel pannello operatore è sempre «Operazioni › pagina»", () => {
    expect(adminBreadcrumbItems("Utenti")).toEqual([{ label: "Operazioni", href: "/admin" }, { label: "Utenti" }]);
    expect(adminBreadcrumbItems("Riepilogo", { current: true })).toEqual([{ label: "Operazioni" }, { label: "Riepilogo" }]);
  });
});

describe("Stile n. 2: percorso disegnato", () => {
  it("con la lega attiva si legge «Leghe › QA-PREP-PARI › Turni» e il separatore è «›»", () => {
    const html = inSession(createElement(LeagueBreadcrumb, { trail: [{ label: "Turni" }] }));
    expect(trailOf(html)).toEqual(["Leghe", "QA-PREP-PARI", "Turni"]);
    expect(html).toContain('href="/leghe/elenco"');
    expect(html).toContain('href="/leghe"');
    expect(html).toContain("›");
    expect(html).not.toMatch(/fa-breadcrumb__separator[^>]*>\s*\/\s*</);
  });

  it("le pagine senza una lega («Crea lega», «Inviti») sono «Leghe › pagina»", () => {
    const html = renderToStaticMarkup(createElement(LeaguesBreadcrumb, { page: "Inviti ricevuti" }));
    expect(trailOf(html)).toEqual(["Leghe", "Inviti ricevuti"]);
    expect(html).toContain('href="/leghe/elenco"');
  });

  it("il pannello operatore è «Operazioni › Utenti»", () => {
    const html = renderToStaticMarkup(createElement(AdminBreadcrumb, { page: "Utenti" }));
    expect(trailOf(html)).toEqual(["Operazioni", "Utenti"]);
    expect(html).toContain('href="/admin"');
  });
});

describe("Stile n. 2: «Le mie leghe»", () => {
  it("elenca le leghe dell'utente con avatar, ruolo e un pulsante «Entra»", () => {
    const html = inSession(createElement(MyLeaguesPage), "/leghe/elenco");
    expect(html).toContain('data-testid="my-leagues-list"');
    expect(html).toContain("Le mie leghe");
    expect(html).toContain("QA-PREP-PARI");
    expect(html).toContain("Amici del Bar");
    expect(html).toContain("Amministratore · Attiva · lega attiva");
    expect(html).toContain("Partecipante · Configurazione");
    expect(html).toContain("fa-avatar-initials");
    expect(html).toContain('data-testid="my-leagues-open-lega-1"');
    expect(html).toContain('data-testid="my-leagues-open-lega-2"');
    expect(html).toContain("Entra");
    // Chi amministra più leghe sceglie da qui: nessun salto in Amministrazione.
    expect(html).not.toContain("/lega/amministrazione");
  });
});
