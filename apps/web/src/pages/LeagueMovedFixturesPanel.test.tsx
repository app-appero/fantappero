import {
  MOVED_FIXTURE_POLICIES,
  MOVED_FIXTURE_POLICY_TEXTS,
  MOVED_FIXTURES_TEXTS,
  type MovedFixturePolicy,
  type MovedFixturesCase,
  type SessionUser,
} from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMovedFixturesMock = vi.fn();
const decideMovedFixturesMock = vi.fn();

vi.mock("../api/movedFixtures", () => ({
  fetchMovedFixtures: (...args: unknown[]) => fetchMovedFixturesMock(...args),
  decideMovedFixtures: (...args: unknown[]) => decideMovedFixturesMock(...args),
  fetchMovedFixturesStatus: vi.fn(),
}));

import { ApiError } from "../api/client";
import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { LeagueMovedFixturesPanel } from "./LeagueMovedFixturesPanel";

const USER: SessionUser = { id: "user-1", displayName: "Rosario", globalRole: "member" };
const HOUR = 3_600_000;

function makeCase(overrides: Partial<MovedFixturesCase> = {}): MovedFixturesCase {
  return {
    roundId: "round-21",
    leagueId: "league-1",
    roundNumber: 21,
    windowStart: "2026-12-04T23:00:00.000Z",
    windowEnd: "2026-12-07T23:00:00.000Z",
    detectedAt: "2026-12-02T10:00:00.000Z",
    fixtures: [
      {
        fixtureId: "fx-1",
        homeName: "Real Sociedad",
        awayName: "Real Madrid",
        competitionName: "LaLiga",
        // 21:00 a Roma (CET, UTC+1).
        kickoffAt: "2026-12-09T20:00:00.000Z",
      },
      {
        fixtureId: "fx-2",
        homeName: "Barcellona",
        awayName: "Atletico",
        competitionName: null,
        kickoffAt: "2026-12-10T19:45:00.000Z",
      },
    ],
    status: "pending",
    policy: null,
    decidedAt: null,
    decidedByName: null,
    autoApplied: false,
    // 5 ore meno un minuto: arrotondate per eccesso fanno «5 ore».
    deadlineAt: new Date(Date.now() + 5 * HOUR - 60_000).toISOString(),
    options: MOVED_FIXTURE_POLICIES.map((policy) => ({
      policy,
      available: true,
      unavailableReason: null,
    })),
    ...overrides,
  };
}

function decidedCase(policy: MovedFixturePolicy, overrides: Partial<MovedFixturesCase> = {}) {
  return makeCase({
    status: "decided",
    policy,
    decidedAt: "2026-12-03T09:30:00.000Z",
    decidedByName: "Rosario",
    ...overrides,
  });
}

