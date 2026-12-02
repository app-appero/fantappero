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

// Verifica grafica 2/12: in un turno già iniziato (un giocatore bloccato) la Formazione appena aperta, senza
// toccare niente, mostrava «Mossa in bozza → 1/3». Il confronto per contare le mosse usava la panchina salvata
// «grezza» (non tutta la rosa, ordine del server) invece di quella normalizzata come per «modifiche non salvate».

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

const USER: SessionUser = { id: "user-1", displayName: "Membro Test", globalRole: "member" };

const TURN: FantasyTurnSummary = {
  id: "turn-4",
  leagueId: "league-1",
  number: 4,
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
/** Panchina completa, nell'ordine che la pagina mostra. */
const FULL_BENCH = ["P2", "D5", "D6", "D7", "C4", "C5", "C6", "A4", "A5", "A6", "P3", "D8", "C7", "C8"];
/** Panchina salvata dal server prima che C7 e C8 arrivassero in rosa: due calciatori in meno. */
const PARTIAL_BENCH = FULL_BENCH.filter((athleteId) => athleteId !== "C7" && athleteId !== "C8");

function rosterRow(athleteId: string, slotIndex: number, locked: readonly string[]): LineupRosterPlayer {
  return {
    athleteId,
    athleteName: `Giocatore ${athleteId}`,
    role: athleteId[0] as LineupRole,
    slotIndex,
    locked: locked.includes(athleteId),
  };
}

function player(athleteId: string, slotKind: "starter" | "bench", sortOrder: number): LineupPlayer {
  return { athleteId, athleteName: `Giocatore ${athleteId}`, role: athleteId[0] as LineupRole, slotKind, sortOrder };
}

function lineupContext(locked: readonly string[], savedBench: readonly string[]): LineupContext {
  return {
    leagueId: "league-1",
    roundId: "turn-4",
    roundNumber: 4,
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
    roster: ROSTER_IDS.map((athleteId, slotIndex) => rosterRow(athleteId, slotIndex, locked)),
    lineup: {
      id: "lineup-1",
      module: "4-3-3",
      revision: 1,
      submittedAt: "2026-11-19T09:00:00.000Z",
      systemGeneratedAi: false,
      aiAlgorithmVersion: null,
      aiDecidedAt: null,
      starters: STARTERS.map((athleteId, index) => player(athleteId, "starter", index)),
      bench: savedBench.map((athleteId, index) => player(athleteId, "bench", index)),
    },
    previousLineup: null,
    draft: null,
    copyAvailable: false,
    copyIssues: [],
    issues: [],
  };
}

describe("FormationPage — mosse in un turno già iniziato (verifica 2/12)", () => {
  let container: HTMLDivElement;
  let root: Root;

  const byTestId = <T extends Element = HTMLElement>(testId: string) =>
    container.querySelector<T>(`[data-testid="${testId}"]`);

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

  async function click(testId: string) {
    // Le azioni meno usate stanno nel menù «Altre azioni» (Stile n. 11): come un utente, prima lo si apre.
    const target = byTestId<HTMLButtonElement>(testId);
    if (target?.closest('[data-testid="formation-more-menu"]')?.hasAttribute("hidden")) {
      await act(async () => {
        byTestId<HTMLButtonElement>("formation-more")!.click();
      });
    }
    const button = byTestId<HTMLButtonElement>(testId);
    expect(button, testId).not.toBeNull();
    await act(async () => {
      button!.click();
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

  it("senza toccare niente non compare «Mossa in bozza», anche se la panchina salvata non ha tutta la rosa", async () => {
    // P1 (titolare) ha già giocato: la finestra delle mosse è aperta. La panchina salvata ha 12 calciatori su 14.
    await render(lineupContext(["P1"], PARTIAL_BENCH));

    expect(byTestId("formation-moves-draft-badge")).toBeNull();
    expect(byTestId("formation-moves-hint")).toBeNull();
    // Nessuna modifica: «Annulla modifiche» è spento.
    expect(byTestId<HTMLButtonElement>("formation-revert")?.disabled).toBe(true);
  });

  it("con la panchina salvata già completa e uguale resta senza mossa (come prima)", async () => {
    await render(lineupContext(["P1"], FULL_BENCH));
    expect(byTestId("formation-moves-draft-badge")).toBeNull();
  });

  it("una modifica vera in un turno iniziato la conta ancora: «Mossa in bozza → 1/3», e «Annulla modifiche» la toglie", async () => {
    await render(lineupContext(["P1"], PARTIAL_BENCH));
    expect(byTestId("formation-moves-draft-badge")).toBeNull();

    await click("formation-clear");
    await click("formation-clear-confirm");

    expect(byTestId("formation-moves-draft-badge")?.textContent).toContain("Mossa in bozza → 1/3");
    expect(byTestId("formation-moves-hint")?.textContent).toContain("consumerà 1 mossa tattica");

    await click("formation-revert");

    expect(byTestId("formation-moves-draft-badge")).toBeNull();
  });

  it("prima che parta una partita nessuna mossa si conta (finestra non aperta)", async () => {
    await render(lineupContext([], PARTIAL_BENCH));
    expect(byTestId("formation-moves-draft-badge")).toBeNull();
    await click("formation-clear");
    await click("formation-clear-confirm");
    expect(byTestId("formation-moves-draft-badge")).toBeNull();
  });
});
