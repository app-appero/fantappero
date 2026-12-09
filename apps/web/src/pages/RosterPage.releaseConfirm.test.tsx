import type { FantasyTeam, LeagueSummary, SessionUser } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Corsa Mercato dell'8/12: «Rimuovi» dalla rosa sul sito partiva subito, senza dire quanti crediti
// tornano. Ora, come nell'app, prima chiede conferma con il rimborso; «Annulla» non toglie nessuno.

const fetchMeMock = vi.fn();
const fetchMyLeaguesMock = vi.fn();
const fetchMyFantasyTeamMock = vi.fn();
const fetchTradeReplacementsMock = vi.fn();
const fetchLeagueMock = vi.fn();
const releaseRosterSlotMock = vi.fn();
const fetchRosterOccupancyMock = vi.fn();

vi.mock("../api/auth", () => ({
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

vi.mock("../api/leagues", () => ({
  fetchCompetitions: vi.fn(),
  fetchMyLeagues: (...args: unknown[]) => fetchMyLeaguesMock(...args),
  fetchLeague: (...args: unknown[]) => fetchLeagueMock(...args),
  createLeague: vi.fn(),
  refreshLeagueListone: vi.fn(),
  fetchTeamPlayersForTrade: vi.fn().mockResolvedValue([]),
  assignRandomAiRoster: vi.fn(),
  assignRosterSlot: vi.fn(),
  confirmRosterCsvImport: vi.fn(),
  createRosterTurnSnapshot: vi.fn(),
  downloadAllRostersExcelExport: vi.fn(),
  downloadRosterExcelExport: vi.fn(),
  downloadRosterExcelTemplate: vi.fn(),
  ensureFantasyTeams: vi.fn(),
  fetchFantasyTeamCreditsForAdmin: vi.fn(),
  fetchFantasyTeamForAdmin: vi.fn(),
  fetchFantasyTeams: vi.fn().mockResolvedValue([]),
  fetchLeagueListone: vi.fn().mockResolvedValue([]),
  fetchMyCreditMovements: vi.fn().mockResolvedValue({ fantasyTeamId: "team-1", balance: 40, version: 1, entries: [] }),
  fetchMyCredits: vi.fn().mockResolvedValue({ fantasyTeamId: "team-1", balance: 40, version: 1, reconstructedBalance: 40 }),
  fetchMyFantasyTeam: (...args: unknown[]) => fetchMyFantasyTeamMock(...args),
  fetchMyRosterHistory: vi.fn().mockResolvedValue({ fantasyTeamId: "team-1", intervals: [] }),
  fetchRosterOccupancy: (...args: unknown[]) => fetchRosterOccupancyMock(...args),
  fetchRosterTurnSnapshot: vi.fn(),
  fetchRosterTurnSnapshots: vi.fn().mockResolvedValue([]),
  fetchTeamRosterHistoryForAdmin: vi.fn(),
  postAdminCreditMovement: vi.fn(),
  previewBulkRosterImport: vi.fn(),
  previewRosterCsvImport: vi.fn(),
  releaseRosterSlot: (...args: unknown[]) => releaseRosterSlotMock(...args),
}));

vi.mock("../api/market", () => ({
  fetchMarketGate: vi.fn().mockResolvedValue({ marketOpen: true }),
  setMarketGate: vi.fn(),
  fetchTradeReplacements: (...args: unknown[]) => fetchTradeReplacementsMock(...args),
  fetchTradeReplacementCandidates: vi.fn().mockResolvedValue({ role: "D", balance: 40, total: 0, candidates: [] }),
  buyTradeReplacement: vi.fn(),
}));

vi.mock("../api/notifications", () => ({
  fetchNotifications: vi.fn().mockResolvedValue({
    items: [],
    page: 1,
    pageSize: 20,
    total: 0,
    totalPages: 0,
    unreadCount: 0,
  }),
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
  fetchNotificationPreferences: vi.fn(),
  updateNotificationPreference: vi.fn(),
}));

import { AuthProvider } from "../auth/AuthContext";
import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { MemoryRouter } from "../router/simpleRouter";
import { AppRoutes } from "../routes";

const LEAGUE: LeagueSummary = { id: "league-1", name: "Lega Test", role: "member" };
const USER: SessionUser = { id: "user-1", displayName: "Membro Test", globalRole: "member" };

function team(withPlayer: boolean): FantasyTeam {
  return {
    id: "team-1",
    leagueId: "league-1",
    membershipId: "membership-1",
    userId: "user-1",
    userType: "human",
    name: "Squadra Test",
    rosterSize: 35,
    filledSlots: withPlayer ? 1 : 0,
    compositionStatus: "draft",
    composition: {
      status: "draft",
      filledSlots: withPlayer ? 1 : 0,
      competitionCount: 3,
      requireComplete: true,
      validatedAt: null,
      limits: { rosterSize: 35, goalkeepers: 3, defenders: 11, midfielders: 11, forwards: 10 },
      counts: { P: 0, D: withPlayer ? 1 : 0, C: 0, A: 0 },
      issues: [],
      underQuotaRoles: [],
    },
    slots: withPlayer
      ? [
          {
            id: "slot-0",
            slotIndex: 0,
            athleteId: "a1",
            athleteName: "Atleta Test",
            photoUrl: null,
            clubName: "Club Test",
            role: "D",
            purchaseCredits: 20,
            exceedsRoleQuota: false,
          },
        ]
      : [],
  };
}

async function flushAsync(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function renderRoster(): Promise<{ container: HTMLDivElement; unmount: () => void }> {
  fetchMeMock.mockResolvedValue(USER);
  fetchMyLeaguesMock.mockResolvedValue([LEAGUE]);
  saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(MemoryRouter, {
        initialEntries: ["/rosa"],
        children: createElement(AuthProvider, { children: createElement(AppRoutes) }),
      }),
    );
  });
  await flushAsync();
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function byTestId(id: string): HTMLElement | null {
  return document.body.querySelector(`[data-testid="${id}"]`);
}

async function click(element: HTMLElement | null): Promise<void> {
  expect(element).not.toBeNull();
  await act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flushAsync(4);
}

describe("Rosa: «Rimuovi» chiede conferma con il rimborso (corsa Mercato dell'8/12)", () => {
  beforeEach(() => {
    clearStoredSession();
    window.sessionStorage.clear();
    fetchTradeReplacementsMock.mockReset().mockResolvedValue({
      teamId: "team-1",
      rosterSize: 35,
      filledSlots: 1,
      balance: 40,
      pending: [],
      missingRoles: [],
      tradeProposalId: null,
      otherTeamName: null,
      receivedAthleteNames: [],
      receivedCredits: 0,
      blockedReason: null,
      blockedMessage: null,
    });
    fetchMyFantasyTeamMock.mockReset().mockResolvedValue(team(true));
    fetchRosterOccupancyMock.mockReset().mockResolvedValue([
      {
        athleteId: "a1",
        fantasyTeamId: "team-1",
        teamName: "Squadra Test",
        slotIndex: 0,
        purchaseCredits: 20,
      },
    ]);
    fetchLeagueMock.mockReset().mockResolvedValue({ rules: { voluntaryReleaseRefundPercent: 50 } });
    releaseRosterSlotMock.mockReset().mockResolvedValue(team(false));
  });

  afterEach(() => {
    clearStoredSession();
    document.body.innerHTML = "";
  });

  it("prima chiede conferma, dice il rimborso e non toglie nessuno finché non si conferma", async () => {
    const { unmount } = await renderRoster();
    await click(byTestId("roster-admin-release-a1"));

    expect(releaseRosterSlotMock).not.toHaveBeenCalled();
    const text = byTestId("roster-release-confirm-text")?.textContent ?? "";
    expect(text).toContain("Vuoi togliere Atleta Test dalla tua rosa?");
    expect(text).toContain("50% di 20");
    expect(fetchLeagueMock).toHaveBeenCalledTimes(1);

    await click(byTestId("roster-release-confirm-confirm"));
    expect(releaseRosterSlotMock).toHaveBeenCalledTimes(1);
    expect(releaseRosterSlotMock).toHaveBeenCalledWith("access-token", "league-1", "team-1", 0);
    expect(byTestId("roster-release-confirm-text")).toBeNull();
    unmount();
  });

  it("«Annulla» chiude la finestra e lascia il calciatore in rosa", async () => {
    const { unmount } = await renderRoster();
    await click(byTestId("roster-admin-release-a1"));
    expect(byTestId("roster-release-confirm-text")).not.toBeNull();

    await click(byTestId("roster-release-confirm-cancel"));
    expect(byTestId("roster-release-confirm-text")).toBeNull();
    expect(releaseRosterSlotMock).not.toHaveBeenCalled();
    unmount();
  });
});
