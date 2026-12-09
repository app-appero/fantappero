import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { contrastRatio, schemeColors } from "../theme/tokenContrast.mjs";
import { STANDING_RECORD_COLORS, standingCurrentRowFill } from "./standingRecordColors.ts";

/**
 * Classifica, scheda evidenziata del giocatore («tu»): ripasso del design sul 1.6 (2/12/2026).
 * Il fondo era un `rgba(79, 92, 245, 0.22)` semitrasparente su una scheda con ombra (`elevation`,
 * scelta di stile 5): su Android l'ombra traspariva e dentro la scheda compariva un rettangolo più
 * chiaro che non seguiva il raggio. Ora il fondo è un colore PIENO (il velo già mescolato col fondo
 * della scheda), sull'intera scheda: stesso raggio, nessuno sbordo, stessa altezza e area di tocco.
 */
const screen = readFileSync(new URL("../screens/StandingsScreen.tsx", import.meta.url), "utf8");

/** Il corpo di uno stile di `StandingsScreen` (`  nome: {` … prima `}` alla stessa indentazione). */
function styleBlock(name: string): string {
  const start = screen.indexOf(`\n  ${name}: {`);
  assert.ok(start >= 0, `stile ${name} non trovato`);
  const end = screen.indexOf("\n  },", start);
  return screen.slice(start, end);
}

describe("Classifica: fondo pieno della scheda «tu»", () => {
  it("standingCurrentRowFill mescola il velo col fondo della scheda e dà un colore pieno #rrggbb", () => {
    // Velo indaco 22 % sul bianco (chiaro) e sul blu notte della scheda scura (#141a36).
    assert.equal(standingCurrentRowFill("#ffffff"), "#d8dbfd");
    assert.equal(standingCurrentRowFill("#141a36"), "#212960");
    for (const base of ["#ffffff", "#141a36", "#f2f6f8", "#000000"]) {
      assert.match(standingCurrentRowFill(base), /^#[0-9a-f]{6}$/);
    }
    // Non è mai identico al fondo di partenza: la scheda «tu» si distingue nei due temi.
    assert.notEqual(standingCurrentRowFill("#ffffff"), "#ffffff");
    assert.notEqual(standingCurrentRowFill("#141a36"), "#141a36");
  });

  it("la riga e il podio «tu» usano il colore pieno e nessun fondo semitrasparente", () => {
    for (const name of ["rowCurrent", "podiumCurrent"]) {
      const block = styleBlock(name);
      assert.ok(/backgroundColor: standingCurrentRowFill\(colors\.backgroundElevated\)/.test(block), name);
      assert.ok(!/rgba\(/.test(block), `${name}: niente rgba`);
    }
    // Nessuna scheda della Classifica (con ombra) ha un fondo semitrasparente.
    assert.ok(!/backgroundColor: "rgba\(/.test(screen), "la Classifica non ha fondi rgba");
  });

  it("l'intera scheda cambia colore, ma raggio, bordo, padding e area di tocco restano quelli della scheda normale", () => {
    const row = styleBlock("row");
    assert.ok(/\.\.\.cardShape\(\)/.test(row), "stesso raggio 24 e stessa ombra delle altre schede");
    assert.ok(/backgroundColor: colors\.backgroundElevated/.test(row));
    const current = styleBlock("rowCurrent");
    const keys = [...current.matchAll(/^\s{4}(\w+):/gm)].map((match) => match[1]);
    assert.deepEqual(keys.sort(), ["backgroundColor", "borderColor"], "solo colori: niente misure");
    // La riga evidenziata è la STESSA vista della riga normale (nessun riquadro in più dentro la scheda).
    assert.ok(/const rowStyle = \[styles\.row, row\.isCurrentUser \? styles\.rowCurrent : null\];/.test(screen));
    assert.ok(/style=\{rowStyle\}/.test(screen) && /<View key=\{row\.fantasyTeamId\} style=\{rowStyle\}/.test(screen));
    const podium = styleBlock("podiumCurrent");
    assert.deepEqual([...podium.matchAll(/^\s{4}(\w+):/gm)].map((match) => match[1]), ["backgroundColor"]);
  });

  it("nei due temi il testo della scheda «tu» fa almeno 4,5:1 sul colore pieno (nome, posizione, etichette, V · N · P)", () => {
    for (const scheme of ["light", "dark"] as const) {
      const colors = schemeColors(scheme);
      const fill = standingCurrentRowFill(colors.backgroundElevated!);
      for (const token of ["foreground", "foregroundMuted"] as const) {
        const ratio = contrastRatio(colors[token]!, fill);
        assert.ok(ratio >= 4.5, `${scheme} ${token} su ${fill}: ${ratio.toFixed(2)}:1`);
      }
      for (const [name, color] of Object.entries(STANDING_RECORD_COLORS[scheme])) {
        const ratio = contrastRatio(color, fill);
        assert.ok(ratio >= 4.5, `${scheme} ${name} ${color} su ${fill}: ${ratio.toFixed(2)}:1`);
      }
    }
  });
});