describe("«Partite spostate» in Amministrazione lega", () => {
  let container: HTMLDivElement;
  let root: Root;

  const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  async function render(props: { isDemoMode?: boolean; scrollToOnLoad?: boolean } = {}) {
    await act(async () => {
      root.render(
        createElement(LeagueMovedFixturesPanel, {
          leagueId: "league-1",
          isDemoMode: props.isDemoMode ?? false,
          scrollToOnLoad: props.scrollToOnLoad,
        }),
      );
    });
  }

  async function click(id: string) {
    const element = byTestId(id);
    expect(element, id).not.toBeNull();
    await act(async () => {
      element!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  }

  beforeEach(() => {
    saveStoredSession({ accessToken: "access-token", refreshToken: "refresh-token", user: USER });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMovedFixturesMock.mockReset();
    decideMovedFixturesMock.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
  });

  it("senza casi la scheda non si vede", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [] });
    await render();

    expect(fetchMovedFixturesMock).toHaveBeenCalledWith("access-token", "league-1");
    expect(byTestId("moved-fixtures-panel")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("in demo non chiede nulla e non si vede", async () => {
    await render({ isDemoMode: true });

    expect(fetchMovedFixturesMock).not.toHaveBeenCalled();
    expect(byTestId("moved-fixtures-panel")).toBeNull();
  });

  it("un 404 (funzione non ancora sul server) nasconde la scheda senza errori", async () => {
    fetchMovedFixturesMock.mockRejectedValue(new ApiError("Non trovato", 404, "not_found"));
    await render();

    expect(byTestId("moved-fixtures-panel")).toBeNull();
  });

  it("caso in attesa: turno, partite con nuova data (ora di Roma), «Da decidere», ore rimaste e due scelte", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase()] });
    await render();

    const panel = byTestId("moved-fixtures-panel")!;
    expect(panel.querySelector("h2")?.textContent).toBe(MOVED_FIXTURES_TEXTS.title);
    expect(panel.textContent).toContain(MOVED_FIXTURES_TEXTS.intro);

    const card = byTestId("moved-fixtures-case-round-21")!;
    expect(card.querySelector("h3")?.textContent).toBe("Turno 21");
    expect(byTestId("moved-fixtures-badge-round-21")?.textContent).toBe(
      MOVED_FIXTURES_TEXTS.pendingBadge,
    );

    // Le partite, col riepilogo come nome accessibile, e la nuova data a ora di Roma.
    expect(
      card.querySelector('ul[aria-label^="Partite spostate"]')?.getAttribute("aria-label"),
    ).toBe("Partite spostate: Real Sociedad–Real Madrid, Barcellona–Atletico");
    const rows = Array.from(card.querySelectorAll(".fa-moved-case__fixture"));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Real Sociedad–Real Madrid");
    expect(rows[0]?.textContent).toContain("LaLiga");
    expect(rows[0]?.textContent).toMatch(/9 dic.*21:00/);
    expect(rows[1]?.textContent).toContain("Barcellona–Atletico");
    expect(rows[1]?.textContent).toMatch(/10 dic.*20:45/);
    expect(rows[0]?.querySelector("time")?.getAttribute("datetime")).toBe("2026-12-09T20:00:00.000Z");

    expect(byTestId("moved-fixtures-status-round-21")?.textContent).toContain("Scegli entro 5 ore");

    for (const policy of MOVED_FIXTURE_POLICIES) {
      const button = byTestId(`moved-fixtures-choose-round-21-${policy}`) as HTMLButtonElement;
      expect(button.textContent).toBe(MOVED_FIXTURE_POLICY_TEXTS[policy].label);
      expect(button.disabled).toBe(false);
      const description = document.getElementById(button.getAttribute("aria-describedby")!);
      expect(description?.textContent).toBe(MOVED_FIXTURE_POLICY_TEXTS[policy].description);
    }
    // Due pulsanti: «Salta il turno» ed «Escludi quei giocatori». Niente «Schiera subito».
    const labels = Array.from(card.querySelectorAll(".fa-moved-option button")).map(
      (button) => button.textContent,
    );
    expect(labels).toEqual(["Salta il turno", "Escludi quei giocatori"]);
    expect(card.textContent).not.toContain("Schiera subito");
    expect(card.textContent).not.toContain("Disponibile a breve");
    expect(byTestId("moved-fixtures-choose-round-21-play_now")).toBeNull();
  });

  it("anche se un server vecchio manda ancora «Schiera subito» la scheda non lo mostra", async () => {
    fetchMovedFixturesMock.mockResolvedValue({
      cases: [
        makeCase({
          options: [
            { policy: "play_now", available: false, unavailableReason: "Disponibile a breve." },
            { policy: "skip_turn", available: true, unavailableReason: null },
            { policy: "exclude_players", available: true, unavailableReason: null },
          ],
        }),
      ],
    });
    await render();

    expect(byTestId("moved-fixtures-choose-round-21-play_now")).toBeNull();
    expect(byTestId("moved-fixtures-case-round-21")?.textContent).not.toContain("Schiera subito");
    expect(byTestId("moved-fixtures-case-round-21")?.textContent).not.toContain(
      "Disponibile a breve",
    );
  });

  it("a un'ora dalla scadenza dice «1 ora», non «1 ore»", async () => {
    fetchMovedFixturesMock.mockResolvedValue({
      cases: [makeCase({ deadlineAt: new Date(Date.now() + HOUR - 60_000).toISOString() })],
    });
    await render();

    expect(byTestId("moved-fixtures-status-round-21")?.textContent).toContain("Scegli entro 1 ora");
    expect(byTestId("moved-fixtures-status-round-21")?.textContent).not.toContain("1 ore");
  });

  it("caso deciso da un admin: «Deciso: <scelta> da <nome>», senza pulsanti", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [decidedCase("skip_turn")] });
    await render();

    expect(byTestId("moved-fixtures-badge-round-21")?.textContent).toBe(
      MOVED_FIXTURES_TEXTS.decidedBadge,
    );
    const status = byTestId("moved-fixtures-status-round-21")!;
    expect(status.textContent).toContain("Deciso: Salta il turno da Rosario");
    expect(status.textContent).toContain(MOVED_FIXTURE_POLICY_TEXTS.skip_turn.description);
    expect(byTestId("moved-fixtures-auto-round-21")).toBeNull();
    for (const policy of MOVED_FIXTURE_POLICIES) {
      expect(byTestId(`moved-fixtures-choose-round-21-${policy}`)).toBeNull();
    }
  });

  it("caso deciso dal sistema: scelta di sicurezza e la nota «nessuno ha scelto in tempo»", async () => {
    fetchMovedFixturesMock.mockResolvedValue({
      cases: [decidedCase("exclude_players", { autoApplied: true, decidedByName: null })],
    });
    await render();

    const status = byTestId("moved-fixtures-status-round-21")!;
    expect(status.textContent).toContain("Deciso: Escludi quei giocatori");
    expect(status.textContent).not.toContain(" da ");
    expect(byTestId("moved-fixtures-auto-round-21")?.textContent).toBe(
      MOVED_FIXTURES_TEXTS.autoNote,
    );
  });

  it("una scelta non disponibile è un pulsante spento col motivo visibile, e non apre la conferma", async () => {
    fetchMovedFixturesMock.mockResolvedValue({
      cases: [
        makeCase({
          options: [
            {
              policy: "skip_turn",
              available: false,
              unavailableReason: "Il turno è già iniziato: non si può più saltare.",
            },
            { policy: "exclude_players", available: true, unavailableReason: null },
          ],
        }),
      ],
    });
    await render();

    const off = byTestId("moved-fixtures-choose-round-21-skip_turn") as HTMLButtonElement;
    expect(off.disabled).toBe(true);
    expect(byTestId("moved-fixtures-reason-round-21-skip_turn")?.textContent).toBe(
      "Il turno è già iniziato: non si può più saltare.",
    );
    // Il motivo è anche nella descrizione accessibile del pulsante spento.
    const describedBy = off.getAttribute("aria-describedby")!.split(" ");
    expect(describedBy.map((id) => document.getElementById(id)?.textContent)).toContain(
      "Il turno è già iniziato: non si può più saltare.",
    );
    expect(byTestId("moved-fixtures-reason-round-21-exclude_players")).toBeNull();
    expect(
      (byTestId("moved-fixtures-choose-round-21-exclude_players") as HTMLButtonElement).disabled,
    ).toBe(false);

    await click("moved-fixtures-choose-round-21-skip_turn");
    expect(byTestId("moved-fixtures-confirm")).toBeNull();
  });

  it("con la giornata della lega il titolo e la conferma dicono «Giornata N · Turno europeo M»", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase({ leagueRoundNumber: 3 })] });
    await render();

    const card = byTestId("moved-fixtures-case-round-21")!;
    expect(card.querySelector("h3")?.textContent).toBe("Giornata 3 · Turno europeo 21");
    await click("moved-fixtures-choose-round-21-skip_turn");
    expect(byTestId("moved-fixtures-confirm-text")?.textContent).toContain(
      "Giornata 3 · Turno europeo 21: «Salta il turno».",
    );
  });

  it("senza la giornata (server vecchio o turno prima della lega) resta «Turno M»", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase({ leagueRoundNumber: null })] });
    await render();

    expect(byTestId("moved-fixtures-case-round-21")!.querySelector("h3")?.textContent).toBe(
      "Turno 21",
    );
  });

  it("il tocco apre «Sei sicuro?» col testo del patto; «Annulla» chiude senza registrare nulla", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase()] });
    await render();

    await click("moved-fixtures-choose-round-21-skip_turn");

    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("Sei sicuro?");
    expect(byTestId("moved-fixtures-confirm-text")?.textContent).toContain("Turno 21: «Salta il turno».");
    expect(byTestId("moved-fixtures-confirm-text")?.textContent).toContain(
      "La scelta vale per questa lega e non si può cambiare dopo.",
    );
    expect(byTestId("moved-fixtures-confirm")?.textContent).toBe("Conferma");
    expect(byTestId("moved-fixtures-cancel")?.textContent).toBe("Annulla");
    expect(decideMovedFixturesMock).not.toHaveBeenCalled();

    await click("moved-fixtures-cancel");

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(decideMovedFixturesMock).not.toHaveBeenCalled();
    expect(byTestId("moved-fixtures-case-round-21")?.getAttribute("data-status")).toBe("pending");
  });

  it("«Conferma» registra la scelta e la scheda si aggiorna con la risposta del server", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase(), makeCase({ roundId: "round-22", roundNumber: 22 })] });
    decideMovedFixturesMock.mockResolvedValue(decidedCase("skip_turn"));
    await render();

    await click("moved-fixtures-choose-round-21-skip_turn");
    await click("moved-fixtures-confirm");

    expect(decideMovedFixturesMock).toHaveBeenCalledTimes(1);
    expect(decideMovedFixturesMock).toHaveBeenCalledWith(
      "access-token",
      "league-1",
      "round-21",
      "skip_turn",
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    const decided = byTestId("moved-fixtures-case-round-21")!;
    expect(decided.getAttribute("data-status")).toBe("decided");
    // «Scelta fatta»: chi ha deciso e che cosa, e niente giornate che scalano.
    expect(byTestId("moved-fixtures-status-round-21")?.textContent).toContain(
      "Deciso: Salta il turno da Rosario",
    );
    expect(byTestId("moved-fixtures-status-round-21")?.textContent).not.toMatch(/scal/i);
    expect(byTestId("moved-fixtures-choose-round-21-skip_turn")).toBeNull();
    expect(byTestId("moved-fixtures-done-round-21")?.textContent).toBe("Scelta registrata.");
    // L'altro turno resta da decidere.
    expect(byTestId("moved-fixtures-case-round-22")?.getAttribute("data-status")).toBe("pending");
    expect(byTestId("moved-fixtures-choose-round-22-skip_turn")).not.toBeNull();
  });

  it("se il server rifiuta la scelta mostra il suo messaggio in italiano e rilegge i casi", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase()] });
    decideMovedFixturesMock.mockRejectedValue(
      new ApiError("Una delle partite spostate è già iniziata: scegli un'altra opzione.", 409, "conflict"),
    );
    await render();

    await click("moved-fixtures-choose-round-21-skip_turn");
    await click("moved-fixtures-confirm");

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(byTestId("moved-fixtures-decision-error-round-21")?.textContent).toBe(
      "Una delle partite spostate è già iniziata: scegli un'altra opzione.",
    );
    expect(byTestId("moved-fixtures-decision-error-round-21")?.getAttribute("role")).toBe("alert");
    // Il caso è ancora da decidere e la lista è stata riletta (prima lettura + dopo l'errore).
    expect(byTestId("moved-fixtures-case-round-21")?.getAttribute("data-status")).toBe("pending");
    expect(fetchMovedFixturesMock).toHaveBeenCalledTimes(2);
  });

  it("un errore senza messaggio usa il testo italiano di riserva", async () => {
    fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase()] });
    decideMovedFixturesMock.mockRejectedValue("boom");
    await render();

    await click("moved-fixtures-choose-round-21-exclude_players");
    await click("moved-fixtures-confirm");

    expect(byTestId("moved-fixtures-decision-error-round-21")?.textContent).toBe(
      "Non riesco a registrare la scelta. Riprova tra poco.",
    );
  });

  it("se i casi non si caricano dice «Non riesco a caricare…» e «Riprova» li rilegge", async () => {
    fetchMovedFixturesMock.mockRejectedValueOnce(new ApiError("Errore", 500, "server_error"));
    await render();

    expect(byTestId("moved-fixtures-error")?.textContent).toContain(MOVED_FIXTURES_TEXTS.loadError);

    fetchMovedFixturesMock.mockResolvedValueOnce({ cases: [makeCase()] });
    await click("moved-fixtures-retry");

    expect(byTestId("moved-fixtures-error")).toBeNull();
    expect(byTestId("moved-fixtures-case-round-21")).not.toBeNull();
  });

  it("dal link della notifica (?vai=partite-spostate) porta la scheda in vista, una volta sola", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase()] });
      await render({ scrollToOnLoad: true });

      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(byTestId("moved-fixtures-panel"));

      // Una scelta registrata ridisegna la scheda ma non la fa scorrere di nuovo.
      decideMovedFixturesMock.mockResolvedValue(decidedCase("skip_turn"));
      await click("moved-fixtures-choose-round-21-skip_turn");
      await click("moved-fixtures-confirm");
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("senza il link della notifica la scheda non scorre", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    try {
      fetchMovedFixturesMock.mockResolvedValue({ cases: [makeCase()] });
      await render();
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
});
