import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { HEADER_STACK_LEAGUE_BELOW_DP, shouldStackLeagueSelector } from "./headerLayout.ts";

describe("selettore della lega nell'intestazione sui telefoni stretti (1/12)", () => {
  it("sotto 380 dp (360, 375) va su una seconda riga; da 380 dp (390, 393, 411) resta accanto alle icone", () => {
    assert.equal(HEADER_STACK_LEAGUE_BELOW_DP, 380);
    for (const width of [320, 360, 375, 379]) {
      assert.equal(shouldStackLeagueSelector(width), true, `${width} dp`);
    }
    for (const width of [380, 390, 393, 411, 412, 430, 600, 1024]) {
      assert.equal(shouldStackLeagueSelector(width), false, `${width} dp`);
    }
  });

  it("una larghezza non ancora nota non cambia la disposizione", () => {
    assert.equal(shouldStackLeagueSelector(0), false);
  });

  it("l'intestazione usa la regola e mette il selettore in una riga a parte", () => {
    const source = readFileSync(fileURLToPath(new URL("./AppHeader.tsx", import.meta.url)), "utf8");
    assert.match(source, /shouldStackLeagueSelector\(width\)/);
    assert.match(source, /"header-league-row"/);
  });
});
