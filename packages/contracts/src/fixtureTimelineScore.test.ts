import assert from "node:assert/strict";
import { describe, it, test } from "node:test";
import { timelineFinalScore, timelineGoalSide } from "./fixtureTimelineScore.ts";

describe("punteggio progressivo della cronologia (autogol, corsa 8→9/12)", () => {
  it("un gol normale va alla squadra della riga", () => {
    assert.equal(timelineGoalSide({ side: "home", eventType: "Goal", scoringKind: "goal" }), "home");
    assert.equal(timelineGoalSide({ side: "away", eventType: "goal", eventDetail: "Penalty" }), "away");
  });

  it("l'autogol resta alla squadra della riga: il server ha già scelto quella che ne beneficia", () => {
    assert.equal(
      timelineGoalSide({ side: "home", eventType: "Goal", scoringKind: "own_goal", eventDetail: "Own Goal" }),
      "home",
    );
    assert.equal(timelineGoalSide({ side: "away", eventType: "Goal", eventDetail: "Own goal" }), "away");
  });

  it("rigore sbagliato, cartellini e righe senza squadra non cambiano il punteggio", () => {
    assert.equal(timelineGoalSide({ side: "home", eventType: "Goal", scoringKind: "penalty_missed" }), null);
    assert.equal(timelineGoalSide({ side: "home", eventType: "Goal", eventDetail: "Missed Penalty" }), null);
    assert.equal(timelineGoalSide({ side: "home", eventType: "Card" }), null);
    assert.equal(timelineGoalSide({ side: null, eventType: "Goal" }), null);
  });
});

test("timelineFinalScore: il risultato ufficiale vince sul conteggio della cronologia", () => {
  assert.equal(timelineFinalScore(4, 1, 5, 1), "4-1");
  assert.equal(timelineFinalScore(0, 0, 0, 0), "0-0");
  assert.equal(timelineFinalScore(null, 1, 2, 1), "2-1");
  assert.equal(timelineFinalScore(undefined, undefined, 3, 0), "3-0");
});
