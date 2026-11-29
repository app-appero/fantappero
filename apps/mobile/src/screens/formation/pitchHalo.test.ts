import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { palette } from "../../../../../packages/ui/src/tokens/palette.ts";
import {
  DOUBT_LABEL,
  DOUBT_LABEL_BG,
  HALO_COLOR,
  LABEL_BG,
  LABEL_TEXT,
  NO_INFO_LABEL,
  PITCH_HALO_LEGEND,
  haloToneOf,
  isProbableDoubt,
  pitchHalo,
} from "./pitchHalo.ts";

describe("pitchHalo (Rosario, 27/11)", () => {
  it("senza dato della formazione probabile l'alone è neutro, non assente", () => {
    assert.equal(pitchHalo(null), "none");
    assert.equal(pitchHalo(undefined), "none");
  });

  it("con il dato resta il colore di sempre", () => {
    for (const tone of ["starter", "bench", "expelled", "unavailable", "doubt"] as const) {
      assert.equal(pitchHalo(tone), tone);
    }
  });

  it("l'alone neutro ha un colore suo, diverso dal grigio dell'indisponibile", () => {
    assert.notEqual(HALO_COLOR.none, HALO_COLOR.unavailable);
  });

  it("la legenda ha la voce «Nessuna informazione», come sul sito", () => {
    assert.deepEqual(
      PITCH_HALO_LEGEND.map((item) => item.halo),
      ["starter", "bench", "expelled", "unavailable", "doubt", "none"],
    );
    assert.equal(PITCH_HALO_LEGEND.at(-1)?.label, NO_INFO_LABEL);
    assert.equal(NO_INFO_LABEL, "Nessuna informazione");
  });
});

/** Contrasto WCAG, come `packages/ui/src/accessibility/contrast.ts`. */
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

describe("alone «In dubbio» (Rosario, 28/11)", () => {
  it("l'«in dubbio» del server è arancione, gli assenti certi no", () => {
    assert.equal(haloToneOf({ probableHint: "unavailable", probableAbsence: "injured", probableDoubt: true }), "doubt");
    assert.equal(haloToneOf({ probableHint: "unavailable", probableAbsence: "injured" }), "unavailable");
    assert.equal(
      haloToneOf({ probableHint: "unavailable", probableAbsence: "suspended", probableDoubt: true }),
      "expelled",
    );
    assert.equal(haloToneOf({ probableHint: "unavailable", probableDoubt: true, selectionBlocked: true }), "unavailable");
    assert.equal(isProbableDoubt({ probableHint: "starter", probableDoubt: true }), false);
  });

  it("stesso arancione e stessa voce del sito", () => {
    assert.equal(HALO_COLOR.doubt, "#ea580c");
    assert.equal(DOUBT_LABEL, "In dubbio");
    const labels = PITCH_HALO_LEGEND.map((item) => item.label);
    assert.equal(labels.indexOf("In dubbio"), labels.indexOf("Indisponibile") + 1);
  });

  it("si vede sugli sfondi chiari e scuri dell'app e si distingue dal giallo", () => {
    // Sfondi dell'app: tema scuro (pitch800/900/700) e chiaro (cloud50/100, bianco).
    for (const background of ["#0a0f22", "#080c1c", "#141a36", "#f2f6f8", "#e8eef2", "#ffffff"]) {
      assert.ok(contrast(HALO_COLOR.doubt, background) >= 3, `arancione su ${background}`);
    }
    assert.ok(contrast(HALO_COLOR.doubt, HALO_COLOR.bench) >= 2, "arancione e giallo distinti");
    assert.ok(contrast("#ffffff", DOUBT_LABEL_BG) >= 4.5, "nome bianco sull'arancione");
  });
});

