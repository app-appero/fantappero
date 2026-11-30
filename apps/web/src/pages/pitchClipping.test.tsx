import type { H2HPlayerScore, H2HSideLineup } from "@fantappero/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import stylesCss from "../styles.css?raw";
import { SideBlock } from "./MatchupDetailPage";

// Rosario, 30/11, sito da telefono (~390 px), «Titolari» di uno scontro: icone di bonus e malus tagliate
// dal bordo alto del campo e nomi lunghi («D. Calvert-Lewin», «K. D. Bruyne») tagliati ai lati.
// Le misure vere (riquadri in Chromium) e la geometria stanno nei test di `packages/ui`
// (`FootballPitch.layout.test.tsx`); qui si prova la pagina dello scontro e che il CSS del sito non
// rimetta le vecchie misure (posizione dello slot, larghezza fissa della pillola, nome senza puntini).

function player(overrides: Partial<H2HPlayerScore> & Pick<H2HPlayerScore, "athleteId" | "name">): H2HPlayerScore {
  return {
    role: "C",
    fantasyScore: 6.5,
    fixtureStatusLabel: "Terminata",
    scoreFinal: true,
    isEffectiveStarter: true,
    isBench: false,
    ...overrides,
  };
}

const MANY_ICONS: H2HPlayerScore["bonusMalus"] = [
  { id: "goal", count: 2, unit_value: 3, contribution: 6 },
  { id: "assist", count: 1, unit_value: 1, contribution: 1 },
  { id: "yellow_card", count: 1, unit_value: -0.5, contribution: -0.5 },
  { id: "red_card", count: 1, unit_value: -1, contribution: -1 },
];

/** 3-5-2: la riga da 5 è la più stretta; due attaccanti con 4-5 icone e nomi lunghi. */
function side352(): H2HSideLineup {
  const starters: H2HPlayerScore[] = [
    player({ athleteId: "gk", name: "Gianluigi Donnarumma", role: "P" }),
    player({ athleteId: "d1", name: "Trent Alexander-Arnold", role: "D" }),
    player({ athleteId: "d2", name: "Alessandro Bastoni", role: "D" }),
    player({ athleteId: "d3", name: "Gleison Bremer", role: "D" }),
    player({ athleteId: "c1", name: "Kevin De Bruyne", fantasyScore: null }),
    player({ athleteId: "c2", name: "Nicolo Barella" }),
    player({ athleteId: "c3", name: "Khvicha Kvaratskhelia" }),
    player({ athleteId: "c4", name: "Hakan Calhanoglu" }),
    player({ athleteId: "c5", name: "Matteo Palestra" }),
    player({ athleteId: "a1", name: "Dominic Calvert-Lewin", role: "A", bonusMalus: MANY_ICONS, substitutedOutMinute: 80 }),
    player({ athleteId: "a2", name: "Lautaro Martinez", role: "A", bonusMalus: MANY_ICONS }),
  ];
  return {
    fantasyTeamId: "t",
    teamName: "Casa FC",
    displayName: "Marco",
    module: "3-5-2",
    lineupSource: "effective",
    totalScore: 70,
    fantasyGoals: 2,
    starters,
    bench: [],
  };
}

describe("Scontro: nomi lunghi e icone sul campo non escono dal bordo (Rosario, 30/11)", () => {
  const html = renderToStaticMarkup(createElement(SideBlock, { side: side352(), title: "home" }));
  const styleOf = (athleteId: string) =>
    html.match(new RegExp(`class="fa-pitch__slot" style="([^"]*)"><div class="[^"]*" data-testid="pitch-player-${athleteId}"`))?.[1] ?? "";

  it("la riga da 5 ha 19 % a testa, le colonne laterali di 3 il doppio della distanza dal bordo", () => {
    for (const id of ["c1", "c2", "c3", "c4", "c5"]) {
      expect(styleOf(id), id).toMatch(/--fa-pitch-w:19(?:;|$)/);
    }
    // Attaccanti a 12 % e 88 %: 24 % di larghezza (2 × 12), non i 5,8 rem fissi di prima.
    expect(styleOf("a1")).toMatch(/--fa-pitch-w:24(?:;|$)/);
    expect(styleOf("a2")).toMatch(/--fa-pitch-w:24(?:;|$)/);
    expect(styleOf("a1")).toContain("--fa-pitch-x:12%");
    expect(styleOf("a1")).toContain("--fa-pitch-y:10%");
  });

  it("il nome intero è nel title e il testo visibile resta «D. Calvert-Lewin», «K. D. Bruyne»", () => {
    expect(html).toContain('title="Dominic Calvert-Lewin"');
    expect(html).toContain('title="Kevin De Bruyne"');
    const text = html.replace(/<[^>]+>/g, "");
    expect(text).toContain("D. Calvert-Lewin");
    expect(text).toContain("K. D. Bruyne");
  });

  it("le icone ci sono tutte (quattro tipi più l'uscita dal campo) e stanno nella pillola del giocatore", () => {
    const pill = html.match(/data-testid="pitch-player-a1">(.*?)<span class="fa-pitch-player__name"/)?.[1] ?? "";
    for (const kind of ["goal", "assist", "yellowCard", "redCard", "substitutionOut"]) {
      expect(pill, kind).toContain(`event-badge-${kind}`);
    }
    expect(pill.startsWith('<div class="fa-pitch-player__badges">')).toBe(true);
  });
});

describe("CSS del sito: non rimette le misure che tagliavano il campo", () => {
  const rules = [...stylesCss.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
    selector: (match[1] ?? "").trim(),
    body: match[2] ?? "",
  }));

  it("nessuna regola di styles.css tocca lo slot del campo", () => {
    expect(rules.filter((rule) => rule.selector.includes(".fa-pitch__slot"))).toEqual([]);
  });

  it("nessuna regola di styles.css cambia larghezza, posizione o taglio del nome e delle icone", () => {
    const geometry = /(?:^|[;\s])(?:width|max-width|min-width|position|overflow|text-overflow|white-space|transform|top|bottom|left|right)\s*:/;
    const touching = rules.filter(
      (rule) =>
        /\.fa-pitch-player__(?:name|badges|initials)/.test(rule.selector) ||
        /(?:^|,)\s*(?:[^,]*\s)?\.fa-pitch-player(?![\w-])(?!:)/.test(rule.selector.replace(/\.fa-pitch-player--gk/g, "")),
    );
    for (const rule of touching) {
      expect(rule.body, rule.selector).not.toMatch(geometry);
    }
  });
});
