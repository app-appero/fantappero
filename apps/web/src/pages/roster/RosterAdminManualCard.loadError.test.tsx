import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RosterAdminManualCard } from "./RosterAdminManualCard";

// Verifica grafica 1/12: con un errore di caricamento comparivano insieme «Caricamento non riuscito» e
// «Listone vuoto», e mancava «Riprova». Ora solo il messaggio d'errore, con «Riprova».

function mount(props: { adminLoadError: string | null; onRetryLoad?: () => void; isAdmin?: boolean }) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  act(() => {
    root.render(
      createElement(RosterAdminManualCard, {
        isAdmin: props.isAdmin ?? true,
        adminLoadError: props.adminLoadError,
        onRetryLoad: props.onRetryLoad,
        leagueTeams: [],
        targetTeam: null,
        emptySlotsCount: 0,
        adminMessage: null,
        adminError: null,
        listone: [],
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

describe("Inserimento manuale rose: errore di caricamento", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  });

  it("in caso di errore c'è solo il messaggio d'errore, senza «Listone vuoto» né «Nessuna squadra»", () => {
    const { container, unmount } = mount({ adminLoadError: "Impossibile caricare il listone e l'occupazione rosa." });
    cleanups.push(unmount);
    expect(container.querySelector('[data-testid="roster-admin-manual-error"]')?.textContent).toContain(
      "Caricamento non riuscito",
    );
    expect(container.querySelector('[data-testid="roster-admin-listone-empty"]')).toBeNull();
    expect(container.querySelector('[data-testid="roster-admin-manual-empty"]')).toBeNull();
    expect(container.textContent).not.toContain("Listone vuoto");
  });

  it("«Riprova» rilancia il caricamento", () => {
    const onRetryLoad = vi.fn();
    const { container, unmount } = mount({ adminLoadError: "Errore di rete.", onRetryLoad });
    cleanups.push(unmount);
    const retry = container.querySelector<HTMLButtonElement>('[data-testid="roster-admin-manual-retry"]');
    expect(retry?.textContent).toBe("Riprova");
    act(() => {
      retry?.click();
    });
    expect(onRetryLoad).toHaveBeenCalledTimes(1);
  });

  it("senza errore il listone vuoto si vede ancora e non c'è «Riprova»", () => {
    const { container, unmount } = mount({ adminLoadError: null, isAdmin: false });
    cleanups.push(unmount);
    expect(container.querySelector('[data-testid="roster-admin-manual-retry"]')).toBeNull();
    expect(container.querySelector('[data-testid="roster-admin-manual-error"]')).toBeNull();
  });
});
