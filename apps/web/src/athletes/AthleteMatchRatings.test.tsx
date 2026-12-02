import type { AthleteCard, AthleteCardMatchRating } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AthleteCardView } from "./AthleteCard";
import {
  AthleteMatchRatings,
  MATCH_RATINGS_VISIBLE,
  isNewFormula,
  sortMatchRatings,
} from "./AthleteMatchRatings";

const CARD: AthleteCard = {
  athleteId: "athlete-1",
  providerId: 42,
  canonicalName: "K. Thuram",
  firstName: "Khéphren",
  lastName: "Thuram",
  nationality: "Francia",
  birthDate: "2001-03-26",
  age: 25,
  height: null,
  weight: null,
  injured: false,
  photoUrl: null,
  clubName: "Nice",
  shirtNumber: 19,
  role: "C",
  effectiveRole: "C",
  providerPositionRaw: "Midfielder",
  assignment: null,
  seasons: [],
  transfers: [],
  career: [
    {
      seasonYear: 2026,
      seasonLabel: "2026/27",
      isCurrent: true,
      source: "fantappero",
      clubId: "club-1",
      clubName: "Nice",
      competitionId: "comp-1",
      competitionName: "Ligue 1",
      appearances: 11,
      minutes: 900,
      averageRating: 6.8,
      votes: 11,
      fantasyAverage: 7.4,
      goals: 2,
      assists: 1,
      goalsConceded: null,
      saves: null,
      penaltiesSaved: null,
      yellowCards: 1,
      redCards: 0,
      cleanSheets: null,
    },
  ],
};

function rating(day: number, overrides: Partial<AthleteCardMatchRating> = {}): AthleteCardMatchRating {
  const date = String(day).padStart(2, "0");
  return {
    fixtureId: `fx-${date}`,
    kickoffAt: `2026-11-${date}T19:45:00Z`,
    rating: 6.5,
    fantasyScore: 7,
    formulaVersion: "beta-v0.1",
    ...overrides,
  };
}

/** Undici partite, dalla più recente come le manda il server (28/11 … 18/11). */
const ELEVEN: AthleteCardMatchRating[] = Array.from({ length: 11 }, (_, index) =>
  rating(28 - index, { rating: 6 + index / 10, fantasyScore: 7 + index / 4 }),
);

describe("sortMatchRatings", () => {
  it("mette per prima la partita più recente, anche se il server le manda alla rovescia", () => {
    const sorted = sortMatchRatings([rating(3), rating(20), rating(11)]);
    expect(sorted.map((row) => row.fixtureId)).toEqual(["fx-20", "fx-11", "fx-03"]);
  });

  it("le partite senza data vanno in fondo e a pari data resta l'ordine del server", () => {
    const sorted = sortMatchRatings([
      rating(5, { fixtureId: "senza-data", kickoffAt: null }),
      rating(9, { fixtureId: "uguale-a" }),
      rating(9, { fixtureId: "uguale-b" }),
    ]);
    expect(sorted.map((row) => row.fixtureId)).toEqual(["uguale-a", "uguale-b", "senza-data"]);
  });
});

describe("isNewFormula", () => {
  it("solo le formule diverse da quella di sempre contano come «nuova»; manca = di sempre", () => {
    expect(isNewFormula("beta-v0.1")).toBe(false);
    expect(isNewFormula(undefined)).toBe(false);
    expect(isNewFormula("beta-v0.2")).toBe(true);
  });
});

