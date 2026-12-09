import type { FantasyTeamSummary, LeagueListoneEntry } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { RosterAdminManualCard } from "./RosterAdminManualCard";

// Verifica grafica 2/12 (voce 48): con il listone in caricamento l'admin vedeva «Nessuna squadra –
// Assicura prima le squadre», che non è vero: i dati non erano ancora arrivati. Ora c'è un riquadro
// «in caricamento» con righe fantasma, e «Nessuna squadra» e «Listone vuoto» non compaiono MAI mentre si carica.

const TEAM: FantasyTeamSummary = {
  id: "team-1",
  leagueId: "league-1",
  membershipId: "membership-1",
  userId: "user-1",
  userType: "human",
  name: "Rosa Nord",
  rosterSize: 25,
  filledSlots: 0,
  compositionStatus: "incomplete",
};

const ENTRY: LeagueListoneEntry = {
  athleteId: "a-1",
  canonicalName: "K. Thuram",
  photoUrl: null,
  seasonYear: 2026,
  officialRole: "C",
  effectiveRole: "C",
  providerPositionRaw: "Midfielder",
  mappingVersion: "v1",
  clubId: "club-1",
  clubName: "Nice",
  override: null,
};

function mount(props: {
  adminLoading?: boolean;
  adminLoadError?: string | null;
  isAdmin?: boolean;
  leagueTeams?: FantasyTeamSummary[];
  listone?: LeagueListoneEntry[];
}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      createElement(RosterAdminManualCard, {
        isAdmin: props.isAdmin ?? true,
        adminLoadError: props.adminLoadError ?? null,
        adminLoading: props.adminLoading,
        leagueTeams: props.leagueTeams ?? [],
        targetTeam: null,
        emptySlotsCount: 0,
        adminMessage: null,
        adminError: null,
        listone: props.listone ?? [],
        listoneQuery: "",
        onListoneQueryChange: () => undefined,
        roleTab: "all",
        onRoleTabChange: () => undefined,
        ownership: new Map(),
        canReleaseAthlete: () => true,
        adminBusy: false,
        onReleaseAthlete: () => undefined,
        onAssignAthlete: () => undefined,
      }),
    );
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("Inserimento manuale rose: listone in caricamento", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  const byTestId = (container: HTMLElement, testId: string) => container.querySelector(`[data-testid="${testId}"]`);

  it("l'admin con squadre e listone ancora vuoti vede «Caricamento listone» con le righe fantasma, mai «Nessuna squadra»", () => {
    const { container, unmount } = mount({ adminLoading: true });
    cleanups.push(unmount);

    const panel = byTestId(container, "roster-admin-manual-loading");
    expect(panel?.getAttribute("data-ui-state")).toBe("loading");
    expect(panel?.textContent).toContain("Caricamento listone");
    expect(container.querySelectorAll('[data-testid="roster-admin-manual-skeleton"] .fa-skeleton')).toHaveLength(3);
    // Le righe fantasma sono decorazione: lo screen reader legge solo il riquadro.
    expect(byTestId(container, "roster-admin-manual-skeleton")?.getAttribute("aria-hidden")).toBe("true");
    expect(byTestId(container, "roster-admin-manual-empty")).toBeNull();
    expect(byTestId(container, "roster-admin-listone-empty")).toBeNull();
    expect(container.textContent).not.toContain("Nessuna squadra");
    expect(container.textContent).not.toContain("Assicura prima le squadre");
    expect(container.textContent).not.toContain("Listone vuoto");
  });

  it("con le squadre già arrivate ma il listone ancora no, è ancora in caricamento (non «Listone vuoto»)", () => {
    const { container, unmount } = mount({ adminLoading: true, leagueTeams: [TEAM] });
    cleanups.push(unmount);
    expect(byTestId(container, "roster-admin-manual-loading")).not.toBeNull();
    expect(container.textContent).not.toContain("Listone vuoto");
  });

  it("con il listone arrivato ma le squadre ancora no (l'admin), è ancora in caricamento (non «Nessuna squadra»)", () => {
    const { container, unmount } = mount({ adminLoading: true, listone: [ENTRY] });
    cleanups.push(unmount);
    expect(byTestId(container, "roster-admin-manual-loading")).not.toBeNull();
    expect(container.textContent).not.toContain("Nessuna squadra");
  });

  it("chi non è admin non aspetta le squadre: con il listone arrivato non resta in caricamento", () => {
    const { container, unmount } = mount({ adminLoading: true, isAdmin: false, listone: [ENTRY] });
    cleanups.push(unmount);
    expect(byTestId(container, "roster-admin-manual-loading")).toBeNull();
  });

  it("quando i dati ci sono già e si rilegge solo dopo un'operazione la scheda non torna in caricamento", () => {
    const { container, unmount } = mount({ adminLoading: true, leagueTeams: [TEAM], listone: [ENTRY] });
    cleanups.push(unmount);
    expect(byTestId(container, "roster-admin-manual-loading")).toBeNull();
    expect(byTestId(container, "roster-admin-listone-empty")).toBeNull();
  });

  it("a caricamento finito senza squadre «Nessuna squadra» c'è, ed è vero", () => {
    const { container, unmount } = mount({ adminLoading: false });
    cleanups.push(unmount);
    expect(byTestId(container, "roster-admin-manual-loading")).toBeNull();
    expect(byTestId(container, "roster-admin-manual-empty")?.textContent).toContain("Nessuna squadra");
  });

  it("l'errore ha la precedenza sul caricamento: solo il messaggio e «Riprova»", () => {
    const { container, unmount } = mount({ adminLoading: true, adminLoadError: "Errore di rete." });
    cleanups.push(unmount);
    expect(byTestId(container, "roster-admin-manual-error")).not.toBeNull();
    expect(byTestId(container, "roster-admin-manual-loading")).toBeNull();
  });
});
