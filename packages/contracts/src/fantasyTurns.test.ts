import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  aggregateTurnStatus,
  applyCutoffRecalculation,
  computeCutoff,
  deriveEffectiveStatus,
  exclusionProgressMessage,
  exclusionResultTone,
  isModificationAllowed,
  TURN_DISPLAY_LABEL,
  turnHasStarted,
  isUnplayedFixtureStatus,
  kickoffCountsForCutoff,
  labelFantasyTurnStatus,
  mapFixtureMatchStatus,
  reconcileFixtureKickoffLock,
  resolveDefaultEuropeanTurn,
  leagueTurnName,
  leagueVisibleTurns,
  resolveTurnDisplayStates,
} from "./fantasyTurns.ts";

describe("fantasyTurns rules", () => {
  it("computeCutoff uses the earliest kickoff including simultaneous ones", () => {
    const a = "2026-08-15T14:00:00.000Z";
    const b = "2026-08-15T14:00:00.000Z";
    const c = "2026-08-15T18:30:00.000Z";
    assert.equal(computeCutoff([c, a, b]), a);
    assert.equal(computeCutoff([]), null);
  });

  it("deriveEffectiveStatus locks open turns past cutoff across timezones", () => {
    const cutoff = "2026-08-15T16:00:00.000Z"; // 18:00 Europe/Rome (CEST)
    assert.equal(
      deriveEffectiveStatus("open", "2026-08-15T15:59:59.000Z", cutoff),
      "open",
    );
    assert.equal(
      deriveEffectiveStatus("open", "2026-08-15T16:00:00.000Z", cutoff),
      "locked",
    );
    assert.equal(deriveEffectiveStatus("scheduled", "2026-08-15T20:00:00.000Z", cutoff), "scheduled");
  });

  it("labelFantasyTurnStatus traduce il ciclo di vita in italiano", () => {
    assert.equal(labelFantasyTurnStatus("scheduled"), "Programmato");
    assert.equal(labelFantasyTurnStatus("open"), "Aperto");
    assert.equal(labelFantasyTurnStatus("locked"), "Chiuso");
    // Decisione di Rosario del 21/11.
    assert.equal(labelFantasyTurnStatus("skipped"), "Turno saltato");
    assert.equal(labelFantasyTurnStatus(null), "");
    assert.equal(labelFantasyTurnStatus("other"), "other");
  });

  it("isModificationAllowed only while scheduled", () => {
    const cutoff = "2026-08-15T16:00:00.000Z";
    assert.equal(isModificationAllowed("scheduled", "2026-08-15T20:00:00.000Z", cutoff), true);
    assert.equal(isModificationAllowed("open", "2026-08-15T15:00:00.000Z", cutoff), false);
    assert.equal(isModificationAllowed("open", "2026-08-15T17:00:00.000Z", cutoff), false);
  });

  it("does not move cutoff later after it elapsed, including simultaneous kickoffs and timezones", () => {
    const romeKickoff = "2026-08-15T18:00:00+02:00";
    const utcKickoff = "2026-08-15T16:00:00.000Z";
    const later = "2026-08-15T20:00:00.000Z";
    assert.equal(computeCutoff([later, romeKickoff, utcKickoff]), utcKickoff);

    assert.equal(
      applyCutoffRecalculation(romeKickoff, later, "2026-08-15T15:00:00.000Z"),
      later,
    );
    assert.equal(
      applyCutoffRecalculation(romeKickoff, later, "2026-08-15T16:05:00.000Z"),
      utcKickoff,
    );
    assert.equal(
      kickoffCountsForCutoff("2026-08-15T12:00:00.000Z", "PST", "2026-08-15T16:00:00.000Z"),
      false,
    );
    assert.equal(
      kickoffCountsForCutoff("2026-08-16T16:00:00.000Z", "PST", "2026-08-15T16:00:00.000Z"),
      true,
    );
    assert.equal(mapFixtureMatchStatus("PST"), "postponed");
    assert.equal(isUnplayedFixtureStatus("PST"), true);
    assert.equal(isUnplayedFixtureStatus("canc"), true);
    assert.equal(isUnplayedFixtureStatus("ABD"), true);
    assert.equal(isUnplayedFixtureStatus("AWD"), true);
    assert.equal(isUnplayedFixtureStatus("WO"), true);
    assert.equal(isUnplayedFixtureStatus("NS"), false);
    assert.equal(isUnplayedFixtureStatus("FT"), false);
    assert.equal(isUnplayedFixtureStatus(null), false);
  });

  it("mapFixtureMatchStatus flags fixtures without a confirmed kickoff as needs_update", () => {
    assert.equal(mapFixtureMatchStatus("TBD", null), "needs_update");
    assert.equal(mapFixtureMatchStatus("NS", "2026-08-15T14:00:00.000Z"), "scheduled");
  });

  it("aggregateTurnStatus: any live fixture wins over everything else", () => {
    assert.equal(
      aggregateTurnStatus([
        { statusShort: "FT", kickoffAt: "2026-08-15T14:00:00.000Z" },
        { statusShort: "1H", kickoffAt: "2026-08-15T14:00:00.000Z" },
      ]),
      "live",
    );
  });

  it("aggregateTurnStatus: needs_update when a fixture has no confirmed date", () => {
    assert.equal(
      aggregateTurnStatus([
        { statusShort: "NS", kickoffAt: "2026-08-15T14:00:00.000Z" },
        { statusShort: "TBD", kickoffAt: null },
      ]),
      "needs_update",
    );
  });

  it("aggregateTurnStatus: completed only when every fixture is finished/postponed", () => {
    assert.equal(
      aggregateTurnStatus([
        { statusShort: "FT", kickoffAt: "2026-08-15T14:00:00.000Z" },
        { statusShort: "AET", kickoffAt: "2026-08-15T16:00:00.000Z" },
      ]),
      "completed",
    );
    assert.equal(
      aggregateTurnStatus([
        { statusShort: "FT", kickoffAt: "2026-08-15T14:00:00.000Z" },
        { statusShort: "NS", kickoffAt: "2026-08-16T14:00:00.000Z" },
      ]),
      "scheduled",
    );
  });

  it("aggregateTurnStatus: an empty turn is treated as needs_update", () => {
    assert.equal(aggregateTurnStatus([]), "needs_update");
  });

  it("resolveDefaultEuropeanTurn: skips completed turns from the start of the season", () => {
    const turns = [
      { id: "1", matchStatus: "completed" as const },
      { id: "2", matchStatus: "completed" as const },
      { id: "3", matchStatus: "scheduled" as const },
      { id: "4", matchStatus: "needs_update" as const },
    ];
    assert.equal(resolveDefaultEuropeanTurn(turns)?.id, "3");
  });

  it("resolveDefaultEuropeanTurn: ignora un turno vecchio rimasto non concluso (bug pilota 4/12)", () => {
    const now = new Date("2026-12-04T20:00:00Z");
    const turns = [
      { id: "6", matchStatus: "live" as const, windowEndAt: "2026-10-12T00:00:00Z" },
      { id: "12", matchStatus: "completed" as const, windowEndAt: "2026-11-30T00:00:00Z" },
      { id: "13", matchStatus: "live" as const, windowEndAt: "2026-12-08T00:00:00Z" },
      { id: "14", matchStatus: "scheduled" as const, windowEndAt: "2026-12-15T00:00:00Z" },
    ];
    assert.equal(resolveDefaultEuropeanTurn(turns, now)?.id, "13");
    // Senza date (backend vecchio) vale la regola di prima.
    assert.equal(resolveDefaultEuropeanTurn(turns.map(({ id, matchStatus }) => ({ id, matchStatus })), now)?.id, "6");
  });

  it("resolveDefaultEuropeanTurn: falls back to the last turn when all are completed", () => {
    const turns = [
      { id: "1", matchStatus: "completed" as const },
      { id: "2", matchStatus: "completed" as const },
    ];
    assert.equal(resolveDefaultEuropeanTurn(turns)?.id, "2");
  });

  it("resolveDefaultEuropeanTurn: null for an empty list", () => {
    assert.equal(resolveDefaultEuropeanTurn([]), null);
  });

  it("resolveDefaultEuropeanTurn: a skipped turn does not take the place of the next playable one", () => {
    // Caso QA-PREP-DISPARI: il turno 13 è saltato, il 14 è il prossimo da giocare.
    const turns = [
      { id: "12", matchStatus: "completed" as const, status: "locked" as const },
      { id: "13", matchStatus: "scheduled" as const, status: "skipped" as const },
      { id: "14", matchStatus: "scheduled" as const, status: "open" as const },
      { id: "15", matchStatus: "scheduled" as const, status: "scheduled" as const },
    ];
    assert.equal(resolveDefaultEuropeanTurn(turns)?.id, "14");
    // Vale anche con lo stato effettivo, e con più turni saltati di fila.
    const effective = [
      { id: "13", matchStatus: "needs_update" as const, effectiveStatus: "skipped" as const },
      { id: "14", matchStatus: "needs_update" as const, effectiveStatus: "skipped" as const },
      { id: "15", matchStatus: "scheduled" as const, effectiveStatus: "scheduled" as const },
    ];
    assert.equal(resolveDefaultEuropeanTurn(effective)?.id, "15");
  });

  it("resolveDefaultEuropeanTurn: keeps the old choice when no playable turn is left", () => {
    // Dopo il turno saltato sono tutti conclusi: resta il primo non concluso, come prima.
    const afterAllDone = [
      { id: "12", matchStatus: "completed" as const, status: "locked" as const },
      { id: "13", matchStatus: "scheduled" as const, status: "skipped" as const },
      { id: "14", matchStatus: "completed" as const, status: "locked" as const },
    ];
    assert.equal(resolveDefaultEuropeanTurn(afterAllDone)?.id, "13");
    // Solo turni saltati non conclusi: il primo.
    const onlySkipped = [
      { id: "12", matchStatus: "completed" as const, status: "locked" as const },
      { id: "13", matchStatus: "needs_update" as const, status: "skipped" as const },
      { id: "14", matchStatus: "needs_update" as const, status: "skipped" as const },
    ];
    assert.equal(resolveDefaultEuropeanTurn(onlySkipped)?.id, "13");
  });

  it("latches fixture lock after the published kickoff, not before a postponement", () => {
    const original = "2026-08-15T18:00:00+02:00";
    const postponed = "2026-08-16T18:00:00+02:00";
    const before = reconcileFixtureKickoffLock({
      now: "2026-08-15T15:00:00.000Z",
      currentKickoffAt: postponed,
      statusShort: "PST",
      observedKickoffAt: original,
      lockLatchedAt: null,
    });
    assert.equal(before.lockLatchedAt, null);
    assert.equal(before.observedKickoffAt, "2026-08-16T16:00:00.000Z");

    const after = reconcileFixtureKickoffLock({
      now: "2026-08-15T16:05:00.000Z",
      currentKickoffAt: postponed,
      statusShort: "PST",
      observedKickoffAt: original,
      lockLatchedAt: null,
    });
    assert.equal(after.lockLatchedAt, "2026-08-15T16:00:00.000Z");
    assert.equal(after.justLatched, true);
  });

  it("latches a later kickoff shift after the original instant, even without PST", () => {
    const original = "2026-08-15T18:00:00+02:00";
    const shifted = "2026-08-15T20:30:00+02:00";
    const after = reconcileFixtureKickoffLock({
      now: "2026-08-15T16:05:00.000Z",
      currentKickoffAt: shifted,
      statusShort: "NS",
      observedKickoffAt: original,
      lockLatchedAt: null,
    });
    assert.equal(after.lockLatchedAt, "2026-08-15T16:00:00.000Z");
    assert.equal(
      applyCutoffRecalculation(original, shifted, "2026-08-15T16:05:00.000Z"),
      "2026-08-15T16:00:00.000Z",
    );
  });

  it("resolveTurnDisplayStates: concluso / prossimo / da disputare", () => {
    const turns = [
      { matchStatus: "completed" as const },
      { matchStatus: "scheduled" as const },
      { matchStatus: "scheduled" as const },
      { matchStatus: "needs_update" as const },
    ];
    assert.deepEqual(resolveTurnDisplayStates(turns), [
      "completed",
      "next",
      "upcoming",
      "upcoming",
    ]);
  });

  it("resolveTurnDisplayStates: un turno in corso occupa il posto del prossimo", () => {
    const turns = [
      { matchStatus: "completed" as const },
      { matchStatus: "live" as const },
      { matchStatus: "scheduled" as const },
    ];
    assert.deepEqual(resolveTurnDisplayStates(turns), ["completed", "live", "upcoming"]);
  });

  it("resolveTurnDisplayStates: stagione finita, nessun prossimo", () => {
    const turns = [{ matchStatus: "completed" as const }, { matchStatus: "completed" as const }];
    assert.deepEqual(resolveTurnDisplayStates(turns), ["completed", "completed"]);
  });

  // QA 20-21/11 (7.6): turno 11 aperto, primo calcio d'inizio 21:00, margine 15 minuti.
  const kickoff = "2026-11-20T20:00:00.000Z"; // 21:00 a Roma
  const firstLock = "2026-11-20T19:45:00.000Z"; // 20:45 a Roma

  it("resolveTurnDisplayStates: turno aperto col primo blocco passato è «In corso», non «Prossimo»", () => {
    const turns = [
      { matchStatus: "completed" as const, effectiveStatus: "locked" as const },
      {
        matchStatus: "scheduled" as const,
        effectiveStatus: "open" as const,
        cutoffAt: kickoff,
        firstLockAt: firstLock,
      },
      { matchStatus: "scheduled" as const, effectiveStatus: "scheduled" as const },
    ];
    const beforeLock = new Date("2026-11-20T19:44:00.000Z");
    const afterLock = new Date("2026-11-20T19:50:00.000Z");
    assert.deepEqual(resolveTurnDisplayStates(turns, beforeLock), [
      "completed",
      "next",
      "upcoming",
    ]);
    assert.deepEqual(resolveTurnDisplayStates(turns, afterLock), [
      "completed",
      "live",
      "upcoming",
    ]);
    assert.equal(TURN_DISPLAY_LABEL.live, "In corso");
  });

  it("resolveTurnDisplayStates: turno chiuso con partite ancora da giocare resta «In corso»", () => {
    // Martedì finite, mercoledì ancora da giocare: l'aggregato è «scheduled» ma il turno è iniziato.
    const turns = [
      { matchStatus: "scheduled" as const, effectiveStatus: "locked" as const },
      { matchStatus: "scheduled" as const, effectiveStatus: "scheduled" as const },
    ];
    assert.deepEqual(resolveTurnDisplayStates(turns), ["live", "upcoming"]);
  });

  it("turnHasStarted: senza firstLockAt (backend più vecchio) vale il calcio d'inizio", () => {
    const turn = { matchStatus: "scheduled" as const, effectiveStatus: "open" as const, cutoffAt: kickoff };
    assert.equal(turnHasStarted(turn, new Date("2026-11-20T19:50:00.000Z")), false);
    assert.equal(turnHasStarted(turn, new Date("2026-11-20T20:00:00.000Z")), true);
    assert.equal(
      turnHasStarted({ matchStatus: "scheduled", effectiveStatus: "scheduled", cutoffAt: kickoff }),
      false,
    );
  });

  it("resolveTurnDisplayStates: un turno saltato è «Turno saltato» e non prende il posto del prossimo", () => {
    const turns = [
      { matchStatus: "completed" as const, effectiveStatus: "locked" as const },
      { matchStatus: "scheduled" as const, status: "skipped" as const, effectiveStatus: "skipped" as const },
      { matchStatus: "scheduled" as const, effectiveStatus: "scheduled" as const },
      { matchStatus: "completed" as const, effectiveStatus: "skipped" as const },
    ];
    assert.deepEqual(resolveTurnDisplayStates(turns), ["completed", "skipped", "next", "skipped"]);
    assert.equal(TURN_DISPLAY_LABEL.skipped, "Turno saltato");
  });

  it("esclusione: il ricalcolo si annuncia solo con un calendario", () => {
    assert.equal(
      exclusionProgressMessage("exclude", true),
      "Esclusione in corso. Poi ricalcolo la giornata.",
    );
    assert.equal(exclusionProgressMessage("exclude", false), "Esclusione in corso.");
    assert.equal(exclusionProgressMessage("exclude_unplayed", false), "Esclusione in corso.");
    assert.equal(
      exclusionProgressMessage("reinclude", true),
      "Reinclusione in corso. Poi ricalcolo la giornata.",
    );
    assert.equal(exclusionProgressMessage("reinclude", false), "Reinclusione in corso.");
  });

  it("esclusione: senza calendario l'esito non è un avviso di errore", () => {
    const base = { recalculated: false, resultFinal: false, homologated: false };
    assert.equal(exclusionResultTone({ ...base, recalculationSkipped: true }), "success");
    assert.equal(exclusionResultTone(base), "warning");
    assert.equal(exclusionResultTone({ ...base, recalculated: true }), "info");
    assert.equal(exclusionResultTone({ ...base, recalculated: true, homologated: true }), "success");
  });
});

describe("etichette delle giornate della lega (Rosario, 5/12)", () => {
  it("leagueTurnName: «Giornata 2 · Turno europeo 13», o «Turno 13» senza numero di giornata", () => {
    assert.equal(leagueTurnName({ number: 13, leagueRoundNumber: 2 }), "Giornata 2 · Turno europeo 13");
    assert.equal(leagueTurnName({ number: 13 }), "Turno 13");
    assert.equal(leagueTurnName({ number: 13, leagueRoundNumber: null }), "Turno 13");
  });

  it("leagueVisibleTurns nasconde i turni finiti prima della creazione della lega", () => {
    const turns = [
      { id: "6", beforeLeagueCreation: true },
      { id: "12", beforeLeagueCreation: false },
      { id: "13" },
    ];
    assert.deepEqual(leagueVisibleTurns(turns).map((turn) => turn.id), ["12", "13"]);
  });

  it("il turno predefinito non è mai un turno prima della lega", () => {
    const turns = [
      { id: "6", matchStatus: "live" as const, beforeLeagueCreation: true },
      { id: "13", matchStatus: "live" as const },
    ];
    assert.equal(resolveDefaultEuropeanTurn(turns)?.id, "13");
  });
});
