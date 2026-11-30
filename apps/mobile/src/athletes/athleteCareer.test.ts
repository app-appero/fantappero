import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AthleteCareerRow } from "@fantappero/contracts";
import {
  type AverageFact,
  careerRowModels,
  careerSeasonTitle,
  careerStatLabels,
  currentSeasonAverage,
  currentSeasonSummary,
  isGoalkeeperRole,
  seasonStatsFacts,
  sortCareerRows,
} from "./athleteCareer.ts";

function row(overrides: Partial<AthleteCareerRow>): AthleteCareerRow {
  return {
    seasonYear: 2025,
    seasonLabel: "25/26",
    isCurrent: false,
    source: "provider",
    clubId: null,
    clubName: "Lazio",
    competitionId: null,
    competitionName: "Serie A",
    appearances: 30,
    minutes: 2500,
    averageRating: 6.7,
    votes: null,
    fantasyAverage: null,
    goals: 14,
    assists: 5,
    goalsConceded: null,
    saves: null,
    penaltiesSaved: null,
    yellowCards: 3,
    redCards: 0,
    cleanSheets: null,
    ...overrides,
  };
}

// Portiere dell'esempio del canvas («Esempio portiere»).
const goalkeeperCareer: AthleteCareerRow[] = [
  row({ seasonYear: 2024, seasonLabel: "24/25", appearances: 31, goalsConceded: 34, penaltiesSaved: 2, saves: 90, averageRating: 6.35, goals: 0, assists: 0 }),
  row({
    seasonYear: 2025,
    clubName: "Bournemouth",
    competitionName: "Premier League",
    appearances: 28,
    goalsConceded: 39,
    penaltiesSaved: 0,
    saves: 80,
    averageRating: 6.18,
  }),
  row({
    seasonYear: 2026,
    seasonLabel: "26/27",
    isCurrent: true,
    source: "fantappero",
    appearances: 12,
    votes: 12,
    goalsConceded: 11,
    cleanSheets: 5,
    penaltiesSaved: 1,
    saves: 30,
    averageRating: 6.4,
    fantasyAverage: 6.9,
    goals: 0,
    assists: 0,
  }),
];

