import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { monthWeeks } from "./calendarWeeks.ts";

describe("calendario «Data e ora»: righe da 7 giorni", () => {
  it("dicembre 2026 (inizia di martedì): 1 cella vuota, poi 31 giorni, ultima riga completata", () => {
    const days = [0, ...Array.from({ length: 31 }, (_, i) => i + 1)];
    const weeks = monthWeeks(days);
    assert.equal(weeks.length, 5);
    assert.ok(weeks.every((week) => week.length === 7));
    assert.deepEqual(weeks[0], [0, 1, 2, 3, 4, 5, 6]);
    assert.deepEqual(weeks[4], [28, 29, 30, 31, 0, 0, 0]);
  });

  it("un mese di 28 giorni che inizia di lunedì sono 4 righe esatte", () => {
    const weeks = monthWeeks(Array.from({ length: 28 }, (_, i) => i + 1));
    assert.equal(weeks.length, 4);
    assert.deepEqual(weeks[3], [22, 23, 24, 25, 26, 27, 28]);
  });

  it("nessun giorno: nessuna riga", () => {
    assert.deepEqual(monthWeeks([]), []);
  });
});
