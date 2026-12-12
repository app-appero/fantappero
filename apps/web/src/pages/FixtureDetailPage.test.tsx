import type { FixtureLiveDetail } from "@fantappero/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FIXTURE_LINEUPS_ANCHOR, FixtureDetailBody, statusLabel, wantsLineupsFocus } from "./FixtureDetailPage";

function detail(overrides: Partial<FixtureLiveDetail> = {}): FixtureLiveDetail {
  return {
    fixtureId: "fx-1",
    turnId: "turn-1",
    leagueId: "lega-1",
    providerId: 1035055,
    competitionName: "Premier League",
    homeClubId: "club-home",
    awayClubId: "club-away",
    homeClubName: "Roma FC",
    awayClubName: "Milan FC",
    homeClubLogoUrl: "https://media.api-sports.io/football/teams/home.png",
    awayClubLogoUrl: null,
    homeGoals: 2,
    awayGoals: 1,
    statusShort: "2H",
    statusElapsed: 63,
    venueName: "Stadio Olimpico",
    venueCity: "Roma",
    referee: "M. Rossi",
    kickoffAt: "2026-08-15T14:00:00.000Z",
    updatedAt: "2026-08-15T15:03:00.000Z",
    feedState: "fresh",
    feedStateLabel: "Aggiornato",
    homeLineup: {
      clubName: "Roma FC",
      clubLogoUrl: "https://media.api-sports.io/football/teams/home.png",
      formation: "4-3-3",
      coachName: "J. Mourinho",
      starters: [
        {
          athleteId: "a1",
          name: "Marco Rossi",
          shirtNumber: 10,
          position: "F",
          grid: "4:2",
          photoUrl: "https://media.api-sports.io/football/players/a1.png",
        },
      ],
      bench: [
        {
          athleteId: "a2",
          name: "Paolo Verdi",
          shirtNumber: 23,
          position: "M",
          grid: null,
          photoUrl: null,
        },
      ],
    },
    awayLineup: null,
    events: [
      {
        id: "e1",
        minuteElapsed: 12,
        minuteExtra: null,
        minuteLabel: "12'",
        eventType: "Goal",
        eventDetail: "Normal Goal",
        scoringKind: "goal",
        clubId: "club-home",
        clubName: "Roma FC",
        athleteId: "a1",
        athleteName: "Marco Rossi",
        relatedAthleteId: "a3",
        relatedAthleteName: "Luca Bianchi",
        comments: null,
      },
    ],
    ...overrides,
  };
}

function render(value: FixtureLiveDetail): string {
  return renderToStaticMarkup(createElement(FixtureDetailBody, { detail: value }));
}

describe("statusLabel — stati partita in italiano (EP13-P04)", () => {
  it("traduce gli stati principali", () => {
    expect(statusLabel("NS", null)).toBe("Non iniziata");
    expect(statusLabel("HT", null)).toBe("Intervallo");
    expect(statusLabel("PEN", null)).toBe("Finita ai rigori");
    expect(statusLabel("SUSP", null)).toBe("Sospesa");
    expect(statusLabel("PST", null)).toBe("Rinviata");
  });

  it("aggiunge il minuto quando è noto", () => {
    expect(statusLabel("2H", 63)).toBe("Secondo tempo · 63'");
  });

  it("non inventa una traduzione per uno stato sconosciuto", () => {
    expect(statusLabel("XYZ", null)).toBe("XYZ");
  });
});

