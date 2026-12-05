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

  it("senza nessun voto: «Media voto —» con la frase «Nessun voto ancora»; «Media fantacalcio —»", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteCardView, {
        card: {
          ...CARD,
          seasonStats: { matches: 0, goals: 0, assists: 0, averageRating: null, fantasyAverage: null },
        },
      }),
    );
    expect(html).toContain(
      '<dt>Media voto</dt><dd>—</dd><dd class="fa-athlete-card__fact-note">Nessun voto ancora</dd>',
    );
    expect(html).toContain("<dt>Media fantacalcio</dt><dd>—</dd>");
  });

  describe("senza voti di quest'anno (Rosario 29/11, 1.5)", () => {
    const NO_VOTES_STATS = { matches: 1, goals: 0, assists: 0, averageRating: null, fantasyAverage: null };

    it("con la media della stagione scorsa: «Media 25/26», come nel listone", () => {
      const html = renderToStaticMarkup(
        createElement(AthleteCardView, {
          card: {
            ...CARD,
            seasonStats: NO_VOTES_STATS,
            seasonAverage: { value: 6.12, seasonYear: 2025, seasonLabel: "25/26", isCurrent: false },
          },
        }),
      );
      expect(html).toContain("<dt>Media 25/26</dt>");
      expect(html).toContain("6,12</dd>");
      expect(html).toContain("quest&#x27;anno non ha ancora voti");
      expect(html).not.toContain("<dt>Media voto</dt>");
      expect(html).not.toContain("Nessun voto ancora");
    });

    it("senza la media del listone usa l'ultima stagione della carriera con voti", () => {
      const row = {
        seasonYear: 2024,
        seasonLabel: "24/25",
        isCurrent: false,
        source: "provider" as const,
        clubId: null,
        clubName: "Lazio",
        competitionId: null,
        competitionName: "Serie A",
        appearances: 30,
        minutes: 2500,
        averageRating: 6.9,
        votes: null,
        fantasyAverage: null,
        goals: 1,
        assists: 1,
        goalsConceded: null,
        saves: null,
        penaltiesSaved: null,
        yellowCards: 0,
        redCards: 0,
        cleanSheets: null,
      };
      const html = renderToStaticMarkup(
        createElement(AthleteCardView, {
          card: { ...CARD, seasonStats: NO_VOTES_STATS, career: [row] },
        }),
      );
      expect(html).toContain("<dt>Media 24/25</dt>");
      expect(html).toContain("6,90</dd>");
    });

    it("con i voti di quest'anno la media della stagione scorsa non compare", () => {
      const html = renderToStaticMarkup(
        createElement(AthleteCardView, {
          card: {
            ...CARD,
            seasonStats: { ...NO_VOTES_STATS, averageRating: 7.88 },
            seasonAverage: { value: 6.12, seasonYear: 2025, seasonLabel: "25/26", isCurrent: false },
          },
        }),
      );
      expect(html).toContain("<dt>Media voto</dt><dd>7,88</dd>");
      expect(html).not.toContain("Media 25/26");
    });

    it("senza partite della stagione ma con la media della scorsa: la riga c'è; senza nessun voto no", () => {
      const withPrevious = renderToStaticMarkup(
        createElement(AthleteCardView, {
          card: {
            ...CARD,
            seasonStats: null,
            seasonAverage: { value: 6.12, seasonYear: 2025, seasonLabel: "25/26", isCurrent: false },
          },
        }),
      );
      expect(withPrevious).toContain("<dt>Media 25/26</dt>");
      expect(withPrevious).not.toContain("Partite giocate");
      const nothing = renderToStaticMarkup(
        createElement(AthleteCardView, { card: { ...CARD, seasonStats: null } }),
      );
      expect(nothing).not.toContain("Media");
    });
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

describe("AthleteCardView: Contro chi gioca (1.7)", () => {
  const render = (matchups: AthleteCard["matchups"]) =>
    renderToStaticMarkup(createElement(AthleteCardView, { card: { ...CARD, matchups } }));

  it("senza turno la riga non c'è", () => {
    expect(render(undefined)).not.toContain("athlete-card-matchups");
    expect(render(null)).not.toContain("athlete-card-matchups");
  });

  it("squadra a riposo", () => {
    expect(render([])).toContain("Non gioca in questo turno");
  });

  it("casa, avversario, risultato e minuto; una riga per partita, senza orario", () => {
    const html = render([
      { fixtureId: "f1", opponentName: "Napoli", homeAway: "home", status: "live", ownGoals: 1, opponentGoals: 0, minute: 63 },
      { fixtureId: "f2", opponentName: "Roma", homeAway: "away", status: "scheduled", ownGoals: null, opponentGoals: null, minute: null },
    ]);
    expect(html).toContain("Casa");
    expect(html).toContain("vs Napoli · 1-0 · 63&#x27;");
    expect(html).toContain("Trasferta");
    expect(html).toContain("vs Roma");
    expect(html).not.toMatch(/\d{2}:\d{2}/);
  });
});