describe("AthleteMatchRatings", () => {
  it("senza voti per partita non c'è nessuna sezione (assenti o vuoti)", () => {
    expect(renderToStaticMarkup(createElement(AthleteMatchRatings, { ratings: undefined }))).toBe("");
    expect(renderToStaticMarkup(createElement(AthleteMatchRatings, { ratings: null }))).toBe("");
    expect(renderToStaticMarkup(createElement(AthleteMatchRatings, { ratings: [] }))).toBe("");
  });

  it("colonne «Data», «Voto», «Fantavoto»; data GG/MM/AAAA; numeri con la virgola e due decimali", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteMatchRatings, {
        ratings: [rating(28, { rating: 7.25, fantasyScore: 9.5 })],
      }),
    );
    expect(html).toContain("<h3");
    expect(html).toContain("Voti per partita");
    expect(html).toContain(">Data<");
    expect(html).toContain(">Voto<");
    expect(html).toContain(">Fantavoto<");
    expect(html).toContain("28/11/2026");
    expect(html).toContain(">7,25<");
    expect(html).toContain(">9,50<");
  });

  it("un voto mancante (partita senza il nostro voto) o una data mancante si scrivono con il trattino", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteMatchRatings, {
        ratings: [rating(28, { kickoffAt: null, rating: null, fantasyScore: null })],
      }),
    );
    expect(html).toContain("<td>—</td>");
    expect(html.match(/<td class="fa-athlete-ratings__num">—<\/td>/g)).toHaveLength(2);
  });

  it("le righe vanno dalla più recente, qualunque sia l'ordine ricevuto", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteMatchRatings, { ratings: [rating(3), rating(20), rating(11)] }),
    );
    const order = [...html.matchAll(/(\d{2}\/11\/2026)/g)].map((match) => match[1]);
    expect(order).toEqual(["20/11/2026", "11/11/2026", "03/11/2026"]);
  });

  it("«formula nuova» solo sulle partite che non sono di beta-v0.1; mai il nome tecnico", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteMatchRatings, {
        ratings: [
          rating(28, { formulaVersion: "beta-v0.2" }),
          rating(21, { formulaVersion: "beta-v0.1" }),
          rating(14, { formulaVersion: undefined }),
        ],
      }),
    );
    expect(html.match(/formula nuova/g)).toHaveLength(1);
    expect(html).not.toMatch(/beta/i);
    // L'etichetta sta sulla riga del 28/11, non sulle altre.
    expect(html).toMatch(/28\/11\/2026<span[^>]*>formula nuova<\/span>/);
  });

  it("fino a 8 partite le mostra tutte e non c'è «Mostra tutte»", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteMatchRatings, { ratings: ELEVEN.slice(0, MATCH_RATINGS_VISIBLE) }),
    );
    expect(html.match(/<tr data-testid="athlete-match-rating-/g)).toHaveLength(8);
    expect(html).not.toContain("Mostra tutte");
  });

  describe("con più di 8 partite", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      container = document.createElement("div");
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => {
        root.unmount();
      });
      container.remove();
    });

    const rows = () => container.querySelectorAll('[data-testid^="athlete-match-rating-fx-"]');
    const toggle = () => container.querySelector<HTMLButtonElement>('[data-testid="athlete-match-ratings-toggle"]');

    it("mostra le ultime 8 e «Mostra tutte» le apre tutte; «Mostra meno» richiude", async () => {
      await act(async () => {
        root.render(createElement(AthleteMatchRatings, { ratings: ELEVEN }));
      });

      expect(rows()).toHaveLength(8);
      // Le 8 più recenti: dal 28/11 al 21/11; la nona (20/11) non c'è.
      expect(container.textContent).toContain("28/11/2026");
      expect(container.textContent).toContain("21/11/2026");
      expect(container.textContent).not.toContain("20/11/2026");
      expect(toggle()!.textContent).toBe("Mostra tutte");
      expect(toggle()!.getAttribute("aria-expanded")).toBe("false");

      await act(async () => {
        toggle()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(rows()).toHaveLength(11);
      expect(container.textContent).toContain("18/11/2026");
      expect(toggle()!.textContent).toBe("Mostra meno");
      expect(toggle()!.getAttribute("aria-expanded")).toBe("true");

      await act(async () => {
        toggle()!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(rows()).toHaveLength(8);
      expect(toggle()!.textContent).toBe("Mostra tutte");
    });
  });
});

describe("AthleteCardView con i voti per partita", () => {
  it("«Voti per partita» sta PRIMA della «Carriera»", () => {
    const html = renderToStaticMarkup(
      createElement(AthleteCardView, {
        card: {
          ...CARD,
          seasonStats: {
            matches: 3,
            goals: 1,
            assists: 0,
            averageRating: 6.7,
            fantasyAverage: 7.5,
            matchRatings: [rating(28), rating(21, { formulaVersion: "beta-v0.2" }), rating(14)],
          },
        },
      }),
    );
    const ratings = html.indexOf("Voti per partita");
    const career = html.indexOf("Carriera");
    expect(ratings).toBeGreaterThan(-1);
    expect(career).toBeGreaterThan(-1);
    expect(ratings).toBeLessThan(career);
    expect(html).toContain("formula nuova");
  });

  it("senza matchRatings (server vecchio) o con l'elenco vuoto la scheda non ha la sezione", () => {
    const stats = { matches: 3, goals: 1, assists: 0, averageRating: 6.7, fantasyAverage: 7.5 };
    const old = renderToStaticMarkup(
      createElement(AthleteCardView, { card: { ...CARD, seasonStats: stats } }),
    );
    const empty = renderToStaticMarkup(
      createElement(AthleteCardView, { card: { ...CARD, seasonStats: { ...stats, matchRatings: [] } } }),
    );
    const none = renderToStaticMarkup(createElement(AthleteCardView, { card: { ...CARD, seasonStats: null } }));
    for (const html of [old, empty, none]) {
      expect(html).not.toContain("Voti per partita");
      expect(html).toContain("Carriera");
    }
  });
});
