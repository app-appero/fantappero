import type { H2HPlayerScore, H2HSideLineup } from "@fantappero/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SideBlock } from "./MatchupDetailPage";
import { RosterVersus } from "./MatchupSideParts";

function player(overrides: Partial<H2HPlayerScore> & Pick<H2HPlayerScore, "athleteId" | "name">): H2HPlayerScore {
  return {
    role: "D",
    fantasyScore: null,
    fixtureStatusLabel: "Terminata",
    scoreFinal: true,
    isEffectiveStarter: true,
    isBench: false,
    ...overrides,
  };
}

function side(overrides: Partial<H2HSideLineup> = {}): H2HSideLineup {
  return {
    fantasyTeamId: "team-a",
    teamName: "Casa FC",
    displayName: "Marco",
    module: "4-3-3",
    lineupSource: "effective",
    totalScore: 13.5,
    fantasyGoals: 0,
    starters: [
      player({
        athleteId: "out",
        name: "Bastoni",
        isEffectiveStarter: false,
        replacedByAthleteId: "in",
        replacedByName: "Darmian",
      }),
      player({ athleteId: "s2", name: "Acerbi", fantasyScore: 6 }),
    ],
    bench: [
      player({
        athleteId: "in",
        name: "Darmian",
        fantasyScore: 7.5,
        isBench: true,
        enteredForAthleteId: "out",
        enteredForName: "Bastoni",
      }),
      player({ athleteId: "unused", name: "De Vrij", fantasyScore: 9, isBench: true, isEffectiveStarter: false }),
    ],
    ...overrides,
  };
}

describe("Scontro: l'alone delle formazioni probabili solo prima del voto (Rosario, 30/11)", () => {
  // Tutti hanno il suggerimento «titolare probabile» del server: conta solo se hanno già un voto.
  const prob = { probableHint: "starter" as const };
  const pending = { fantasyScore: null, fixtureStatusLabel: "Da giocare", scoreFinal: false };
  const starters = [
    player({ athleteId: "voted", name: "Con Voto", role: "P", fantasyScore: 7, ...prob }),
    player({ athleteId: "live", name: "Voto Live", role: "D", fantasyScore: 6.5, fixtureStatusLabel: "LIVE", scoreFinal: false, ...prob }),
    player({ athleteId: "prov", name: "Provvisorio", role: "D", fantasyScore: null, fixtureStatusLabel: "LIVE", scoreFinal: false, ...prob }),
    player({ athleteId: "sv", name: "Senza Voto", role: "C", fantasyScore: null, ...prob }),
    player({ athleteId: "wait", name: "In Attesa", role: "C", ...pending, ...prob }),
    player({ athleteId: "bench", name: "Panchina Prob", role: "A", ...pending, probableHint: "bench" }),
    player({ athleteId: "nodata", name: "Senza Dati", role: "A", ...pending }),
  ];
  const pitchClass = (html: string, athleteId: string) =>
    html.match(new RegExp(`class="([^"]*)"[^>]*data-testid="pitch-player-${athleteId}"`))?.[1] ?? "";

  it("sul campo: nessun alone per chi ha voto finale, voto live, 6 provvisorio o S.V.", () => {
    const html = renderToStaticMarkup(
      createElement(SideBlock, { side: side({ module: "2-2-2", starters, bench: [] }), title: "home" }),
    );
    for (const id of ["voted", "live", "prov", "sv"]) {
      expect(pitchClass(html, id), id).toContain("fa-pitch-player ");
      expect(pitchClass(html, id), id).not.toMatch(/fa-pitch-player--(probable|bench|expelled|unavailable|doubt)/);
    }
    // Il resto dei segni del voto non cambia.
    expect(pitchClass(html, "voted")).toContain("fa-pitch-player--final");
    expect(pitchClass(html, "live")).toContain("fa-pitch-player--live");
    expect(pitchClass(html, "sv")).toContain("fa-pitch-player--sv");
  });

  it("sul campo: chi non è ancora sceso in campo ha l'alone di prima, chi non ha dati nessuno", () => {
    const html = renderToStaticMarkup(
      createElement(SideBlock, { side: side({ module: "2-2-2", starters, bench: [] }), title: "home" }),
    );
    expect(pitchClass(html, "wait")).toContain("fa-pitch-player--probable");
    expect(pitchClass(html, "bench")).toContain("fa-pitch-player--bench");
    expect(pitchClass(html, "nodata")).not.toMatch(/fa-pitch-player--(probable|bench|expelled|unavailable|doubt)/);
  });

  it("nelle liste la regola era già questa: l'alone resta solo per chi non ha il voto", () => {
    const html = renderToStaticMarkup(
      createElement(RosterVersus, { home: side({ starters, bench: [] }), away: side({ starters: [], bench: [] }) }),
    );
    const rowClass = (id: string) =>
      html.match(new RegExp(`class="([^"]*)"[^>]*data-testid="matchup-versus-player-${id}"`))?.[1] ?? "";
    for (const id of ["voted", "live", "prov", "sv", "nodata"]) {
      expect(rowClass(id), id).not.toContain("fa-mrow--tone-");
    }
    expect(rowClass("wait")).toContain("fa-mrow--tone-starter");
    expect(rowClass("bench")).toContain("fa-mrow--tone-bench");
  });
});

