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
const saveMyLineupMock = vi.fn();
const saveLineupDraftMock = vi.fn();
const applyBestLineupMock = vi.fn();
const copyPreviousLineupToDraftMock = vi.fn();
const discardLineupDraftMock = vi.fn();

vi.mock("../api/leagues", () => ({
  fetchFantasyTurns: (...args: unknown[]) => fetchFantasyTurnsMock(...args),
  fetchMyLineup: (...args: unknown[]) => fetchMyLineupMock(...args),
  fetchFantasyTeams: vi.fn().mockResolvedValue([]),
  fetchLineupLockCountdown: vi.fn().mockResolvedValue(null),
  applyBestLineup: (...args: unknown[]) => applyBestLineupMock(...args),
  copyPreviousLineupToDraft: (...args: unknown[]) => copyPreviousLineupToDraftMock(...args),
  discardLineupDraft: (...args: unknown[]) => discardLineupDraftMock(...args),
  saveLineupDraft: (...args: unknown[]) => saveLineupDraftMock(...args),
  saveMyLineup: (...args: unknown[]) => saveMyLineupMock(...args),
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

// Rosa da 25 in ordine di rosa (P→D→C→A), 4-3-3 salvato.
const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}${i + 1}`);
const ROSTER_IDS = [...ids("P", 3), ...ids("D", 8), ...ids("C", 8), ...ids("A", 6)];
const STARTERS = ["P1", "D1", "D2", "D3", "D4", "C1", "C2", "C3", "A1", "A2", "A3"];
const SAVED_BENCH = ["P2", "D5", "D6", "D7", "C4", "C5", "C6", "A4", "A5", "A6", "P3", "D8", "C7", "C8"];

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

function lineupContext(locked: readonly string[] = [], extra: Partial<LineupContext> = {}): LineupContext {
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
      bench: SAVED_BENCH.map((athleteId, index) => player(athleteId, "bench", index)),
    },
    previousLineup: null,
    draft: null,
    copyAvailable: false,
    copyIssues: [],
    issues: [],
    ...extra,
  };
}

describe("FormationPage — barra azioni con «Altre azioni» (Stile n. 11)", () => {
  let container: HTMLDivElement;
  let root: Root;

  const byTestId = <T extends Element = HTMLElement>(testId: string) =>
    container.querySelector<T>(`[data-testid="${testId}"]`);
  const menu = () => byTestId<HTMLDivElement>("formation-more-menu")!;
  const trigger = () => byTestId<HTMLButtonElement>("formation-more")!;
  const menuItems = () => [...menu().querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
  const enabledItems = () => menuItems().filter((item) => !item.disabled);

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

  const press = async (target: Element, key: string) => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  };

  const openMenu = async () => {
    await act(async () => {
      trigger().click();
    });
  };

  beforeEach(() => {
    saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    for (const mock of [
      fetchFantasyTurnsMock,
      fetchMyLineupMock,
      saveMyLineupMock,
      saveLineupDraftMock,
      applyBestLineupMock,
      copyPreviousLineupToDraftMock,
      discardLineupDraftMock,
    ]) {
      mock.mockReset();
    }
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
  });

  it("fissa in basso ci sono solo «Altre azioni» e «Salva formazione»; le altre azioni sono nel menù, chiuso di serie", async () => {
    await render(lineupContext());
    const bar = byTestId("formation-actions")!;
    // Fuori dal menù: due soli pulsanti.
    const outsideMenu = [...bar.querySelectorAll<HTMLButtonElement>(":scope > .fa-formation-more > button, :scope > button")];
    expect(outsideMenu.map((button) => button.textContent)).toEqual(["Altre azioni", "Salva formazione"]);
    expect(byTestId("formation-save")?.className).toContain("fa-btn--primary");
    // Il menù è chiuso: nascosto e non raggiungibile.
    expect(menu().hasAttribute("hidden")).toBe(true);
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(trigger().getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger().getAttribute("aria-controls")).toBe(menu().id);
    expect(menu().getAttribute("role")).toBe("menu");
  });

  it("nel menù: salva bozza, formazione migliore, annulla modifiche e svuota (la copia e il ripristino solo se servono)", async () => {
    await render(lineupContext());
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Salva bozza",
      "Applica formazione migliore",
      "Annulla modifiche",
      "Svuota formazione",
    ]);
    expect(menuItems().every((item) => item.getAttribute("role") === "menuitem")).toBe(true);
  });

  it("con la formazione precedente copiabile c'è anche «Copia formazione precedente»", async () => {
    await render(lineupContext([], { copyAvailable: true }));
    expect(menuItems().map((item) => item.textContent)).toContain("Copia formazione precedente");
  });

  it("si apre col clic, il fuoco va sulla prima voce attiva e le frecce scorrono le voci", async () => {
    await render(lineupContext());
    await openMenu();
    expect(menu().hasAttribute("hidden")).toBe(false);
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    const items = enabledItems();
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(document.activeElement).toBe(items[0]);
    await press(document.activeElement!, "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    await press(document.activeElement!, "End");
    expect(document.activeElement).toBe(items[items.length - 1]);
    await press(document.activeElement!, "ArrowDown");
    expect(document.activeElement).toBe(items[0]);
    await press(document.activeElement!, "ArrowUp");
    expect(document.activeElement).toBe(items[items.length - 1]);
    await press(document.activeElement!, "Home");
    expect(document.activeElement).toBe(items[0]);
  });

  it("le voci spente (qui «Annulla modifiche», nulla da annullare) si saltano con la tastiera", async () => {
    await render(lineupContext());
    expect(byTestId<HTMLButtonElement>("formation-revert")?.disabled).toBe(true);
    await openMenu();
    const labels = enabledItems().map((item) => item.textContent);
    expect(labels).not.toContain("Annulla modifiche");
    expect(labels).toContain("Salva bozza");
  });

  it("Esc chiude il menù e rimette il fuoco su «Altre azioni»", async () => {
    await render(lineupContext());
    await openMenu();
    await press(document.activeElement!, "Escape");
    expect(menu().hasAttribute("hidden")).toBe(true);
    expect(document.activeElement).toBe(trigger());
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });

  it("Tab chiude il menù e un clic fuori lo chiude", async () => {
    await render(lineupContext());
    await openMenu();
    await press(document.activeElement!, "Tab");
    expect(menu().hasAttribute("hidden")).toBe(true);
    expect(document.activeElement).toBe(trigger());
    await openMenu();
    expect(menu().hasAttribute("hidden")).toBe(false);
    await act(async () => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(menu().hasAttribute("hidden")).toBe(true);
  });

  it("scegliere una voce chiude il menù ed esegue l'azione (salva bozza chiama il server)", async () => {
    saveLineupDraftMock.mockResolvedValue(lineupContext());
    await render(lineupContext());
    await openMenu();
    const draft = byTestId<HTMLButtonElement>("formation-draft")!;
    await act(async () => {
      draft.click();
    });
    expect(menu().hasAttribute("hidden")).toBe(true);
    expect(saveLineupDraftMock).toHaveBeenCalledTimes(1);
  });

  it("«Svuota formazione» dal menù apre la finestra di conferma", async () => {
    await render(lineupContext());
    await openMenu();
    await act(async () => {
      byTestId<HTMLButtonElement>("formation-clear")!.click();
    });
    expect(menu().hasAttribute("hidden")).toBe(true);
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain("Svuotare la formazione?");
  });

  it("a turno concluso, con tutti i pulsanti spenti, la barra non si vede", async () => {
    await render(lineupContext([], { modificationAllowed: false }));
    expect(byTestId("formation-actions")).toBeNull();
    expect(byTestId("formation-more")).toBeNull();
    expect(byTestId("formation-save")).toBeNull();
  });
});

describe("FormationPage — «Modulo» non coperto dalla barra alla prima apertura (Stile n. 11)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let scrollBy: ReturnType<typeof vi.fn>;
  const originalScrollBy = window.scrollBy;
  const originalRect = Element.prototype.getBoundingClientRect;

  const rect = (top: number, height: number): DOMRect =>
    ({ top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

  /** Misure finte: la barra sta a `barTop`, la riga del modulo a `rowTop` (alta 80 px). */
  function fakeLayout(barTop: number, rowTop: number) {
    Element.prototype.getBoundingClientRect = function mocked(this: Element) {
      if (this.getAttribute("data-testid") === "formation-actions") {
        return rect(barTop, 76);
      }
      if (this.classList.contains("fa-formation-layout__module-row")) {
        return rect(rowTop, 80);
      }
      return originalRect.call(this);
    };
  }

  async function render() {
    fetchFantasyTurnsMock.mockResolvedValue([TURN]);
    fetchMyLineupMock.mockResolvedValue(lineupContext());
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
    scrollBy = vi.fn();
    window.scrollBy = scrollBy as unknown as typeof window.scrollBy;
    for (const mock of [fetchFantasyTurnsMock, fetchMyLineupMock]) {
      mock.mockReset();
    }
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
    window.scrollBy = originalScrollBy;
    Element.prototype.getBoundingClientRect = originalRect;
  });

  it("se il modulo è in parte sotto la barra, la pagina scorre quanto basta per lasciarlo sopra, con un margine", async () => {
    fakeLayout(700, 660); // riga 660-740, barra da 700
    await render();
    expect(scrollBy).toHaveBeenCalledTimes(1);
    // 740 (fondo della riga) − (700 − 16 di margine) = 56
    expect(scrollBy).toHaveBeenCalledWith({ top: 56 });
  });

  it("se il modulo è già sopra la barra non si tocca niente", async () => {
    fakeLayout(700, 400);
    await render();
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("se il modulo è tutto più in basso della barra (si vede scorrendo) non si trascina la pagina", async () => {
    fakeLayout(500, 640);
    await render();
    expect(scrollBy).not.toHaveBeenCalled();
  });
});
