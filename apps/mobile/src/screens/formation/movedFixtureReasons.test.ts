import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MOVED_FIXTURE_UNAVAILABLE_CODE,
  MOVED_FIXTURES_TEXTS,
} from "../../../../../packages/contracts/src/movedFixtures.ts";
import {
  movedFixtureAthleteIds,
  movedFixtureInfoLabel,
  unavailableReasonsOf,
} from "./movedFixtureReasons.ts";

describe("giocatori non inseribili per la partita spostata (la «i» in Formazione)", () => {
  it("il codice del patto è «fixture_moved»", () => {
    assert.equal(MOVED_FIXTURE_UNAVAILABLE_CODE, "fixture_moved");
  });

  it("legge unavailableReasons dalla risposta di Formazione", () => {
    const context = { roundId: "r1", unavailableReasons: { a1: "fixture_moved", a2: "fixture_moved" } };
    assert.deepEqual(unavailableReasonsOf(context), { a1: "fixture_moved", a2: "fixture_moved" });
    assert.deepEqual([...movedFixtureAthleteIds(context, MOVED_FIXTURE_UNAVAILABLE_CODE)].sort(), ["a1", "a2"]);
  });

  it("senza il campo (server più vecchio) o con un valore strano non c'è nessuna «i»", () => {
    for (const context of [{}, { unavailableReasons: null }, { unavailableReasons: [] }, { unavailableReasons: "x" }, null, undefined, 5]) {
      assert.deepEqual(unavailableReasonsOf(context), {}, String(JSON.stringify(context)));
      assert.equal(movedFixtureAthleteIds(context, MOVED_FIXTURE_UNAVAILABLE_CODE).size, 0);
    }
  });

  it("conta solo il motivo «partita spostata»: gli altri motivi non hanno la «i»", () => {
    const context = { unavailableReasons: { a1: "fixture_moved", a2: "injured", a3: "" } };
    assert.deepEqual([...movedFixtureAthleteIds(context, MOVED_FIXTURE_UNAVAILABLE_CODE)], ["a1"]);
  });

  it("il testo che si apre è quello del patto dei dati", () => {
    assert.equal(
      MOVED_FIXTURES_TEXTS.unavailableInfo,
      "La partita del suo club è stata spostata fuori da questo turno: non conta qui e non si può schierare.",
    );
  });

  it("il nome accessibile della «i» dice di chi parla", () => {
    assert.equal(movedFixtureInfoLabel("Mario Rossi"), "Perché Mario Rossi non si può schierare");
    assert.equal(movedFixtureInfoLabel("  "), "Perché non si può schierare");
  });
});