describe("Scontro: sostituzioni automatiche a turno concluso (QA 24-25/11)", () => {
  it("sotto il campo mostra chi è entrato e per chi, col suo voto", () => {
    const html = renderToStaticMarkup(createElement(SideBlock, { side: side(), title: "home" }));
    expect(html).toContain("Entrati dalla panchina");
    expect(html).toContain('data-testid="matchup-auto-subs-home"');
    expect(html).toContain('data-testid="matchup-auto-sub-in"');
    expect(html).toContain("Entrato per Bastoni");
    expect(html).toContain('data-testid="matchup-auto-sub-score-in">7,5<');
    // Il panchinaro non entrato non finisce fra i subentrati.
    expect(html).not.toContain('data-testid="matchup-auto-sub-unused"');
  });

  it("senza sostituzioni non aggiunge la sezione", () => {
    const plain = side({
      starters: [player({ athleteId: "s2", name: "Acerbi", fantasyScore: 6 })],
      bench: [player({ athleteId: "b1", name: "De Vrij", isBench: true, isEffectiveStarter: false })],
    });
    const html = renderToStaticMarkup(createElement(SideBlock, { side: plain, title: "home" }));
    expect(html).not.toContain("Entrati dalla panchina");
    expect(html).not.toContain("Entrato per");
  });

  it("squadra senza formazione: niente modulo, e a turno concluso 0 punti", () => {
    const empty = side({ module: "4-3-3", starters: [], bench: [], totalScore: null, lineupSource: "submitted" });
    const concluded = renderToStaticMarkup(createElement(SideBlock, { side: empty, title: "away", roundConcluded: true }));
    expect(concluded).not.toContain("4-3-3");
    expect(concluded).toContain("Nessuna formazione schierata: 0 punti.");
    expect(concluded).not.toContain("non ha ancora una formazione");

    const open = renderToStaticMarkup(createElement(SideBlock, { side: empty, title: "away" }));
    expect(open).toContain("Questa squadra non ha ancora una formazione per il turno.");

    const versus = renderToStaticMarkup(createElement(RosterVersus, { home: side(), away: empty }));
    expect(versus).toContain("4-3-3"); // il modulo di chi ha schierato resta
    expect(versus.match(/4-3-3/g)).toHaveLength(1);
  });

  it("nella vista affiancata il titolare resta S.V. «uscito» e il panchinaro «entrato per»", () => {
    const html = renderToStaticMarkup(createElement(RosterVersus, { home: side(), away: side({ teamName: "Ospiti" }) }));
    expect(html).toContain("Uscito (S.V.) · entra Darmian");
    expect(html).toContain("Entrato per Bastoni");
  });
});
