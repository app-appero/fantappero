import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { RATING_VARIANT_PATHS, leagueRatingVariantPath, leagueRatingVariantRecalcPath } from "../../../../packages/contracts/src/ratingVariants.ts";

/**
 * Client delle varianti del calcolo voti (1.6): `apiRequest` carica `expo-file-system`, che non
 * gira in `node:test`; come per `movedFixtures.test.ts` si legge il sorgente e si controllano i
 * percorsi del patto (`packages/contracts/src/ratingVariants.ts`), il metodo e il corpo.
 */
const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "ratingVariants.ts"),
  "utf8",
);

describe("api delle varianti del calcolo voti", () => {
  it("espone le due funzioni con la firma del patto", () => {
    assert.match(source, /export function fetchRatingVariants\(accessToken: string\)/);
    assert.match(
      source,
      /export function changeLeagueRatingVariant\(\s*accessToken: string,\s*leagueId: string,\s*body: UpdateRatingVariantRequest,\s*\)/,
    );
  });

  it("usa gli stessi percorsi del patto", () => {
    assert.equal(RATING_VARIANT_PATHS.list, "/leagues/rating-variants");
    assert.ok(source.includes(`"${RATING_VARIANT_PATHS.list}"`));
    const probe = "LEGA";
    assert.equal(
      leagueRatingVariantPath(probe),
      "/leagues/LEGA/amministrazione/variante-voti",
    );
    assert.ok(source.includes("`/leagues/${leagueId}/amministrazione/variante-voti`"));
  });

  it("il cambio parte con PUT e corpo; l'elenco è una lettura (nessun metodo)", () => {
    assert.match(source, /method: "PUT",\s*accessToken,\s*body,/);
    assert.equal((source.match(/method: "/g) ?? []).length, 1, "solo il cambio scrive");
  });

  it("legge l'avanzamento del ricalcolo dal percorso dell'admin di lega (solo lettura)", () => {
    assert.match(
      source,
      /export function fetchRatingVariantRecalcProgress\(\s*accessToken: string,\s*leagueId: string,\s*jobId: string,\s*\)/,
    );
    assert.equal(
      leagueRatingVariantRecalcPath("LEGA", "JOB"),
      "/leagues/LEGA/amministrazione/variante-voti/ricalcolo/JOB",
    );
    assert.ok(source.includes("`/leagues/${leagueId}/amministrazione/variante-voti/ricalcolo/${jobId}`"));
    assert.equal((source.match(/method: "/g) ?? []).length, 1, "solo il cambio scrive");
  });
});
