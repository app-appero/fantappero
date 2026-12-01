import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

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
