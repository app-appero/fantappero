import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MOVED_FIXTURES_TEXTS,
  MOVED_FIXTURE_POLICIES,
  MOVED_FIXTURE_POLICY_TEXTS,
  movedFixtureTurnName,
  movedFixturesConfirmation,
  movedFixturesHoursLeft,
  movedFixturesSummary,
} from "../../../../packages/contracts/src/movedFixtures.ts";
import type {
  MovedFixturePolicy,
  MovedFixturesCase,
  MovedFixturesOption,
} from "../../../../packages/contracts/src/movedFixtures.ts";
import {
  MOVED_FIXTURES_UNAVAILABLE_FALLBACK,
  hoursLabel,
  movedFixtureOptionViews,
  movedFixtureRows,
  movedFixturesConfirmCopy,
  movedFixturesNoticeVisible,
  movedFixturesStatusLine,
  replaceMovedFixturesCase,
  type MovedFixturesCopy,
} from "./movedFixtures.ts";

const COPY: MovedFixturesCopy = {
  texts: MOVED_FIXTURES_TEXTS,
  policyTexts: MOVED_FIXTURE_POLICY_TEXTS,
  policies: MOVED_FIXTURE_POLICIES,
  hoursLeft: movedFixturesHoursLeft,
};

const NOW = Date.parse("2026-12-02T10:00:00Z");

function option(policy: MovedFixturePolicy, available = true, reason: string | null = null): MovedFixturesOption {
  return { policy, available, unavailableReason: reason };
}

function caseOf(overrides: Partial<MovedFixturesCase> = {}): MovedFixturesCase {
  return {
    roundId: "round-21",
    leagueId: "league-1",
    roundNumber: 21,
    windowStart: "2026-12-05T00:00:00Z",
    windowEnd: "2026-12-07T23:00:00Z",
    detectedAt: "2026-12-02T08:00:00Z",
    fixtures: [
      {
        fixtureId: "f1",
        homeName: "Real Sociedad",
        awayName: "Real Madrid",
        competitionName: "LaLiga",
        kickoffAt: "2026-12-10T20:00:00Z",
      },
      {
        fixtureId: "f2",
        homeName: "Barcellona",
        awayName: "Atletico",
        competitionName: null,
        kickoffAt: "2026-12-11T15:30:00Z",
      },
    ],
    status: "pending",
    policy: null,
    decidedAt: null,
    decidedByName: null,
    autoApplied: false,
    deadlineAt: "2026-12-02T15:00:00Z",
    options: [option("skip_turn"), option("exclude_players")],
    ...overrides,
  };
}

describe("partite spostate: i due pulsanti", () => {
  it("un caso da decidere ha i due pulsanti nell'ordine del patto, con nome e spiegazione dal patto", () => {
    const views = movedFixtureOptionViews(caseOf(), COPY, false);
    assert.deepEqual(
      views.map((view) => view.policy),
      ["skip_turn", "exclude_players"],
    );
    assert.deepEqual(
      views.map((view) => view.label),
      ["Salta il turno", "Escludi quei giocatori"],
    );
    for (const view of views) {
      assert.equal(view.description, MOVED_FIXTURE_POLICY_TEXTS[view.policy].description);
      assert.equal(view.disabled, false);
      assert.equal(view.unavailableReason, null);
    }
  });

  it("«Schiera subito» non si mostra, nemmeno se un server vecchio lo manda ancora", () => {
    const views = movedFixtureOptionViews(
      caseOf({
        options: [
          option("play_now", false, "Disponibile a breve."),
          option("skip_turn"),
          option("exclude_players"),
        ],
      }),
      COPY,
      false,
    );
    assert.deepEqual(
      views.map((view) => view.policy),
      ["skip_turn", "exclude_players"],
    );
    const text = JSON.stringify(views);
    assert.ok(!text.includes("Schiera subito"));
    assert.ok(!text.includes("Disponibile a breve"));
  });

  it("una scelta non disponibile resta visibile, spenta, con il motivo del server", () => {
    const views = movedFixtureOptionViews(
      caseOf({
        options: [
          option("skip_turn", false, "Il turno è già iniziato: non si può più saltare."),
          option("exclude_players"),
        ],
      }),
      COPY,
      false,
    );
    const skip = views.find((view) => view.policy === "skip_turn")!;
    assert.equal(skip.disabled, true);
    assert.equal(skip.unavailableReason, "Il turno è già iniziato: non si può più saltare.");
    assert.equal(views.filter((view) => view.disabled).length, 1, "le altre restano accese");
  });

  it("spenta senza motivo dal server (o scelta mancante): il motivo c'è lo stesso, mai un pulsante spento muto", () => {
    const views = movedFixtureOptionViews(
      caseOf({ options: [option("skip_turn", false, null), option("exclude_players", false, "  ")] }),
      COPY,
      false,
    );
    const byPolicy = (policy: MovedFixturePolicy) => views.find((view) => view.policy === policy)!;
    for (const policy of MOVED_FIXTURE_POLICIES) {
      assert.equal(byPolicy(policy).disabled, true, policy);
      assert.equal(byPolicy(policy).unavailableReason, MOVED_FIXTURES_UNAVAILABLE_FALLBACK, policy);
    }
  });

  it("mentre una scelta sta partendo sono spenti tutti, ma senza motivo se erano disponibili", () => {
    const views = movedFixtureOptionViews(caseOf(), COPY, true);
    assert.ok(views.every((view) => view.disabled));
    assert.ok(views.every((view) => view.unavailableReason === null));
  });

  it("un caso già deciso non ha pulsanti", () => {
    assert.deepEqual(movedFixtureOptionViews(caseOf({ status: "decided", policy: "skip_turn" }), COPY, false), []);
  });
});

