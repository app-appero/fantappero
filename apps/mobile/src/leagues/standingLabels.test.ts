import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { statLabelForWidth } from "./standingLabels.ts";

describe("etichette della classifica sui telefoni stretti (1/12)", () => {
  it("«Fantapunti» si abbrevia sotto 380 dp (360, 375) e resta intera da 390 dp in su", () => {
    assert.equal(statLabelForWidth("Fantapunti", 360), "Fantap.");
    assert.equal(statLabelForWidth("Fantapunti", 375), "Fantap.");
    assert.equal(statLabelForWidth("Fantapunti", 390), "Fantapunti");
    assert.equal(statLabelForWidth("Fantapunti", 411), "Fantapunti");
    assert.equal(statLabelForWidth("Fantapunti", 0), "Fantapunti");
  });

  it("le altre etichette non cambiano", () => {
    assert.equal(statLabelForWidth("Gol subiti", 360), "Gol subiti");
    assert.equal(statLabelForWidth("Gol fatti", 360), "Gol fatti");
  });

  it("la tabella ha le sigle fisse (GF, GS), la riga ha l'etichetta intera per lo screen reader, il podio va su due righe", () => {
    const source = readFileSync(fileURLToPath(new URL("../screens/StandingsScreen.tsx", import.meta.url)), "utf8");
    assert.match(source, /label: "GF"/);
    assert.match(source, /label: "GS"/);
    assert.match(source, /accessibilityLabel=\{`\$\{standingLabel\(row\)\}: /);
    assert.match(source, /podiumName\} numberOfLines=\{2\}/);
  });
});
