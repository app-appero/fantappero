import { MOVED_FIXTURES_TEXTS, type MovedFixturesStatus, type SessionUser } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchStatusMock = vi.fn();
const authState = { isDemoMode: false, activeLeagueId: "league-1" as string | null };

vi.mock("../api/movedFixtures", () => ({
  fetchMovedFixtures: vi.fn(),
  decideMovedFixtures: vi.fn(),
  fetchMovedFixturesStatus: (...args: unknown[]) => fetchStatusMock(...args),
}));
vi.mock("../auth/AuthContext", () => ({
  useAuth: () => authState,
}));

import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { MovedFixturesMemberNotice } from "./MovedFixturesMemberNotice";

const USER: SessionUser = { id: "user-1", displayName: "Membro Test", globalRole: "member" };

function status(pendingCount: number): MovedFixturesStatus {
  return {
    pendingCount,
    cases: [
      {
        roundId: "round-21",
        roundNumber: 21,
        status: pendingCount > 0 ? "pending" : "decided",
        policy: pendingCount > 0 ? null : "exclude_players",
        fixturesCount: 2,
      },
    ],
  };
}

describe("Avviso ai membri per le partite spostate (Formazione e Turni)", () => {
  let container: HTMLDivElement;
  let root: Root;

  async function render() {
    await act(async () => {
      root.render(createElement(MovedFixturesMemberNotice));
    });
  }

  beforeEach(() => {
    authState.isDemoMode = false;
    authState.activeLeagueId = "league-1";
    saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    fetchStatusMock.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
  });

  it("con partite in attesa mostra la riga di avviso col testo del patto", async () => {
    fetchStatusMock.mockResolvedValue(status(1));
    await render();

    const notice = container.querySelector('[data-testid="moved-fixtures-notice"]');
    expect(notice?.textContent).toBe(MOVED_FIXTURES_TEXTS.memberNotice);
    expect(notice?.getAttribute("role")).toBe("status");
  });

  it("chiede lo stato una sola volta, senza aggiornamenti a intervalli", async () => {
    vi.useFakeTimers();
    try {
      fetchStatusMock.mockResolvedValue(status(2));
      await render();
      expect(fetchStatusMock).toHaveBeenCalledTimes(1);
      expect(fetchStatusMock).toHaveBeenCalledWith("access-token", "league-1");

      await act(async () => {
        vi.advanceTimersByTime(10 * 60_000);
      });
      expect(fetchStatusMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("senza partite in attesa (0) non c'è nessun avviso, anche se ci sono casi già decisi", async () => {
    fetchStatusMock.mockResolvedValue(status(0));
    await render();

    expect(fetchStatusMock).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="moved-fixtures-notice"]')).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("se la richiesta fallisce non compare nulla e la pagina non se ne accorge", async () => {
    fetchStatusMock.mockRejectedValue(new Error("rete assente"));
    await render();

    expect(container.textContent).toBe("");
  });

  it("senza lega attiva, in demo o senza sessione non fa nessuna richiesta", async () => {
    authState.activeLeagueId = null;
    await render();
    expect(fetchStatusMock).not.toHaveBeenCalled();

    authState.activeLeagueId = "league-1";
    authState.isDemoMode = true;
    await render();
    expect(fetchStatusMock).not.toHaveBeenCalled();

    authState.isDemoMode = false;
    clearStoredSession();
    await render();
    expect(fetchStatusMock).not.toHaveBeenCalled();
    expect(container.textContent).toBe("");
  });
});
