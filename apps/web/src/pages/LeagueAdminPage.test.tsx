import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../auth/AuthContext";
import { AppRoutes } from "../routes";
import { MemoryRouter } from "../router/simpleRouter";
import leagueAdminSource from "./LeagueAdminPage.tsx?raw";

vi.mock("../api/auth", () => ({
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

vi.mock("../api/leagues", () => ({
  fetchCompetitions: vi.fn(),
  fetchMyLeagues: vi.fn(),
  createLeague: vi.fn(),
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
  fetchLeague: vi.fn(),
  fetchLeagueMembersPublic: vi.fn(),
  fetchLeagueCalendar: vi.fn(),
  deleteLeague: vi.fn(),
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

describe("EP03-02 league admin page", () => {
  it("renders positive flow in demo admin mode", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin");
    expect(html).toContain('data-testid="league-admin-setup"');
    expect(html).toContain('data-testid="league-admin-form"');
    expect(html).toContain("Regole");
    expect(html).not.toContain("Preset");
    expect(html).toContain("blocco formazione");
    expect(html).not.toMatch(/lock formazione/i);
    expect(html).toContain("Partecipanti");
    expect(html).toContain("Crediti iniziali");
    expect(html).toContain("Salva configurazione");
    expect(html).toContain("Prossime fasi");
    expect(html).toContain('id="tab-configurazione"');
    expect(html).toContain('id="tab-invitati"');
    expect(html).toContain("Invitati");
    // Tab Invitati bloccata finché non si salva: contenuto invitati non montato.
    expect(html).not.toContain('data-testid="league-invite-create"');
    expect(html).not.toContain('data-testid="league-members-list"');
    expect(html).toContain('data-testid="league-season-panel"');
    expect(html).toContain("Stato stagione");
    expect(html).toContain("Prerequisiti mancanti");
    expect(html).toContain("partecipanti → rose → calendario");
    expect(html).toContain('data-testid="league-season-blocker-participant_count_mismatch"');
    expect(html).toContain('data-testid="league-season-blocker-locked-fantasy_teams_not_configured"');
    expect(html).toContain('data-testid="league-season-blocker-locked-calendar_not_configured"');
    expect(html).toContain("Vai ai partecipanti");
    expect(html).not.toContain("Vai a squadre e rose →");
    expect(html).not.toContain("Vai al calendario →");
    expect(html).not.toContain("Inizia la configurazione");
    expect(html).not.toContain("Avvia stagione");
    expect(html).toMatch(/id="tab-invitati"[^>]*disabled/);
  });

  it("renders empty state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&stato=empty");
    expect(html).toContain('data-testid="league-admin-empty"');
    expect(html).toContain("Nessuna lega selezionata");
  });

  it("renders error state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&stato=error");
    expect(html).toContain('data-testid="league-admin-error"');
    expect(html).toContain("Errore di caricamento");
  });

  it("blocks non-admin users", () => {
    const html = renderRoute("/lega/amministrazione?persona=member");
    expect(html).toContain('data-testid="route-forbidden"');
    expect(html).toContain("Permessi insufficienti");
  });

  it("renders empty invite state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&inviti=empty");
    expect(html).toContain('data-testid="league-invites-empty"');
    expect(html).toContain("Nessun invito");
  });

  it("renders invite error state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&inviti=error");
    expect(html).toContain('data-testid="league-invites-error"');
    expect(html).toContain("Inviti non disponibili");
  });

  it("a directory piena in setup mostra Lega al completo e tiene la lista", () => {
    const html = renderRoute(
      "/lega/amministrazione?persona=admin&inviti=empty&directory=capacity",
    );
    expect(html).toContain('data-testid="manager-directory-capacity"');
    expect(html).toContain("Lega al completo");
    expect(html).toContain('data-testid="manager-directory-list"');
    expect(html).not.toContain("Fantallenatori non disponibili");
  });

  it("renders empty participant state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&partecipanti=empty");
    expect(html).toContain('data-testid="league-members-empty"');
    expect(html).toContain("Nessun partecipante");
  });

  it("renders participant error state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&partecipanti=error");
    expect(html).toContain('data-testid="league-members-error"');
    expect(html).toContain("Partecipanti non disponibili");
  });

  it("renders participant loading state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&partecipanti=loading");
    expect(html).toContain('data-testid="league-members-loading"');
    expect(html).toContain("Caricamento partecipanti");
  });

  it("renders season empty state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&stagione=empty");
    expect(html).toContain('data-testid="league-season-empty"');
    expect(html).toContain("Nessuna informazione di stagione");
  });

  it("renders season error state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&stagione=error");
    expect(html).toContain('data-testid="league-season-error"');
    expect(html).toContain("Stato stagione non disponibile");
  });

  it("renders season loading state", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&stagione=loading");
    expect(html).toContain('data-testid="league-season-loading"');
    expect(html).toContain("Caricamento stato stagione");
  });





  it("mostra email, profilo e il bottone invito allineato alla durata", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&stato=success&partecipanti");
    expect(html).toContain('data-testid="league-member-email-demo-member-1"');
    expect(html).toContain("giulia@example.com");
    expect(html).toContain('data-testid="league-member-open-demo-member-1"');
    expect(html).toContain('href="/fantallenatori/demo-member-1');
    expect(html).toContain("fa-invite-create-row");
    expect(html).toContain('data-testid="league-invite-create"');
  });

  it("keeps invite CTAs behind the locked Invitati tab until configuration is saved", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin");
    expect(html).toContain('id="tab-invitati"');
    expect(html).toMatch(/id="tab-invitati"[^>]*disabled/);
    expect(html).not.toContain('data-testid="league-invite-copy-code"');
    expect(html).not.toContain('data-testid="league-invite-create"');
  });

  it("renders delete panel for draft leagues", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin");
    expect(html).toContain('data-testid="league-delete-panel"');
    expect(html).toContain("Elimina lega");
  });

  it("shows Prossime fasi with Configurazione and locked Invitati tabs", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin");
    expect(html).toContain("Prossime fasi");
    expect(html).toContain('data-testid="league-admin-setup"');
    expect(html).toContain('id="tab-configurazione"');
    expect(html).toContain('id="tab-invitati"');
    expect(html).toContain("Prima salva la configurazione della lega");
    expect(html).not.toContain('data-testid="league-home-roster-link"');
  });

  it("a configurazione salvata (o lega avviata) niente «Prima salva…» e la tab Invitati è attiva (22/11)", () => {
    // Il server dà configurationSaved anche a una lega attiva senza regolamento salvato.
    const html = renderRoute("/lega/amministrazione?persona=admin&partecipanti");
    expect(html).toContain("Prossime fasi");
    expect(html).not.toContain('data-testid="league-admin-save-first"');
    expect(html).not.toContain("Prima salva la configurazione della lega");
    expect(html).toContain('id="tab-invitati"');
    expect(html).not.toMatch(/id="tab-invitati"[^>]*disabled/);
    expect(html).not.toContain('data-testid="league-admin-invites-locked"');
  });

  it("a lega non al completo l'interruttore «Mercato aperto» è disattivato e spiega perché (20/11)", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin&mercato=incompleto");
    expect(html).toContain('data-testid="league-admin-market"');
    expect(html).toContain('data-testid="market-gate-not-full"');
    expect(html).toContain("Il mercato si apre quando la lega è al completo (5/8).");
    expect(html).toMatch(/<button[^>]*aria-label="Mercato aperto"[^>]*disabled=""[^>]*data-testid="market-gate-switch"/);
  });

  it("a lega al completo l'interruttore «Mercato aperto» si può usare", () => {
    const html = renderRoute("/lega/amministrazione?persona=admin");
    expect(html).toContain('data-testid="league-admin-market"');
    expect(html).toContain('data-testid="market-gate-switch"');
    expect(html).not.toContain('data-testid="market-gate-not-full"');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="market-gate-switch"/);
  });

  it("dopo «Salva regolamento» il banner del mercato si rilegge (partecipanti cambiati, QA 24-25/11)", () => {
    const start = leagueAdminSource.indexOf("  async function onSubmit(");
    const end = leagueAdminSource.indexOf("\n  }\n", start);
    const onSubmit = leagueAdminSource.slice(start, end);
    const afterSave = onSubmit.slice(onSubmit.indexOf("await updateLeagueRules("));
    expect(afterSave).toMatch(/setRulesReloadToken\(\(current\) => current \+ 1\)/);
    expect(leagueAdminSource).toMatch(/<MarketGateProvider reloadToken=\{[^}]*\brulesReloadToken\b[^}]*\}>/);
  });
});
