import type { H2HCalendar, H2HMatchupScore } from "@fantappero/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MatchdayH2HPanel, computedAtLabel, resolveDefaultH2HRound } from "./MatchdayH2HPanel";
import { MemoryRouter } from "../router/simpleRouter";

const SLOT = "slot-1";

function result(overrides: Partial<H2HMatchupScore> = {}): H2HMatchupScore {
  return {
    homeScore: 72.5,
    awayScore: 68,
    homeFantasyGoals: 2,
    awayFantasyGoals: 1,
    outcome: "home",
    resultFinal: true,
    computedAt: "2026-08-20T18:30:00.000Z",
    ...overrides,
  };
}

function calendar(matchResult: H2HMatchupScore | null, matchupLive = false): H2HCalendar {
  return {
    id: "cal-1",
    leagueId: "lega-1",
    status: "confirmed",
    format: "single_round_robin",
    algorithmVersion: "v1",
    participantCount: 2,
    roundCount: 1,
    matchupCount: 1,
    byeCount: 0,
    generatedAt: "2026-08-01T10:00:00.000Z",
    confirmedAt: "2026-08-01T11:00:00.000Z",
    live: false,
    rounds: [
      {
        roundNumber: 1,
        fantasyRoundId: "turn-1",
        homologationStatus: "provisional",
        europeanTurnStatus: "locked",
        beforeLeagueCreation: false,
        matchups: [
          {
            slotId: SLOT,
            slotIndex: 0,
            isBye: false,
            homeUserId: "u1",
            homeDisplayName: "Marco",
            homeTeamName: "Roma FC",
            homeAvatarUrl: "https://example.test/marco.png",
            awayUserId: "u2",
            awayDisplayName: "Giulia",
            awayTeamName: "Milan FC",
            awayAvatarUrl: "https://example.test/giulia.png",
            live: matchupLive,
            result: matchResult,
          },
        ],
      },
    ],
    summary: { message: "" },
  };
}

function render(
  matchResult: H2HMatchupScore | null,
  matchupLive = false,
  moves?: { home: number; away: number; max: number },
): string {
  const cal = calendar(matchResult, matchupLive);
  if (moves) {
    const matchup = cal.rounds[0]!.matchups[0]!;
    matchup.homeMovesUsed = moves.home;
    matchup.awayMovesUsed = moves.away;
    matchup.maxMoves = moves.max;
  }
  return renderToStaticMarkup(
    createElement(MemoryRouter, {
      initialEntries: ["/turni"],
      children: createElement(MatchdayH2HPanel, {
        calendar: cal,
        loading: false,
        error: null,
        liveDegraded: false,
        canAdmin: false,
        onRetry: () => {},
      }),
    }),
  );
}

/** Testo del blocco punteggio, senza tag. */
function scoreText(html: string): string {
  const start = html.indexOf(`data-testid="h2h-score-${SLOT}"`);
  expect(start).toBeGreaterThan(-1);
  const end = html.indexOf("</dl>", start);
  return html.slice(start, end).replace(/<[^>]+>/g, " ");
}

describe("MatchdayH2HPanel — Punti e Gol fantasy espliciti (EP13-P02)", () => {
  it("nomina entrambe le grandezze invece dei numeri tra parentesi", () => {
    const html = render(result());
    const text = scoreText(html);

    expect(text).toContain("Gol fantasy");
    expect(text).toContain("2 – 1");
    expect(text).toContain("Punti");
    expect(text).toContain("72,5 – 68,0");
    // Il vecchio formato "2–1 (72.5 – 68.0)" non deve più comparire.
    expect(html).not.toContain("(72.5");
    expect(html).not.toContain("72.5");
  });

  it("usa la virgola decimale, non il punto", () => {
    expect(render(result())).toContain("72,5");
  });

  it("non trasforma un risultato assente in 0–0", () => {
    const html = render(null);
    const text = scoreText(html);

    expect(text).toContain("— – —");
    expect(text).not.toContain("0 – 0");
    expect(html).toContain("Risultato non ancora calcolato.");
    expect(html).toContain("In attesa");
    expect(html).toContain("Turno europeo: Chiuso");
    expect(html).not.toContain("Turno europeo: locked");
  });

  it("non inventa i gol mancanti quando solo i punti sono noti", () => {
    const html = render(
      result({ homeFantasyGoals: null, awayFantasyGoals: null, resultFinal: false }),
    );
    const text = scoreText(html);

    expect(text).toContain("72,5 – 68,0");
    expect(text).toContain("— – —");
    expect(html).toContain("Alcuni valori non sono ancora disponibili per questo scontro.");
  });

  it("distingue provvisorio e finale", () => {
    const html = render(result({ resultFinal: false }));
    expect(html).toContain("Provvisorio / in attesa");
    expect(html).toContain("Marco");
    expect(html).toContain('src="https://example.test/marco.png"');
    expect(html).toContain('src="https://example.test/giulia.png"');
    expect(render(result({ resultFinal: false }), true)).toContain("LIVE / provvisorio");
    expect(render(result())).toContain("Finale");
  });

  it("mostra il pareggio con punti diversi nella stessa fascia gol", () => {
    const text = scoreText(
      render(
        result({
          homeScore: 71.5,
          awayScore: 66,
          homeFantasyGoals: 1,
          awayFantasyGoals: 1,
          outcome: "draw",
        }),
      ),
    );
    expect(text).toContain("1 – 1");
    expect(text).toContain("71,5 – 66,0");
  });

  it("espone un'etichetta accessibile che nomina le grandezze", () => {
    const html = render(result());
    expect(html).toContain("Gol fantasy 2 – 1. Punti 72,5 – 68,0");
  });
});
describe("MatchdayH2HPanel — badge delle mosse usate", () => {
  it("mostra le mosse di entrambi gli allenatori con l'etichetta per lo screen reader", () => {
    const html = render(result(), false, { home: 2, away: 1, max: 3 });
    expect(html).toContain('aria-label="2 mosse usate su 3"');
    expect(html).toContain('aria-label="1 mossa usata su 3"');
    expect(html.match(/data-testid="moves-badge"/g)).toHaveLength(2);
  });

  it("non mostra il badge se il turno non è iniziato (dati assenti)", () => {
    expect(render(result())).not.toContain("moves-badge");
  });

  it("segna in rosso le mosse finite, ma scrive sempre il numero", () => {
    const html = render(result(), false, { home: 3, away: 0, max: 3 });
    expect(html).toContain("fa-badge--danger");
    expect(html).toContain("3/3");
  });
});

