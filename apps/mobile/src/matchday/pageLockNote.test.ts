import assert from "node:assert/strict";
import { describe, it } from "node:test";
// Lo stesso testo che l'app prende da `@fantappero/contracts` (qui dal sorgente).
import {
  lockCountdownIdleLabel,
  type LineupLockCountdownState,
} from "../../../../packages/contracts/src/fantasyLineups.ts";
import { showsLockStrip, showsPageLockNote } from "./pageLockNote.ts";

// 28/11, decisione di Rosario: con il conto alla rovescia in corso la riga «Prossimo blocco»
// è una sola (la fascia sotto l'intestazione) e Formazione e Turni non la ripetono; senza
// conto resta il testo di stato della schermata, come prima.

type Countdown = { roundId: string | null; state: LineupLockCountdownState };

function countdown(state: LineupLockCountdownState, roundId: string | null = "turn-12"): Countdown {
  return { roundId, state };
}

describe("Formazione e Turni, app: il testo di stato del blocco (28/11)", () => {
  it("con il conto alla rovescia in corso la schermata non ripete la riga: c'è solo la fascia", () => {
    assert.equal(showsPageLockNote(countdown("counting_down"), "turn-12"), false);
  });

  it("senza conto, nel turno del conto, il testo di stato resta: «Turno non ancora aperto»", () => {
    const state = countdown("turn_not_open");
    assert.equal(showsPageLockNote(state, "turn-12"), true);
    assert.equal(lockCountdownIdleLabel(state.state, "scheduled"), "Turno non ancora aperto");
  });

  it("senza conto, nel turno del conto, il testo di stato resta: «Turno saltato»", () => {
    const state = countdown("turn_not_open");
    assert.equal(showsPageLockNote(state, "turn-12"), true);
    assert.equal(lockCountdownIdleLabel(state.state, "skipped"), "Turno saltato");
  });

  it("senza conto, nel turno del conto, il testo di stato resta: «Formazione confermata»", () => {
    const state = countdown("no_pending_lock");
    assert.equal(showsPageLockNote(state, "turn-12"), true);
    assert.equal(lockCountdownIdleLabel(state.state, "open"), "Formazione confermata");
  });

  it("anche «Rosa non ancora assegnata» resta come prima", () => {
    const state = countdown("no_roster");
    assert.equal(showsPageLockNote(state, "turn-12"), true);
    assert.equal(lockCountdownIdleLabel(state.state, "open"), "Rosa non ancora assegnata");
  });

  it("come prima, il testo sta solo nel turno a cui il conto si riferisce", () => {
    assert.equal(showsPageLockNote(countdown("turn_not_open"), "turn-13"), false);
    // «Nessun turno attivo» non ha un turno: nessuna schermata di turno lo mostrava.
    assert.equal(showsPageLockNote(countdown("no_active_turn", null), "turn-12"), false);
    assert.equal(showsPageLockNote(null, "turn-12"), false);
  });
});

// QA 29/11: senza conto alla rovescia il testo di stato («Turno non ancora aperto») era due volte,
// nella fascia sotto l'intestazione e nella schermata. Ora la fascia (e la barra delle mosse) si
// vede solo con il conto in corso, come il sito su telefono, e il testo sta solo nella schermata.
describe("La fascia e il testo della schermata non si ripetono (QA 29/11)", () => {
  const STATES: LineupLockCountdownState[] = [
    "counting_down",
    "turn_not_open",
    "no_pending_lock",
    "no_roster",
    "no_active_turn",
  ];

  it("la fascia con il testo si vede solo con il conto alla rovescia in corso", () => {
    assert.equal(showsLockStrip(countdown("counting_down")), true);
    for (const state of STATES.filter((value) => value !== "counting_down")) {
      assert.equal(showsLockStrip(countdown(state)), false, state);
    }
    assert.equal(showsLockStrip(null), false);
  });

  it("per il turno del conto, in ogni stato il testo è in un posto solo: la fascia o la schermata", () => {
    for (const state of STATES) {
      // «Nessun turno attivo» non ha un turno: nessuna schermata di turno lo mostra.
      const current = countdown(state, state === "no_active_turn" ? null : "turn-12");
      const inStrip = showsLockStrip(current);
      const inPage = showsPageLockNote(current, "turn-12");
      if (state === "no_active_turn") {
        assert.equal(inPage, false);
        continue;
      }
      assert.equal(inStrip !== inPage, true, `${state}: fascia ${inStrip}, schermata ${inPage}`);
    }
  });
});
