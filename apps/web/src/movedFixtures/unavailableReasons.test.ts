import { describe, expect, it } from "vitest";
import {
  movedFixtureAthleteIds,
  readUnavailableReasons,
  withMovedFixtureBlocked,
} from "./unavailableReasons";

describe("unavailableReasons: chi non è inseribile per partita spostata", () => {
  it("legge i motivi dalla risposta di Formazione, anche se assenti", () => {
    expect(readUnavailableReasons({ unavailableReasons: { "ath-1": "fixture_moved" } })).toEqual({
      "ath-1": "fixture_moved",
    });
    expect(readUnavailableReasons({})).toEqual({});
    expect(readUnavailableReasons(null)).toEqual({});
    expect(readUnavailableReasons(undefined)).toEqual({});
    expect(readUnavailableReasons({ unavailableReasons: "no" })).toEqual({});
  });

  it("tiene solo i giocatori col motivo «fixture_moved»", () => {
    const ids = movedFixtureAthleteIds({
      unavailableReasons: { "ath-1": "fixture_moved", "ath-2": "altro_motivo" },
    });
    expect([...ids]).toEqual(["ath-1"]);
    expect(movedFixtureAthleteIds({}).size).toBe(0);
  });

  it("li segna come non inseribili (giocatore spento) senza toccare gli altri", () => {
    const roster = [
      { athleteId: "ath-1", name: "Uno" },
      { athleteId: "ath-2", name: "Due", selectionBlocked: true },
      { athleteId: "ath-3", name: "Tre" },
    ];
    const result = withMovedFixtureBlocked(roster, new Set(["ath-1", "ath-2"]));

    expect(result[0]).toEqual({ athleteId: "ath-1", name: "Uno", selectionBlocked: true });
    expect(result[1]).toBe(roster[1]);
    expect(result[2]).toBe(roster[2]);
    // L'elenco di partenza non cambia.
    expect(roster[0]).toEqual({ athleteId: "ath-1", name: "Uno" });
  });

  it("senza partite spostate restituisce la stessa lista", () => {
    const roster = [{ athleteId: "ath-1" }];
    expect(withMovedFixtureBlocked(roster, new Set())).toBe(roster);
  });
});
