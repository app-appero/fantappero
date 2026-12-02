import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MOVED_FIXTURE_DEFAULT_POLICY,
  MOVED_FIXTURE_POLICIES,
  MOVED_FIXTURE_POLICY_TEXTS,
  MOVED_FIXTURE_SKIP_TURN_REASON,
  MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS,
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

  it("«Salta il turno»: motivo sul turno e motivi di non disponibilità, come nel server", () => {
    assert.equal(MOVED_FIXTURE_SKIP_TURN_REASON, "Partite spostate: turno saltato dall'admin");
    assert.equal(
      MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS.notEnoughWindows,
      "Non ci sono abbastanza finestre giocabili fino a fine stagione.",
    );
    assert.equal(
      MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS.calendarLocked,
      "Calendario non modificabile per questa lega.",
    );
    for (const text of Object.values(MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS)) {
      assert.ok(text.endsWith("."));
    }
    assert.ok(MOVED_FIXTURE_POLICY_TEXTS.skip_turn.description.includes("giornate successive"));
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
