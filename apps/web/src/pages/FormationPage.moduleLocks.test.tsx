import {
  approvedModuleCatalog,
  type FantasyTurnSummary,
  type LineupContext,
  type LineupPlayer,
  type LineupRole,
  type LineupRosterPlayer,
  type SessionUser,
} from "@fantappero/contracts";
import { ToastProvider } from "@fantappero/ui";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchFantasyTurnsMock = vi.fn();
const fetchMyLineupMock = vi.fn();

vi.mock("../api/leagues", () => ({
  fetchFantasyTurns: (...args: unknown[]) => fetchFantasyTurnsMock(...args),
  fetchMyLineup: (...args: unknown[]) => fetchMyLineupMock(...args),
  fetchFantasyTeams: vi.fn().mockResolvedValue([]),
  fetchLineupLockCountdown: vi.fn().mockResolvedValue(null),
  applyBestLineup: vi.fn(),
  copyPreviousLineupToDraft: vi.fn(),
  discardLineupDraft: vi.fn(),
  saveLineupDraft: vi.fn(),
  saveMyLineup: vi.fn(),
}));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({
    isDemoMode: false,
    activeLeagueId: "league-1",
    can: (permissions: string[]) => !permissions.includes("global:operate"),
  }),
  getApiErrorMessage: (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback,
}));

import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { MemoryRouter } from "../router/simpleRouter";
import { FormationPage } from "./FormationPage";

// Lucchetti sui moduli (Rosario, 30/11): «perché io con il mio profilo non vedo i lucchetti nei
// moduli ma in altri utenti sì». Prima il lucchetto compariva solo con la formazione modificabile
// e alcuni titolari bloccati; con tutto bloccato non c'era nessun lucchetto.

const USER: SessionUser = { id: "user-1", displayName: "Membro Test", globalRole: "member" };

const TURN: FantasyTurnSummary = {
  id: "turn-12",
  leagueId: "league-1",
  number: 12,
  kind: "weekend",
  windowStartAt: "2026-11-20T22:00:00.000Z",
  windowEndAt: "2026-11-24T22:00:00.000Z",
  opensAt: null,
  closesAt: null,
  cutoffAt: "2026-11-22T14:00:00.000Z",
  status: "open",
  effectiveStatus: "open",
  skipReason: null,
  fixtureCount: 10,
  generatedAt: "2026-11-18T08:00:00.000Z",
  modificationAllowed: true,
  matchStatus: "scheduled",
};

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
const ROSTER_IDS = [...ids("P", 3), ...ids("D", 8), ...ids("C", 8), ...ids("A", 6)];
const STARTERS = ["P1", "D1", "D2", "D3", "D4", "C1", "C2", "C3", "A1", "A2", "A3"];
const SAVED_BENCH = ["P2", "D5", "D6", "D7", "C4", "C5", "C6", "A4", "A5", "A6", "P3", "D8", "C7", "C8"];
const OTHER_MODULES = ["3-4-3", "3-5-2", "4-4-2", "4-5-1", "5-3-2", "5-4-1"];

function lineupPlayer(athleteId: string, slotKind: "starter" | "bench", sortOrder: number): LineupPlayer {
  return { athleteId, athleteName: `Giocatore ${athleteId}`, role: athleteId[0] as LineupRole, slotKind, sortOrder };
}

function lineupContext(locked: readonly string[], extra: Partial<LineupContext> = {}): LineupContext {
  const roster: LineupRosterPlayer[] = ROSTER_IDS.map((athleteId, slotIndex) => ({
    athleteId,
    athleteName: `Giocatore ${athleteId}`,
    role: athleteId[0] as LineupRole,
    slotIndex,
    locked: locked.includes(athleteId),
  }));
  return {
    leagueId: "league-1",
    roundId: "turn-12",
    roundNumber: 12,
    kind: "weekend",
    cutoffAt: "2026-11-22T14:00:00.000Z",
    status: "open",
    effectiveStatus: "open",
    modificationAllowed: true,
    lineupLockMarginMinutes: 0,
    maxTacticalMoves: 3,
    tacticalMovesUsed: 0,
    tacticalMovesRemaining: 3,
    modules: approvedModuleCatalog(),
    roster,
    lineup: {
      id: "lineup-1",
      module: "4-3-3",
      revision: 1,
      submittedAt: "2026-11-19T09:00:00.000Z",
      systemGeneratedAi: false,
      aiAlgorithmVersion: null,
      aiDecidedAt: null,
      starters: STARTERS.map((athleteId, index) => lineupPlayer(athleteId, "starter", index)),
      bench: SAVED_BENCH.map((athleteId, index) => lineupPlayer(athleteId, "bench", index)),
    },
    previousLineup: null,
    draft: null,
    copyAvailable: false,
    copyIssues: [],
    issues: [],
    ...extra,
  };
}

