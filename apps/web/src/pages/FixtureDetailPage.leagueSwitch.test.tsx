import type { FixtureLiveDetail } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Link «Formazioni ufficiali» aperto da fuori con un'altra lega attiva: la pagina carica prima con
// la lega salvata (errore «Turno non trovato») e poi con quella del link. Conta solo l'ultima.

const auth = vi.hoisted(() => ({ activeLeagueId: "lega-vecchia" as string | null }));
const fetchFixtureLiveDetail = vi.hoisted(() => vi.fn());

vi.mock("../auth/AuthContext", () => ({
  useAuth: () => ({ activeLeagueId: auth.activeLeagueId, can: () => true }),
  getApiErrorMessage: (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback),
}));
vi.mock("../auth/sessionStorage", () => ({ loadStoredSession: () => ({ accessToken: "token" }) }));
vi.mock("../api/leagues", () => ({ fetchFixtureLiveDetail }));
vi.mock("../matchday/useLiveFixturePolling", () => ({ useLiveFixturePolling: () => undefined }));
vi.mock("../components/PageBreadcrumbs", () => ({ LeagueBreadcrumb: () => null }));
vi.mock("../athletes/AthleteCard", () => ({
  AthleteName: ({ name }: { name: string }) => createElement("span", null, name),
  useAthleteCard: () => ({ open: () => undefined }),
}));
vi.mock("../layout/useIsPhone", () => ({ useIsPhone: () => false }));

import { MemoryRouter } from "../router/simpleRouter";
import { FixtureDetailPage } from "./FixtureDetailPage";

const DETAIL = {
  fixtureId: "fx-1",
  turnId: "turn-1",
  leagueId: "lega-nuova",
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
  updatedAt: "2026-08-15T15:03:00.000Z",
  feedState: "fresh",
  feedStateLabel: "Aggiornato",
  homeLineup: null,
  awayLineup: null,
  events: [],
} as unknown as FixtureLiveDetail;

describe("FixtureDetailPage con cambio lega dal link", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    auth.activeLeagueId = "lega-vecchia";
    fetchFixtureLiveDetail.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function tree() {
    return createElement(
      MemoryRouter,
      { initialEntries: ["/turni/turn-1/partite/fx-1"], children: createElement(FixtureDetailPage) } as never,
    );
  }

  it("l'errore della prima richiesta (lega vecchia) non sovrascrive il risultato della lega del link", async () => {
    let rejectOld: (err: Error) => void = () => undefined;
    fetchFixtureLiveDetail.mockImplementation((_token: string, leagueId: string) =>
      leagueId === "lega-vecchia"
        ? new Promise((_resolve, reject) => {
            rejectOld = reject;
          })
        : Promise.resolve(DETAIL),
    );

    await act(async () => {
      root.render(tree());
    });
    auth.activeLeagueId = "lega-nuova";
    await act(async () => {
      root.render(tree());
    });
    await act(async () => {
      rejectOld(new Error("Turno non trovato"));
    });

    expect(container.textContent).not.toContain("Turno non trovato");
    expect(container.textContent).toContain("Como");
  });
});
