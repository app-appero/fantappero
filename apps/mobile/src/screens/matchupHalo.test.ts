import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { showsProbableHalo } from "../../../../packages/contracts/src/h2hScore.ts";

// Scontro diretto, Rosario 30/11: «perché alcuni giocatori, nonostante abbiano il voto, hanno
// l'alone». L'alone delle formazioni probabili serve prima della partita; con voto, voto LIVE o
// S.V. non si mostra più. Stessa regola del sito (`MatchupDetailPage.tsx`).

const source = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

describe("Scontro diretto: alone delle formazioni probabili solo prima del voto", () => {
  it("niente alone con voto finale, voto live, 6 provvisorio o S.V.", () => {
    assert.equal(showsProbableHalo({ fantasyScore: 7, fixtureStatusLabel: "Terminata", scoreFinal: true }), false);
    assert.equal(showsProbableHalo({ fantasyScore: 9.5, fixtureStatusLabel: "Terminata" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: 6.5, fixtureStatusLabel: "LIVE" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: null, fixtureStatusLabel: "LIVE" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: null, fixtureStatusLabel: "Terminata" }), false);
    assert.equal(showsProbableHalo({ fantasyScore: null, scoreFinal: true }), false);
  });

  it("alone come prima per chi non è ancora sceso in campo, e per chi non ha dati", () => {
    assert.equal(showsProbableHalo({ fantasyScore: null, fixtureStatusLabel: "Da giocare" }), true);
    assert.equal(showsProbableHalo({ fantasyScore: null }), true);
  });

  it("il campo dello Scontro dà l'alone solo se la regola lo permette", () => {
    const screen = source("./MatchupDetailScreen.tsx");
    assert.match(screen, /probable: showsProbableHalo\(player\) \? probableTone\(player\) : null/);
    assert.doesNotMatch(screen, /probable: probableTone\(player\),/);
    assert.match(screen, /^\s+showsProbableHalo,$/m);
  });

  it("le liste dello Scontro avevano già la stessa regola (nessun colore accanto a un voto)", () => {
    const lists = source("../components/match/MatchupLists.tsx");
    const rule = /!vote\.live && vote\.kind !== "sv" && vote\.kind !== "voted" && tone \? probableRowStyle\(tone\) : null/g;
    assert.equal(lists.match(rule)?.length, 2, "riga della lista e cella affiancata");
  });
});
