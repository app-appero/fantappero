import {
  approvedModuleCatalog,
  MOVED_FIXTURES_TEXTS,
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
const fetchStatusMock = vi.fn();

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
vi.mock("../api/movedFixtures", () => ({
  fetchMovedFixtures: vi.fn(),
  decideMovedFixtures: vi.fn(),
  fetchMovedFixturesStatus: (...args: unknown[]) => fetchStatusMock(...args),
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
  id: "turn-21",
  leagueId: "league-1",
  number: 21,
  kind: "weekend",
  windowStartAt: "2026-12-04T23:00:00.000Z",
  windowEndAt: "2026-12-07T23:00:00.000Z",
  opensAt: null,
  closesAt: null,
  cutoffAt: "2026-12-05T14:00:00.000Z",
  status: "scheduled",
  effectiveStatus: "scheduled",
  skipReason: null,
  fixtureCount: 10,
  generatedAt: "2026-11-18T08:00:00.000Z",
  modificationAllowed: true,
  matchStatus: "scheduled",
};

const ids = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
// 4-4-2: 11 titolari e 13 in panchina (i primi 10 attivi, gli altri in tribuna).
const STARTERS = ["P1", "D1", "D2", "D3", "D4", "C1", "C2", "C3", "C4", "A1", "A2"];
const BENCH = ["P2", "D5", "D6", "D7", "C5", "C6", "C7", "A3", "A4", "P3", "D8", "C8", "A5"];
// Partita spostata fuori dal turno: un titolare (A1), uno in panchina (D6), uno in tribuna (D8).
const MOVED = ["A1", "D6", "D8"];

function rosterRow(athleteId: string, slotIndex: number): LineupRosterPlayer {
  return {
    athleteId,
    athleteName: `Giocatore ${athleteId}`,
    role: athleteId[0] as LineupRole,
    slotIndex,
    locked: false,
  };
}

function player(athleteId: string, slotKind: "starter" | "bench", sortOrder: number): LineupPlayer {
  return {
    athleteId,
    athleteName: `Giocatore ${athleteId}`,
    role: athleteId[0] as LineupRole,
    slotKind,
    sortOrder,
  };
}

/** La risposta di Formazione col campo nuovo `unavailableReasons` (non ancora nel tipo dei contratti). */
function makeContext(reasons: Record<string, string> | undefined): LineupContext {
  const context = {
    leagueId: "league-1",
    roundId: "turn-21",
    roundNumber: 21,
    kind: "weekend",
    cutoffAt: "2026-12-05T14:00:00.000Z",
    status: "scheduled",
    effectiveStatus: "scheduled",
    modificationAllowed: true,
    lineupLockMarginMinutes: 0,
    modules: approvedModuleCatalog(),
    roster: [...ids("P", 3), ...ids("D", 8), ...ids("C", 8), ...ids("A", 5)].map(rosterRow),
    lineup: {
      id: "lineup-1",
      module: "4-4-2",
      revision: 1,
      submittedAt: "2026-11-19T09:00:00.000Z",
      systemGeneratedAi: false,
      aiAlgorithmVersion: null,
      aiDecidedAt: null,
      starters: STARTERS.map((athleteId, index) => player(athleteId, "starter", index)),
      bench: BENCH.map((athleteId, index) => player(athleteId, "bench", index)),
    },
    previousLineup: null,
    draft: null,
    copyAvailable: false,
    copyIssues: [],
    issues: [],
    ...(reasons ? { unavailableAthleteIds: Object.keys(reasons), unavailableReasons: reasons } : {}),
  };
  return context as LineupContext;
}

const MOVED_REASONS = Object.fromEntries(MOVED.map((id) => [id, "fixture_moved"]));

describe("Formazione: partite spostate fuori dal turno (avviso ai membri e «i»)", () => {
  let container: HTMLDivElement;
  let root: Root;

  const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  async function render(context: LineupContext, pendingCount: number) {
    fetchFantasyTurnsMock.mockReset().mockResolvedValue([TURN]);
    fetchMyLineupMock.mockReset().mockResolvedValue(context);
    fetchStatusMock.mockReset().mockResolvedValue({ pendingCount, cases: [] });
    await act(async () => {
      root.render(
        createElement(MemoryRouter, {
          initialEntries: ["/formazione"],
          children: createElement(ToastProvider, { children: createElement(FormationPage) }),
        }),
      );
    });
  }

  async function press(element: HTMLElement) {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  }

  beforeEach(() => {
    saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
  });

  it("con partite in attesa mostra l'avviso ai membri, con una sola richiesta", async () => {
    await render(makeContext(undefined), 1);

    expect(byTestId("moved-fixtures-notice")?.textContent).toBe(MOVED_FIXTURES_TEXTS.memberNotice);
    expect(fetchStatusMock).toHaveBeenCalledTimes(1);
    expect(fetchStatusMock).toHaveBeenCalledWith("access-token", "league-1");
  });

  it("senza partite in attesa non c'è l'avviso", async () => {
    await render(makeContext(undefined), 0);

    expect(byTestId("moved-fixtures-notice")).toBeNull();
  });

  it("senza motivi nella risposta nessun giocatore ha la «i»", async () => {
    await render(makeContext(undefined), 0);

    expect(container.querySelectorAll(".fa-moved-info")).toHaveLength(0);
  });

  it("il titolare con la partita spostata ha la «i» accanto alla riga e il testo si apre con un tocco", async () => {
    await render(makeContext(MOVED_REASONS), 0);

    // A1 è nel 10° slot (indice 9) del 4-4-2.
    const slot = byTestId("formation-starter-9") as HTMLButtonElement;
    expect(slot.textContent).toContain("Giocatore A1");
    // Giocatore spento come chi è indisponibile.
    expect(slot.classList.contains("fa-starter-row--unavailable")).toBe(true);

    const info = byTestId("formation-starter-9-info") as HTMLButtonElement;
    expect(info.getAttribute("aria-label")).toBe("Perché Giocatore A1 non si può schierare");
    expect(slot.contains(info)).toBe(false);
    // Un titolare senza motivo non ha la «i».
    expect(byTestId("formation-starter-0-info")).toBeNull();

    expect(byTestId("formation-starter-9-info-text")).toBeNull();
    await press(info);
    expect(byTestId("formation-starter-9-info-text")?.textContent).toBe(
      MOVED_FIXTURES_TEXTS.unavailableInfo,
    );
  });

  it("panchina e tribuna: la «i» solo accanto a chi ha la partita spostata", async () => {
    await render(makeContext(MOVED_REASONS), 0);

    // D6 è il 3° della panchina (indice 2), D8 l'11° (tribuna, indice 10).
    const infoIds = [...container.querySelectorAll<HTMLElement>(".fa-moved-info")]
      .map((element) => element.getAttribute("data-testid"))
      .filter((id) => id?.startsWith("formation-bench-"));
    expect(infoIds).toEqual(["formation-bench-2-info", "formation-bench-10-info"]);

    const benchRow = byTestId("formation-bench-change-2") as HTMLButtonElement;
    expect(benchRow.textContent).toContain("Giocatore D6");
    expect(benchRow.classList.contains("fa-starter-row--unavailable")).toBe(true);
    await press(byTestId("formation-bench-10-info")!);
    expect(byTestId("formation-bench-10-info-text")?.textContent).toBe(
      MOVED_FIXTURES_TEXTS.unavailableInfo,
    );
  });

  it("nell'elenco dei possibili sostituti di panchina il giocatore spostato ha la «i»", async () => {
    await render(makeContext(MOVED_REASONS), 0);

    // Si cambia il 2° della panchina (D5): tra i difensori compaiono D6 e D8, con la «i».
    await press(byTestId("formation-bench-change-1")!);
    const picker = byTestId("formation-bench-picker-1")!;
    expect(picker).not.toBeNull();
    expect(byTestId("formation-bench-pick-1-D6-info")).not.toBeNull();
    expect(byTestId("formation-bench-pick-1-D8-info")).not.toBeNull();
    // D7 (non spostato) non ce l'ha.
    expect(byTestId("formation-bench-pick-1-D7")).not.toBeNull();
    expect(byTestId("formation-bench-pick-1-D7-info")).toBeNull();
    // La «i» sta nell'elenco ma fuori dal pulsante dell'opzione.
    expect(byTestId("formation-bench-pick-1-D6")?.contains(byTestId("formation-bench-pick-1-D6-info"))).toBe(
      false,
    );
  });

  it("il giocatore spostato non compare tra i candidati di un altro slot (come un indisponibile)", async () => {
    await render(makeContext(MOVED_REASONS), 0);

    // Slot del 1° difensore (indice 1): D6 e D8 non si possono proporre.
    await press(byTestId("formation-starter-1")!);
    const options = byTestId("formation-starter-1-options")!;
    const labels = [...options.querySelectorAll("[role=option]")].map((option) => option.textContent ?? "");
    expect(labels.some((label) => label.includes("Giocatore D6"))).toBe(false);
    expect(labels.some((label) => label.includes("Giocatore D8"))).toBe(false);
    expect(labels.some((label) => label.includes("Giocatore D5"))).toBe(true);
  });
});
