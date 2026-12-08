import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
// Gli stessi testi che l'app prende da `@fantappero/contracts` (qui dal sorgente).
import {
  STANDING_RECORD_LABEL,
  standingRecordA11yLabel,
  standingRecordCount,
  standingRecordValue,
} from "../../../../packages/contracts/src/standingRecord.ts";
import {
  STANDING_CURRENT_ROW_OVERLAY,
  STANDING_RECORD_COLORS,
  standingCurrentLinkColor,
  standingRecordColors,
} from "./standingRecordColors.ts";

const screen = readFileSync(new URL("../screens/StandingsScreen.tsx", import.meta.url), "utf8");
const palette = readFileSync(new URL("../../../../packages/ui/src/tokens/palette.ts", import.meta.url), "utf8");

function paletteValue(name: string): string {
  const match = new RegExp(`${name}:\\s*"(#[0-9a-fA-F]{6})"`).exec(palette);
  assert.ok(match, `${name} non trovato in palette.ts`);
  return match[1]!.toLowerCase();
}

function rgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

function overlay(base: [number, number, number]): [number, number, number] {
  const { rgb: top, alpha } = STANDING_CURRENT_ROW_OVERLAY;
  return base.map((value, i) => Math.round(top[i]! * alpha + value * (1 - alpha))) as [number, number, number];
}

describe("classifica app: V · N · P al posto di «Gare» (29/11)", () => {
  it("la scheda mostra «V · N · P» e non più «Gare»", () => {
    assert.equal(STANDING_RECORD_LABEL, "V · N · P");
    assert.ok(!/label="Gare"/.test(screen), "la casella «Gare» deve sparire");
    assert.ok(/<RecordStat row=\{row\} \/>/.test(screen), "la scheda usa la casella V · N · P");
    // Le altre tre caselle restano.
    for (const label of ["Gol fatti", "Gol subiti", "Fantapunti"]) {
      assert.ok(screen.includes(`label="${label}"`), `manca la casella «${label}»`);
    }
  });

  it("valori normali e zeri: «7 · 3 · 1» e «0 · 0 · 0»", () => {
    assert.equal(standingRecordValue({ won: 7, drawn: 3, lost: 1 }), "7 · 3 · 1");
    assert.equal(standingRecordValue({ won: 0, drawn: 0, lost: 0 }), "0 · 0 · 0");
    assert.equal(standingRecordCount(0), "0");
  });

  it("un dato mancante (null o undefined) mostra «—»", () => {
    assert.equal(standingRecordCount(null), "—");
    assert.equal(standingRecordCount(undefined), "—");
    assert.equal(standingRecordValue({ won: 4, drawn: null, lost: undefined }), "4 · — · —");
  });

  it("l'insieme ha un'etichetta per lo screen reader: «7 vinte, 3 pareggiate, 1 persa»", () => {
    assert.equal(standingRecordA11yLabel({ won: 7, drawn: 3, lost: 1 }), "7 vinte, 3 pareggiate, 1 persa");
    assert.ok(/accessible\s+accessibilityLabel=\{standingRecordA11yLabel\(row\)\}/.test(screen));
  });

  it("i colori del tema scuro sono quelli già presenti: menta di «successo», testo secondario, rosa di «Gol subiti»", () => {
    const dark = standingRecordColors("dark");
    assert.equal(dark.won, paletteValue("success500"));
    assert.equal(dark.drawn, paletteValue("slate300"));
    // Il rosa di «Gol subiti» (tema scuro) è lo stesso delle perse: sta in un solo posto.
    assert.equal(dark.lost, "#ff8fa8");
  });

  it("«Gol subiti» usa i colori delle perse, quindi leggibile anche nel tema chiaro (1/12)", () => {
    assert.ok(
      /const dangerColor = tone === "danger" \? standingRecordColors\(getActiveColorScheme\(\)\)\.lost : null;/.test(screen),
      "«Gol subiti» deve prendere il colore da standingRecordColors",
    );
    assert.ok(!/statValueDanger/.test(screen), "il vecchio colore fisso non deve tornare");
    assert.ok(contrast(rgb(standingRecordColors("light").lost), rgb("#ffffff")) >= 4.5);
  });

  it("il nome toccabile sulla scheda «tu» è almeno 4,5:1 nel tema chiaro (QA 8/12: era 4,07:1)", () => {
    const light = standingCurrentLinkColor("light");
    assert.ok(light !== null);
    assert.ok(contrast(rgb(light), overlay(rgb("#ffffff"))) >= 4.5);
    assert.equal(standingCurrentLinkColor("dark"), null);
    assert.ok(/standingCurrentLinkColor\(getActiveColorScheme\(\)\)/.test(screen), "la classifica deve usare il colore");
  });

  it("testo almeno 4,5:1 in tema scuro e chiaro, sulla scheda normale e su quella «tu»", () => {
    const backgrounds = {
      dark: rgb(paletteValue("pitch700")),
      light: rgb("#ffffff"),
    } as const;
    for (const scheme of ["dark", "light"] as const) {
      const normal = backgrounds[scheme];
      const current = overlay(normal);
      for (const [name, color] of Object.entries(STANDING_RECORD_COLORS[scheme])) {
        for (const [where, background] of [["scheda", normal], ["scheda «tu»", current]] as const) {
          const ratio = contrast(rgb(color), background);
          assert.ok(ratio >= 4.5, `${scheme} ${name} ${color} su ${where}: ${ratio.toFixed(2)}:1`);
        }
      }
    }
  });
});
