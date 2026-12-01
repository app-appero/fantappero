import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  RoundRecalcJob,
  RoundRecalcProgress,
  RoundRecalcRequest,
  RoundRecalcResult,
} from "../../../../packages/contracts/src/roundRecalc.ts";
import {
  ROUND_RECALC_FAILED_MESSAGE,
  ROUND_RECALC_NO_JOB_MESSAGE,
  ROUND_RECALC_NO_RESULT_MESSAGE,
  ROUND_RECALC_READ_ERROR_MESSAGE,
  ROUND_RECALC_TIMEOUT_MESSAGE,
  pollRoundRecalc,
  type RoundRecalcJobApi,
} from "./roundRecalcJob.ts";

const BODY: RoundRecalcRequest = { roundIds: ["r1", "r2"], formulaVersion: "beta-v0.2", reason: "Prova" };
const RESULT: RoundRecalcResult = { leagues: 2, roundsConsidered: 2, roundsRecalculated: 2, roundsFailed: 0, errors: [] };

function progress(status: string, percent: number, extra: Partial<RoundRecalcProgress> = {}): RoundRecalcProgress {
  return { jobId: "job-1", status, percent, stage: "run", message: `Al ${percent}%`, ...extra };
}

/** API finta: l'avvio risponde con `job`; ogni lettura prende il prossimo passo (un errore lanciato = rete assente). */
function fakeApi(steps: Array<RoundRecalcProgress | Error>, job: Partial<RoundRecalcJob> = {}) {
  const calls: { started: RoundRecalcRequest[]; fetched: string[] } = { started: [], fetched: [] };
  let index = 0;
  const api: RoundRecalcJobApi = {
    async start(body) {
      calls.started.push(body);
      return { jobId: "job-1", status: "queued", message: "In coda", ...job };
    },
    async fetch(jobId) {
      calls.fetched.push(jobId);
      const step = steps[Math.min(index, steps.length - 1)]!;
      index += 1;
      if (step instanceof Error) throw step;
      return step;
    },
  };
  return { api, calls };
}

function clock() {
  let now = 0;
  const sleeps: number[] = [];
  return {
    sleeps,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    },
    now: () => now,
  };
}

describe("Ricalcola turno (app): avvio e avanzamento del lavoro", () => {
  it("manda il corpo così com'è, segue il lavoro e restituisce il risultato", async () => {
    const { api, calls } = fakeApi([progress("queued", 0), progress("running", 50), progress("completed", 100, { result: RESULT })]);
    const seen: number[] = [];
    const time = clock();
    const result = await pollRoundRecalc(api, BODY, { onProgress: (p) => seen.push(p.percent), sleep: time.sleep, now: time.now, pollIntervalMs: 10 });
    assert.deepEqual(result, RESULT);
    assert.deepEqual(calls.started, [BODY]);
    assert.deepEqual(calls.fetched, ["job-1", "job-1", "job-1"]);
    assert.deepEqual(seen, [0, 50, 100]);
    assert.deepEqual(time.sleeps, [10, 10]);
  });

  it("un lavoro fallito lancia il messaggio del lavoro (o uno di riserva)", async () => {
    const time = clock();
    await assert.rejects(
      pollRoundRecalc(fakeApi([progress("failed", 30, { message: "Un altro ricalcolo è in corso." })]).api, BODY, time),
      { message: "Un altro ricalcolo è in corso." },
    );
    await assert.rejects(
      pollRoundRecalc(fakeApi([progress("failed", 30, { message: "" })]).api, BODY, time),
      { message: ROUND_RECALC_FAILED_MESSAGE },
    );
  });

  it("completato senza risultato o avviato senza jobId: errore chiaro, nessuna lettura a vuoto", async () => {
    const time = clock();
    await assert.rejects(pollRoundRecalc(fakeApi([progress("completed", 100)]).api, BODY, time), {
      message: ROUND_RECALC_NO_RESULT_MESSAGE,
    });
    const noJob = fakeApi([progress("completed", 100, { result: RESULT })], { jobId: "" });
    await assert.rejects(pollRoundRecalc(noJob.api, BODY, time), { message: ROUND_RECALC_NO_JOB_MESSAGE });
    assert.deepEqual(noJob.calls.fetched, []);
  });

  it("un errore all'avvio (già in corso, motivo vuoto) arriva a chi chiama, senza nessuna lettura", async () => {
    const calls: string[] = [];
    const api: RoundRecalcJobApi = {
      async start() {
        throw new Error("Un ricalcolo è già in corso.");
      },
      async fetch(jobId) {
        calls.push(jobId);
        return progress("running", 0);
      },
    };
    await assert.rejects(pollRoundRecalc(api, BODY, clock()), { message: "Un ricalcolo è già in corso." });
    assert.deepEqual(calls, []);
  });

  it("una o due letture a vuoto (rete) non fermano il lavoro; la terza di fila sì", async () => {
    const time = clock();
    const flaky = fakeApi([progress("running", 10), new Error("rete"), new Error("rete"), progress("completed", 100, { result: RESULT })]);
    assert.deepEqual(await pollRoundRecalc(flaky.api, BODY, time), RESULT);
    const down = fakeApi([progress("running", 10), new Error("rete"), new Error("rete"), new Error("rete")]);
    await assert.rejects(pollRoundRecalc(down.api, BODY, clock()), { message: ROUND_RECALC_READ_ERROR_MESSAGE });
  });

  it("dopo il tempo massimo smette di aspettare e dice di guardare il registro", async () => {
    const time = clock();
    const stuck = fakeApi([progress("running", 5)]);
    await assert.rejects(
      pollRoundRecalc(stuck.api, BODY, { sleep: time.sleep, now: time.now, pollIntervalMs: 1000, maxWaitMs: 3500 }),
      { message: ROUND_RECALC_TIMEOUT_MESSAGE },
    );
    assert.deepEqual(time.sleeps, [1000, 1000, 1000, 1000]);
  });
});
