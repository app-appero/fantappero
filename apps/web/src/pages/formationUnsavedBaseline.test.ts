import { describe, expect, it } from "vitest";
import page from "./FormationPage.tsx?raw";

describe("«modifiche non salvate» a editor intatto (Rosario, 1/12)", () => {
  it("il confronto usa la panchina salvata passata dallo stesso percorso di quella mostrata", () => {
    expect(page).toMatch(/const baselineBench = baselineLineupBench\(\{/);
    expect(page).toMatch(/benchIds: baselineBench,/);
  });

  it("non confronta più con la panchina salvata così com'è (vuota senza formazione)", () => {
    expect(page).not.toMatch(/benchIds: savedState\.benchIds,\n\s*\}\);\n\n\s*const load/);
  });
});