describe("FormationPage — lucchetti sui moduli (Rosario, 30/11)", () => {
  let container: HTMLDivElement;
  let root: Root;

  const select = () => container.querySelector<HTMLSelectElement>('[data-testid="formation-module"]');
  /** Le voci del menu dei moduli: codice, lucchetto sì/no, voce spenta sì/no. */
  const options = () =>
    [...(select()?.options ?? [])].map((option) => ({
      code: /(\d-\d-\d)/.exec(option.textContent ?? "")?.[1] ?? "?",
      locked: (option.textContent ?? "").includes("🔒"),
      disabled: option.disabled,
    }));
  const lockedCodes = () => options().filter((option) => option.locked).map((option) => option.code);

  async function render(context: LineupContext) {
    fetchFantasyTurnsMock.mockResolvedValue([TURN]);
    fetchMyLineupMock.mockResolvedValue(context);
    await act(async () => {
      root.render(
        createElement(MemoryRouter, {
          initialEntries: ["/formazione"],
          children: createElement(ToastProvider, { children: createElement(FormationPage) }),
        }),
      );
    });
  }

  beforeEach(() => {
    saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    fetchFantasyTurnsMock.mockReset();
    fetchMyLineupMock.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
  });

  it("formazione tutta bloccata (turno non più modificabile): lucchetto su tutti i moduli tranne quello in uso", async () => {
    await render(lineupContext(STARTERS, { modificationAllowed: false }));

    expect(select()?.disabled).toBe(true);
    expect(select()?.value).toBe("4-3-3");
    expect(options().length).toBe(OTHER_MODULES.length + 1);
    expect(lockedCodes()).toEqual(OTHER_MODULES);
    const current = options().find((option) => option.code === "4-3-3");
    expect(current).toEqual({ code: "4-3-3", locked: false, disabled: false });
    expect(select()?.selectedOptions[0]?.textContent).not.toContain("🔒");
    expect(options().filter((option) => option.locked).every((option) => option.disabled)).toBe(true);
  });

  it("mosse finite: stesso lucchetto sui moduli diversi da quello in uso", async () => {
    await render(lineupContext([], { tacticalMovesUsed: 3, tacticalMovesRemaining: 0 }));

    expect(select()?.disabled).toBe(true);
    expect(lockedCodes()).toEqual(OTHER_MODULES);
    expect(options().find((option) => option.code === "4-3-3")?.locked).toBe(false);
  });

  it("formazione modificabile senza titolari bloccati: nessun lucchetto", async () => {
    await render(lineupContext([]));

    expect(select()?.disabled).toBe(false);
    expect(lockedCodes()).toEqual([]);
    expect(options().some((option) => option.disabled)).toBe(false);
  });

  it("modificabile con alcuni titolari bloccati: lucchetto solo sui moduli non raggiungibili, come prima", async () => {
    // I quattro difensori sono già bloccati: con la difesa a 3 non ci stanno tutti.
    await render(lineupContext(["D1", "D2", "D3", "D4"]));

    expect(select()?.disabled).toBe(false);
    expect(lockedCodes()).toEqual(["3-4-3", "3-5-2"]);
    expect(options().find((option) => option.code === "4-4-2")?.locked).toBe(false);
    expect(options().find((option) => option.code === "4-3-3")?.locked).toBe(false);
  });
});