// QA 29/11: il nome del giocatore in campo, sul suo fondo colorato, deve fare almeno 4,5:1 (WCAG AA)
// nel tema scuro e nel chiaro, per ogni stato. Prima: «Possibile panchina» (bianco su #ca8a04) 2,94:1
// e «Titolare probabile» (bianco su #0b8a6b) 4,32:1. Gli aloni e la legenda non cambiano.
describe("contrasto del nome di ogni stato (QA 29/11)", () => {
  const STATES = ["starter", "bench", "expelled", "unavailable", "doubt"] as const;

  it("il testo del nome si legge sul suo fondo, in ogni stato (almeno 4,5:1)", () => {
    for (const state of STATES) {
      const ratio = contrast(LABEL_TEXT[state], LABEL_BG[state]);
      assert.ok(ratio >= 4.5, `${state}: ${LABEL_TEXT[state]} su ${LABEL_BG[state]} = ${ratio.toFixed(2)}`);
    }
  });

  it("i vecchi colori non bastavano (la prova serve davvero)", () => {
    assert.ok(contrast("#ffffff", "#ca8a04") < 3, "possibile panchina, bianco su ambra");
    assert.ok(contrast("#ffffff", "#0b8a6b") < 4.5, "titolare probabile, bianco su verde di prima");
  });

  it("nome senza stato (fondo scuro semitrasparente sul prato dei due temi)", () => {
    // `label` in FormationParts: rgba(8,12,30,0.8) sul prato; tema scuro field800, chiaro fieldLight800.
    const over = (field: string): string => {
      const mixed = [8, 12, 30].map((channel, index) => {
        const under = parseInt(field.slice(1 + index * 2, 3 + index * 2), 16);
        return Math.round(channel * 0.8 + under * 0.2);
      });
      return `#${mixed.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    };
    for (const field of [palette.field800, palette.field700, palette.fieldLight800, palette.fieldLight700]) {
      assert.ok(contrast("#ffffff", over(field)) >= 4.5, `bianco sul nome senza stato su ${field}`);
    }
    // Voto «s.v.» (fondo viola) e nome della casella scelta (colore del marchio), bianco sopra.
    assert.ok(contrast("#ffffff", "#7c3aed") >= 4.5, "nome senza voto");
    assert.ok(contrast("#ffffff", palette.brand500) >= 4.5, "casella scelta");
  });

  it("verde e ambra restano verde e ambra, i quattro stati restano distinti", () => {
    assert.equal(new Set(STATES.map((state) => LABEL_BG[state])).size, STATES.length);
    const rgb = (hex: string) => [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
    const [sr = 0, sg = 0, sb = 0] = rgb(LABEL_BG.starter);
    assert.ok(sg > sr && sg > sb, "titolare probabile: verde");
    const [br = 0, bg = 0, bb = 0] = rgb(LABEL_BG.bench);
    assert.ok(br > bg && bg > bb, "possibile panchina: ambra");
    // Gli aloni (e quindi la legenda) sono quelli di prima.
    assert.equal(HALO_COLOR.starter, "#22c55e");
    assert.equal(HALO_COLOR.bench, "#facc15");
    assert.equal(HALO_COLOR.expelled, "#ef4444");
    assert.equal(HALO_COLOR.unavailable, "#9ca3af");
    assert.equal(HALO_COLOR.doubt, "#ea580c");
  });

  it("sono gli stessi colori del sito (layout.css e tokens.css)", () => {
    const ui = (name: string) =>
      readFileSync(fileURLToPath(new URL(`../../../../../packages/ui/src/css/${name}`, import.meta.url)), "utf8");
    const layout = ui("layout.css");
    const tokens = ui("tokens.css");
    assert.match(tokens, new RegExp(`--fa-halo-starter-strong:\\s*${LABEL_BG.starter};`));
    assert.match(tokens, new RegExp(`--fa-halo-bench-text:\\s*${LABEL_TEXT.bench};`));
    assert.match(
      layout,
      new RegExp(`\\.fa-pitch-player--probable \\.fa-pitch-player__name\\s*\\{\\s*background:\\s*var\\(--fa-halo-starter-strong, ${LABEL_BG.starter}\\)`),
    );
    assert.match(
      layout,
      new RegExp(`\\.fa-pitch-player--bench \\.fa-pitch-player__name\\s*\\{\\s*background:\\s*${LABEL_BG.bench};\\s*color:\\s*var\\(--fa-halo-bench-text, ${LABEL_TEXT.bench}\\)`),
    );
  });

  it("la schermata usa i colori condivisi, senza i vecchi scritti a mano", () => {
    const parts = readFileSync(fileURLToPath(new URL("./FormationParts.tsx", import.meta.url)), "utf8");
    assert.doesNotMatch(parts, /#0b8a6b/);
    assert.doesNotMatch(parts, /bench: "#ca8a04"/);
    assert.match(parts, /TONE_LABEL_BG: Record<ProbableTone, string> = LABEL_BG/);
    assert.match(parts, /color: TONE_LABEL_TEXT\[slot\.probableState\]/);
  });
});

