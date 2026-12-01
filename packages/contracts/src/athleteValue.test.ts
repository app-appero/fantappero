import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type AthleteCareerRow,
  type AthleteMarketFields,
  athleteAverageView,
  compareBySeasonAverageDesc,
  seasonLabel,
  sortBySeasonAverageDesc,
} from "./athleteValue.ts";

describe("seasonLabel", () => {
  it("scrive la stagione come «25/26»", () => {
    assert.equal(seasonLabel(2025), "25/26");
    assert.equal(seasonLabel(2026), "26/27");
    assert.equal(seasonLabel(2009), "09/10");
    assert.equal(seasonLabel(2099), "99/00");
  });
});

describe("Ordina per media", () => {
  const row = (
    name: string,
    value: number | null | undefined,
    isCurrent = true,
  ): AthleteMarketFields & {
    name: string;
  } => ({
    name,
    marketValue: 10,
    seasonAverage:
      value === undefined
        ? undefined
        : value === null
          ? null
          : isCurrent
            ? { value, seasonYear: 2026, seasonLabel: "26/27", isCurrent: true }
            : { value, seasonYear: 2025, seasonLabel: "25/26", isCurrent: false },
  });

  it("dalla media più alta alla più bassa, chi non ha media in fondo", () => {
    const sorted = sortBySeasonAverageDesc([
      row("senza", null),
      row("bassa", 5.5),
      row("assente", undefined),
      row("alta", 7.25),
      row("media", 6.5),
    ]);
    assert.deepEqual(
      sorted.map((item) => item.name),
      ["alta", "media", "bassa", "senza", "assente"],
    );
  });

  it("prima la stagione in corso, poi la stagione scorsa, poi chi non ha media (Rosario 23/11)", () => {
    const sorted = sortBySeasonAverageDesc([
      row("scorsa-alta", 7.4, false),
      row("senza", null),
      row("in-corso-bassa", 5.5),
      row("scorsa-bassa", 5.1, false),
      row("assente", undefined),
      row("in-corso-alta", 6.8),
      row("scorsa-media", 6.3, false),
      row("in-corso-media", 6.0),
    ]);
    assert.deepEqual(
      sorted.map((item) => item.name),
      [
        "in-corso-alta",
        "in-corso-media",
        "in-corso-bassa",
        "scorsa-alta",
        "scorsa-media",
        "scorsa-bassa",
        "senza",
        "assente",
      ],
    );
    // Anche la media più bassa di quest'anno viene prima della più alta della scorsa.
    assert.ok(compareBySeasonAverageDesc(row("a", 4.5), row("b", 8, false)) < 0);
    assert.ok(compareBySeasonAverageDesc(row("b", 8, false), row("a", 4.5)) > 0);
    // La stagione scorsa viene comunque prima di chi non ha media.
    assert.ok(compareBySeasonAverageDesc(row("b", 4, false), row("c", null)) < 0);
  });

  it("a parità resta l'ordine dato, anche dentro la stagione scorsa", () => {
    const sorted = sortBySeasonAverageDesc([
      row("y", 6.1, false),
      row("x", 6.1, false),
      row("n2", null),
      row("n1", undefined),
      row("z", 6.1),
    ]);
    assert.deepEqual(
      sorted.map((item) => item.name),
      ["z", "y", "x", "n2", "n1"],
    );
    assert.equal(compareBySeasonAverageDesc(row("y", 6.1, false), row("x", 6.1, false)), 0);
  });

  it("a parità resta l'ordine dato e non modifica l'elenco originale", () => {
    const input = [row("b", 6), row("a", 6), row("c", null)];
    const sorted = sortBySeasonAverageDesc(input);
    assert.deepEqual(
      sorted.map((item) => item.name),
      ["b", "a", "c"],
    );
    assert.deepEqual(
      input.map((item) => item.name),
      ["b", "a", "c"],
    );
    assert.equal(compareBySeasonAverageDesc(row("x", null), row("y", undefined)), 0);
  });
});

