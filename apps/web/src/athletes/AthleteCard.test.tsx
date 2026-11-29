import type { AthleteCard } from "@fantappero/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AthleteCardView, AthleteName } from "./AthleteCard";

const CARD: AthleteCard = {
  athleteId: "athlete-1",
  providerId: 42,
  canonicalName: "K. Thuram",
  firstName: "Khéphren",
  lastName: "Thuram",
  nationality: "France",
  birthDate: "2001-03-26",
  age: 25,
  height: "192 cm",
  weight: "78 kg",
  injured: false,
  photoUrl: "https://example.test/thuram.png",
  clubName: "Nice",
  shirtNumber: 19,
  role: "C",
  effectiveRole: "C",
  providerPositionRaw: "Midfielder",
  assignment: {
    fantasyTeamId: "team-1",
    teamName: "Rosa Nord",
    slotIndex: 0,
    purchaseCredits: 22,
  },
  seasons: [
    {
      clubName: "Nice",
      seasonYear: 2099,
      shirtNumber: 19,
      positionRaw: "Midfielder",
      isActive: true,
    },
  ],
  transfers: [
    {
      transferDate: "2024-07-01",
      fromClubName: "Lille",
      toClubName: "Nice",
      transferType: "Loan",
    },
  ],
};

describe("AthleteCardView", () => {
  it("mostra foto, anagrafica, stagione, media, gol e assist; niente fantallenatore né trasferimenti", () => {
    const html = renderToStaticMarkup(createElement(AthleteCardView, { card: CARD }));
    // La foto non si mostra più: c'è l'avatar SVG con la maglia del club.
    expect(html).not.toContain("https://example.test/thuram.png");
    expect(html).toContain("data:image/svg+xml");
    expect(html).toContain("Khéphren Thuram");
    expect(html).toContain("Nice");
    expect(html).toContain("France");
    expect(html).toContain("26/03/2001");
    expect(html).not.toContain("Rosa Nord");
    expect(html).not.toContain("crediti");
    expect(html).toContain("2099");
    expect(html).not.toContain("Lille");
    expect(html).not.toContain("Trasferimenti");
    expect(html).toContain("Disponibile");
  });

  it("mostra voto live, media del campionato, gol e assist", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteCardView, {
        card: {
          ...CARD,
          live: { score: 6.5, isFantasy: true },
          seasonStats: { matches: 8, goals: 3, assists: 2, averageRating: 6.8, fantasyAverage: 7.1 },
        },
      }),
    );
    expect(html).toContain("Voto live");
    expect(html).toContain("6,5");
    expect(html).toContain("Media voto");
    expect(html).toContain("Gol");
    expect(html).toContain("Assist");
  });

  // Corsa QA del 29/11: la scheda mostrava 7,9 mentre il dato è 7,88 (una sola cifra decimale).
  it("«Media voto» e «Media fantacalcio» hanno due decimali e la virgola: 7,88 e non 7,9", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteCardView, {
        card: {
          ...CARD,
          seasonStats: { matches: 8, goals: 3, assists: 2, averageRating: 7.88, fantasyAverage: 8.1 },
        },
      }),
    );
    expect(html).toContain("<dt>Media voto</dt><dd>7,88</dd>");
    expect(html).toContain("<dt>Media fantacalcio</dt><dd>8,10</dd>");
    expect(html).not.toContain("<dd>7,9</dd>");
  });

  it("senza dati le medie restano «—»", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteCardView, {
        card: {
          ...CARD,
          seasonStats: { matches: 0, goals: 0, assists: 0, averageRating: null, fantasyAverage: null },
        },
      }),
    );
    expect(html).toContain("<dt>Media voto</dt><dd>—</dd>");
    expect(html).toContain("<dt>Media fantacalcio</dt><dd>—</dd>");
  });
});

describe("AthleteName", () => {
  it("resta testo quando la scheda non è montata", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteName, { athleteId: "athlete-1", children: "K. Thuram" }),
    );
    expect(html).toContain("K. Thuram");
    expect(html).not.toContain("<button");
  });
});
