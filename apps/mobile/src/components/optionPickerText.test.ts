import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { optionPickerText } from "./optionPickerText.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("OptionPicker: parte piccola sulla stessa riga", () => {
  it("il testo intero unisce titolo e parte piccola", () => {
    assert.equal(
      optionPickerText({ label: "Giornata 2", secondary: "Turno europeo 13 (In corso)" }),
      "Giornata 2 · Turno europeo 13 (In corso)",
    );
    assert.equal(optionPickerText({ label: "Giornata 2" }), "Giornata 2");
  });

  it("la voce ha il campo secondary, in carattere piccolo e al più su due righe", () => {
    const source = read("./OptionPicker.tsx");
    assert.match(source, /secondary\?: string/);
    assert.match(source, /secondaryText: \{\s*fontSize: typography\.fontSize\.xs/);
    // Trigger e voci: al più due righe, così il motivo del turno saltato si legge.
    assert.match(source, /styles\.triggerPlaceholder\} numberOfLines=\{2\}/);
    assert.match(source, /numberOfLines=\{option\.secondary \? 2 : undefined\}/);
  });

  it("Formazione, Turni europei e Calendario fantallenatori usano secondary", () => {
    assert.match(read("../screens/FormationScreen.tsx"), /\.\.\.formationTurnOption\(/);
    assert.match(read("../screens/MatchdayScreen.tsx"), /\.\.\.europeanTurnOption\(/);
    const h2h = read("../screens/matchday/MatchdayH2HPanel.tsx");
    assert.match(h2h, /secondary: option\.secondary/);
    assert.match(h2h, /h2hRoundOptions\(calendar\)/);
    assert.doesNotMatch(h2h, /lega creata dopo/);
  });
});
