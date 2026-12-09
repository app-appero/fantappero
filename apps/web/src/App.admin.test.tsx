import type { LeagueSummary, SessionUser } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMeMock = vi.fn();
const fetchMyLeaguesMock = vi.fn();
const fetchAdminOverviewMock = vi.fn();
const fetchAdminUsersMock = vi.fn();
const fetchAdminLeaguesMock = vi.fn();
const fetchAdminListoneMock = vi.fn();
const startAdminListoneRefreshMock = vi.fn();
const fetchAdminListoneRefreshProgressMock = vi.fn();
const fetchActiveAdminListoneRefreshMock = vi.fn().mockResolvedValue(null);

vi.mock("./api/auth", () => ({
  fetchMe: (...args: unknown[]) => fetchMeMock(...args),
  refresh: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn().mockResolvedValue(undefined),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  verifyEmail: vi.fn(),
  resendVerification: vi.fn(),
}));

vi.mock("./api/leagues", () => ({
  fetchMyLeagues: (...args: unknown[]) => fetchMyLeaguesMock(...args),
  fetchCompetitions: vi.fn(),
  fetchLeague: vi.fn(),
}));

vi.mock("./api/admin", () => ({
  fetchAdminOverview: (...args: unknown[]) => fetchAdminOverviewMock(...args),
  fetchAdminUsers: (...args: unknown[]) => fetchAdminUsersMock(...args),
  fetchAdminLeagues: (...args: unknown[]) => fetchAdminLeaguesMock(...args),
  fetchAdminListone: (...args: unknown[]) => fetchAdminListoneMock(...args),
  startAdminListoneRefresh: (...args: unknown[]) => startAdminListoneRefreshMock(...args),
  fetchAdminListoneRefreshProgress: (...args: unknown[]) =>
    fetchAdminListoneRefreshProgressMock(...args),
  fetchActiveAdminListoneRefresh: (...args: unknown[]) =>
    fetchActiveAdminListoneRefreshMock(...args),
  restoreAdminListoneRoles: vi.fn(),
  fetchActiveAdminSeasonHistory: vi.fn().mockResolvedValue(null),
  fetchAdminSeasonHistoryProgress: vi.fn(),
  importAdminSeasonHistory: vi.fn(),
  refreshAdminMarketValues: vi.fn(),
  promoteOperator: vi.fn(),
  revokeOperator: vi.fn(),
  impersonateUser: vi.fn(),
  fetchTestMode: vi.fn().mockResolvedValue({ enabled: false, testers: [] }),
  fetchTesterRequests: vi.fn().mockResolvedValue({ requests: [] }),
  setTestMode: vi.fn(),
  addTester: vi.fn(),
  removeTester: vi.fn(),
  fetchBlocklist: vi.fn().mockResolvedValue({ items: [] }),
  addBlocked: vi.fn(),
  removeBlocked: vi.fn(),
  deleteUser: vi.fn(),
  fetchAppVersionConfig: vi.fn().mockResolvedValue({ android: null }),
  saveAppVersionConfig: vi.fn(),
  fetchAppVersionUsers: vi.fn().mockResolvedValue({
    generatedAt: "2026-11-23T11:00:00Z",
    announced: null,
    totalUsers: 2,
    appUsers: 1,
    upToDateUsers: 0,
    groups: [],
  }),
}));

import { ToastProvider } from "@fantappero/ui";
import { ListoneRefreshProvider } from "./admin/ListoneRefreshContext";
import { AuthProvider } from "./auth/AuthContext";
import { clearStoredSession, saveStoredSession } from "./auth/sessionStorage";
import { MemoryRouter } from "./router/simpleRouter";
import { AppRoutes } from "./routes";

/**
 * Real (non-demo) session gate tests for /admin, per EP11-04a: the operator
 * identity must come from a mocked auth session — never from `?persona=`.
 */

const MEMBER: SessionUser = { id: "user-1", displayName: "Membro Test", globalRole: "member" };
const OPERATOR: SessionUser = {
  id: "op-1",
  displayName: "Operatore Test",
  globalRole: "global_operator",
};

