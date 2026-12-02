import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
vi.mock("./client", async () => {
  const actual = await vi.importActual<typeof import("./client")>("./client");
  return { ...actual, apiRequest: (...args: unknown[]) => apiRequestMock(...args) };
});

import {
  decideMovedFixtures,
  fetchMovedFixtures,
  fetchMovedFixturesStatus,
} from "./movedFixtures";

describe("«Partite spostate»: chiamate al server (percorsi del patto)", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("l'elenco dei casi è un GET su /leagues/{lega}/partite-spostate", async () => {
    apiRequestMock.mockResolvedValue({ cases: [] });

    const result = await fetchMovedFixtures("tok", "league-1");

    expect(result).toEqual({ cases: [] });
    expect(apiRequestMock).toHaveBeenCalledWith("/leagues/league-1/partite-spostate", {
      accessToken: "tok",
    });
  });

  it("la scelta è un POST su .../partite-spostate/{turno}/decisione con { policy }", async () => {
    apiRequestMock.mockResolvedValue({ roundId: "round-21" });

    await decideMovedFixtures("tok", "league-1", "round-21", "skip_turn");

    expect(apiRequestMock).toHaveBeenCalledWith(
      "/leagues/league-1/partite-spostate/round-21/decisione",
      { method: "POST", accessToken: "tok", body: { policy: "skip_turn" } },
    );
  });

  it("lo stato per i membri è un GET su .../partite-spostate/stato", async () => {
    apiRequestMock.mockResolvedValue({ pendingCount: 0, cases: [] });

    await fetchMovedFixturesStatus("tok", "league-1");

    expect(apiRequestMock).toHaveBeenCalledWith("/leagues/league-1/partite-spostate/stato", {
      accessToken: "tok",
    });
  });
});
