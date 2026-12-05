import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

/**
 * «✕» dei fogli dal basso («Le tue leghe», «Altre azioni»): bersaglio da 44×44 con lo stile comune
 * `closeIconButtonStyle`, non più 17×24 con `hitSlop` (QA 5/12). Il test legge i sorgenti perché le
 * viste di React Native non girano in `node:test`.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("«✕» dei fogli dal basso da 44 dp", () => {
  it("lo stile comune è 44×44", () => {
    const source = read("theme/buttonStyle.ts");
    assert.match(source, /export function closeIconButtonStyle/);
    assert.match(source, /width: 44,\s*height: 44/);
  });

  it("i due fogli usano lo stile comune e non più hitSlop", () => {
    for (const file of ["components/LeagueSelector.tsx", "screens/formation/FormationParts.tsx"]) {
      const source = read(file);
      assert.match(source, /closeIconButtonStyle\(\)/, file);
      assert.doesNotMatch(source, /accessibilityLabel="Chiudi"[^>]*hitSlop=\{12\}/, file);
    }
  });
});
