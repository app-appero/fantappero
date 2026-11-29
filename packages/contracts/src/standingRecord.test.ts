import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  STANDING_RECORD_LABEL,
  standingRecordA11yLabel,
  standingRecordShort,
  standingRecordValue,
} from "./standingRecord.ts";

describe("classifica: vinte, pareggiate e perse (29/11)", () => {
  it("il titolo della casella è «V · N · P»", () => {
    assert.equal(STANDING_RECORD_LABEL, "V · N · P");
  });

  it("valori normali: «7 · 3 · 1» e, nel podio, «7V 3N 1P»", () => {
    const record = { won: 7, drawn: 3, lost: 1 };
    assert.equal(standingRecordValue(record), "7 · 3 · 1");
    assert.equal(standingRecordShort(record), "7V 3N 1P");
  });

  it("gli zeri restano zeri (squadra a zero vittorie, non «—»)", () => {
    const record = { won: 0, drawn: 0, lost: 0 };
    assert.equal(standingRecordValue(record), "0 · 0 · 0");
    assert.equal(standingRecordShort(record), "0V 0N 0P");
    assert.equal(standingRecordA11yLabel(record), "0 vinte, 0 pareggiate, 0 perse");
  });

  it("un dato mancante (null o assente) diventa «—», non «0»", () => {
    assert.equal(standingRecordValue({}), "— · — · —");
    assert.equal(standingRecordValue({ won: 2, drawn: null, lost: 1 }), "2 · — · 1");
    assert.equal(standingRecordValue({ won: Number.NaN, drawn: 1, lost: 0 }), "— · 1 · 0");
    assert.equal(standingRecordShort({ won: 2, drawn: undefined, lost: 1 }), "2V —N 1P");
  });

  it("etichetta per lo screen reader: parole intere e singolare con 1", () => {
    assert.equal(standingRecordA11yLabel({ won: 7, drawn: 3, lost: 1 }), "7 vinte, 3 pareggiate, 1 persa");
    assert.equal(standingRecordA11yLabel({ won: 1, drawn: 1, lost: 2 }), "1 vinta, 1 pareggiata, 2 perse");
  });

  it("l'etichetta dice a parole il dato che manca, senza leggere un trattino", () => {
    assert.equal(
      standingRecordA11yLabel({ won: 7, drawn: 3 }),
      "7 vinte, 3 pareggiate, perse non disponibili",
    );
    assert.equal(
      standingRecordA11yLabel({ won: null, drawn: null, lost: null }),
      "vinte non disponibili, pareggiate non disponibili, perse non disponibili",
    );
  });
});
