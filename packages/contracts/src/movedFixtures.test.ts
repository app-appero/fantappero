import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MOVED_FIXTURE_DEFAULT_POLICY,
  MOVED_FIXTURE_POLICIES,
  MOVED_FIXTURE_POLICY_TEXTS,
  movedFixturesConfirmation,
  movedFixturesHoursLeft,
  movedFixturesSummary,
} from "./movedFixtures.ts";

describe("Partite spostate: testi e regole condivise", () => {
  it("tre scelte, ognuna con nome e spiegazione; quella di sicurezza è «Escludi quei giocatori»", () => {
    assert.deepEqual([...MOVED_FIXTURE_POLICIES], ["play_now", "skip_turn", "exclude_players"]);
    assert.equal(MOVED_FIXTURE_DEFAULT_POLICY, "exclude_players");
    for (const policy of MOVED_FIXTURE_POLICIES) {
      assert.ok(MOVED_FIXTURE_POLICY_TEXTS[policy].label.length > 0);
      assert.ok(MOVED_FIXTURE_POLICY_TEXTS[policy].description.length > 20);
    }
  });

  it("riassunto delle partite e conferma", () => {
    const fixtures = [
      { fixtureId: "a", homeName: "Real Sociedad", awayName: "Real Madrid", competitionName: "Liga", kickoffAt: "2026-12-02T18:00:00Z" },
      { fixtureId: "b", homeName: "Barcellona", awayName: "Atletico", competitionName: "Liga", kickoffAt: "2026-12-02T20:30:00Z" },
    ];
    assert.equal(movedFixturesSummary(fixtures), "Real Sociedad–Real Madrid, Barcellona–Atletico");
    const confirm = movedFixturesConfirmation({ roundNumber: 21, policy: "exclude_players" });
    assert.equal(confirm.title, "Sei sicuro?");
    assert.ok(confirm.message.includes("Turno 21"));
    assert.ok(confirm.message.includes("non si può cambiare"));
  });

  it("ore alla scelta: per eccesso e mai negative", () => {
    const now = Date.parse("2026-12-02T10:00:00Z");
    assert.equal(movedFixturesHoursLeft("2026-12-02T17:45:00Z", now), 8);
    assert.equal(movedFixturesHoursLeft("2026-12-02T09:00:00Z", now), 0);
    assert.equal(movedFixturesHoursLeft("boh", now), 0);
  });
});
