import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StandingsTable, type StandingsRow, type StandingsTableProps } from "../index.js";

const ROW: StandingsRow = {
  id: "1",
  position: 1,
  teamName: "Rivali FC",
  played: 11,
  won: 7,
  drawn: 3,
  lost: 1,
  points: 24,
  goalsFor: 21,
  goalsAgainst: 12,
  fantasyPointsFor: "820,0",
  fantasyPointsAgainst: "760,0",
};

const PROPS: StandingsTableProps = {
  caption: "Classifica lega",
  positionLabel: "Pos.",
  teamLabel: "Allenatore",
  playedLabel: "G",
  wonLabel: "V",
  drawnLabel: "N",
  lostLabel: "P",
  pointsLabel: "Pt",
  goalsLabel: "Gol fatti",
  goalsAgainstLabel: "Gol subiti",
  fantasyPointsLabel: "Fantapunti",
  rows: [ROW],
};

function render(overrides: Partial<StandingsTableProps> = {}): string {
  return renderToStaticMarkup(createElement(StandingsTable, { ...PROPS, ...overrides }));
}

/** Solo la tabella (computer), senza le schede per telefono. */
function tablePart(html: string): string {
  const start = html.indexOf('<div class="fa-table-wrap">');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start);
}

function cardsPart(html: string): string {
  const start = html.indexOf('<ul class="fa-standings-cards"');
  const end = html.indexOf("</ul>", start);
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, end);
}

function texts(fragment: string, tag: "th" | "td"): string[] {
  return [...fragment.matchAll(new RegExp(`<${tag}[^>]*>(.*?)</${tag}>`, "gs"))].map((match) =>
    match[1]!.replace(/<[^>]+>/g, "").trim(),
  );
}

