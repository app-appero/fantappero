import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MOVED_FIXTURE_DEFAULT_POLICY,
  MOVED_FIXTURE_POLICIES,
  MOVED_FIXTURE_POLICY_TEXTS,
  MOVED_FIXTURE_SKIP_TURN_REASON,
  MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS,
  movedFixtureTurnName,
  movedFixturesConfirmation,
  movedFixturesHoursLeft,
  movedFixturesSummary,
} from "./movedFixtures.ts";
import { leagueTurnName } from "./fantasyTurns.ts";

describe("Partite spostate: testi e regole condivise", () => {
  it("due scelte, ognuna con nome e spiegazione; quella di sicurezza è «Escludi quei giocatori»", () => {
    // «Schiera subito» (play_now) non si usa: resta nel tipo ma non si elenca e non si mostra.
    assert.deepEqual([...MOVED_FIXTURE_POLICIES], ["skip_turn", "exclude_players"]);
    assert.ok(!(MOVED_FIXTURE_POLICIES as readonly string[]).includes("play_now"));
    assert.equal(MOVED_FIXTURE_DEFAULT_POLICY, "exclude_players");
    for (const policy of MOVED_FIXTURE_POLICIES) {
      assert.ok(MOVED_FIXTURE_POLICY_TEXTS[policy].label.length > 0);
      assert.ok(MOVED_FIXTURE_POLICY_TEXTS[policy].description.length > 20);
    }
  });

  it("«Salta il turno»: motivo sul turno e motivi di non disponibilità, come nel server", () => {
    assert.equal(MOVED_FIXTURE_SKIP_TURN_REASON, "Partite spostate: turno saltato dall'admin");
    // Il calendario non c'entra più: restano solo i motivi legati al turno e alla scelta.
    assert.deepEqual(Object.keys(MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS).sort(), [
      "alreadyDecided",
      "alreadySkipped",
      "turnStarted",
    ]);
    for (const text of Object.values(MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS)) {
      assert.ok(text.endsWith("."));
    }
  });

  it("«Salta il turno» non scala niente: nessun testo parla di giornate che scalano", () => {
    const { description } = MOVED_FIXTURE_POLICY_TEXTS.skip_turn;
    assert.ok(description.includes("non si gioca"));
    assert.ok(description.includes("non conta per nessuno"));
    for (const text of [
      description,
      MOVED_FIXTURE_SKIP_TURN_REASON,
      movedFixturesConfirmation({ roundNumber: 21, policy: "skip_turn" }).message,
    ]) {
      assert.ok(!/scal|diventa il 22|successive/i.test(text), text);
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

  it("il turno si chiama «Giornata N · Turno europeo M», con ripiego «Turno M»", () => {
    assert.equal(
      movedFixtureTurnName({ roundNumber: 21, leagueRoundNumber: 3 }),
      "Giornata 3 · Turno europeo 21",
    );
    assert.equal(movedFixtureTurnName({ roundNumber: 21, leagueRoundNumber: null }), "Turno 21");
    assert.equal(movedFixtureTurnName({ roundNumber: 21 }), "Turno 21");
    // Uguale al nome del turno usato nel resto di sito e app.
    for (const leagueRoundNumber of [3, null, undefined]) {
      assert.equal(
        movedFixtureTurnName({ roundNumber: 21, leagueRoundNumber }),
        leagueTurnName({ number: 21, leagueRoundNumber }),
      );
    }
    const confirm = movedFixturesConfirmation({
      roundNumber: 21,
      leagueRoundNumber: 3,
      policy: "skip_turn",
    });
    assert.ok(confirm.message.startsWith("Giornata 3 · Turno europeo 21: «Salta il turno»."));
    assert.ok(!confirm.message.startsWith("Turno 21"));
  });

  it("ore alla scelta: per eccesso e mai negative", () => {
    const now = Date.parse("2026-12-02T10:00:00Z");
    assert.equal(movedFixturesHoursLeft("2026-12-02T17:45:00Z", now), 8);
    assert.equal(movedFixturesHoursLeft("2026-12-02T09:00:00Z", now), 0);
    assert.equal(movedFixturesHoursLeft("boh", now), 0);
  });
});