describe("MatchdayH2HPanel — giornata di un turno saltato («Partite spostate», 3/12)", () => {
  /** Tre giornate: la 2 è ospitata da un turno saltato (per esempio dall'admin) e non si gioca. */
  function threeRounds(): H2HCalendar {
    const base = calendar(null);
    const template = base.rounds[0]!;
    const round = (
      number: number,
      status: "locked" | "skipped" | "scheduled",
      matchResult: H2HMatchupScore | null,
      homologated = false,
    ) => ({
      ...template,
      roundNumber: number,
      fantasyRoundId: `turn-${number}`,
      homologationStatus: (homologated ? "homologated" : "provisional") as
        | "homologated"
        | "provisional",
      europeanTurnStatus: status,
      matchups: [{ ...template.matchups[0]!, slotId: `slot-${number}`, result: matchResult }],
    });
    return {
      ...base,
      roundCount: 3,
      rounds: [
        round(1, "locked", result(), true),
        round(2, "skipped", null),
        round(3, "scheduled", null),
      ],
    };
  }

  it("la giornata da giocare è la prima dopo quella del turno saltato", () => {
    expect(resolveDefaultH2HRound(threeRounds())).toBe(3);
  });

  it("se tutte le altre sono concluse resta l'ultima", () => {
    const cal = threeRounds();
    cal.rounds[2] = {
      ...cal.rounds[2]!,
      homologationStatus: "homologated",
      matchups: [{ ...cal.rounds[2]!.matchups[0]!, result: result() }],
    };
    expect(resolveDefaultH2HRound(cal)).toBe(3);
  });

  it("il menù parte dalla Giornata 1, senza giornate «lega creata dopo»", () => {
    const base = threeRounds();
    const template = base.rounds[2]!;
    const before = {
      ...template,
      roundNumber: 5,
      fantasyRoundId: null,
      homologationStatus: null,
      europeanTurnStatus: null,
      beforeLeagueCreation: true,
      matchups: [],
    };
    const shifted = base.rounds.map((round, index) => ({
      ...round,
      roundNumber: 12 + index,
      europeanTurnNumber: 12 + index,
    }));
    const cal = { ...base, rounds: [before, ...shifted] };
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, {
        initialEntries: ["/turni"],
        children: createElement(MatchdayH2HPanel, {
          calendar: cal,
          loading: false,
          error: null,
          liveDegraded: false,
          canAdmin: false,
          onRetry: () => {},
        }),
      }),
    );
    expect(html).not.toContain("lega creata dopo");
    expect(html).toContain("Giornata 1 · storico");
    expect(html).toContain("Giornata 3");
    expect(html).not.toContain("Turno europeo 5");
    // Preselezionata la 3 (la 2 è saltata, la 1 omologata): titolo con lo stesso testo.
    expect(html).toContain('id="h2h-round-title">Giornata 3<span class="fa-matchday-round__secondary"> · Turno\u00a0europeo\u00a014</span></h2>');
    expect(resolveDefaultH2HRound(cal)).toBe(14);
  });

  it("la giornata saltata si legge «Turno saltato» e non ha risultati", () => {
    const cal = threeRounds();
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, {
        initialEntries: ["/turni"],
        children: createElement(MatchdayH2HPanel, {
          calendar: { ...cal, rounds: [cal.rounds[1]!] },
          loading: false,
          error: null,
          liveDegraded: false,
          canAdmin: false,
          onRetry: () => {},
        }),
      }),
    );
    expect(html).toContain('data-testid="h2h-round-status">Turno saltato<');
    // Nessun risultato e nessun punto per nessuno.
    expect(html).toContain('data-testid="h2h-score-goals-slot-2">— – —<');
    expect(html).toContain('data-testid="h2h-score-points-slot-2">— – —<');
    expect(html).not.toContain("LIVE");
  });
});

describe("«Calcolato il» in ora italiana (QA 24-25/11)", () => {
  it("non dipende dal fuso del browser", () => {
    // 18:30 UTC = 20:30 a Roma (ora legale); 23:30 UTC di novembre = 00:30 del giorno dopo a Roma.
    expect(computedAtLabel("2026-08-20T18:30:00.000Z")).toBe("Calcolato il 20/08/26, 20:30");
    expect(computedAtLabel("2026-11-24T23:30:00.000Z")).toBe("Calcolato il 25/11/26, 00:30");
    expect(computedAtLabel(null)).toBe("Risultato non ancora calcolato");
  });
});
