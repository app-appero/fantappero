import {
  MOVED_FIXTURE_POLICIES,
  type LeagueAdminPanel,
  type MovedFixturesCase,
  type SessionUser,
} from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchAdminPanelMock = vi.fn();
const fetchMovedFixturesMock = vi.fn();

vi.mock("../api/leagues", () => ({
  fetchLeagueAdminPanel: (...args: unknown[]) => fetchAdminPanelMock(...args),
  updateLeagueRules: vi.fn(),
  deleteLeague: vi.fn(),
}));
vi.mock("../api/movedFixtures", () => ({
  fetchMovedFixtures: (...args: unknown[]) => fetchMovedFixturesMock(...args),
  decideMovedFixtures: vi.fn(),
  fetchMovedFixturesStatus: vi.fn(),
}));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    isDemoMode: false,
    activeLeagueId: "league-1",
    activeLeague: { id: "league-1", name: "Lega di prova" },
    unregisterLeague: vi.fn(),
  }),
  getApiErrorMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
}));
// L'interruttore del mercato non c'entra: qui conta l'ordine delle schede.
vi.mock("../market/MarketGateContext", () => ({
  MarketGateProvider: ({ children }: { children: unknown }) => children,
  useMarketGate: () => ({ pendingInviteCount: 0 }),
}));
vi.mock("../market/MarketGateBar", () => ({ MarketGateBar: () => null }));

import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { MemoryRouter } from "../router/simpleRouter";
import { LeagueAdminPage } from "./LeagueAdminPage";

const USER: SessionUser = { id: "user-1", displayName: "Rosario", globalRole: "member" };

const PANEL: LeagueAdminPanel = {
  leagueId: "league-1",
  message: "ok",
  configurationSaved: false,
  lifecycle: { state: "configuring", allowedTransitions: [], blockers: [] },
  rules: {
    presetName: "standard",
    participantCount: 8,
    participantMin: 4,
    participantMax: 10,
    roster: { rosterSize: 35, goalkeepers: 3, defenders: 11, midfielders: 11, forwards: 10 },
    totalCredits: 1000,
    minFixturesPerRound: 25,
    turnCoverageThreshold: 0.75,
    lineupLockMarginMinutes: 15,
    minutesThreshold: 15,
    voluntaryReleaseRefundPercent: 50,
    leagueExitRefundPercent: 100,
    maxActiveTradeProposalsPerTeam: 10,
    options: { allowTrades: true, allowManualInvites: true, requireTradeApproval: false },
  },
};

const CASE: MovedFixturesCase = {
  roundId: "round-21",
  leagueId: "league-1",
  roundNumber: 21,
  windowStart: "2026-12-04T23:00:00.000Z",
  windowEnd: "2026-12-07T23:00:00.000Z",
  detectedAt: "2026-12-02T10:00:00.000Z",
  fixtures: [
    {
      fixtureId: "fx-1",
      homeName: "Real Sociedad",
      awayName: "Real Madrid",
      competitionName: "LaLiga",
      kickoffAt: "2026-12-09T20:00:00.000Z",
    },
  ],
  status: "pending",
  policy: null,
  decidedAt: null,
  decidedByName: null,
  autoApplied: false,
  deadlineAt: "2099-12-09T18:00:00.000Z",
  options: MOVED_FIXTURE_POLICIES.map((policy) => ({
    policy,
    available: true,
    unavailableReason: null,
  })),
};

describe("Amministrazione lega: la scheda «Partite spostate» sta in cima alla pagina", () => {
  let container: HTMLDivElement;
  let root: Root;
  const scrollIntoView = vi.fn();

  async function render(path: string) {
    await act(async () => {
      root.render(
        createElement(MemoryRouter, {
          initialEntries: [path],
          children: createElement(LeagueAdminPage),
        }),
      );
    });
  }

  beforeEach(() => {
    saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    scrollIntoView.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    fetchAdminPanelMock.mockReset().mockResolvedValue(PANEL);
    fetchMovedFixturesMock.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
    delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("con dei casi la scheda è la prima della pagina, prima di Stato stagione e del regolamento", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [CASE] });
    await render("/lega/amministrazione?lega=league-1");

    const panel = container.querySelector('[data-testid="moved-fixtures-panel"]')!;
    expect(panel).not.toBeNull();
    const body = container.querySelector(".fa-page-container__body")!;
    expect(body.firstElementChild).toBe(panel);
    const season = container.querySelector('[data-testid="league-season-panel"]');
    const setup = container.querySelector('[data-testid="league-admin-setup"]')!;
    expect(setup).not.toBeNull();
    expect(panel.compareDocumentPosition(setup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    if (season) {
      expect(panel.compareDocumentPosition(season) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(fetchMovedFixturesMock).toHaveBeenCalledWith("access-token", "league-1");
    // Senza il link della notifica la pagina non scorre da sola.
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("senza casi la pagina è quella di sempre, senza la scheda", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [] });
    await render("/lega/amministrazione?lega=league-1");

    expect(container.querySelector('[data-testid="moved-fixtures-panel"]')).toBeNull();
    expect(container.querySelector('[data-testid="league-admin-setup"]')).not.toBeNull();
  });

  it("dal link della notifica (?vai=partite-spostate) la scheda si porta in vista", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [CASE] });
    await render("/lega/amministrazione?lega=league-1&vai=partite-spostate");

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(
      container.querySelector('[data-testid="moved-fixtures-panel"]'),
    );
  });
});
