import type { FantasyTurnDetail, FantasyTurnSummary, SessionUser } from "@fantappero/contracts";
import { MOVED_FIXTURES_TEXTS } from "@fantappero/contracts";
import { ToastProvider } from "@fantappero/ui";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchFantasyTurnsMock = vi.fn();
const fetchFantasyTurnMock = vi.fn();
const fetchStatusMock = vi.fn();

vi.mock("../api/leagues", () => ({
  fetchFantasyTurns: (...args: unknown[]) => fetchFantasyTurnsMock(...args),
  fetchFantasyTurn: (...args: unknown[]) => fetchFantasyTurnMock(...args),
  excludeFantasyTurnFixture: vi.fn(),
  reincludeFantasyTurnFixture: vi.fn(),
  excludeUnplayedFantasyTurnFixtures: vi.fn(),
  fetchH2HCalendar: vi.fn().mockResolvedValue(null),
  fetchPendingFixtures: vi.fn().mockResolvedValue([]),
  fetchLineupLockCountdown: vi.fn().mockResolvedValue(null),
}));
vi.mock("../api/movedFixtures", () => ({
  fetchMovedFixtures: vi.fn(),
  decideMovedFixtures: vi.fn(),
  fetchMovedFixturesStatus: (...args: unknown[]) => fetchStatusMock(...args),
}));
vi.mock("../auth/AuthContext", () => ({
  // Fantallenatore della lega (non admin): vede i turni.
  useAuth: () => ({
    isDemoMode: false,
    activeLeagueId: "league-1",
    can: (permissions: string[]) => !permissions.includes("league:admin"),
  }),
  getApiErrorMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
}));

import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { BrowserRouter } from "../router/simpleRouter";
import { MatchdayPage } from "./MatchdayPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER: SessionUser = { id: "user-1", displayName: "Marco", globalRole: "member" };

const TURN: FantasyTurnSummary = {
  id: "turn-21",
  leagueId: "league-1",
  number: 21,
  kind: "weekend",
  windowStartAt: "2026-12-04T23:00:00.000Z",
  windowEndAt: "2026-12-07T23:00:00.000Z",
  opensAt: null,
  closesAt: null,
  cutoffAt: "2026-12-05T14:00:00.000Z",
  status: "open",
  effectiveStatus: "open",
  skipReason: null,
  fixtureCount: 0,
  generatedAt: "2026-11-01T08:00:00.000Z",
  modificationAllowed: true,
  matchStatus: "scheduled",
};

describe("Turni: avviso ai membri per le partite spostate", () => {
  let container: HTMLDivElement;
  let root: Root;

  const notice = () => container.querySelector('[data-testid="moved-fixtures-notice"]');

  async function renderTurni(pendingCount: number) {
    fetchFantasyTurnsMock.mockResolvedValue([TURN]);
    fetchFantasyTurnMock.mockResolvedValue({
      ...TURN,
      homologationStatus: "provisional",
      fixtures: [],
      excludedFixtures: [],
    } satisfies FantasyTurnDetail);
    fetchStatusMock.mockResolvedValue({ pendingCount, cases: [] });
    await act(async () => {
      root.render(
        createElement(BrowserRouter, {
          children: createElement(ToastProvider, { children: createElement(MatchdayPage) }),
        }),
      );
    });
  }

  beforeEach(() => {
    saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
    window.history.replaceState(null, "", "/turni?tab=europei");
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    fetchFantasyTurnsMock.mockReset();
    fetchFantasyTurnMock.mockReset();
    fetchStatusMock.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
  });

  it("con partite in attesa mostra la riga di avviso, sopra le schede, con una sola richiesta", async () => {
    await renderTurni(2);

    expect(notice()?.textContent).toBe(MOVED_FIXTURES_TEXTS.memberNotice);
    expect(fetchStatusMock).toHaveBeenCalledTimes(1);
    expect(fetchStatusMock).toHaveBeenCalledWith("access-token", "league-1");
    const tabs = container.querySelector('[role="tablist"]')!;
    expect(notice()!.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("senza partite in attesa non compare nulla", async () => {
    await renderTurni(0);

    expect(notice()).toBeNull();
  });
});