describe("FixtureDetailBody (EP13-P04-quater)", () => {
  it("mostra risultato, stato partita (evidenziato se live) e stato del feed", () => {
    const html = render(detail());
    expect(html).toContain('data-testid="fixture-score"');
    expect(html).toContain("2 – 1");
    // React scrive l'apostrofo come entità HTML.
    expect(html).toContain("Secondo tempo · 63&#x27;");
    expect(html).toContain("fa-live-badge");
    expect(html).toContain('data-testid="fixture-feed-state"');
    expect(html).toContain("Aggiornato");
  });

  it("non mostra il badge feed ridondante quando la partita è terminata", () => {
    const html = render(detail({ statusShort: "FT", statusElapsed: 90 }));
    expect(html).not.toContain('data-testid="fixture-feed-state"');
    expect(html).not.toContain("fa-live-badge");
  });

  it("mostra le formazioni su un vero campo grafico, non una griglia generica", () => {
    const html = render(detail());
    expect(html).toContain('data-testid="football-pitch"');
    expect(html).toContain("4-3-3");
    expect(html).toContain("All. J. Mourinho");
    expect(html).toContain('data-testid="pitch-player-a1"');
    expect(html).toContain("Rossi");
  });

  it("dà lo stesso colore di badge a ruoli diversi da D, non solo al difensore", () => {
    const html = render(detail());
    // Il portiere/attaccante reali (F qui) non devono cadere nel badge neutro.
    expect(html).toContain("fa-badge--danger");
  });

  it("nella panchina ripiega sul ruolo fantacalcio quando il provider non dà la posizione (QA 12/12)", () => {
    const base = detail();
    const html = render({
      ...base,
      homeLineup: {
        ...base.homeLineup!,
        bench: [{ ...base.homeLineup!.bench[0]!, position: null, role: "D" }],
      },
    });
    const row = html.slice(html.indexOf('data-testid="fixture-bench-player-'));
    const badge = row.slice(0, row.indexOf("Paolo Verdi"));
    expect(badge).not.toMatch(/>\?</);
    expect(badge).toMatch(/>D</);
  });

  it("mostra lo stato reale del panchinaro invece di un fisso 'può subentrare'", () => {
    const html = render(detail());
    expect(html).toContain('data-testid="fixture-bench-home"');
    expect(html).toContain("Paolo Verdi");
    expect(html).toContain("Non utilizzato");
    expect(html).not.toContain("può subentrare");
  });

  it("mostra stadio e arbitro quando disponibili", () => {
    const html = render(detail());
    expect(html).toContain('data-testid="fixture-venue-referee"');
    expect(html).toContain("Stadio Olimpico (Roma)");
    expect(html).toContain("Arbitro: M. Rossi");
  });

  it("non mostra la riga stadio/arbitro quando il provider non li ha ancora pubblicati", () => {
    const html = render(detail({ venueName: null, venueCity: null, referee: null }));
    expect(html).not.toContain('data-testid="fixture-venue-referee"');
  });

  it("dichiara assente la formazione non pubblicata invece di mostrarla vuota", () => {
    const html = render(detail());
    expect(html).toContain('data-testid="fixture-lineup-empty-away"');
    expect(html).toContain("Formazione non disponibile");
  });

  it("rende una vera timeline verticale casa/ospite con minuto e assist", () => {
    const html = render(detail());
    expect(html).toContain('data-testid="match-timeline"');
    expect(html).toContain('data-testid="timeline-event-e1"');
    expect(html).toContain("fa-timeline__row--home");
    expect(html).toContain("12&#x27;");
    expect(html).toContain("Marco Rossi");
    expect(html).toContain("Assist:");
    expect(html).toContain("Luca Bianchi");
  });

  it("scrive gli eventi VAR in italiano e lascia com'è un testo del fornitore sconosciuto (QA 28/11, N6)", () => {
    const varEvent = (id: string, eventDetail: string | null) => ({
      ...detail().events[0]!,
      id,
      eventType: "Var",
      eventDetail,
      scoringKind: null,
      athleteId: null,
      athleteName: null,
      relatedAthleteId: null,
      relatedAthleteName: null,
    });
    const html = render(
      detail({
        events: [
          varEvent("v1", "Goal cancelled"),
          varEvent("v2", "Goal Disallowed - offside"),
          varEvent("v3", "Check complete"),
          varEvent("v4", null),
        ],
      }),
    );
    expect(html).toContain("VAR — Gol annullato");
    expect(html).toContain("VAR — Gol annullato · fuorigioco");
    expect(html).toContain("VAR — Check complete");
    expect(html).toContain("VAR — Revisione");
    expect(html).not.toContain("Goal cancelled");
    expect(html).not.toContain("Disallowed");
  });

  it("senza il nome del calciatore scrive l'evento, mai «?» (QA 11/12, «? · Rafel Bauzà 83'»)", () => {
    const base = detail().events[0]!;
    const noName = (id: string, eventType: string, eventDetail: string | null, scoringKind: string | null) => ({
      ...base,
      id,
      eventType,
      eventDetail,
      scoringKind,
      athleteId: null,
      athleteName: null,
      relatedAthleteId: null,
      relatedAthleteName: null,
    });
    const html = render(
      detail({
        events: [
          // L'evento della segnalazione: cambio senza chi esce.
          {
            ...noName("s1", "subst", null, null),
            minuteElapsed: 83,
            minuteLabel: "83'",
            relatedAthleteId: "a9",
            relatedAthleteName: "Rafel Bauzà",
          },
          noName("s2", "subst", null, null),
          noName("g1", "Goal", "Own Goal", "own_goal"),
          noName("g2", "Goal", "Missed Penalty", "penalty_missed"),
          noName("g3", "Goal", "Penalty", "penalty_scored"),
          noName("g4", "Goal", "Normal Goal", "goal"),
          noName("c1", "Card", "Yellow Card", null),
          noName("c2", "Card", "Red Card", null),
          { ...noName("v1", "Var", "Goal cancelled", null), athleteId: "a1" },
        ],
      }),
    );
    expect(html).not.toMatch(/>\?</);
    expect(html).toContain("Entra <span>Rafel Bauzà</span>");
    // Solo la freccia d'ingresso (verde), non quella d'uscita.
    const entering = html.slice(
      html.indexOf('data-testid="timeline-event-s1"'),
      html.indexOf('data-testid="timeline-event-s2"'),
    );
    expect(entering).toContain("M12 20V6");
    expect(entering).not.toContain("M12 4v14");
    expect(html).toContain("Cambio");
    expect(html).toContain("Autogol");
    expect(html).toContain("Rigore sbagliato");
    expect(html).toContain("Gol (rigore)");
    expect(html).toContain("Cartellino giallo");
    expect(html).toContain("Cartellino rosso");
    expect(html).toContain("VAR — Gol annullato");
    const timeline = html.slice(html.indexOf('data-testid="match-timeline"'));
    expect(timeline.match(/>Gol</g)?.length).toBe(1);
  });

  it("collega il badge gol al giocatore in formazione, per id e non per nome", () => {
    const html = render(detail());
    expect(html).toContain('data-testid="event-badge-goal"');
  });

  it("non inventa eventi quando il provider non ne ha pubblicati", () => {
    const html = render(detail({ events: [] }));
    expect(html).toContain('data-testid="fixture-timeline-empty"');
    expect(html).not.toContain('data-testid="match-timeline"');
  });

  it("segnala un feed fermo senza nascondere il risultato noto", () => {
    const html = render(detail({ feedState: "stale", feedStateLabel: "Dati fermi" }));
    expect(html).toContain("Dati fermi");
    expect(html).toContain("2 – 1");
  });

  it("«Infortunati e squalificati» con stati e rientri del fornitore in italiano (Rosario 27/11)", () => {
    const html = render(
      detail({
        unavailablePlayers: [
          { athleteId: null, name: "Sergio Ramos", clubName: "Milan FC", side: "away", kind: "injury", label: "Mid December 2026", blocksSelection: true },
          { athleteId: null, name: "Luis Diaz", clubName: "Milan FC", side: "away", kind: "injury", label: "Early January 2027", blocksSelection: true },
          { athleteId: null, name: "Pablo Marì", clubName: "Milan FC", side: "away", kind: "injury", label: "Late February 2027", blocksSelection: true },
          { athleteId: null, name: "Antonio Rüdiger", clubName: "Milan FC", side: "away", kind: "injury", label: "Doubtful", blocksSelection: false },
          { athleteId: null, name: "Mario Gila", clubName: "Milan FC", side: "away", kind: "suspension", label: "Day to day", blocksSelection: true },
        ],
      }),
    );
    expect(html).toContain("Infortunio · metà dicembre 2026");
    expect(html).toContain("Infortunio · inizio gennaio 2027");
    expect(html).toContain("Infortunio · fine febbraio 2027");
    expect(html).toContain("Infortunio · Dubbio");
    expect(html).toContain("Squalifica · Giorno per giorno");
    expect(html).not.toMatch(/Mid December|Early January|Late February|Doubtful|Day to day/);
  });

  it("assenti: «Out for season» in italiano, nazionale e pillola del tipo (QA 29/11)", () => {
    const html = render(
      detail({
        unavailablePlayers: [
          { athleteId: null, name: "L. Colombo", clubName: "Milan FC", side: "away", kind: "injury", label: "Out for season", blocksSelection: true },
          { athleteId: null, name: "Pedro Nazionale", clubName: "Milan FC", side: "away", kind: "internationalDuty", label: null, blocksSelection: true },
          { athleteId: null, name: "Marco Malato", clubName: "Milan FC", side: "away", kind: "illness", label: "Out until mid December", blocksSelection: true },
          { athleteId: null, name: "Luca Nuovo", clubName: "Milan FC", side: "away", kind: null, label: null, blocksSelection: true },
        ],
      }),
    );
    expect(html).toContain("Infortunio · Fuori per tutta la stagione");
    expect(html).toContain("Impegno con la nazionale");
    expect(html).toContain("Malattia · Fuori fino a metà dicembre");
    expect(html).not.toMatch(/Out for season|Out until/);
    // La pillola dice il tipo vero, non «Infortunio» per forza.
    const chips = [...html.matchAll(/class="fa-mrow__chip fa-mrow__chip--(?:gone|out)">([^<]*)</g)].map((m) => m[1]);
    expect(chips).toEqual(["Infortunio", "Nazionale", "Malattia", "Indisponibile"]);
  });

  it("non trasforma un punteggio assente in zero", () => {
    const html = render(detail({ homeGoals: null, awayGoals: null, statusShort: "NS" }));
    expect(html).toContain("— – —");
    expect(html).not.toContain("0 – 0");
  });
});