describe("classifica sito: vinte, pareggiate e perse (29/11)", () => {
  describe("tabella sul computer", () => {
    it("le colonne sono in ordine G V N P Pt, poi i gol e i Fantapunti", () => {
      const head = texts(tablePart(render()), "th");
      expect(head).toEqual(["Pos.", "Allenatore", "G", "V", "N", "P", "Pt", "Gol fatti", "Gol subiti", "Fantapunti"]);
    });

    it("le tre intestazioni si leggono per esteso: «Vinte», «Pareggiate», «Perse»", () => {
      const table = tablePart(render());
      expect(table).toContain('aria-label="Vinte" title="Vinte"');
      expect(table).toContain('aria-label="Pareggiate" title="Pareggiate"');
      expect(table).toContain('aria-label="Perse" title="Perse"');
    });

    it("i numeri di V, N, P stanno dopo G e prima di Pt", () => {
      const cells = texts(tablePart(render()), "td");
      // Pos., allenatore, G, V, N, P, Pt, GF, GS, Fantapunti
      expect(cells.slice(2, 7)).toEqual(["11", "7", "3", "1", "24"]);
    });

    it("il colore è solo sui numeri (verde, grigio, rosso), non sulle intestazioni", () => {
      const table = tablePart(render());
      expect(table).toMatch(/<td class="fa-standings-rec fa-standings-rec--won">7<\/td>/);
      expect(table).toMatch(/<td class="fa-standings-rec fa-standings-rec--drawn">3<\/td>/);
      expect(table).toMatch(/<td class="fa-standings-rec fa-standings-rec--lost">1<\/td>/);
      expect(table).not.toMatch(/<th[^>]*fa-standings-rec--/);
    });

    it("gli zeri restano «0» e un dato mancante diventa «—»", () => {
      const zeros = texts(tablePart(render({ rows: [{ ...ROW, won: 0, drawn: 0, lost: 0 }] })), "td");
      expect(zeros.slice(3, 6)).toEqual(["0", "0", "0"]);
      const missing = texts(
        tablePart(render({ rows: [{ ...ROW, won: undefined, drawn: null, lost: 2 }] })),
        "td",
      );
      expect(missing.slice(3, 6)).toEqual(["—", "—", "2"]);
    });

    it("senza le tre etichette la tabella resta come prima (nessuna colonna V, N, P)", () => {
      const head = texts(
        tablePart(render({ wonLabel: undefined, drawnLabel: undefined, lostLabel: undefined })),
        "th",
      );
      expect(head).toEqual(["Pos.", "Allenatore", "G", "Pt", "Gol fatti", "Gol subiti", "Fantapunti"]);
    });
  });

  describe("schede su telefono", () => {
    it("al posto di «Gare» c'è la casella «V · N · P» con i tre numeri", () => {
      const cards = cardsPart(render());
      expect(cards).not.toContain("<dt>Gare</dt>");
      expect(cards).toContain("<dt>V · N · P</dt>");
      const values = [...cards.matchAll(/fa-standings-rec fa-standings-rec--(won|drawn|lost)">([^<]*)</g)].map(
        (match) => `${match[1]}:${match[2]}`,
      );
      expect(values).toEqual(["won:7", "drawn:3", "lost:1"]);
    });

    it("le altre caselle restano: Gol fatti, Gol subiti, Fantapunti", () => {
      const cards = cardsPart(render());
      expect(cards).toContain("<dt>Gol fatti</dt><dd>21</dd>");
      expect(cards).toContain("<dt>Gol subiti</dt><dd>12</dd>");
      expect(cards).toContain("<dt>Fantapunti</dt><dd>820,0</dd>");
    });

    it("l'insieme ha un'etichetta per lo screen reader: «7 vinte, 3 pareggiate, 1 persa»", () => {
      expect(cardsPart(render())).toContain('role="img" aria-label="7 vinte, 3 pareggiate, 1 persa"');
    });

    it("zeri e dato mancante: «0 · 0 · 0» e «—», con l'etichetta che lo dice a parole", () => {
      const zeros = cardsPart(render({ rows: [{ ...ROW, won: 0, drawn: 0, lost: 0 }] }));
      expect(zeros).toContain('aria-label="0 vinte, 0 pareggiate, 0 perse"');
      expect(zeros).toContain('fa-standings-rec--won">0<');

      const missing = cardsPart(render({ rows: [{ ...ROW, won: 7, drawn: undefined, lost: null }] }));
      expect(missing).toContain('aria-label="7 vinte, pareggiate non disponibili, perse non disponibili"');
      expect(missing).toContain('fa-standings-rec--drawn">—<');
      expect(missing).toContain('fa-standings-rec--lost">—<');
    });
  });

  describe("colori del sito", () => {
    const css = readFileSync(new URL("../css/components.css", import.meta.url), "utf8");
    const palette = readFileSync(new URL("../tokens/palette.ts", import.meta.url), "utf8");

    const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
    const luminance = (hex: string) => {
      const lin = (c: number) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      };
      const h = hex.replace("#", "");
      return 0.2126 * lin(channel(h, 0)) + 0.7152 * lin(channel(h, 2)) + 0.0722 * lin(channel(h, 4));
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    const paletteValue = (name: string) => new RegExp(`${name}:\\s*"(#[0-9a-fA-F]{6})"`).exec(palette)![1]!;

    function declared(selector: string): string {
      const escaped = selector.replace(/[.[\]"=-]/g, "\\$&");
      const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{\\s*color:\\s*([^;]+);`).exec(css);
      expect(match, `regola «${selector}» non trovata`).not.toBeNull();
      return match![1]!.trim();
    }

    // Fondi più sfavorevoli: scheda «tu» (velo azzurro-viola sul fondo della scheda) e riga «tu» della
    // tabella (due veli sovrapposti). Valori misurati in Chromium con il CSS di `vite build`.
    const DARK_BACKGROUNDS = ["#11172f", "#1d2e6d", "#262259", "#253264"];
    const LIGHT_BACKGROUNDS = ["#ffffff", "#f2f6f8", "#dfe7f7", "#e8e8f9", "#c9d2fb"];

    it("tema scuro: menta, grigio-azzurro del testo secondario e il rosa di «Gol subiti»", () => {
      expect(declared(".fa-standings-rec--won")).toBe("var(--fa-success-500)");
      expect(declared(".fa-standings-rec--drawn")).toBe("var(--fa-color-foreground-muted)");
      expect(declared(".fa-standings-rec--lost")).toBe(declared(".fa-standings-card__stat--danger dd"));
      const colors = [paletteValue("success500"), paletteValue("slate300"), declared(".fa-standings-rec--lost")];
      for (const color of colors) {
        for (const background of DARK_BACKGROUNDS) {
          expect(contrast(color, background), `${color} su ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it("tema chiaro: verde, grigio e rosso più scuri, almeno 4,5:1 anche sulla scheda e sulla riga «tu»", () => {
      const won = declared('[data-color-scheme="light"] .fa-standings-rec--won');
      const drawn = declared('[data-color-scheme="light"] .fa-standings-rec--drawn');
      const lost = declared('[data-color-scheme="light"] .fa-standings-rec--lost');
      for (const color of [won, drawn, lost]) {
        for (const background of LIGHT_BACKGROUNDS) {
          expect(contrast(color, background), `${color} su ${background}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  });
});