describe("carriera della scheda calciatore", () => {
  it("dalla stagione più recente, compresa quella in corso", () => {
    assert.deepEqual(
      sortCareerRows(goalkeeperCareer).map((entry) => entry.seasonYear),
      [2026, 2025, 2024],
    );
    const models = careerRowModels(goalkeeperCareer, { goalkeeper: true });
    assert.equal(models[0]?.title, "2026/27 · Lazio");
    assert.equal(models[0]?.isCurrent, true);
    assert.equal(models[1]?.title, "2025/26 · Bournemouth");
    assert.equal(models[1]?.competition, "Premier League");
    assert.equal(careerSeasonTitle(2024), "2024/25");
    assert.equal(careerSeasonTitle(2099), "2099/00");
  });

  it("portiere: gol subiti, porte inviolate (solo stagione in corso), rigori parati, parate e media", () => {
    assert.equal(isGoalkeeperRole("P"), true);
    assert.equal(isGoalkeeperRole("A"), false);
    assert.equal(isGoalkeeperRole(null), false);
    assert.deepEqual(careerStatLabels(true), [
      "Presenze",
      "Gol subiti",
      "Porte inviolate",
      "Rigori parati",
      "Parate",
      "Media voto",
    ]);
    const [currentSeason, lastSeason] = careerRowModels(goalkeeperCareer, { goalkeeper: true });
    assert.deepEqual(
      currentSeason?.stats.map((stat) => [stat.short, stat.value]),
      [
        ["pres.", "12"],
        ["subiti", "11"],
        ["inviolate", "5"],
        ["rig. parati", "1"],
        ["parate", "30"],
        ["media", "6,40"],
      ],
    );
    // Stagione passata: porte inviolate non note → «—».
    assert.equal(lastSeason?.stats.find((stat) => stat.key === "cleanSheets")?.value, "—");
    assert.equal(lastSeason?.stats.find((stat) => stat.key === "goalsConceded")?.value, "39");
  });

  it("calciatore di movimento: presenze, gol, assist e media voto", () => {
    const [model] = careerRowModels([row({ averageRating: null })], { goalkeeper: false });
    assert.deepEqual(
      model?.stats.map((stat) => [stat.label, stat.value]),
      [
        ["Presenze", "30"],
        ["Gol", "14"],
        ["Assist", "5"],
        ["Media voto", "—"],
      ],
    );
    assert.match(model?.accessibilityLabel ?? "", /^2025\/26, Lazio, Serie A: Presenze 30, Gol 14/);
  });

  it("squadra o campionato mancanti", () => {
    const [model] = careerRowModels([row({ clubName: null, competitionName: null })], { goalkeeper: false });
    assert.equal(model?.title, "2025/26 · Squadra non nota");
    assert.equal(model?.competition, null);
    assert.deepEqual(careerRowModels(undefined, { goalkeeper: false }), []);
  });

  it("caselle della stagione in corso del portiere", () => {
    const summary = currentSeasonSummary(goalkeeperCareer, { goalkeeper: true });
    assert.equal(summary?.title, "Stagione 2026/27 · in corso");
    assert.deepEqual(
      summary?.tiles.map((tile) => [tile.label, tile.value]),
      [
        ["Presenze", "12"],
        ["Gol subiti", "11"],
        ["Porte inviolate", "5"],
        ["Rigori parati", "1"],
        ["Parate", "30"],
        ["Media voto", "6,40"],
        ["Fantamedia", "6,90"],
      ],
    );
  });

  it("stagione in corso con cambio di squadra: somme e media pesata", () => {
    const summary = currentSeasonSummary(
      [
        row({ seasonYear: 2026, isCurrent: true, clubName: "Genoa", appearances: 4, votes: 4, goals: 1, assists: 0, averageRating: 6, redCards: 1 }),
        row({ seasonYear: 2026, isCurrent: true, clubName: "Lazio", appearances: 12, votes: 12, goals: 5, assists: 2, averageRating: 7, redCards: 0 }),
      ],
      { goalkeeper: false },
    );
    assert.deepEqual(
      summary?.tiles.map((tile) => [tile.label, tile.value]),
      [
        ["Presenze", "16"],
        ["Gol", "6"],
        ["Assist", "2"],
        ["Media voto", "6,75"],
        ["Fantamedia", "—"],
        ["Espulsioni", "1"],
      ],
    );
  });

  it("senza stagione in corso nessuna casella", () => {
    assert.equal(currentSeasonSummary([row({})], { goalkeeper: false }), null);
    assert.equal(currentSeasonSummary(undefined, { goalkeeper: false }), null);
  });
});

// Le tre forme che `athleteAverageView` dei contratti (testata lì) può dare.
const AVERAGE_CURRENT: AverageFact = {
  kind: "current",
  label: "Media voto",
  value: "7,88",
  note: null,
  hint: "Media voto della stagione in corso",
};
const AVERAGE_PREVIOUS: AverageFact = {
  kind: "previous",
  label: "Media 25/26",
  value: "6,12",
  note: null,
  hint: "Media voto della stagione 25/26: quest'anno non ha ancora voti",
};
const AVERAGE_NONE: AverageFact = {
  kind: "none",
  label: "Media voto",
  value: "—",
  note: "Nessun voto ancora",
  hint: "Nessun voto ancora",
};