describe("athleteAverageView: «Media voto» della scheda (Rosario 29/11, 1.5)", () => {
  const careerRow = (overrides: Partial<AthleteCareerRow>): AthleteCareerRow => ({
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
    goals: 1,
    assists: 1,
    goalsConceded: null,
    saves: null,
    penaltiesSaved: null,
    yellowCards: 0,
    redCards: 0,
    cleanSheets: null,
    ...overrides,
  });

  it("con i voti di quest'anno: «Media voto» con due decimali e la virgola", () => {
    assert.deepEqual(athleteAverageView({ current: 7.88 }), {
      kind: "current",
      label: "Media voto",
      value: "7,88",
      note: null,
      hint: "Media voto della stagione in corso",
    });
    assert.equal(athleteAverageView({ current: 8 }).value, "8,00");
  });

  it("senza voti di quest'anno ma con la media della stagione scorsa: «Media 25/26»", () => {
    const view = athleteAverageView({
      current: null,
      seasonAverage: { value: 6.12, seasonYear: 2025, seasonLabel: "25/26", isCurrent: false },
    });
    assert.equal(view.kind, "previous");
    assert.equal(view.label, "Media 25/26");
    assert.equal(view.value, "6,12");
    assert.equal(view.note, null);
    assert.equal(view.hint, "Media voto della stagione 25/26: quest'anno non ha ancora voti");
  });

  it("senza voti nella lega ma con la media di quest'anno del listone: resta «Media voto»", () => {
    const view = athleteAverageView({
      current: null,
      seasonAverage: { value: 6.45, seasonYear: 2026, seasonLabel: "26/27", isCurrent: true },
    });
    assert.equal(view.kind, "current");
    assert.equal(view.label, "Media voto");
    assert.equal(view.value, "6,45");
  });

  it("senza media nel listone, l'ultima stagione della carriera con voti", () => {
    const view = athleteAverageView({
      current: null,
      seasonAverage: null,
      career: [
        careerRow({ seasonYear: 2026, seasonLabel: "26/27", isCurrent: true, averageRating: null, appearances: 0 }),
        careerRow({ seasonYear: 2025, seasonLabel: "25/26", averageRating: null, appearances: 0 }),
        careerRow({ seasonYear: 2024, seasonLabel: "24/25", averageRating: 6.9 }),
      ],
    });
    assert.equal(view.kind, "previous");
    assert.equal(view.label, "Media 24/25");
    assert.equal(view.value, "6,90");
  });

  it("una riga di giovanile o di riserva non dà la «Media 25/26» di ripiego (1/12)", () => {
    // Everton U21: 6,20 nella scheda mentre il listone non mostrava niente.
    const youthOnly = athleteAverageView({
      current: null,
      career: [careerRow({ clubName: "Everton U21", competitionName: "Premier League 2", averageRating: 6.2, isYouthOrReserve: true })],
    });
    assert.equal(youthOnly.kind, "none");
    assert.equal(youthOnly.value, "—");
    // Con una stagione senior più vecchia, vale quella e non la giovanile più recente.
    const withSenior = athleteAverageView({
      current: null,
      career: [
        careerRow({ clubName: "Everton U21", averageRating: 6.2, isYouthOrReserve: true }),
        careerRow({ seasonYear: 2024, seasonLabel: "24/25", clubName: "Everton", averageRating: 6.9, isYouthOrReserve: false }),
      ],
    });
    assert.equal(withSenior.label, "Media 24/25");
    assert.equal(withSenior.value, "6,90");
    // Un server più vecchio non manda il campo: la riga conta come prima.
    assert.equal(athleteAverageView({ current: null, career: [careerRow({ averageRating: 6.5 })] }).value, "6,50");
  });

  it("la riga della stagione in corso della carriera non conta come «stagione precedente»", () => {
    const view = athleteAverageView({
      current: null,
      career: [careerRow({ seasonYear: 2026, seasonLabel: "26/27", isCurrent: true, averageRating: 7.1 })],
    });
    assert.equal(view.kind, "none");
  });

  it("più righe della stessa stagione (cambio squadra): media pesata sulle partite", () => {
    const view = athleteAverageView({
      current: null,
      career: [
        careerRow({ clubName: "Lazio", appearances: 10, averageRating: 6 }),
        careerRow({ clubName: "Roma", appearances: 30, averageRating: 7 }),
      ],
    });
    assert.equal(view.label, "Media 25/26");
    assert.equal(view.value, "6,75");
  });

  it("nessun voto: «—» con «Nessun voto ancora»", () => {
    for (const input of [
      { current: null },
      { current: undefined, seasonAverage: null, career: [] },
      { current: Number.NaN, career: [careerRow({ averageRating: null })] },
    ]) {
      assert.deepEqual(athleteAverageView(input), {
        kind: "none",
        label: "Media voto",
        value: "—",
        note: "Nessun voto ancora",
        hint: "Nessun voto ancora",
      });
    }
  });
});
