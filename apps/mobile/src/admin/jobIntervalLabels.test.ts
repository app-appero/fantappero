import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
// Gli stessi testi che l'app prende da `@fantappero/contracts` (qui dal sorgente).
import { jobIntervalUnitLabel } from "../../../../packages/contracts/src/jobsSummary.ts";

// QA 30/11: sul sito la frequenza minima e massima dei job si leggeva «1 ore» e «1 giorni». Nell'app la
// schermata Job non scrive «Ammesso tra …», ma accanto al numero ci sono i tre pulsanti dell'unità
// («Ogni [1] [minuti] [ore] [giorni]»): con 1 devono dire «minuto», «ora», «giorno», come il modulo del sito.

describe("Job automatici (app): i pulsanti dell'unità seguono il numero scritto (QA 30/11)", () => {
  const screen = readFileSync(new URL("../screens/admin/AdminJobsScreen.tsx", import.meta.url), "utf8");

  const labels = (amount: string) =>
    (["minutes", "hours", "days"] as const).map((unit) => jobIntervalUnitLabel(unit, Number(amount)));

  it("con 1: minuto, ora, giorno; con altri numeri, o campo vuoto, il plurale", () => {
    assert.deepEqual(labels("1"), ["minuto", "ora", "giorno"]);
    assert.deepEqual(labels("2"), ["minuti", "ore", "giorni"]);
    assert.deepEqual(labels("12"), ["minuti", "ore", "giorni"]);
    assert.deepEqual(labels(""), ["minuti", "ore", "giorni"]);
    assert.deepEqual(labels("1.5"), ["minuti", "ore", "giorni"]);
  });

  it("la schermata scrive il nome dell'unità con il numero del campo, non da una tabella sempre al plurale", () => {
    assert.match(screen, /jobIntervalUnitLabel\(unit, Number\(draft\.amount\)\)/);
    assert.doesNotMatch(screen, /UNIT_LABEL/);
    assert.doesNotMatch(screen, /hours:\s*"ore"/);
  });
});
