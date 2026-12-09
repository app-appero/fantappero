import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RATING_VARIANT_RECALC_POLL_MS,
  isRatingVariantRecalcFinished,
  ratingVariantRecalcView,
} from "../../../../packages/contracts/src/ratingVariants.ts";
import type { RatingVariantRecalcProgress } from "../../../../packages/contracts/src/ratingVariants.ts";
import { isRecalcNotFound, startRecalcPolling } from "./ratingVariantRecalcPoll.ts";

function progress(patch: Partial<RatingVariantRecalcProgress>): RatingVariantRecalcProgress {
  return {
    jobId: "job",
    status: "running",
    percent: 0,
    message: "",
    roundsDone: 0,
    roundsTotal: 8,
    roundsFailed: 0,
    errorCode: null,
    ...patch,
  };
}

/** Orologio finto: i giri si fanno a mano con `fire()`. */
function fakeClock() {
  const pending: Array<{ id: number; callback: () => void; ms: number }> = [];
  let nextId = 1;
  return {
    setTimer: (callback: () => void, ms: number) => {
      const id = nextId++;
      pending.push({ id, callback, ms });
      return id;
    },
    clearTimer: (handle: unknown) => {
      const index = pending.findIndex((item) => item.id === handle);
      if (index >= 0) pending.splice(index, 1);
    },
    pending,
    async fire() {
      const next = pending.shift();
      assert.ok(next, "c'è un controllo in programma");
      next.callback();
      await flush();
      return next.ms;
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe("controllo dell'avanzamento del ricalcolo (app)", () => {
  it("legge subito, poi ogni pochi secondi, e si ferma a lavoro finito", async () => {
    const clock = fakeClock();
    const answers = [
      progress({ roundsDone: 3 }),
      progress({ roundsDone: 6 }),
      progress({ status: "completed", roundsDone: 8, percent: 100 }),
    ];
    const seen: string[] = [];
    let calls = 0;
    startRecalcPolling({
      fetchProgress: async () => answers[calls++]!,
      onProgress: (value) => seen.push(ratingVariantRecalcView(value).text),
      onLost: () => assert.fail("il lavoro c'è"),
      intervalMs: RATING_VARIANT_RECALC_POLL_MS,
      isFinished: isRatingVariantRecalcFinished,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    await flush();
    assert.deepEqual(seen, ["3 di 8 turni ricalcolati"]);
    assert.equal(await clock.fire(), RATING_VARIANT_RECALC_POLL_MS);
    await clock.fire();
    assert.deepEqual(seen, ["3 di 8 turni ricalcolati", "6 di 8 turni ricalcolati", "Ricalcolo finito"]);
    assert.equal(clock.pending.length, 0, "a fine lavoro non si programma altro");
    assert.equal(calls, 3);
  });

  it("se il lavoro fallisce mostra l'errore e si ferma", async () => {
    const clock = fakeClock();
    const views: string[] = [];
    startRecalcPolling({
      fetchProgress: async () => progress({ status: "failed", errorCode: "round_formula_recalc_failed" }),
      onProgress: (value) => views.push(ratingVariantRecalcView(value).tone),
      onLost: () => assert.fail("il lavoro c'è"),
      intervalMs: 1000,
      isFinished: isRatingVariantRecalcFinished,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    await flush();
    assert.deepEqual(views, ["error"]);
    assert.equal(clock.pending.length, 0);
  });

  it("un 404 dice «perso» e si ferma; un errore di rete invece si riprova", async () => {
    const clock = fakeClock();
    let lost = 0;
    let calls = 0;
    startRecalcPolling({
      fetchProgress: async () => {
        calls += 1;
        if (calls === 1) throw new Error("rete");
        throw Object.assign(new Error("non trovato"), { status: 404 });
      },
      onProgress: () => assert.fail("nessuna risposta"),
      onLost: () => {
        lost += 1;
      },
      intervalMs: 1000,
      isFinished: isRatingVariantRecalcFinished,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    await flush();
    assert.equal(lost, 0);
    assert.equal(clock.pending.length, 1, "dopo l'errore di rete si riprova");
    await clock.fire();
    assert.equal(lost, 1);
    assert.equal(clock.pending.length, 0);
  });

  it("quando la scheda sparisce lo stop cancella il prossimo controllo e ignora risposte in ritardo", async () => {
    const clock = fakeClock();
    let release: (value: RatingVariantRecalcProgress) => void = () => undefined;
    let calls = 0;
    const seen: unknown[] = [];
    const stop = startRecalcPolling({
      fetchProgress: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve(progress({ roundsDone: 1 }));
        return new Promise<RatingVariantRecalcProgress>((resolve) => {
          release = resolve;
        });
      },
      onProgress: (value) => seen.push(value),
      onLost: () => assert.fail("il lavoro c'è"),
      intervalMs: 1000,
      isFinished: isRatingVariantRecalcFinished,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    await flush();
    assert.equal(seen.length, 1);
    assert.equal(clock.pending.length, 1);
    stop();
    assert.equal(clock.pending.length, 0, "il prossimo controllo è annullato");

    // Una risposta in ritardo dopo lo stop non cambia niente.
    const second = startRecalcPolling({
      fetchProgress: () => new Promise<RatingVariantRecalcProgress>((resolve) => (release = resolve)),
      onProgress: (value) => seen.push(value),
      onLost: () => assert.fail("il lavoro c'è"),
      intervalMs: 1000,
      isFinished: isRatingVariantRecalcFinished,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    second();
    release(progress({ roundsDone: 5 }));
    await flush();
    assert.equal(seen.length, 1);
    assert.equal(clock.pending.length, 0);
  });

  it("riconosce il 404 dell'api", () => {
    assert.equal(isRecalcNotFound({ status: 404 }), true);
    assert.equal(isRecalcNotFound({ status: 500 }), false);
    assert.equal(isRecalcNotFound(new Error("x")), false);
    assert.equal(isRecalcNotFound(null), false);
  });
});
