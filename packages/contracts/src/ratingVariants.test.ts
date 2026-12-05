import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  RATING_VARIANT_RECALC_CHOICES,
  canSubmitRatingVariantChange,
  initialRatingVariantCode,
  leagueRatingVariantPath,
  ratingVariantChangeConfirmCopy,
  ratingVariantChangeConfirmation,
  ratingVariantName,
  ratingVariantRecalcChoice,
  ratingVariantSubmitLabel,
  type RatingVariant,
  type RatingVariantList,
} from "./ratingVariants.ts";

function variant(code: string, name: string): RatingVariant {
  return { code, name, summary: "s", description: "d", details: ["x"], sortOrder: 1 };
}

const list: RatingVariantList = {
  variants: [variant("variante_c", "Voti severi"), variant("formula_attuale", "Voti classici")],
  defaultCode: "variante_c",
};

describe("initialRatingVariantCode", () => {
  it("uses the current choice when it is still listed", () => {
    assert.equal(initialRatingVariantCode(list, "formula_attuale"), "formula_attuale");
  });

  it("falls back to the default, then to the first, then to null", () => {
    assert.equal(initialRatingVariantCode(list, "scomparsa"), "variante_c");
    assert.equal(initialRatingVariantCode(list), "variante_c");
    assert.equal(
      initialRatingVariantCode({ variants: list.variants, defaultCode: "altra" }),
      "variante_c",
    );
    assert.equal(initialRatingVariantCode({ variants: [], defaultCode: "x" }), null);
    assert.equal(initialRatingVariantCode(null), null);
  });
});

describe("canSubmitRatingVariantChange", () => {
  it("needs a different choice, or a recalculation of all rounds", () => {
    const base = { currentCode: "variante_c", busy: false };
    assert.equal(
      canSubmitRatingVariantChange({ ...base, selectedCode: "variante_c", mode: "from_next" }),
      false,
    );
    assert.equal(
      canSubmitRatingVariantChange({ ...base, selectedCode: "variante_c", mode: "all" }),
      true,
    );
    assert.equal(
      canSubmitRatingVariantChange({ ...base, selectedCode: "formula_attuale", mode: "from_next" }),
      true,
    );
  });

  it("is blocked while saving or without a choice", () => {
    assert.equal(
      canSubmitRatingVariantChange({
        currentCode: "a",
        selectedCode: "b",
        mode: "all",
        busy: true,
      }),
      false,
    );
    assert.equal(
      canSubmitRatingVariantChange({
        currentCode: "a",
        selectedCode: null,
        mode: "all",
        busy: false,
      }),
      false,
    );
  });
});

describe("texts", () => {
  it("has both recalculation choices, the careful one first", () => {
    assert.deepEqual(
      RATING_VARIANT_RECALC_CHOICES.map((choice) => choice.mode),
      ["from_next", "all"],
    );
    assert.match(ratingVariantRecalcChoice("all").label, /tutti i turni già finiti/i);
  });

  it("confirms the change in plain Italian for both modes", () => {
    const text = (mode: "all" | "from_next") =>
      ratingVariantChangeConfirmation({
        from: { name: "Voti classici" },
        to: { name: "Voti severi" },
        mode,
      });
    assert.match(text("all"), /da «Voti classici» a «Voti severi»/);
    assert.match(text("all"), /ricalcolati/);
    assert.match(text("from_next"), /non ancora conclusi/);
  });

  it("gives the dialog copy with the same sentence and Italian buttons", () => {
    const copy = ratingVariantChangeConfirmCopy({
      from: null,
      to: { name: "Voti severi" },
      mode: "from_next",
    });
    assert.equal(copy.title, "Cambiare la variante?");
    assert.equal(copy.confirmLabel, "Sì, cambia");
    assert.equal(copy.cancelLabel, "Annulla");
    assert.match(copy.message, /a «Voti severi»\?/);
  });

  it("builds the admin path and small labels", () => {
    assert.equal(leagueRatingVariantPath("abc"), "/leagues/abc/amministrazione/variante-voti");
    assert.equal(ratingVariantName(null), "—");
    assert.equal(ratingVariantName({ name: "Voti severi" }), "Voti severi");
    assert.equal(ratingVariantSubmitLabel(true), "Salvo…");
    assert.equal(ratingVariantSubmitLabel(false), "Cambia variante");
  });
});
