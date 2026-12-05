import assert from "node:assert/strict";
import test from "node:test";

import {
  athleteCardFooter,
  matchupSummary,
  pitchSlotTapAction,
  type AthleteCardMatchup,
} from "./athleteMatchups.ts";

const base: AthleteCardMatchup = {
  fixtureId: "f1",
  opponentName: "Napoli",
  homeAway: "home",
  status: "scheduled",
  ownGoals: null,
  opponentGoals: null,
  minute: null,
};

test("senza turno nessuna riga; lista vuota = non gioca", () => {
  assert.deepEqual(matchupSummary(null), { kind: "hidden" });
  assert.deepEqual(matchupSummary(undefined), { kind: "hidden" });
  assert.deepEqual(matchupSummary([]), { kind: "rest", text: "Non gioca in questo turno" });
});

test("partita non iniziata: casa e avversario, niente orario né punteggio", () => {
  const s = matchupSummary([base]);
  assert.equal(s.kind, "lines");
  if (s.kind === "lines") {
    assert.equal(s.lines[0].text, "Casa · vs Napoli");
  }
});

test("in corso e finita: punteggio, minuto solo dal vivo", () => {
  const live = matchupSummary([{ ...base, status: "live", ownGoals: 1, opponentGoals: 0, minute: 63 }]);
  const done = matchupSummary([
    { ...base, homeAway: "away", status: "finished", ownGoals: 0, opponentGoals: 2, minute: 90 },
  ]);
  assert.equal(live.kind === "lines" && live.lines[0].text, "Casa · vs Napoli · 1-0 · 63'");
  assert.equal(done.kind === "lines" && done.lines[0].text, "Trasferta · vs Napoli · 0-2");
});

test("live senza minuto noto: solo punteggio", () => {
  const s = matchupSummary([{ ...base, status: "live", ownGoals: 0, opponentGoals: 0 }]);
  assert.equal(s.kind === "lines" && s.lines[0].text, "Casa · vs Napoli · 0-0");
});

test("più partite: una riga ciascuna", () => {
  const s = matchupSummary([base, { ...base, fixtureId: "f2", homeAway: "away", opponentName: "Roma" }]);
  assert.equal(s.kind === "lines" && s.lines.length, 2);
  assert.equal(s.kind === "lines" && s.lines[1].text, "Trasferta · vs Roma");
});

test("piè della scheda: lettura, bloccato, modificabile", () => {
  assert.equal(athleteCardFooter({ editable: false, locked: false }), "none");
  assert.equal(athleteCardFooter({ editable: false, locked: true }), "none");
  assert.equal(athleteCardFooter({ editable: true, locked: true }), "locked");
  assert.equal(athleteCardFooter({ editable: true, locked: false }), "replace");
});

test("tocco sul campo: pieno apre la scheda, vuoto la scelta solo se modificabile", () => {
  assert.equal(pitchSlotTapAction({ filled: true, editable: true }), "card");
  assert.equal(pitchSlotTapAction({ filled: true, editable: false }), "card");
  assert.equal(pitchSlotTapAction({ filled: false, editable: true }), "picker");
  assert.equal(pitchSlotTapAction({ filled: false, editable: false }), "none");
});