describe("scorrimento alle formazioni da notifica (30/11)", () => {
  it("«?vai=formazioni» chiede lo scorrimento, qualunque altro indirizzo no", () => {
    expect(wantsLineupsFocus("?vai=formazioni")).toBe(true);
    expect(wantsLineupsFocus("?vai=formazioni&lega=abc")).toBe(true);
    expect(wantsLineupsFocus("?lega=abc&vai=formazioni")).toBe(true);
    expect(wantsLineupsFocus("")).toBe(false);
    expect(wantsLineupsFocus("?lega=abc")).toBe(false);
    expect(wantsLineupsFocus("?vai=cronologia")).toBe(false);
  });

  it("le due formazioni in campo stanno in un blocco con l'id della meta", () => {
    const html = render(detail());
    expect(html).toContain(`id="${FIXTURE_LINEUPS_ANCHOR}"`);
    const anchor = html.indexOf(`id="${FIXTURE_LINEUPS_ANCHOR}"`);
    expect(html.indexOf('data-testid="fixture-lineup-home"')).toBeGreaterThan(anchor);
    expect(html.indexOf('data-testid="fixture-lineup-away"')).toBeGreaterThan(anchor);
    expect(html.indexOf('fixture-timeline-title')).toBeGreaterThan(anchor);
  });
});
