import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  H2H_VALUE_UNAVAILABLE,
  autoSubstitutionNote,
  describeH2HResult,
  emptyLineupMessage,
  enteredFromBench,
  isMatchupRoundConcluded,
  sideModuleLabel,
  formatFantasyGoals,
  formatFantasyPoints,
  playerVoteState,
  showsProbableHalo,
  h2hResultAriaLabel,
} from "./h2hScore.ts";
import type { H2HMatchupScore } from "./leagues.ts";
import { substitutionBadges } from "./pitch.ts";

function score(overrides: Partial<H2HMatchupScore> = {}): H2HMatchupScore {
  return {
    homeScore: 72.5,
    awayScore: 68,
    homeFantasyGoals: 2,
    awayFantasyGoals: 1,
    outcome: "home",
    resultFinal: true,
    computedAt: "2026-08-20T18:30:00.000Z",
    ...overrides,
  };
}

describe("formattazione punti e gol fantasy (EP13-P02)", () => {
  it("usa la virgola decimale italiana e una cifra fissa", () => {
    assert.equal(formatFantasyPoints(72.5), "72,5");
    assert.equal(formatFantasyPoints(68), "68,0");
    assert.equal(formatFantasyPoints(0), "0,0");
  });

  it("arrotonda alla prima cifra decimale senza perdere precisione visibile", () => {
    assert.equal(formatFantasyPoints(65.5), "65,5");
    assert.equal(formatFantasyPoints(71.94), "71,9");
  });

  it("mostra i gol fantasy come interi", () => {
    assert.equal(formatFantasyGoals(0), "0");
    assert.equal(formatFantasyGoals(3), "3");
  });

  it("non trasforma null in zero", () => {
    assert.equal(formatFantasyPoints(null), H2H_VALUE_UNAVAILABLE);
    assert.equal(formatFantasyGoals(null), H2H_VALUE_UNAVAILABLE);
    assert.equal(formatFantasyPoints(undefined), H2H_VALUE_UNAVAILABLE);
    assert.equal(formatFantasyGoals(Number.NaN), H2H_VALUE_UNAVAILABLE);
  });
});

describe("describeH2HResult (EP13-P02)", () => {
  it("espone entrambe le grandezze su una partita finalizzata", () => {
    const display = describeH2HResult(score());
    assert.equal(display.status, "final");
    assert.equal(display.statusLabel, "Finale");
    assert.equal(display.pointsLine, "72,5 – 68,0");
    assert.equal(display.goalsLine, "2 – 1");
    assert.equal(display.pointsAvailable, true);
    assert.equal(display.goalsAvailable, true);
    assert.equal(display.unavailableHint, null);
  });

  it("distingue il provvisorio dal finale", () => {
    const display = describeH2HResult(score({ resultFinal: false }));
    assert.equal(display.status, "provisional");
    assert.equal(display.statusLabel, "Provvisorio");
    // I numeri restano visibili anche se il risultato non è definitivo.
    assert.equal(display.pointsLine, "72,5 – 68,0");
  });

  it("gestisce il pareggio senza alterare i valori", () => {
    const display = describeH2HResult(
      score({
        homeScore: 70,
        awayScore: 70,
        homeFantasyGoals: 1,
        awayFantasyGoals: 1,
        outcome: "draw",
      }),
    );
    assert.equal(display.pointsLine, "70,0 – 70,0");
    assert.equal(display.goalsLine, "1 – 1");
  });

  it("mostra il pareggio in gol anche con punti diversi nella stessa fascia", () => {
    // Soglia 66–71,5 ⇒ 1 gol: punti diversi, stesso gol fantasy (league_scoring.md).
    const display = describeH2HResult(
      score({
        homeScore: 71.5,
        awayScore: 66,
        homeFantasyGoals: 1,
        awayFantasyGoals: 1,
        outcome: "draw",
      }),
    );
    assert.equal(display.pointsLine, "71,5 – 66,0");
    assert.equal(display.goalsLine, "1 – 1");
  });

  it("rende il confine esatto di fascia senza reinterpretarlo", () => {
    // 65,5 ⇒ 0 gol, 72 ⇒ 2 gol: il client mostra ciò che il backend ha calcolato.
    const display = describeH2HResult(
      score({
        homeScore: 65.5,
        awayScore: 72,
        homeFantasyGoals: 0,
        awayFantasyGoals: 2,
        outcome: "away",
      }),
    );
    assert.equal(display.pointsLine, "65,5 – 72,0");
    assert.equal(display.goalsLine, "0 – 2");
  });

  it("segnala l'assenza di risultato senza inventare uno 0–0", () => {
    const display = describeH2HResult(null);
    assert.equal(display.status, "pending");
    assert.equal(display.statusLabel, "In attesa");
    assert.equal(display.pointsAvailable, false);
    assert.equal(display.goalsAvailable, false);
    assert.equal(display.pointsLine, "— – —");
    assert.equal(display.goalsLine, "— – —");
    assert.equal(display.unavailableHint, "Risultato non ancora calcolato.");
  });

  it("gestisce un risultato parziale con un solo lato calcolato", () => {
    const display = describeH2HResult(
      score({ awayScore: null, awayFantasyGoals: null, resultFinal: false }),
    );
    assert.equal(display.pointsAvailable, false);
    assert.equal(display.goalsAvailable, false);
    assert.equal(display.pointsLine, "72,5 – —");
    assert.equal(display.goalsLine, "2 – —");
    assert.equal(
      display.unavailableHint,
      "Alcuni valori non sono ancora disponibili per questo scontro.",
    );
  });

  it("distingue punti noti da gol non ancora convertiti", () => {
    const display = describeH2HResult(
      score({ homeFantasyGoals: null, awayFantasyGoals: null, resultFinal: false }),
    );
    assert.equal(display.pointsAvailable, true);
    assert.equal(display.goalsAvailable, false);
    assert.equal(display.pointsLine, "72,5 – 68,0");
    assert.equal(display.goalsLine, "— – —");
  });

  it("costruisce un'etichetta accessibile che nomina le due grandezze", () => {
    const label = h2hResultAriaLabel(describeH2HResult(score()), "Roma FC", "Milan FC");
    assert.equal(
      label,
      "Roma FC contro Milan FC. Gol fantasy 2 – 1. Punti 72,5 – 68,0. Finale",
    );
  });
});

