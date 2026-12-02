import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Client delle «Partite spostate» (1.6): `apiRequest` carica `expo-file-system`, che non gira in
 * `node:test`; come per `fantasyTeams.test.ts` si legge il sorgente e si controllano i percorsi
 * del patto (`packages/contracts/src/movedFixtures.ts`), il metodo e il corpo.
 */
const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "movedFixtures.ts"), "utf8");

describe("api delle partite spostate", () => {
  it("espone le tre funzioni con la firma del patto", () => {
    assert.match(source, /export function fetchMovedFixtures\(\s*accessToken: string,\s*leagueId: string,\s*\)/);
    assert.match(
      source,
      /export function decideMovedFixtures\(\s*accessToken: string,\s*leagueId: string,\s*roundId: string,\s*policy: MovedFixturePolicy,\s*\)/,
    );
    assert.match(source, /export function fetchMovedFixturesStatus\(\s*accessToken: string,\s*leagueId: string,\s*\)/);
  });

  it("usa i percorsi del patto", () => {
    assert.ok(source.includes("`/leagues/${leagueId}/partite-spostate`"));
    assert.ok(source.includes("`/leagues/${leagueId}/partite-spostate/${roundId}/decisione`"));
    assert.ok(source.includes("`/leagues/${leagueId}/partite-spostate/stato`"));
  });

  it("la scelta parte con POST e corpo { policy }; le letture sono GET (nessun metodo)", () => {
    assert.match(source, /method: "POST", accessToken, body/);
    assert.match(source, /const body: MovedFixturesDecisionRequest = \{ policy \}/);
    assert.equal((source.match(/method: "POST"/g) ?? []).length, 1, "solo la scelta scrive");
  });
});
