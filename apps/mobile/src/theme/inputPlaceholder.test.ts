import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { inputPlaceholderColor } from "./inputPlaceholder.ts";
import { contrastRatio, schemeColors } from "./tokenContrast.mjs";

const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

/** I fondi su cui stanno i campi dell'app. */
const FIELD_BACKGROUNDS = ["background", "backgroundSubtle", "backgroundElevated"] as const;

describe("testo d'esempio dei campi: tema scuro grigio tenue, tema chiaro invariato (2/12)", () => {
  it("nel tema chiaro resta il token (grigio scuro); nel tema scuro diventa foregroundSubtle", () => {
    const light = schemeColors("light");
    const dark = schemeColors("dark");
    assert.equal(inputPlaceholderColor("light", light as never), light.inputPlaceholder);
    assert.equal(inputPlaceholderColor("dark", dark as never), dark.foregroundSubtle);
    // Il token bianco non si usa più nel tema scuro.
    assert.equal(dark.inputPlaceholder, "#ffffff");
    assert.notEqual(inputPlaceholderColor("dark", dark as never), "#ffffff");
  });

  it("tema scuro: il testo d'esempio è almeno 4,5:1 sul campo ma meno forte del testo scritto", () => {
    const dark = schemeColors("dark");
    const placeholder = inputPlaceholderColor("dark", dark as never);
    for (const name of FIELD_BACKGROUNDS) {
      const background = dark[name]!;
      const exampleRatio = contrastRatio(placeholder, background);
      const typedRatio = contrastRatio(dark.foreground!, background);
      assert.ok(exampleRatio >= 4.5, `scuro, campo ${name}: esempio ${exampleRatio.toFixed(2)}:1`);
      assert.ok(
        typedRatio - exampleRatio >= 5,
        `scuro, campo ${name}: il testo scritto (${typedRatio.toFixed(1)}:1) deve staccare dall'esempio (${exampleRatio.toFixed(1)}:1)`,
      );
    }
  });

  it("tema chiaro: il testo d'esempio resta almeno 4,5:1 e meno forte del testo scritto", () => {
    const light = schemeColors("light");
    const placeholder = inputPlaceholderColor("light", light as never);
    for (const name of FIELD_BACKGROUNDS) {
      const background = light[name]!;
      const exampleRatio = contrastRatio(placeholder, background);
      assert.ok(exampleRatio >= 4.5, `chiaro, campo ${name}: esempio ${exampleRatio.toFixed(2)}:1`);
      assert.ok(exampleRatio < contrastRatio(light.foreground!, background), `chiaro, campo ${name}`);
    }
  });

  it("AppTextInput usa la funzione e il tema attivo (e si ridisegna al cambio tema)", () => {
    const input = read("../components/AppTextInput.tsx");
    assert.match(input, /import \{ inputPlaceholderColor \} from "\.\.\/theme\/inputPlaceholder"/);
    assert.match(input, /placeholderTextColor=\{inputPlaceholderColor\(getActiveColorScheme\(\), colors\)\}/);
    assert.match(input, /useAppTheme\(\);/);
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(input), "nessun colore scritto a mano");
  });
});

describe("bollini «Media» e «Valore» (Scambi, Listone, scheda): almeno 4,5:1 nel tema chiaro", () => {
  const tags = read("../market/AthleteMarketTags.tsx");

  it("i colori del bollino vengono dai token e non sono scritti a mano", () => {
    assert.match(tags, /color: current \? colors\.success : colors\.danger/);
    assert.match(tags, /\{ color: colors\.warning \}/);
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(tags), "nessun colore scritto a mano");
  });

  it("tema chiaro: «Media» (verde), «Media» della stagione scorsa (rosso) e «Valore» (ambra) su tutti i fondi in cui stanno", () => {
    const light = schemeColors("light");
    // Fondo della pagina, delle carte, delle righe e il velo della squadra «tu».
    const backgrounds = [light.background!, light.backgroundSubtle!, light.backgroundElevated!, "#e6e9fb"];
    for (const [name, color] of [
      ["Media (stagione in corso)", light.success!],
      ["Media (stagione scorsa)", light.danger!],
      ["Valore", light.warning!],
    ] as const) {
      for (const background of backgrounds) {
        const ratio = contrastRatio(color, background);
        assert.ok(ratio >= 4.5, `${name} ${color} su ${background}: ${ratio.toFixed(2)}:1`);
      }
    }
  });

  it("tema scuro: «Media» (verde) e «Valore» (ambra) restano ben leggibili", () => {
    const dark = schemeColors("dark");
    for (const color of [dark.success!, dark.warning!]) {
      for (const name of FIELD_BACKGROUNDS) {
        assert.ok(contrastRatio(color, dark[name]!) >= 4.5, `${color} su ${name}`);
      }
    }
  });
});
