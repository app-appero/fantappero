import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  h2hLeagueRoundNumber,
  h2hMatchupRoundName,
  h2hRoundName,
  h2hRoundNameParts,
  h2hRoundOptions,
  h2hVisibleRounds,
  isStaleH2HRound,
  resolveDefaultH2HRound,
} from "./h2hRounds.ts";

const NOW = new Date("2026-12-05T10:00:00Z");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRound = any;

function round(roundNumber: number, extra: Record<string, unknown> = {}): AnyRound {
  return {
    roundNumber,
    fantasyRoundId: `r${roundNumber}`,
    homologationStatus: "provisional",
    europeanTurnStatus: "locked",
    beforeLeagueCreation: false,
    europeanTurnNumber: roundNumber,
    windowEndAt: "2026-12-06T00:00:00Z",
    matchups: [{ isBye: false, result: null }],
    ...extra,
  };
}

function cal(rounds: AnyRound[]): AnyRound {
  return { rounds };
}

describe("h2hRounds", () => {
  const calendar = cal([
    round(1, { beforeLeagueCreation: true, matchups: [] }),
    round(2, { beforeLeagueCreation: true, matchups: [] }),
    round(12),
    round(13),
    round(14),
  ]);

  it("nasconde le giornate prima della lega", () => {
    assert.deepEqual(
      h2hVisibleRounds(calendar).map((r: AnyRound) => r.roundNumber),
      [12, 13, 14],
    );
  });

  it("numera da 1 la prima giornata disputata", () => {
    assert.equal(h2hLeagueRoundNumber(calendar, { roundNumber: 12 }), 1);
    assert.equal(h2hLeagueRoundNumber(calendar, { roundNumber: 13 }), 2);
  });

  it("scrive «Giornata 2 · Turno europeo 13»", () => {
    assert.equal(h2hRoundName(calendar, calendar.rounds[3]), "Giornata 2 · Turno europeo 13");
    assert.deepEqual(h2hRoundNameParts(calendar, { roundNumber: 13 }), {
      primary: "Giornata 2",
      secondary: "Turno europeo 13",
    });
  });

  it("nomina la giornata nel dettaglio scontro, con ripiego per il backend vecchio", () => {
    assert.equal(
      h2hMatchupRoundName({ roundNumber: 13, leagueRoundNumber: 2, europeanTurnNumber: 13 }),
      "Giornata 2 · Turno europeo 13",
    );
    assert.equal(h2hMatchupRoundName({ roundNumber: 13 }), "Giornata 13");
  });

  it("le voci del menù non hanno giornate prima della lega e separano la parte piccola", () => {
    const c = cal([
      round(5, { beforeLeagueCreation: true, matchups: [] }),
      round(12, { homologationStatus: "homologated" }),
      round(13, { matchups: [{ isBye: false, result: { resultFinal: true } }, { isBye: false, result: null }] }),
      round(14),
    ]);
    const options = h2hRoundOptions(c);
    assert.deepEqual(
      options.map((option) => option.text),
      [
        "Giornata 1 · Turno europeo 12 · storico",
        "Giornata 2 · Turno europeo 13 · 1/2 finali",
        "Giornata 3 · Turno europeo 14",
      ],
    );
    assert.equal(options[1]?.label, "Giornata 2");
    assert.equal(options[1]?.secondary, "Turno europeo 13 · 1/2 finali");
    assert.equal(options[1]?.value, "13");
  });

  it("riconosce il turno vecchio non omologato", () => {
    const old = { homologationStatus: "provisional" as const, windowEndAt: "2026-12-01T00:00:00Z" };
    assert.equal(isStaleH2HRound(old, NOW), true);
    assert.equal(isStaleH2HRound({ ...old, homologationStatus: "homologated" }, NOW), false);
    assert.equal(isStaleH2HRound({ ...old, windowEndAt: "2026-12-04T00:00:00Z" }, NOW), false);
    assert.equal(isStaleH2HRound({ ...old, windowEndAt: null }, NOW), false);
  });

  it("preseleziona il turno attuale, non quelli prima della lega né quelli vecchi", () => {
    const c = cal([
      round(1, { beforeLeagueCreation: true, matchups: [] }),
      round(6, { windowEndAt: "2026-10-20T00:00:00Z" }),
      round(7, { homologationStatus: "homologated" }),
      round(8, { europeanTurnStatus: "skipped" }),
      round(9),
    ]);
    assert.equal(resolveDefaultH2HRound(c, NOW), 9);
  });

  it("se tutte concluse sceglie l'ultima giornata disputata", () => {
    const c = cal([
      round(1, { beforeLeagueCreation: true, matchups: [] }),
      round(6, { homologationStatus: "homologated" }),
      round(7, { homologationStatus: "homologated" }),
    ]);
    assert.equal(resolveDefaultH2HRound(c, NOW), 7);
  });

  it("una giornata con tutti i risultati finali non è la corrente", () => {
    const c = cal([
      round(6, { matchups: [{ isBye: false, result: { resultFinal: true } }] }),
      round(7),
    ]);
    assert.equal(resolveDefaultH2HRound(c, NOW), 7);
  });
});