describe("playerVoteState", () => {
  it("marks S.V., provisional 6 LIVE and live votes", () => {
    assert.deepEqual(playerVoteState({ fantasyScore: 7.5, fixtureStatusLabel: "Terminata" }), { kind: "voted", label: "7,5", live: false });
    assert.deepEqual(playerVoteState({ fantasyScore: 6.5, fixtureStatusLabel: "LIVE" }), { kind: "live", label: "6,5 LIVE", live: true });
    assert.deepEqual(playerVoteState({ fantasyScore: null, fixtureStatusLabel: "LIVE" }), { kind: "provisional", label: "6 LIVE", live: true });
    assert.deepEqual(playerVoteState({ fantasyScore: null, fixtureStatusLabel: "Terminata" }), { kind: "sv", label: "S.V.", live: false });
    assert.deepEqual(playerVoteState({ fantasyScore: null, fixtureStatusLabel: "Da giocare" }), { kind: "pending", label: null, live: false });
  });
});

describe("showsProbableHalo: l'alone delle formazioni probabili solo prima del voto (Rosario, 30/11)", () => {
  it("niente alone con il voto finale, il voto LIVE, il 6 provvisorio o S.V.", () => {
    assert.equal(showsProbableHalo({ fantasyScore: 7, fixtureStatusLabel: "Terminata" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: 9.5, scoreFinal: true }), false);
    assert.equal(showsProbableHalo({ fantasyScore: 0, fixtureStatusLabel: "Terminata" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: 6.5, fixtureStatusLabel: "LIVE" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: null, fixtureStatusLabel: "LIVE" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: null, fixtureStatusLabel: "Terminata" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: null, scoreFinal: true }), false);
  });

  it("alone come prima per chi non è ancora sceso in campo (conto alla rovescia o niente)", () => {
    assert.equal(showsProbableHalo({ fantasyScore: null, fixtureStatusLabel: "Da giocare" }), true);
    assert.equal(showsProbableHalo({ fantasyScore: null, fixtureStatusLabel: null }), true);
    assert.equal(showsProbableHalo({}), true);
  });
});

describe("sostituzioni automatiche nello scontro (QA 24-25/11)", () => {
  const out = { athleteId: "out", replacedByAthleteId: "in", replacedByName: "N&apos;Diaye" };
  const entered = { athleteId: "in", enteredForAthleteId: "out", enteredForName: "Bastoni" };
  const unused = { athleteId: "unused" };

  it("dice chi è entrato per chi", () => {
    assert.equal(autoSubstitutionNote(entered), "Entrato per Bastoni");
    assert.equal(autoSubstitutionNote(out), "Uscito (S.V.) · entra N'Diaye");
    assert.equal(autoSubstitutionNote(unused), null);
  });

  it("elenca solo i panchinari entrati, nell'ordine della panchina", () => {
    assert.deepEqual(enteredFromBench([unused, entered]), [entered]);
    assert.deepEqual(enteredFromBench([unused]), []);
  });

  it("aggiunge le frecce entrato/uscito anche alla sostituzione automatica", () => {
    assert.deepEqual(substitutionBadges(entered), [{ kind: "substitutionIn", count: 1 }]);
    assert.deepEqual(substitutionBadges(out), [{ kind: "substitutionOut", count: 1 }]);
    assert.deepEqual(substitutionBadges({ substitutedInMinute: 60, enteredForAthleteId: "x" }), [
      { kind: "substitutionIn", count: 1 },
    ]);
    assert.deepEqual(substitutionBadges(unused), []);
  });
});

describe("squadra senza formazione nello scontro (QA 24-25/11)", () => {
  it("mostra il modulo solo con dei titolari", () => {
    assert.equal(sideModuleLabel({ module: "4-3-3", starters: [] }), null);
    assert.equal(sideModuleLabel({ module: null, starters: [] }), null);
    assert.equal(sideModuleLabel({ module: "3-5-2", starters: [{} as never] }), "3-5-2");
  });

  it("a turno concluso dice 0 punti, prima che la formazione manca ancora", () => {
    assert.equal(emptyLineupMessage(true), "Nessuna formazione schierata: 0 punti.");
    assert.equal(emptyLineupMessage(false), "Questa squadra non ha ancora una formazione per il turno.");
  });

  it("il turno è concluso a partite finite o se omologato", () => {
    assert.equal(isMatchupRoundConcluded({ roundConcluded: true, homologationStatus: "provisional" }), true);
    assert.equal(isMatchupRoundConcluded({ homologationStatus: "homologated" }), true);
    assert.equal(isMatchupRoundConcluded({ roundConcluded: false, homologationStatus: "provisional" }), false);
    assert.equal(isMatchupRoundConcluded({ homologationStatus: null }), false);
  });
});