describe("partite spostate: lo stato del caso", () => {
  it("da decidere: «scegli entro N ore» con le ore del patto (per eccesso)", () => {
    const line = movedFixturesStatusLine(caseOf(), NOW, COPY);
    assert.equal(movedFixturesHoursLeft("2026-12-02T15:00:00Z", NOW), 5);
    assert.equal(line.tone, "pending");
    assert.equal(line.badge, "Da decidere");
    assert.equal(line.text, "Da decidere · scegli entro 5 ore");
    assert.equal(line.autoNote, null);
  });

  it("«1 ora» al singolare, anche con pochi minuti rimasti", () => {
    assert.equal(hoursLabel(1), "1 ora");
    assert.equal(hoursLabel(2), "2 ore");
    const line = movedFixturesStatusLine(caseOf({ deadlineAt: "2026-12-02T10:20:00Z" }), NOW, COPY);
    assert.equal(line.text, "Da decidere · scegli entro 1 ora");
  });

  it("scaduto il tempo: lo dice, senza «0 ore»", () => {
    const line = movedFixturesStatusLine(caseOf({ deadlineAt: "2026-12-02T09:00:00Z" }), NOW, COPY);
    assert.equal(line.text, "Da decidere · il tempo per scegliere è finito");
    const broken = movedFixturesStatusLine(caseOf({ deadlineAt: "non una data" }), NOW, COPY);
    assert.equal(broken.text, "Da decidere · il tempo per scegliere è finito");
  });

  it("deciso: la scelta e chi l'ha fatta", () => {
    const line = movedFixturesStatusLine(
      caseOf({ status: "decided", policy: "skip_turn", decidedByName: "Rosario", decidedAt: "2026-12-02T09:00:00Z" }),
      NOW,
      COPY,
    );
    assert.equal(line.tone, "decided");
    assert.equal(line.badge, "Deciso");
    assert.equal(line.text, "Deciso: Salta il turno da Rosario");
    assert.equal(line.autoNote, null);
  });

  it("deciso dal sistema perché nessuno ha scelto in tempo: la nota del patto", () => {
    const line = movedFixturesStatusLine(
      caseOf({ status: "decided", policy: "exclude_players", decidedByName: null, autoApplied: true }),
      NOW,
      COPY,
    );
    assert.equal(line.text, "Deciso: Escludi quei giocatori");
    assert.equal(line.autoNote, "Deciso dal sistema perché nessuno ha scelto in tempo.");
  });
});

