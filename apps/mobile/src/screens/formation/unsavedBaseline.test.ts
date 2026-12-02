import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  baselineLineupBench,
  evaluateTacticalMove,
  formationLineupBench,
  orderedBenchFromRoster,
} from "../../../../../packages/contracts/src/fantasyLineups.ts";

const screen = readFileSync(fileURLToPath(new URL("../FormationScreen.tsx", import.meta.url)), "utf8");

describe("«modifiche non salvate» a editor intatto (Rosario, 1/12)", () => {
  it("il confronto usa la panchina salvata passata dallo stesso percorso di quella mostrata", () => {
    assert.match(screen, /const baselineBench = baselineLineupBench\(\{/);
    assert.match(
      screen,
      /lineupSignature\(\{ module: savedEditor\.module, starterIds: savedStarters, benchIds: baselineBench \}\)/,
    );
  });

  it("non confronta più con la panchina salvata così com'è (vuota senza formazione)", () => {
    assert.ok(
      !/benchIds: savedEditor\.bench \}\)/.test(screen),
      "la panchina salvata va normalizzata con baselineLineupBench",
    );
  });
});

describe("«Mossa in bozza» a editor intatto in un turno bloccato (corsa notturna 1/12 → 2/12)", () => {
  const roster = ["P1", "D1", "D2", "C1", "A1", "A2"];
  const noBlock = () => false;
  const MODULE = "4-3-3";

  /** La panchina che la Formazione mostra a editor appena aperto (come in `FormationScreen`). */
  function shownBench(starters: string[], saved: string[]): string[] {
    return formationLineupBench({
      orderedBench: orderedBenchFromRoster(roster, starters, saved),
      savedBench: saved,
      placedBench: saved,
      isBlocked: noBlock,
    });
  }

  function evaluate(starters: string[], savedBench: string[], previousBench: string[]) {
    return evaluateTacticalMove({
      hasSavedLineup: true,
      anyAthleteLocked: true, // turno bloccato: la finestra delle mosse è aperta
      movesUsed: 0,
      proposedModule: MODULE,
      proposedStarterIds: starters,
      proposedBenchIds: shownBench(starters, savedBench),
      previousModule: MODULE,
      previousStarterIds: starters,
      previousBenchIds: previousBench,
      maximum: 3,
    });
  }

  it("con la panchina salvata incompleta (calciatore arrivato dopo, o in esubero) la panchina grezza dà una mossa finta", () => {
    const starters = ["P1", "D1", "C1", "A1"];
    const savedBench = ["D2"]; // A2 è in rosa ma non nella formazione salvata
    // Il vecchio confronto: panchina salvata così com'è → «Mossa in bozza → 1/3» senza toccare niente.
    assert.equal(evaluate(starters, savedBench, savedBench).wouldConsume, true);
    // Il nuovo confronto: la stessa panchina passata da baselineLineupBench → nessuna mossa.
    const baseline = baselineLineupBench({
      rosterAthleteIds: roster,
      starterIds: starters,
      savedBench,
      isBlocked: noBlock,
    });
    const intact = evaluate(starters, savedBench, baseline);
    assert.equal(intact.wouldConsume, false);
    assert.deepEqual(intact.issues, []);
    assert.equal(intact.remainingAfter, 3);
  });

  it("una modifica vera in un turno bloccato consuma ancora una mossa", () => {
    const starters = ["P1", "D1", "C1", "A1"];
    const savedBench = ["D2", "A2"];
    const baseline = baselineLineupBench({
      rosterAthleteIds: roster,
      starterIds: starters,
      savedBench,
      isBlocked: noBlock,
    });
    // Ordine della panchina cambiato dall'utente.
    const moved = evaluateTacticalMove({
      hasSavedLineup: true,
      anyAthleteLocked: true,
      movesUsed: 1,
      proposedModule: MODULE,
      proposedStarterIds: starters,
      proposedBenchIds: ["A2", "D2"],
      previousModule: MODULE,
      previousStarterIds: starters,
      previousBenchIds: baseline,
      maximum: 3,
    });
    assert.equal(moved.wouldConsume, true);
    assert.equal(moved.remainingAfter, 1);
  });

  it("FormationScreen passa le mosse tattiche dallo stesso percorso: titolari a slot e panchina con baselineLineupBench", () => {
    const start = screen.indexOf("const savedLineupBaseline = (() => {");
    const end = screen.indexOf("const tacticalEvaluation = evaluateTacticalMove({");
    assert.ok(start > 0 && end > start, "il punto di partenza delle mosse c'è, prima della valutazione");
    const baseline = screen.slice(start, end);
    assert.match(baseline, /const lineup = context\?\.lineup;/, "parte dalla formazione salvata, non dalla bozza");
    assert.match(baseline, /savedStarterSlotIds\(lineup\.starters, starterTemplate\(lineup\.module\)\.length\)/);
    assert.match(baseline, /bench: baselineLineupBench\(\{/);
    assert.match(baseline, /savedBench: withoutRoleQuotaExcess\(savedBench, roster\)/);
    assert.match(baseline, /isBlocked: playerBlocked/);

    const call = screen.slice(end, screen.indexOf("});", end));
    assert.match(call, /previousModule: savedLineupBaseline\?\.module/);
    assert.match(call, /previousStarterIds: savedLineupBaseline\?\.starters \?\? \[\]/);
    assert.match(call, /previousBenchIds: savedLineupBaseline\?\.bench \?\? \[\]/);
    assert.ok(!/previousBenchIds: withoutRoleQuotaExcess\(savedBench, roster\)/.test(screen), "niente panchina salvata grezza");
  });
});