describe("griglia delle statistiche del campionato (QA 29/11)", () => {
  it("«Media voto» e «Media fantacalcio» hanno due decimali e la virgola: 7,88 e non 7,9", () => {
    const facts = seasonStatsFacts(
      { matches: 8, goals: 3, assists: 2, averageRating: 7.88, fantasyAverage: 8.1 },
      AVERAGE_CURRENT,
    );
    assert.deepEqual(facts, [
      { label: "Media voto", value: "7,88", note: null },
      { label: "Media fantacalcio", value: "8,10" },
      { label: "Partite giocate", value: "8" },
      { label: "Gol", value: "3" },
      { label: "Assist", value: "2" },
    ]);
  });

  it("senza dati la «Media fantacalcio» resta «—»", () => {
    const facts = seasonStatsFacts(
      { matches: 0, goals: 0, assists: 0, averageRating: null, fantasyAverage: null },
      AVERAGE_NONE,
    );
    assert.equal(facts[1]?.value, "—");
  });
});

describe("«Media voto» senza voti di quest'anno (Rosario 29/11, 1.5)", () => {
  const noVotes = { matches: 1, goals: 0, assists: 0, averageRating: null, fantasyAverage: null };

  it("griglia: «Media 25/26» con la media della stagione scorsa", () => {
    const [first] = seasonStatsFacts(noVotes, AVERAGE_PREVIOUS);
    assert.deepEqual(first, { label: "Media 25/26", value: "6,12", note: null });
  });

  it("griglia: nessun voto mai, «—» con «Nessun voto ancora»", () => {
    const [first] = seasonStatsFacts(noVotes, AVERAGE_NONE);
    assert.deepEqual(first, { label: "Media voto", value: "—", note: "Nessun voto ancora" });
  });

  it("senza statistiche del campionato: resta la sola media della scorsa; senza voti nessuna riga", () => {
    assert.deepEqual(seasonStatsFacts(null, AVERAGE_PREVIOUS), [{ label: "Media 25/26", value: "6,12", note: null }]);
    assert.deepEqual(seasonStatsFacts(undefined, AVERAGE_NONE), []);
  });

  it("casella della stagione in corso: «Media 25/26» o «Nessun voto ancora» al posto del trattino", () => {
    const rows = [row({ seasonYear: 2026, isCurrent: true, appearances: 0, averageRating: null, goals: 0, assists: 0 })];
    const previous = currentSeasonSummary(rows, { goalkeeper: false, average: AVERAGE_PREVIOUS });
    const tile = previous?.tiles.find((item) => item.key === "averageRating");
    assert.equal(tile?.label, "Media 25/26");
    assert.equal(tile?.value, "6,12");
    assert.equal(tile?.note ?? null, null);
    const none = currentSeasonSummary(rows, { goalkeeper: false, average: AVERAGE_NONE });
    const noneTile = none?.tiles.find((item) => item.key === "averageRating");
    assert.equal(noneTile?.label, "Media voto");
    assert.equal(noneTile?.value, "—");
    assert.equal(noneTile?.note, "Nessun voto ancora");
    // Le altre caselle non cambiano.
    assert.deepEqual(
      none?.tiles.map((item) => item.label),
      ["Presenze", "Gol", "Assist", "Media voto", "Fantamedia", "Espulsioni"],
    );
  });

  it("casella con i voti di quest'anno: «Media voto 7,88»", () => {
    const rows = [row({ seasonYear: 2026, isCurrent: true, averageRating: 7.88 })];
    const summary = currentSeasonSummary(rows, { goalkeeper: false, average: AVERAGE_CURRENT });
    const tile = summary?.tiles.find((item) => item.key === "averageRating");
    assert.deepEqual([tile?.label, tile?.value], ["Media voto", "7,88"]);
  });

  it("currentSeasonAverage: media della stagione in corso della carriera, pesata; null se manca", () => {
    assert.equal(currentSeasonAverage(undefined), null);
    assert.equal(currentSeasonAverage([row({ isCurrent: false, averageRating: 6.7 })]), null);
    assert.equal(currentSeasonAverage([row({ seasonYear: 2026, isCurrent: true, averageRating: 7.88 })]), 7.88);
    assert.equal(currentSeasonAverage([row({ seasonYear: 2026, isCurrent: true, averageRating: null })]), null);
  });
});