describe("partite spostate: le righe delle partite", () => {
  const format = (iso: string) => `quando(${iso})`;

  it("una riga per partita con la nuova data e ora; i nomi solo se le partite sono più di una", () => {
    const rows = movedFixtureRows(caseOf().fixtures, format);
    assert.deepEqual(rows, [
      { fixtureId: "f1", names: "Real Sociedad–Real Madrid", competitionName: "LaLiga", when: "quando(2026-12-10T20:00:00Z)" },
      { fixtureId: "f2", names: "Barcellona–Atletico", competitionName: null, when: "quando(2026-12-11T15:30:00Z)" },
    ]);
    const single = movedFixtureRows(caseOf().fixtures.slice(0, 1), format);
    assert.equal(single[0]!.names, null, "con una sola partita i nomi sono già nel titolo");
  });

  it("il titolo del caso è l'elenco del patto «Casa–Ospite, Casa–Ospite»", () => {
    assert.equal(movedFixturesSummary(caseOf().fixtures), "Real Sociedad–Real Madrid, Barcellona–Atletico");
  });

  it("la data è nell'ora di Roma (il fuso del telefono non conta)", async () => {
    const { formatRomeDateTime } = await import("../utils/romeTime.ts");
    // 20:00 UTC d'inverno = 21:00 a Roma.
    assert.match(formatRomeDateTime("2026-12-10T20:00:00Z"), /21:00/);
    // 20:00 UTC d'estate = 22:00 a Roma.
    assert.match(formatRomeDateTime("2026-07-10T20:00:00Z"), /22:00/);
  });
});

describe("partite spostate: conferma, avviso e aggiornamento", () => {
  it("la finestra «Sei sicuro?» ha il testo del patto e «Annulla»", () => {
    const copy = movedFixturesConfirmCopy(movedFixturesConfirmation({ roundNumber: 21, policy: "skip_turn" }), COPY);
    assert.equal(copy.title, "Sei sicuro?");
    assert.equal(copy.confirmLabel, "Conferma");
    assert.equal(copy.cancelLabel, "Annulla");
    assert.match(copy.message, /Turno 21: «Salta il turno»\./);
    assert.match(copy.message, /non si può cambiare dopo/);
  });

  it("con la giornata della lega la conferma dice «Giornata N · Turno europeo M»", () => {
    const copy = movedFixturesConfirmCopy(
      movedFixturesConfirmation({ roundNumber: 21, leagueRoundNumber: 3, policy: "skip_turn" }),
      COPY,
    );
    assert.match(copy.message, /^Giornata 3 · Turno europeo 21: «Salta il turno»\./);
    assert.equal(movedFixtureTurnName({ roundNumber: 21, leagueRoundNumber: 3 }), "Giornata 3 · Turno europeo 21");
    // Senza giornata (server vecchio o turno prima della lega) resta «Turno M».
    assert.equal(movedFixtureTurnName({ roundNumber: 21, leagueRoundNumber: null }), "Turno 21");
    assert.equal(movedFixtureTurnName(caseOf({})), "Turno 21");
    assert.equal(movedFixtureTurnName(caseOf({ leagueRoundNumber: 3 })), "Giornata 3 · Turno europeo 21");
  });

  it("l'avviso ai membri si vede solo con almeno un caso da decidere", () => {
    assert.equal(movedFixturesNoticeVisible(null), false);
    assert.equal(movedFixturesNoticeVisible(undefined), false);
    assert.equal(movedFixturesNoticeVisible({ pendingCount: 0 }), false);
    assert.equal(movedFixturesNoticeVisible({ pendingCount: 1 }), true);
    assert.equal(movedFixturesNoticeVisible({ pendingCount: 3 }), true);
    assert.equal(
      MOVED_FIXTURES_TEXTS.memberNotice,
      "Alcune partite di questo turno sono state spostate: l'admin della lega sta decidendo cosa fare.",
    );
  });

  it("dopo la scelta il caso deciso sostituisce quello di prima, gli altri restano", () => {
    const other = caseOf({ roundId: "round-22", roundNumber: 22 });
    const decided = caseOf({ status: "decided", policy: "skip_turn", decidedByName: "Rosario" });
    const next = replaceMovedFixturesCase([caseOf(), other], decided);
    assert.equal(next.length, 2);
    assert.equal(next[0]!.status, "decided");
    assert.equal(next[1]!.roundId, "round-22");
    assert.equal(next[1]!.status, "pending");
    // Un caso nuovo che non c'era si aggiunge.
    assert.equal(replaceMovedFixturesCase([other], decided).length, 2);
  });
});
