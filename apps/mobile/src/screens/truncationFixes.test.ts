import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

describe("testi tagliati sui telefoni stretti (verifica grafica del 1/12)", () => {
  it("Segnalazioni: le tre categorie non vengono più troncate e possono andare a capo", () => {
    const source = read("./FeedbackScreen.tsx");
    assert.match(source, /categoryRow: \{ flexDirection: "row", flexWrap: "wrap", gap: spacing\.xs \}/);
    assert.match(source, /categoryChip: \{ flexGrow: 1, flexShrink: 0,/);
    // L'etichetta della categoria non ha più «numberOfLines={1}».
    const chip = source.slice(source.indexOf("feedback-category-"), source.indexOf("FEEDBACK_CATEGORY_LABEL[value]"));
    assert.ok(!/numberOfLines/.test(chip), "le categorie non vanno troncate");
  });

  it("Home lega: il nome della lega sta su una riga e il carattere si riduce invece di andare a capo", () => {
    const source = read("./LeagueHomeScreen.tsx");
    assert.match(source, /style=\{styles\.heroName\} numberOfLines=\{1\} adjustsFontSizeToFit minimumFontScale=\{0\.55\}/);
  });
});
