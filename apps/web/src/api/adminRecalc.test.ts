import type { RoundRecalcProgress } from "@fantappero/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequestMock = vi.fn();
vi.mock("./client", async () => {
  const actual = await vi.importActual<typeof import("./client")>("./client");
  return { ...actual, apiRequest: (...args: unknown[]) => apiRequestMock(...args) };
});

import { ApiError } from "./client";
import {
  fetchRatingFormulas,
  fetchRecalcRounds,
  fetchRoundRecalcLog,
  fetchRoundRecalcProgress,
  recalcRounds,
  startRoundRecalc,
} from "./admin";

function progress(overrides: Partial<RoundRecalcProgress> = {}): RoundRecalcProgress {
  return {
    jobId: "job-1",
    status: "running",
    percent: 10,
    stage: "ratings",
    message: "Ricalcolo in corso",
    ...overrides,
  };
}

const BODY = { roundIds: ["round-13"], formulaVersion: "beta-v0.2", reason: "Provo la variante C" };

describe("«Ricalcola turno»: chiamate al server (1.6)", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("le formule sono un GET su /admin/formule", async () => {
    apiRequestMock.mockResolvedValue({ formulas: [] });

    await fetchRatingFormulas("tok");

    expect(apiRequestMock).toHaveBeenCalledWith("/admin/formule", { accessToken: "tok" });
  });

  it("i turni: senza lega sono quelli di tutte le leghe attive, con la lega solo i suoi", async () => {
    apiRequestMock.mockResolvedValue({ rounds: [] });

    await fetchRecalcRounds("tok");
    await fetchRecalcRounds("tok", null);
    await fetchRecalcRounds("tok", "league-1");

    expect(apiRequestMock.mock.calls.map((call) => call[0])).toEqual([
      "/admin/turni/ricalcolo/turni",
      "/admin/turni/ricalcolo/turni",
      "/admin/turni/ricalcolo/turni?leagueId=league-1",
    ]);
    expect(apiRequestMock.mock.calls[0]![1]).toEqual({ accessToken: "tok" });
  });

  it("l'avvio è un POST con turni, formula e motivo", async () => {
    apiRequestMock.mockResolvedValue({ jobId: "job-1", status: "queued", message: "" });

    await startRoundRecalc("tok", BODY);

    expect(apiRequestMock).toHaveBeenCalledWith("/admin/turni/ricalcolo", {
      accessToken: "tok",
      method: "POST",
      body: BODY,
    });
  });

  it("l'avanzamento è un GET su /admin/turni/ricalcolo/{jobId}", async () => {
    apiRequestMock.mockResolvedValue(progress());

    await fetchRoundRecalcProgress("tok", "job-1");

    expect(apiRequestMock).toHaveBeenCalledWith("/admin/turni/ricalcolo/job-1", { accessToken: "tok" });
  });

  it("il registro: gli ultimi 10 di default, con o senza lega", async () => {
    apiRequestMock.mockResolvedValue({ entries: [] });

    await fetchRoundRecalcLog("tok");
    await fetchRoundRecalcLog("tok", "league-1", 5);

    expect(apiRequestMock.mock.calls.map((call) => call[0])).toEqual([
      "/admin/turni/ricalcolo/registro?limit=10",
      "/admin/turni/ricalcolo/registro?leagueId=league-1&limit=5",
    ]);
  });

  it("il ricalcolo avvia il lavoro e lo rilegge finché non è finito, passando l'avanzamento", async () => {
    const result = { leagues: 1, roundsConsidered: 1, roundsRecalculated: 1, roundsFailed: 0, errors: [] };
    apiRequestMock
      .mockResolvedValueOnce({ jobId: "job-1", status: "queued", message: "" })
      .mockResolvedValueOnce(progress({ status: "queued", percent: 0 }))
      .mockResolvedValueOnce(progress({ percent: 60 }))
      .mockResolvedValueOnce(progress({ status: "completed", percent: 100, result }));
    const seen: string[] = [];

    const finished = await recalcRounds("tok", BODY, {
      pollIntervalMs: 1,
      onProgress: (state) => seen.push(`${state.status}:${state.percent}`),
    });

    expect(finished).toEqual(result);
    expect(seen).toEqual(["queued:0", "running:60", "completed:100"]);
    expect(apiRequestMock.mock.calls.map((call) => call[0])).toEqual([
      "/admin/turni/ricalcolo",
      "/admin/turni/ricalcolo/job-1",
      "/admin/turni/ricalcolo/job-1",
      "/admin/turni/ricalcolo/job-1",
    ]);
  });

  it("se il lavoro fallisce lancia un errore con il messaggio del server (così la finestra lo mostra)", async () => {
    apiRequestMock
      .mockResolvedValueOnce({ jobId: "job-1", status: "queued", message: "" })
      .mockResolvedValueOnce(
        progress({ status: "failed", message: "Mancano i voti.", errorCode: "ratings_missing" }),
      );

    const error = await recalcRounds("tok", BODY, { pollIntervalMs: 1 }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe("Mancano i voti.");
    expect((error as ApiError).code).toBe("ratings_missing");
  });

  it("un lavoro fallito senza messaggio ha un testo di riserva", async () => {
    apiRequestMock
      .mockResolvedValueOnce({ jobId: "job-1", status: "queued", message: "" })
      .mockResolvedValueOnce(progress({ status: "failed", message: "" }));

    const error = await recalcRounds("tok", BODY, { pollIntervalMs: 1 }).catch((caught: unknown) => caught);

    expect((error as ApiError).message).toBe("Ricalcolo del turno non riuscito.");
  });

  it("se il server non dà il jobId o il risultato lo dice invece di restare in attesa", async () => {
    apiRequestMock.mockResolvedValueOnce({ jobId: "", status: "queued", message: "" });
    await expect(recalcRounds("tok", BODY)).rejects.toThrow("senza jobId");

    apiRequestMock
      .mockResolvedValueOnce({ jobId: "job-1", status: "queued", message: "" })
      .mockResolvedValueOnce(progress({ status: "completed", percent: 100, result: null }));
    await expect(recalcRounds("tok", BODY, { pollIntervalMs: 1 })).rejects.toThrow("senza risultato");
  });

  it("un errore del server all'avvio (es. 409 blocco) arriva com'è", async () => {
    apiRequestMock.mockRejectedValueOnce(new ApiError("Ci sono partite in corso.", 409, "blocked"));

    await expect(recalcRounds("tok", BODY)).rejects.toMatchObject({
      message: "Ci sono partite in corso.",
      status: 409,
    });
  });
});
