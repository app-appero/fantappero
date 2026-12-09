import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { AthleteCardMatchRating } from "@fantappero/contracts";
import {
  BASE_RATING_FORMULA_VERSION,
  MATCH_RATINGS_COLLAPSED_COUNT,
  MATCH_RATINGS_TEXTS,
  formatMatchRatingDate,
  formatMatchRatingValue,
  isNewFormula,
  matchRatingsModel,
  sortMatchRatings,
} from "./matchRatings.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function rating(day: number, overrides: Partial<AthleteCardMatchRating> = {}): AthleteCardMatchRating {
  return {
    fixtureId: `fx-${day}`,
    kickoffAt: `2026-11-${String(day).padStart(2, "0")}T19:45:00+00:00`,
    rating: 6.5,
    fantasyScore: 7,
    formulaVersion: "beta-v0.1",
    ...overrides,
  };
}

describe("«Voti per partita» della scheda calciatore", () => {
  it("testi uguali al sito", () => {
    assert.deepEqual(MATCH_RATINGS_TEXTS, {
      title: "Voti per partita",
      dateHeader: "Data",
      ratingHeader: "Voto",
      fantasyHeader: "Fantavoto",
      newFormulaLabel: "formula nuova",
      showAllLabel: "Mostra tutte",
    });
    assert.equal(MATCH_RATINGS_COLLAPSED_COUNT, 8);
  });

  it("data GG/MM/AAAA nel giorno di Roma, «—» se manca o non si legge", () => {
    assert.equal(formatMatchRatingDate("2026-11-29T19:45:00+00:00"), "29/11/2026");
    assert.equal(formatMatchRatingDate("2026-11-01T08:30:00Z"), "01/11/2026");
    // Mezzanotte italiana: a Roma è già il giorno dopo.
    assert.equal(formatMatchRatingDate("2026-11-29T23:30:00Z"), "30/11/2026");
    assert.equal(formatMatchRatingDate(null), "—");
    assert.equal(formatMatchRatingDate(undefined), "—");
    assert.equal(formatMatchRatingDate("non è una data"), "—");
  });

  it("voto e fantavoto con due decimali e la virgola, «—» se mancano", () => {
    assert.equal(formatMatchRatingValue(6.5), "6,50");
    assert.equal(formatMatchRatingValue(7.25), "7,25");
    assert.equal(formatMatchRatingValue(0), "0,00");
    assert.equal(formatMatchRatingValue(null), "—");
    assert.equal(formatMatchRatingValue(undefined), "—");
    assert.equal(formatMatchRatingValue(Number.NaN), "—");
  });

  it("l'etichetta «formula nuova» compare solo se la formula non è beta-v0.1", () => {
    assert.equal(BASE_RATING_FORMULA_VERSION, "beta-v0.1");
    assert.equal(isNewFormula("beta-v0.1"), false);
    assert.equal(isNewFormula("beta-v0.2"), true);
    assert.equal(isNewFormula("qualunque-altra"), true);
    // Un server più vecchio non manda la formula: niente etichetta.
    assert.equal(isNewFormula(undefined), false);
    assert.equal(isNewFormula(null), false);
    assert.equal(isNewFormula(""), false);
  });

  it("dalla più recente, anche se il server le manda in disordine; senza data in fondo", () => {
    const sorted = sortMatchRatings([rating(3), rating(20), rating(9, { kickoffAt: null }), rating(12)]);
    assert.deepEqual(
      sorted.map((entry) => entry.fixtureId),
      ["fx-20", "fx-12", "fx-3", "fx-9"],
    );
    // A parità di data resta l'ordine ricevuto.
    const same = sortMatchRatings([rating(5, { fixtureId: "a" }), rating(5, { fixtureId: "b" })]);
    assert.deepEqual(
      same.map((entry) => entry.fixtureId),
      ["a", "b"],
    );
  });

  it("non cambia l'elenco ricevuto", () => {
    const input = [rating(3), rating(20)];
    sortMatchRatings(input);
    assert.deepEqual(
      input.map((entry) => entry.fixtureId),
      ["fx-3", "fx-20"],
    );
  });

  it("senza elenco o con elenco vuoto non c'è la sezione", () => {
    assert.equal(matchRatingsModel(undefined), null);
    assert.equal(matchRatingsModel(null), null);
    assert.equal(matchRatingsModel([]), null);
    assert.equal(matchRatingsModel([], { expanded: true }), null);
  });

  it("una riga: data, voto, fantavoto e frase per il lettore di schermo", () => {
    const model = matchRatingsModel([rating(29, { rating: 6.5, fantasyScore: 7.5 })]);
    assert.ok(model);
    assert.equal(model.total, 1);
    assert.equal(model.hiddenCount, 0);
    assert.equal(model.showAllVisible, false);
    assert.deepEqual(model.rows[0], {
      key: "fx-29-0",
      dateText: "29/11/2026",
      ratingText: "6,50",
      fantasyText: "7,50",
      newFormula: false,
      accessibilityLabel: "29/11/2026, voto 6,50, fantavoto 7,50",
    });
  });

  it("partita senza nostro voto: «—» e nessun errore", () => {
    const model = matchRatingsModel([rating(29, { rating: null, fantasyScore: null, kickoffAt: null })]);
    assert.ok(model);
    assert.equal(model.rows[0]?.dateText, "—");
    assert.equal(model.rows[0]?.ratingText, "—");
    assert.equal(model.rows[0]?.fantasyText, "—");
  });

  it("formula diversa: la riga ha l'etichetta, anche per il lettore di schermo, senza nome tecnico", () => {
    const model = matchRatingsModel([
      rating(29, { formulaVersion: "beta-v0.2" }),
      rating(22, { formulaVersion: "beta-v0.1" }),
    ]);
    assert.ok(model);
    assert.equal(model.rows[0]?.newFormula, true);
    assert.equal(model.rows[1]?.newFormula, false);
    assert.equal(model.rows[0]?.accessibilityLabel, "29/11/2026, voto 6,50, fantavoto 7,00, formula nuova");
    for (const row of model.rows) {
      assert.ok(!/beta|v0\./.test(JSON.stringify(row)), "il nome tecnico della formula non si mostra");
    }
  });

  it("fino a 8 partite si vedono tutte, senza «Mostra tutte»", () => {
    const eight = Array.from({ length: 8 }, (_, index) => rating(index + 1));
    const model = matchRatingsModel(eight);
    assert.ok(model);
    assert.equal(model.rows.length, 8);
    assert.equal(model.showAllVisible, false);
    assert.equal(model.hiddenCount, 0);
  });

  it("più di 8 partite: le ultime 8 e «Mostra tutte»; toccato, tutte", () => {
    const twelve = Array.from({ length: 12 }, (_, index) => rating(index + 1));
    const collapsed = matchRatingsModel(twelve);
    assert.ok(collapsed);
    assert.equal(collapsed.rows.length, 8);
    assert.equal(collapsed.total, 12);
    assert.equal(collapsed.hiddenCount, 4);
    assert.equal(collapsed.showAllVisible, true);
    assert.equal(collapsed.showAllA11yLabel, "Mostra tutte le 12 partite");
    // Sono le 8 più recenti (le giornate 12... 5), la più recente per prima.
    assert.equal(collapsed.rows[0]?.dateText, "12/11/2026");
    assert.equal(collapsed.rows[7]?.dateText, "05/11/2026");

    const expanded = matchRatingsModel(twelve, { expanded: true });
    assert.ok(expanded);
    assert.equal(expanded.rows.length, 12);
    assert.equal(expanded.hiddenCount, 0);
    assert.equal(expanded.showAllVisible, false);
    assert.equal(expanded.rows[11]?.dateText, "01/11/2026");
  });

  it("le chiavi delle righe sono tutte diverse anche con la stessa partita ripetuta", () => {
    const model = matchRatingsModel([rating(5, { fixtureId: "x" }), rating(5, { fixtureId: "x" })]);
    assert.ok(model);
    assert.equal(new Set(model.rows.map((row) => row.key)).size, 2);
  });
});

describe("scheda calciatore dell'app: la sezione sta prima della carriera", () => {
  it("AthleteCard mette «Voti per partita» prima della «Carriera» e legge seasonStats.matchRatings", () => {
    const card = read("./AthleteCard.tsx");
    const section = card.indexOf("<MatchRatingsSection");
    const career = card.indexOf('testID="athlete-card-career"');
    assert.ok(section > 0 && career > 0);
    assert.ok(section < career, "i voti per partita vengono prima della carriera");
    assert.ok(/ratings=\{card\.seasonStats\?\.matchRatings\}/.test(card));
  });

  it("la sezione usa i colori del tema, un pulsante alto almeno 44 dp e niente numberOfLines", () => {
    const source = read("./MatchRatingsSection.tsx");
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(source), "nessun colore scritto a mano");
    assert.ok(!/numberOfLines/.test(source), "il testo non si taglia");
    assert.ok(/minHeight: MIN_TOUCH_TARGET_DP/.test(source), "«Mostra tutte» alto 44 dp");
    assert.ok(/lazyStyles\(/.test(source));
    assert.ok(/testID="athlete-card-match-ratings"/.test(source));
  });
});
