import type { FixtureLiveDetail } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryRouter } from "../router/simpleRouter";
import { FIXTURE_LINEUPS_ANCHOR, FixtureDetailBody } from "./FixtureDetailPage";

// Stile n. 12b (2/12): dettaglio Partita a 390 px, una sola scheda «Squadra A | Squadra B».

function lineup(clubName: string, athleteId: string) {
  return {
    clubName,
    clubLogoUrl: null,
    formation: "4-3-3",
    coachName: null,
    starters: [{ athleteId, name: `Titolare ${clubName}`, shirtNumber: 9, position: "F", grid: "4:2", photoUrl: null }],
    bench: [{ athleteId: `${athleteId}-b`, name: `Panchinaro ${clubName}`, shirtNumber: 23, position: "M", grid: null, photoUrl: null }],
  };
}

const DETAIL: FixtureLiveDetail = {
  fixtureId: "fx-1",
  turnId: "turn-1",
  leagueId: "lega-1",
  providerId: 1,
  competitionName: "Serie A",
  homeClubId: "club-home",
  awayClubId: "club-away",
  homeClubName: "Como",
  awayClubName: "Juventus",
  homeClubLogoUrl: null,
  awayClubLogoUrl: null,
  homeGoals: 1,
  awayGoals: 1,
  statusShort: "FT",
  statusElapsed: 90,
  venueName: null,
  venueCity: null,
  referee: null,
  kickoffAt: "2026-08-15T14:00:00.000Z",
  updatedAt: "2026-08-15T16:00:00.000Z",
  feedState: "fresh",
  feedStateLabel: "Aggiornato",
  homeLineup: lineup("Como", "c1"),
  awayLineup: lineup("Juventus", "j1"),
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
      clubName: "Como",
      athleteId: "c1",
      athleteName: "Titolare Como",
      relatedAthleteId: null,
      relatedAthleteName: null,
      comments: null,
    },
  ],
};

function stubMatchMedia(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === "(max-width: 767px)",
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

describe("Stile n. 12b: dettaglio Partita a telefono", () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalMatchMedia = window.matchMedia;

  async function render() {
    await act(async () => {
      root.render(
        createElement(MemoryRouter, {
          initialEntries: ["/turni/turn-1/partite/fx-1"],
          children: createElement(FixtureDetailBody, { detail: DETAIL }),
        }),
      );
    });
  }
  const q = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T>(selector);

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.matchMedia = originalMatchMedia;
  });

  it("a 390 px «Como | Juventus» in alto e le due formazioni come pagine a tutta larghezza da sfogliare", async () => {
    stubMatchMedia(true);
    await render();
    const sides = q("[data-testid='fixture-sides']");
    expect(sides).not.toBeNull();
    const tabs = [...sides!.querySelectorAll('[role="tablist"][aria-label="Squadre"] > [role="tab"]')].map((tab) => tab.textContent ?? "");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toMatch(/^Como/);
    expect(tabs[1]).toMatch(/^Juventus/);
    expect(q("[data-testid='fixture-sides-tab-0']")?.getAttribute("aria-selected")).toBe("true");
    // Le due pagine stanno nella stessa riga che scorre di lato (il CSS le fa larghe quanto lo schermo).
    const row = q(`#${FIXTURE_LINEUPS_ANCHOR}`);
    expect(sides!.contains(row!)).toBe(true);
    expect(row!.querySelector("[data-testid='fixture-lineup-home']")).not.toBeNull();
    expect(row!.querySelector("[data-testid='fixture-lineup-away']")).not.toBeNull();
  });

  it("toccare «Juventus» seleziona la formazione ospite", async () => {
    stubMatchMedia(true);
    await render();
    await act(async () => {
      q<HTMLButtonElement>("[data-testid='fixture-sides-tab-1']")!.click();
    });
    expect(q("[data-testid='fixture-sides-tab-1']")?.getAttribute("aria-selected")).toBe("true");
    expect(q("[data-testid='fixture-sides-tab-0']")?.getAttribute("aria-selected")).toBe("false");
  });

  it("la cronologia degli eventi resta sotto, uguale a prima", async () => {
    stubMatchMedia(true);
    await render();
    expect(q("#fixture-timeline-title")?.textContent).toBe("Cronologia");
    expect(container.textContent).toContain("12'");
  });

  it("da 768 px in su restano i due blocchi affiancati, senza schede", async () => {
    stubMatchMedia(false);
    await render();
    expect(q("[data-testid='fixture-sides']")).toBeNull();
    expect(q("[data-testid='fixture-lineup-home']")).not.toBeNull();
    expect(q("[data-testid='fixture-lineup-away']")).not.toBeNull();
  });
});