async function flushAsync(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderAppAt(
  path: string,
  user: SessionUser,
  leagues: LeagueSummary[] = [],
): Promise<{ html: string; unmount: () => void }> {
  fetchMeMock.mockResolvedValue(user);
  fetchMyLeaguesMock.mockResolvedValue(leagues);
  saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user });

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);

  await act(async () => {
    root.render(
      createElement(MemoryRouter, {
        initialEntries: [path],
        children: createElement(ToastProvider, {
          children: createElement(AuthProvider, {
            children: createElement(ListoneRefreshProvider, {
              children: createElement(AppRoutes),
            }),
          }),
        }),
      }),
    );
  });
  await flushAsync();

  return {
    html: container.innerHTML,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("Admin panel identity gate (EP11-04a)", () => {
  beforeEach(() => {
    clearStoredSession();
    fetchAdminOverviewMock.mockReset();
    fetchAdminUsersMock.mockReset();
    fetchAdminLeaguesMock.mockReset();
    fetchAdminListoneMock.mockReset();
    startAdminListoneRefreshMock.mockReset();
    fetchAdminListoneRefreshProgressMock.mockReset();
    fetchActiveAdminListoneRefreshMock.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    clearStoredSession();
  });

  it("hides Pannello globale link for a member session", async () => {
    const { html, unmount } = await renderAppAt("/leghe", MEMBER);
    expect(html).not.toContain('data-testid="admin-panel-link"');
    unmount();
  });

  it("shows Pannello globale link for an operator session", async () => {
    const { html, unmount } = await renderAppAt("/leghe", OPERATOR);
    expect(html).toContain('data-testid="admin-panel-link"');
    expect(html).toContain("Pannello globale");
    unmount();
  });

  it("blocks /admin for a member session", async () => {
    const { html, unmount } = await renderAppAt("/admin", MEMBER);
    expect(html).toContain('data-testid="route-forbidden"');
    expect(html).not.toContain('data-testid="admin-dashboard-success"');
    unmount();
  });

  it("blocks /admin/utenti, /admin/leghe and /admin/listone for a member session", async () => {
    const usersResult = await renderAppAt("/admin/utenti", MEMBER);
    expect(usersResult.html).toContain('data-testid="route-forbidden"');
    usersResult.unmount();

    const leaguesResult = await renderAppAt("/admin/leghe", MEMBER);
    expect(leaguesResult.html).toContain('data-testid="route-forbidden"');
    leaguesResult.unmount();

    const listoneResult = await renderAppAt("/admin/listone", MEMBER);
    expect(listoneResult.html).toContain('data-testid="route-forbidden"');
    listoneResult.unmount();
  });

  it("«Aggiorna listone» solo per l'operatore: l'amministratore di lega non lo vede (Rosario 22/11)", async () => {
    // Il listone vale per tutte le leghe della stagione: amministrare una lega non basta.
    const leagueAdmin = await renderAppAt("/admin/listone", MEMBER, [
      { id: "league-1", name: "Lega Test", role: "league_admin", state: "active", marketOpen: true },
    ]);
    expect(fetchMyLeaguesMock).toHaveBeenCalled();
    expect(leagueAdmin.html).toContain('data-testid="route-forbidden"');
    expect(leagueAdmin.html).not.toContain('data-testid="admin-listone-refresh"');
    expect(leagueAdmin.html).not.toContain("Aggiorna listone");
    expect(startAdminListoneRefreshMock).not.toHaveBeenCalled();
    leagueAdmin.unmount();

    fetchAdminListoneMock.mockResolvedValue([]);
    const operator = await renderAppAt("/admin/listone", OPERATOR);
    expect(operator.html).toContain('data-testid="admin-listone-refresh"');
    expect(operator.html).toContain("Aggiorna listone dal fornitore");
    operator.unmount();
  });

  it("allows an operator session into /admin with real overview data", async () => {
    fetchAdminOverviewMock.mockResolvedValue({
      operatorId: OPERATOR.id,
      operatorDisplayName: OPERATOR.displayName,
      environment: "test",
      usersCount: 3,
      operatorsCount: 1,
      leaguesCount: 2,
    });

    const { html, unmount } = await renderAppAt("/admin", OPERATOR);
    expect(html).toContain('data-surface="admin"');
    expect(html).toContain('data-testid="admin-dashboard-success"');
    expect(html).not.toContain('data-testid="route-forbidden"');
    // Riepilogo 1.4: niente schede che ripetono il menù né modulo della versione dell'app.
    expect(html).not.toContain('data-testid="admin-appversion"');
    expect(html).toContain('data-testid="admin-watch-unavailable"');
    expect(html).toContain(">Riepilogo<");
    expect(html).toContain(">Versione app<");
    unmount();
  });

  it("«Versione app» è una pagina a sé, solo per l'operatore (Riepilogo 1.4)", async () => {
    const member = await renderAppAt("/admin/versione-app", MEMBER);
    expect(member.html).toContain('data-testid="route-forbidden"');
    expect(member.html).not.toContain('data-testid="admin-appversion"');
    member.unmount();

    const operator = await renderAppAt("/admin/versione-app", OPERATOR);
    expect(operator.html).toContain('data-testid="admin-appversion-page"');
    expect(operator.html).toContain('data-testid="admin-appversion"');
    expect(operator.html).toContain("Nessuna versione impostata");
    // Release 1.4: sotto il modulo, chi ha quale versione.
    expect(operator.html).toContain('data-testid="admin-appversion-users"');
    operator.unmount();
  });

  it("smoke: operator reaches /admin/utenti with real user data", async () => {
    fetchAdminUsersMock.mockResolvedValue({
      items: [
        {
          id: "target-1",
          email: "target@example.com",
          displayName: "Utente Target",
          platformRole: "user",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    });

    const { html, unmount } = await renderAppAt("/admin/utenti", OPERATOR);
    expect(html).toContain('data-testid="admin-users-list"');
    expect(html).toContain("target@example.com");
    unmount();
  });

  it("smoke: operator reaches /admin/leghe with real league data", async () => {
    fetchAdminLeaguesMock.mockResolvedValue({
      items: [
        {
          id: "league-1",
          name: "Lega Globale",
          state: "active",
          ownerDisplayName: "Proprietario",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
    });

    const { html, unmount } = await renderAppAt("/admin/leghe", OPERATOR);
    expect(html).toContain('data-testid="admin-leagues-list"');
    expect(html).toContain("Lega Globale");
    // Lo stato si legge in italiano, non come codice dell'API.
    // La classe col codice dello stato serve solo al colore del bollino (design 1.3).
    expect(html).toContain(
      '<span class="fa-admin-leagues__state fa-admin-leagues__state--active">Attiva</span>',
    );
    expect(html).not.toContain(">active<");
    unmount();
  });

  it("/admin/leghe sfoglia tutte le pagine dell'API, non solo le prime 20 leghe", async () => {
    const leaguesPage = (page: number) => ({
      items: Array.from({ length: page < 5 ? 20 : 5 }, (_, index) => ({
        id: `league-${page}-${index}`,
        name: `Lega ${(page - 1) * 20 + index + 1}`,
        state: "configuring",
        ownerDisplayName: "Proprietario",
        createdAt: "2026-01-01T00:00:00Z",
      })),
      page,
      pageSize: 20,
      total: 85,
      totalPages: 5,
    });
    fetchAdminLeaguesMock.mockImplementation((_token: string, options: { page?: number }) =>
      Promise.resolve(leaguesPage(options.page ?? 1)),
    );

    const { html, unmount } = await renderAppAt("/admin/leghe", OPERATOR);
    expect(html).toContain('data-testid="admin-leagues-pager"');
    expect(html).toContain("Pagina 1 di 5 · 85 leghe");
    expect(fetchAdminLeaguesMock).toHaveBeenLastCalledWith("access-token", {
      query: undefined,
      page: 1,
    });

    const prev = document.querySelector<HTMLButtonElement>('[data-testid="admin-leagues-prev-page"]');
    expect(prev?.disabled).toBe(true);
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="admin-leagues-next-page"]')?.click();
    });
    await flushAsync();
    expect(fetchAdminLeaguesMock).toHaveBeenLastCalledWith("access-token", {
      query: undefined,
      page: 2,
    });
    const list = document.querySelector('[data-testid="admin-leagues-list"]');
    expect(list?.textContent).toContain("Lega 21");
    expect(list?.textContent).not.toContain("Lega 20");
    expect(document.querySelector('[data-testid="admin-leagues-pager"]')?.textContent).toContain(
      "Pagina 2 di 5",
    );
    unmount();
  });

  it("smoke: operator reaches /admin/listone with real listone data", async () => {
    fetchAdminListoneMock.mockResolvedValue([
      {
        athleteId: "athlete-1",
        canonicalName: "Giocatore Esempio",
        seasonYear: new Date().getFullYear(),
        officialRole: "A",
        providerPositionRaw: "Attacker",
        mappingVersion: "v1.0.0",
        clubId: "club-1",
        clubName: "Club Esempio",
      },
    ]);

    const { html, unmount } = await renderAppAt("/admin/listone", OPERATOR);
    expect(html).toContain('data-surface="admin"');
    expect(html).toContain('data-testid="admin-listone-refresh"');
    expect(html).toContain('class="fa-admin-listone__header"');
    expect(html).toContain("Giocatore Esempio");
    expect(html).not.toContain('data-testid="route-forbidden"');
    unmount();
  });
});
