import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { contrastRatio, schemeColors } from "./tokenContrast.mjs";

/**
 * Pulsante di salvataggio della Formazione spento («Mancano 11 titolari»): ripasso del design sul
 * 1.6 (2/12/2026). Era bianco su `border` (#d3dde4 = 1,38:1) e il testo spiega perché non si può
 * salvare. Ora testo `foregroundMuted` su fondo `backgroundSubtle` (stessi colori di «Ricalcola
 * turno» spento), letti dai token dei due temi.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("pulsante spento: testo leggibile (≥ 4,5:1) in tema chiaro e scuro", () => {
  it("il testo e il fondo del pulsante spento vengono dai token e fanno almeno 4,5:1 nei due temi", () => {
    for (const scheme of ["light", "dark"] as const) {
      const c = schemeColors(scheme);
      const ratio = contrastRatio(c.foregroundMuted!, c.backgroundSubtle!);
      assert.ok(ratio >= 4.5, `${scheme}: testo spento su fondo spento ${ratio.toFixed(2)}:1`);
    }
    // Nel chiaro è esattamente il caso di «Ricalcola turno»: #4f5c78 su #e8eef2.
    const light = schemeColors("light");
    assert.equal(light.foregroundMuted, "#4f5c78");
    assert.equal(light.backgroundSubtle, "#e8eef2");
    assert.ok(contrastRatio("#4f5c78", "#e8eef2") > 5.7);
  });

  it("il vecchio caso (bianco su border) NON arriva a 4,5:1: è il difetto che si corregge", () => {
    const light = schemeColors("light");
    assert.ok(contrastRatio("#ffffff", light.border!) < 1.5, "bianco su #d3dde4");
  });

  it("il pulsante resta riconoscibile come spento: fondo e bordo diversi dal principale, e il testo sopra il fondo del suo contenitore", () => {
    for (const scheme of ["light", "dark"] as const) {
      const c = schemeColors(scheme);
      assert.notEqual(c.backgroundSubtle, c.brand, `${scheme}: il fondo spento non è quello di marca`);
      assert.notEqual(c.foregroundMuted, c.onBrand, `${scheme}: il testo spento non è il bianco del principale`);
      // L'etichetta si legge anche sul fondo della barra (backgroundElevated) in cui sta il pulsante.
      assert.ok(contrastRatio(c.foregroundMuted!, c.backgroundElevated!) >= 4.5, `${scheme}: testo spento sulla barra`);
    }
  });

  it("buttonStyle.ts offre disabledButtonStyle/disabledLabelStyle con i token, senza trasparenza", () => {
    const style = read("theme/buttonStyle.ts");
    const fn = style.slice(style.indexOf("export function disabledButtonStyle"));
    assert.ok(/backgroundColor: colors\.backgroundSubtle/.test(fn));
    assert.ok(/borderColor: colors\.borderStrong/.test(fn));
    assert.ok(/color: colors\.foregroundMuted/.test(fn));
    assert.ok(!/opacity/.test(fn), "il testo non si attenua con la trasparenza");
  });

  it("FormationScreen: «Salva formazione» spento usa lo stile spento (fondo e testo), resta non tappabile e dice «disabled»", () => {
    const screen = read("screens/FormationScreen.tsx");
    assert.ok(/saveDisabled: \{ \.\.\.disabledButtonStyle\(\) \}/.test(screen), "fondo spento dai token");
    assert.ok(/saveLabelDisabled: disabledLabelStyle\(\)/.test(screen), "testo spento dai token");
    assert.ok(!/saveDisabled: \{ backgroundColor: colors\.border \}/.test(screen), "niente più fondo = colore dei bordi");
    const start = screen.indexOf('testID="formation-save"');
    const bar = screen.slice(screen.lastIndexOf("<Pressable", start), screen.indexOf("</Pressable>", start));
    assert.ok(/disabled=\{saveDisabledNow\}/.test(bar), "non tappabile");
    assert.ok(/accessibilityState=\{\{ disabled: saveDisabledNow \}\}/.test(bar), "lo dice anche al lettore di schermo");
    assert.ok(/saveDisabledNow \? styles\.saveDisabled/.test(bar));
    // Il testo spento NON è il bianco del principale, né nel messaggio «Mancano…» né in «Salvataggio…».
    assert.ok(/saveDisabledNow \? styles\.saveLabelDisabled : styles\.buttonLabel/.test(bar));
    assert.ok(/<Text style=\{styles\.saveLabelDisabled\}>Salvataggio…<\/Text>/.test(bar));
    assert.ok(!/color=\{colors\.onBrand\}/.test(bar), "il cerchio del salvataggio non è bianco sul fondo chiaro");
    // La condizione dello spegnimento è una sola: le stesse ragioni di prima.
    assert.ok(
      /const saveDisabledNow = toolDisabled \|\| missing > 0 \|\| tacticalSaveBlocked \|\| Boolean\(replacementBanner\);/.test(screen),
    );
  });
});

describe("campo Email spento del Profilo (6/12): leggibile nel tema scuro", () => {
  it("niente trasparenza: testo e fondo dai token, almeno 4,5:1 nei due temi", () => {
    const screen = read("screens/ProfileScreen.tsx");
    const block = screen.slice(screen.indexOf("  readonly: {"), screen.indexOf("  avatarImage: {"));
    assert.ok(!/opacity/.test(block), "il campo spento non si attenua con la trasparenza");
    assert.ok(/color: colors\.foregroundMuted/.test(block));
    assert.ok(/backgroundColor: colors\.backgroundSubtle/.test(block));
    for (const scheme of ["light", "dark"] as const) {
      const c = schemeColors(scheme);
      assert.ok(contrastRatio(c.foregroundMuted!, c.backgroundSubtle!) >= 4.5, `${scheme}: Email spenta`);
    }
  });
});
