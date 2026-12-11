import type {
  AdminLeagueTurnStatus,
  RatingFormulaInfo,
  RecalcRoundRow,
  RoundRecalcLogEntry,
  RoundRecalcResult,
} from "@fantappero/contracts";
import { ROUND_RECALC_TEXTS } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchAdminLeagueTurnStatusMock = vi.fn();
const fetchRatingFormulasMock = vi.fn();
const fetchRecalcRoundsMock = vi.fn();
const fetchRoundRecalcLogMock = vi.fn();
const recalcRoundsMock = vi.fn();
vi.mock("../api/admin", () => ({
  runTurniBatch: vi.fn(),
  fetchAdminLeagueTurnStatus: (...args: unknown[]) => fetchAdminLeagueTurnStatusMock(...args),
  generateAllAiLineups: vi.fn(),
  syncAllLeagueTurns: vi.fn(),
  syncCalendarForAllLeagues: vi.fn(),
  importSeasonCalendar: vi.fn(),
  recoverStaleResults: vi.fn(),
  refreshPredictedLineups: vi.fn(),
  calculateCurrentRoundsAllLeagues: vi.fn(),
  repairHistoricalRounds: vi.fn(),
  fetchRatingFormulas: (...args: unknown[]) => fetchRatingFormulasMock(...args),
  fetchRecalcRounds: (...args: unknown[]) => fetchRecalcRoundsMock(...args),
  fetchRoundRecalcLog: (...args: unknown[]) => fetchRoundRecalcLogMock(...args),
  recalcRounds: (...args: unknown[]) => recalcRoundsMock(...args),
}));

vi.mock("../api/leagues", () => ({
  openFantasyTurn: vi.fn(),
  recalculateFantasyTurnCutoff: vi.fn(),
  runAiLineups: vi.fn(),
  calculateCurrentRound: vi.fn(),
}));

import { ApiError } from "../api/client";
import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { AdminTurniPage } from "./AdminTurniPage";

const textareaValueSetter = Object.getOwnPropertyDescriptor(
  window.HTMLTextAreaElement.prototype,
  "value",
)!.set!;

const FORMULAS: RatingFormulaInfo[] = [
  {
    version: "beta-v0.1",
    label: "Formula attuale",
    description: "La formula dei voti di oggi.",
    introducedOn: "2026-11-12",
    isDefault: true,
  },
  {
    version: "beta-v0.2",
    label: "Nuova formula (variante C)",
    description: "Passaggi, risultato della squadra e malus dribbling.",
    introducedOn: "2026-12-01",
    isDefault: false,
  },
];

function row(overrides: Partial<RecalcRoundRow> = {}): RecalcRoundRow {
  return {
    key: "league-1-13",
    roundIds: ["round-13"],
    leagueIds: ["league-1"],
    leaguesCount: 1,
    roundNumber: 13,
    label: "Turno 13",
    windowStart: "2026-11-28T12:00:00Z",
    windowEnd: "2026-11-30T21:00:00Z",
    status: "homologated",
    canRecalc: true,
    blockedReason: null,
    formulaVersion: "beta-v0.1",
    calculatedAt: "2026-11-29T20:00:00Z",
    ...overrides,
  };
}

/** Elenco di UNA lega: 13 ricalcolabile, 14 con partite in corso (grigio), 12 provvisorio ricalcolabile. */
const LEAGUE_ROUNDS: RecalcRoundRow[] = [
  row(),
  row({
    key: "league-1-14",
    roundIds: ["round-14"],
    roundNumber: 14,
    label: "Turno 14",
    status: "in_progress",
    canRecalc: false,
    blockedReason: "Ci sono partite in corso: aspetta che finiscano.",
    formulaVersion: null,
    calculatedAt: null,
  }),
  row({
    key: "league-1-12",
    roundIds: ["round-12"],
    roundNumber: 12,
    label: "Turno 12",
    status: "provisional",
    calculatedAt: "2026-11-22T20:00:00Z",
  }),
];

/** Elenco di TUTTE le leghe: un turno reale può toccare più leghe. */
const ALL_ROUNDS: RecalcRoundRow[] = [
  row({
    key: "window-13",
    roundIds: ["round-13", "round-23"],
    leagueIds: ["league-1", "league-2"],
    leaguesCount: 2,
    formulaVersion: "mixed",
  }),
  row({
    key: "window-14",
    roundIds: ["round-14", "round-24"],
    leagueIds: ["league-1", "league-2"],
    leaguesCount: 2,
    roundNumber: 14,
    label: "Turno 14",
    status: "upcoming",
    canRecalc: false,
    blockedReason: "Il turno non è ancora stato giocato.",
    formulaVersion: null,
    calculatedAt: null,
  }),
];

function logEntry(overrides: Partial<RoundRecalcLogEntry> = {}): RoundRecalcLogEntry {
  return {
    id: "log-1",
    at: "2026-11-29T20:30:00Z",
    actorName: "Rosario",
    leagueId: "league-1",
    leagueName: "Lega Uno",
    roundId: "round-13",
    roundNumber: 13,
    fromVersion: "beta-v0.1",
    toVersion: "beta-v0.2",
    reason: "Provo la variante C",
    status: "ok",
    message: null,
    ...overrides,
  };
}

function league(overrides: Partial<AdminLeagueTurnStatus> = {}): AdminLeagueTurnStatus {
  return {
    leagueId: "league-1",
    leagueName: "Lega Uno",
    currentRoundId: "round-14",
    currentRoundNumber: 14,
    currentRoundStatus: "open",
    homologationStatus: "provisional",
    calendarUpdatedAt: null,
    ...overrides,
  };
}

function doneResult(overrides: Partial<RoundRecalcResult> = {}): RoundRecalcResult {
  return {
    leagues: 1,
    roundsConsidered: 1,
    roundsRecalculated: 1,
    roundsFailed: 0,
    errors: [],
    ...overrides,
  };
}

describe("AdminTurniPage — «Ricalcola turno» (1.6)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    for (const mock of [
      fetchAdminLeagueTurnStatusMock,
      fetchRatingFormulasMock,
      fetchRecalcRoundsMock,
      fetchRoundRecalcLogMock,
      recalcRoundsMock,
    ]) {
      mock.mockReset();
    }
    fetchAdminLeagueTurnStatusMock.mockResolvedValue([
      league(),
      league({ leagueId: "league-2", leagueName: "Lega Due", currentRoundId: null, currentRoundNumber: null }),
    ]);
    fetchRatingFormulasMock.mockResolvedValue({ formulas: FORMULAS });
    // «Lega Uno» usa la variante C: i suoi turni nuovi si calcolano con beta-v0.2, non con la
    // predefinita globale (`isDefault`, beta-v0.1). Senza lega il server non indica nessuna formula.
    fetchRecalcRoundsMock.mockImplementation((_token: string, leagueId?: string | null) =>
      Promise.resolve({
        rounds: leagueId ? LEAGUE_ROUNDS : ALL_ROUNDS,
        leagueFormulaVersion: leagueId ? "beta-v0.2" : null,
      }),
    );
    fetchRoundRecalcLogMock.mockResolvedValue({ entries: [logEntry()] });
    saveStoredSession({
      accessToken: "token-123",
      refreshToken: "refresh-123",
      user: { id: "user-1", displayName: "Operatore Test", globalRole: "global_operator" },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    clearStoredSession();
  });

  function byTestId<T extends HTMLElement = HTMLElement>(testId: string): T | null {
    return container.querySelector<T>(`[data-testid="${testId}"]`);
  }

  function must<T extends HTMLElement = HTMLElement>(testId: string): T {
    const element = byTestId<T>(testId);
    expect(element, testId).not.toBeNull();
    return element!;
  }

  async function settle() {
    await act(async () => {
      for (let index = 0; index < 5; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    });
  }

  async function click(testId: string) {
    const element = must(testId);
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await settle();
  }

  async function typeReason(value: string) {
    const area = must<HTMLTextAreaElement>("recalc-reason");
    await act(async () => {
      textareaValueSetter.call(area, value);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function renderPage() {
    await act(async () => {
      root.render(createElement(AdminTurniPage));
    });
    await settle();
  }

  async function openForLeague() {
    await renderPage();
    await click("admin-turni-round-recalc-league-1");
  }

  async function openForAll() {
    await renderPage();
    await click("admin-turni-round-recalc-all");
  }

  /** Scelte minime per accendere «Ricalcola»: formula C, turno 13, motivo. */
  async function fillValidChoice() {
    await click("recalc-formula-beta-v0.2");
    await click("recalc-round-league-1-13");
    await typeReason("Provo la variante C");
  }

  describe("apertura", () => {
    it("mette «Ricalcola turno» fra le azioni massive e su ogni lega, con il nome della lega", async () => {
      await renderPage();

      expect(must("admin-turni-round-recalc-all").textContent).toBe("Ricalcola turno");
      expect(must("admin-turni-round-recalc-all").getAttribute("aria-label")).toBe(
        "Ricalcola turno · Tutte le leghe attive",
      );
      expect(must("admin-turni-round-recalc-league-1").getAttribute("aria-label")).toBe(
        "Ricalcola turno · Lega Uno",
      );
      // Anche una lega senza turno corrente può avere turni passati da ricalcolare.
      expect(must("admin-turni-round-recalc-league-2").getAttribute("aria-label")).toBe(
        "Ricalcola turno · Lega Due",
      );
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(fetchRecalcRoundsMock).not.toHaveBeenCalled();
    });

    it("dal pulsante generico apre la finestra per tutte le leghe attive", async () => {
      await openForAll();

      const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
      expect(dialog).not.toBeNull();
      expect(dialog!.getAttribute("aria-modal")).toBe("true");
      const titleId = dialog!.getAttribute("aria-labelledby")!;
      expect(container.querySelector(`[id="${titleId}"]`)!.textContent).toBe("Ricalcola turno");
      expect(must("recalc-scope").textContent).toBe("Ambito: Tutte le leghe attive");
      expect(fetchRatingFormulasMock).toHaveBeenCalledWith("token-123");
      expect(fetchRecalcRoundsMock).toHaveBeenCalledWith("token-123", null);
      expect(fetchRoundRecalcLogMock).toHaveBeenCalledWith("token-123", null, 10);
      // Con tutte le leghe la riga dice quante leghe tocca e che le formule sono diverse.
      expect(must("recalc-round-row-window-13").textContent).toContain(
        "Turno 13 · calcolato con formule diverse il 29/11/2026 · 2 leghe",
      );
    });

    it("da una lega apre la finestra solo per quella lega e lo dice nel titolo", async () => {
      await openForLeague();

      const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
      const titleId = dialog.getAttribute("aria-labelledby")!;
      expect(container.querySelector(`[id="${titleId}"]`)!.textContent).toBe(
        "Ricalcola turno · Lega Uno",
      );
      expect(must("recalc-scope").textContent).toBe("Ambito: Lega Uno");
      expect(fetchRecalcRoundsMock).toHaveBeenCalledWith("token-123", "league-1");
      expect(fetchRoundRecalcLogMock).toHaveBeenCalledWith("token-123", "league-1", 10);
      // Un turno per riga: niente «2 leghe».
      expect(must("recalc-round-row-league-1-13").textContent).toContain(
        "Turno 13 · calcolato con Formula attuale (beta-v0.1) il 29/11/2026",
      );
      expect(must("recalc-round-row-league-1-13").textContent).not.toContain("leghe");
    });

    it("«Chiudi» richiude la finestra", async () => {
      await openForLeague();

      await click("recalc-close");

      expect(container.querySelector('[role="dialog"]')).toBeNull();
    });

    it("con un motivo già scritto, «Chiudi» chiede conferma: «Resta qui» tiene tutto, «Chiudi» lo perde", async () => {
      await openForLeague();
      await typeReason("Provo la variante C");

      await click("recalc-close");

      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
      expect(must("recalc-close-confirm-text").textContent).toContain("Hai scritto un motivo");
      expect(container.textContent).toContain("Chiudere senza ricalcolare?");

      await click("recalc-close-confirm-cancel");

      expect(byTestId("recalc-close-confirm-text")).toBeNull();
      expect(must<HTMLTextAreaElement>("recalc-reason").value).toBe("Provo la variante C");

      await click("recalc-close");
      await click("recalc-close-confirm-confirm");

      expect(container.querySelector('[role="dialog"]')).toBeNull();
    });

    it("con un motivo già scritto anche Esc e la ✕ chiedono conferma invece di chiudere", async () => {
      await openForLeague();
      await typeReason("Provo la variante C");

      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(byTestId("recalc-close-confirm-text")).not.toBeNull();
      expect(must("recalc-modal")).not.toBeNull();

      // Esc dentro la domanda la chiude (e basta): la finestra del ricalcolo resta, con il motivo.
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(byTestId("recalc-close-confirm-text")).toBeNull();
      expect(must<HTMLTextAreaElement>("recalc-reason").value).toBe("Provo la variante C");

      const closeX = container.querySelector<HTMLElement>(".fa-modal__header .fa-modal__close")!;
      await act(async () => {
        closeX.click();
      });
      expect(byTestId("recalc-close-confirm-text")).not.toBeNull();
    });

    it("un motivo di soli spazi non conta: si chiude subito", async () => {
      await openForLeague();
      await typeReason("   ");

      await click("recalc-close");

      expect(container.querySelector('[role="dialog"]')).toBeNull();
    });

    it("intestazione e piede sono fissi: «Motivo», «Ricalcola con…» e «Chiudi» stanno nel piede, fuori dal corpo che scorre", async () => {
      await openForLeague();

      const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
      const header = dialog.querySelector<HTMLElement>(".fa-modal__header")!;
      const body = dialog.querySelector<HTMLElement>(".fa-modal__body")!;
      const footer = dialog.querySelector<HTMLElement>(".fa-modal__footer")!;
      // Titolo e ✕ nell'intestazione.
      expect(header.querySelector(".fa-modal__title")!.textContent).toBe("Ricalcola turno · Lega Uno");
      expect(header.querySelector(".fa-modal__close")).not.toBeNull();
      // Nel piede: motivo, pulsante di invio e «Chiudi».
      expect(footer.contains(must("recalc-reason"))).toBe(true);
      expect(footer.contains(must("recalc-submit"))).toBe(true);
      expect(footer.contains(must("recalc-close"))).toBe(true);
      // Nel corpo che scorre: formule, turni, registro (e non il piede).
      expect(body.contains(must("recalc-formulas"))).toBe(true);
      expect(body.contains(must("recalc-rounds"))).toBe(true);
      expect(body.contains(must("recalc-log"))).toBe(true);
      expect(body.contains(must("recalc-reason"))).toBe(false);
      expect(body.contains(must("recalc-submit"))).toBe(false);
      expect(body.contains(must("recalc-close"))).toBe(false);
    });

    it("il focus gira dentro la finestra con Tab e Maiusc+Tab e Esc la chiude", async () => {
      await openForLeague();
      const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
      const closeX = dialog.querySelector<HTMLElement>(".fa-modal__close")!;
      const closeButton = must("recalc-close");
      const tab = (shiftKey: boolean) => {
        const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
        act(() => {
          document.activeElement!.dispatchEvent(event);
        });
        return event;
      };

      // Dall'ultimo (Chiudi) il Tab torna alla ✕; dalla ✕ il Maiusc+Tab arriva a Chiudi.
      closeButton.focus();
      expect(tab(false).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(closeX);
      expect(tab(true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(closeButton);

      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
    });
  });

  describe("scelta della formula", () => {
    it("ha una scheda per formula con nome, versione e data di creazione; «in uso» solo la formula della lega", async () => {
      await openForLeague();

      // La lega usa la variante C: «in uso per i turni nuovi» va su beta-v0.2, non sulla predefinita
      // globale beta-v0.1 (`isDefault`), che prima veniva segnata sempre (QA dell'11/12).
      const current = must("recalc-formula-card-beta-v0.1").textContent!;
      expect(current).toContain("Formula attuale · beta-v0.1 · creata il 12/11/2026");
      expect(current).toContain("La formula dei voti di oggi.");
      expect(current).not.toContain("in uso per i turni nuovi");
      expect(byTestId("recalc-formula-default-beta-v0.1")).toBeNull();
      const next = must("recalc-formula-card-beta-v0.2").textContent!;
      expect(next).toContain("Nuova formula (variante C) · beta-v0.2 · creata il 01/12/2026");
      expect(next).toContain("Passaggi, risultato della squadra e malus dribbling.");
      expect(next).toContain("in uso per i turni nuovi");
      expect(must("recalc-formula-default-beta-v0.2").textContent).toBe("in uso per i turni nuovi");
    });

    it("in una lega con la formula classica «in uso» è la formula attuale", async () => {
      fetchRecalcRoundsMock.mockImplementation(() =>
        Promise.resolve({ rounds: LEAGUE_ROUNDS, leagueFormulaVersion: "beta-v0.1" }),
      );
      await openForLeague();

      expect(must("recalc-formula-card-beta-v0.1").textContent).toContain("in uso per i turni nuovi");
      expect(must("recalc-formula-card-beta-v0.2").textContent).not.toContain("in uso per i turni nuovi");
    });

    it("con «Tutte le leghe attive» nessuna formula è «in uso per i turni nuovi»: ogni lega ha la sua", async () => {
      await openForAll();

      for (const version of ["beta-v0.1", "beta-v0.2"]) {
        expect(must(`recalc-formula-card-${version}`).textContent).not.toContain("in uso per i turni nuovi");
        expect(byTestId(`recalc-formula-default-${version}`)).toBeNull();
      }
    });

    it("le schede sono un gruppo di scelte con la sua legenda e nome e descrizione per lo screen reader", async () => {
      await openForLeague();

      const group = must("recalc-formulas");
      expect(group.tagName).toBe("FIELDSET");
      expect(group.querySelector("legend")!.textContent).toBe("Scegli la formula");
      const radio = must<HTMLInputElement>("recalc-formula-beta-v0.2");
      expect(radio.type).toBe("radio");
      expect(container.querySelector(`[id="${radio.getAttribute("aria-labelledby")}"]`)!.textContent).toBe(
        "Nuova formula (variante C) · beta-v0.2 · creata il 01/12/2026",
      );
      expect(container.querySelector(`[id="${radio.getAttribute("aria-describedby")}"]`)!.textContent).toBe(
        "Passaggi, risultato della squadra e malus dribbling.",
      );
    });

    it("non sceglie nessuna formula da sola: va scelta, e il pulsante porta il nome della scelta", async () => {
      await openForLeague();

      expect(must<HTMLInputElement>("recalc-formula-beta-v0.1").checked).toBe(false);
      expect(must<HTMLInputElement>("recalc-formula-beta-v0.2").checked).toBe(false);
      expect(must("recalc-submit").textContent).toBe("Ricalcola turno");

      await click("recalc-formula-beta-v0.2");

      expect(must<HTMLInputElement>("recalc-formula-beta-v0.2").checked).toBe(true);
      expect(must("recalc-submit").textContent).toBe("Ricalcola con Nuova formula (variante C)");
    });

    it("se le formule non arrivano un riquadro con i testi condivisi (non quello grezzo del server) e «Riprova» le rilegge", async () => {
      fetchRatingFormulasMock.mockRejectedValueOnce(new ApiError("Formule non raggiungibili.", 503, "unavailable"));
      await openForLeague();

      const panel = must("recalc-formulas-error").textContent!;
      expect(panel).toContain(ROUND_RECALC_TEXTS.loadErrorTitle);
      expect(panel).toContain(ROUND_RECALC_TEXTS.loadErrorMessage);
      expect(panel).not.toContain("Formule non raggiungibili.");
      // Una sola scelta mancante: turni e registro restano com'erano e non vengono riletti.
      expect(byTestId("recalc-load-error")).toBeNull();
      expect(byTestId("recalc-rounds-error")).toBeNull();

      await click("recalc-formulas-error-retry");

      expect(fetchRatingFormulasMock).toHaveBeenCalledTimes(2);
      expect(fetchRecalcRoundsMock).toHaveBeenCalledTimes(1);
      expect(fetchRoundRecalcLogMock).toHaveBeenCalledTimes(1);
      expect(byTestId("recalc-formulas-error")).toBeNull();
      expect(byTestId("recalc-formula-beta-v0.2")).not.toBeNull();
    });

    it("se formule, turni e registro non arrivano c'è UN solo riquadro con UN solo «Riprova», che rilegge tutte e tre", async () => {
      fetchRatingFormulasMock.mockRejectedValueOnce(new ApiError("Formule non raggiungibili.", 503, "unavailable"));
      fetchRecalcRoundsMock.mockRejectedValueOnce(new ApiError("Turni non disponibili adesso.", 500, "boom"));
      fetchRoundRecalcLogMock.mockRejectedValueOnce(new ApiError("Registro non disponibile adesso.", 500, "boom"));
      await openForLeague();

      const panel = must("recalc-load-error");
      expect(panel.textContent).toContain("Non riesco a caricare i dati");
      expect(panel.textContent).toContain("Controlla la connessione e riprova.");
      expect(container.textContent).not.toContain("Formule non raggiungibili.");
      expect(container.textContent).not.toContain("Turni non disponibili adesso.");
      expect(container.textContent).not.toContain("Registro non disponibile adesso.");
      // Gli altri tre riquadri e le tre sezioni non ci sono.
      expect(byTestId("recalc-formulas-error")).toBeNull();
      expect(byTestId("recalc-rounds-error")).toBeNull();
      expect(byTestId("recalc-log-error")).toBeNull();
      expect(byTestId("recalc-formulas")).toBeNull();
      expect(byTestId("recalc-rounds")).toBeNull();
      expect(byTestId("recalc-log")).toBeNull();
      expect(container.querySelectorAll('[data-ui-state="error"]')).toHaveLength(1);
      const retries = Array.from(container.querySelectorAll("button")).filter(
        (button) => button.textContent === ROUND_RECALC_TEXTS.retryLabel,
      );
      expect(retries).toHaveLength(1);
      // Il piede (motivo, pulsante, «Chiudi») resta, così si può sempre chiudere.
      expect(byTestId("recalc-close")).not.toBeNull();

      await click("recalc-load-error-retry");

      expect(fetchRatingFormulasMock).toHaveBeenCalledTimes(2);
      expect(fetchRecalcRoundsMock).toHaveBeenCalledTimes(2);
      expect(fetchRoundRecalcLogMock).toHaveBeenCalledTimes(2);
      expect(byTestId("recalc-load-error")).toBeNull();
      expect(byTestId("recalc-formula-beta-v0.2")).not.toBeNull();
      expect(byTestId("recalc-rounds-list")).not.toBeNull();
      expect(byTestId("recalc-log")).not.toBeNull();
    });

    it("con due su tre che falliscono il riquadro è unico e il resto si vede", async () => {
      fetchRatingFormulasMock.mockRejectedValueOnce(new ApiError("Formule non raggiungibili.", 503, "unavailable"));
      fetchRecalcRoundsMock.mockRejectedValueOnce(new ApiError("Turni non disponibili adesso.", 500, "boom"));
      await openForLeague();

      expect(container.querySelectorAll('[data-ui-state="error"]')).toHaveLength(1);
      expect(byTestId("recalc-load-error")).not.toBeNull();
      expect(byTestId("recalc-log")).not.toBeNull();
    });
  });

  describe("elenco dei turni", () => {
    it("di serie mostra SOLO i turni ricalcolabili, e il pulsante dice quanti non ricalcolabili restano nascosti", async () => {
      await openForLeague();

      expect(byTestId("recalc-round-row-league-1-13")).not.toBeNull();
      expect(byTestId("recalc-round-row-league-1-12")).not.toBeNull();
      expect(byTestId("recalc-round-row-league-1-14")).toBeNull();
      const toggle = must("recalc-toggle-blocked");
      expect(toggle.textContent).toBe("Mostra anche i turni non ricalcolabili (1)");
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
    });

    it("il pulsante mostra anche i non ricalcolabili e poi li nasconde di nuovo", async () => {
      await openForLeague();

      await click("recalc-toggle-blocked");

      expect(byTestId("recalc-round-row-league-1-14")).not.toBeNull();
      expect(must("recalc-toggle-blocked").textContent).toBe("Nascondi i turni non ricalcolabili");
      expect(must("recalc-toggle-blocked").getAttribute("aria-expanded")).toBe("true");

      await click("recalc-toggle-blocked");

      expect(byTestId("recalc-round-row-league-1-14")).toBeNull();
      expect(must("recalc-toggle-blocked").textContent).toBe("Mostra anche i turni non ricalcolabili (1)");
    });

    it("se nessun turno è non ricalcolabile il pulsante non c'è", async () => {
      fetchRecalcRoundsMock.mockImplementation(() =>
        Promise.resolve({ rounds: LEAGUE_ROUNDS.filter((item) => item.canRecalc) }),
      );
      await openForLeague();

      expect(byTestId("recalc-toggle-blocked")).toBeNull();
      expect(byTestId("recalc-round-row-league-1-13")).not.toBeNull();
    });

    it("se TUTTI i turni sono non ricalcolabili dice «Nessun turno» e il pulsante li apre", async () => {
      fetchRecalcRoundsMock.mockImplementation(() =>
        Promise.resolve({ rounds: LEAGUE_ROUNDS.filter((item) => !item.canRecalc) }),
      );
      await openForLeague();

      expect(must("recalc-rounds-empty").textContent).toContain("Non ci sono turni da ricalcolare.");
      expect(must<HTMLButtonElement>("recalc-select-all").disabled).toBe(true);

      await click("recalc-toggle-blocked");

      expect(byTestId("recalc-rounds-empty")).toBeNull();
      expect(byTestId("recalc-round-row-league-1-14")).not.toBeNull();
    });

    it("con 93 turni (73 non ricalcolabili) di serie ne mostra 20, e «Scegli tutti» ne sceglie 20", async () => {
      const many: RecalcRoundRow[] = Array.from({ length: 93 }, (_, index) =>
        row({
          key: `r-${index}`,
          roundIds: [`round-${index}`],
          roundNumber: index + 1,
          label: `Turno ${index + 1}`,
          canRecalc: index < 20,
          status: index < 20 ? "homologated" : "upcoming",
          blockedReason: index < 20 ? null : "Il turno non è ancora stato giocato.",
        }),
      );
      fetchRecalcRoundsMock.mockImplementation(() => Promise.resolve({ rounds: many }));
      await openForLeague();

      expect(container.querySelectorAll('[data-testid^="recalc-round-row-"]')).toHaveLength(20);
      expect(must("recalc-toggle-blocked").textContent).toBe("Mostra anche i turni non ricalcolabili (73)");

      await click("recalc-select-all");
      expect(must("recalc-count").textContent).toBe("20 turni scelti");

      await click("recalc-toggle-blocked");
      expect(container.querySelectorAll('[data-testid^="recalc-round-row-"]')).toHaveLength(93);
      // Le righe grigie non si scelgono nemmeno dopo «Scegli tutti».
      await click("recalc-select-none");
      await click("recalc-select-all");
      expect(must("recalc-count").textContent).toBe("20 turni scelti");
    });

    it("le righe non ricalcolabili (a richiesta) sono grigie, senza casella attiva e dicono perché", async () => {
      await openForLeague();
      await click("recalc-toggle-blocked");

      const blockedRow = must("recalc-round-row-league-1-14");
      expect(blockedRow.className).toContain("fa-recalc-round--blocked");
      const box = must<HTMLInputElement>("recalc-round-league-1-14");
      expect(box.disabled).toBe(true);
      expect(blockedRow.textContent).toContain("Turno 14 · mai calcolato");
      expect(blockedRow.textContent).toContain("Partite in corso");
      const reason = must("recalc-round-blocked-league-1-14");
      expect(reason.textContent).toBe("Ci sono partite in corso: aspetta che finiscano.");
      expect(box.getAttribute("aria-describedby")).toBe(reason.id);
      // Quelle ricalcolabili sono normali.
      expect(must<HTMLInputElement>("recalc-round-league-1-13").disabled).toBe(false);
      expect(must("recalc-round-row-league-1-13").className).not.toContain("--blocked");
      expect(must("recalc-round-row-league-1-13").textContent).toContain("Omologato");
    });

    it("«Scegli tutti i ricalcolabili» sceglie solo quelli che si possono ricalcolare", async () => {
      await openForLeague();
      expect(must("recalc-count").textContent).toBe("Nessun turno scelto");

      await click("recalc-select-all");

      expect(must<HTMLInputElement>("recalc-round-league-1-13").checked).toBe(true);
      expect(must<HTMLInputElement>("recalc-round-league-1-12").checked).toBe(true);
      expect(byTestId("recalc-round-league-1-14")).toBeNull();
      expect(must("recalc-count").textContent).toBe("2 turni scelti");

      // Anche con i grigi in vista la scelta resta ai due ricalcolabili.
      await click("recalc-toggle-blocked");
      expect(must<HTMLInputElement>("recalc-round-league-1-14").checked).toBe(false);
      expect(must("recalc-count").textContent).toBe("2 turni scelti");

      await click("recalc-select-none");
      expect(must("recalc-count").textContent).toBe("Nessun turno scelto");
    });

    it("con un solo turno scelto il conteggio è al singolare", async () => {
      await openForLeague();

      await click("recalc-round-league-1-13");

      expect(must("recalc-count").textContent).toBe("1 turno scelto");
    });

    it("se i turni non arrivano mostra il riquadro con i testi condivisi e «Riprova» rilegge solo i turni", async () => {
      fetchRecalcRoundsMock.mockRejectedValueOnce(new ApiError("Turni non disponibili adesso.", 500, "boom"));
      await openForLeague();

      const panel = must("recalc-rounds-error").textContent!;
      expect(panel).toContain("Non riesco a caricare i dati");
      expect(panel).toContain("Controlla la connessione e riprova.");
      expect(panel).not.toContain("Turni non disponibili adesso.");
      expect(must<HTMLButtonElement>("recalc-select-all").disabled).toBe(true);
      expect(byTestId("recalc-toggle-blocked")).toBeNull();

      await click("recalc-rounds-error-retry");

      expect(fetchRecalcRoundsMock).toHaveBeenCalledTimes(2);
      expect(fetchRatingFormulasMock).toHaveBeenCalledTimes(1);
      expect(byTestId("recalc-rounds-error")).toBeNull();
      expect(byTestId("recalc-round-row-league-1-13")).not.toBeNull();
    });
  });

  describe("motivo e pulsante", () => {
    it("il motivo è obbligatorio: senza motivo (anche solo spazi) il pulsante resta spento e dice cosa manca", async () => {
      await openForLeague();
      const submit = must<HTMLButtonElement>("recalc-submit");

      expect(submit.disabled).toBe(true);
      expect(must("recalc-missing").textContent).toBe(
        "Per ricalcolare scegli una formula, almeno un turno e il motivo.",
      );

      await click("recalc-formula-beta-v0.2");
      await click("recalc-round-league-1-13");
      expect(submit.disabled).toBe(true);
      expect(must("recalc-missing").textContent).toBe("Per ricalcolare scegli il motivo.");
      expect(container.textContent).toContain("Indica il motivo del ricalcolo.");

      await typeReason("   ");
      expect(submit.disabled).toBe(true);

      await typeReason("Provo la variante C");
      expect(submit.disabled).toBe(false);
      expect(byTestId("recalc-missing")).toBeNull();
      expect(submit.textContent).toBe("Ricalcola con Nuova formula (variante C)");
      expect(must<HTMLTextAreaElement>("recalc-reason").required).toBe(true);
    });

    it("senza turni scelti il pulsante resta spento anche con formula e motivo", async () => {
      await openForLeague();

      await click("recalc-formula-beta-v0.2");
      await typeReason("Provo la variante C");

      expect(must<HTMLButtonElement>("recalc-submit").disabled).toBe(true);
      expect(must("recalc-missing").textContent).toBe("Per ricalcolare scegli almeno un turno.");
    });
  });

  describe("conferma, avanzamento e risultato", () => {
    it("chiede «Sei sicuro?» con turni, formula e lega, e non parte se si annulla", async () => {
      await openForLeague();
      await fillValidChoice();

      await click("recalc-submit");

      expect(container.textContent).toContain("Sei sicuro?");
      const text = must("recalc-confirm-text").textContent!;
      expect(text).toContain("Ricalcolo 1 turno della lega «Lega Uno» con «Nuova formula (variante C)».");
      expect(text).toContain("Nessuna notifica parte.");
      expect(text).toContain("Per tornare indietro basta rifare il ricalcolo con la formula precedente.");
      expect(must("recalc-confirm-confirm").textContent).toBe("Ricalcola");
      expect(recalcRoundsMock).not.toHaveBeenCalled();

      await click("recalc-confirm-cancel");

      expect(byTestId("recalc-confirm-text")).toBeNull();
      expect(recalcRoundsMock).not.toHaveBeenCalled();
      // La finestra e le scelte restano come erano.
      expect(must<HTMLTextAreaElement>("recalc-reason").value).toBe("Provo la variante C");
      expect(must<HTMLInputElement>("recalc-round-league-1-13").checked).toBe(true);
    });

    it("con tutte le leghe la conferma conta i turni e non cita nessuna lega", async () => {
      await openForAll();
      await click("recalc-formula-beta-v0.1");
      await click("recalc-round-window-13");
      await typeReason("Torno alla formula attuale");

      await click("recalc-submit");

      expect(must("recalc-confirm-text").textContent).toContain(
        "Ricalcolo 1 turno di tutte le leghe scelte con «Formula attuale».",
      );
    });

    it("dopo la conferma manda formula, turni e motivo e mostra avanzamento, poi il risultato", async () => {
      let finish: (result: RoundRecalcResult) => void = () => undefined;
      recalcRoundsMock.mockImplementation(
        (_token: string, _body: unknown, options: { onProgress: (progress: unknown) => void }) =>
          new Promise<RoundRecalcResult>((resolve) => {
            options.onProgress({
              jobId: "job-1",
              status: "running",
              percent: 40,
              stage: "ratings",
              message: "Ricalcolo i voti del turno 13",
            });
            finish = resolve;
          }),
      );
      await openForLeague();
      await fillValidChoice();
      await click("recalc-submit");

      await click("recalc-confirm-confirm");

      expect(recalcRoundsMock).toHaveBeenCalledTimes(1);
      expect(recalcRoundsMock.mock.calls[0]![0]).toBe("token-123");
      expect(recalcRoundsMock.mock.calls[0]![1]).toEqual({
        roundIds: ["round-13"],
        formulaVersion: "beta-v0.2",
        reason: "Provo la variante C",
      });
      expect(must("recalc-progress").textContent).toContain("Ricalcolo i voti del turno 13 (40%)");
      expect(container.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("40");
      // Durante il lavoro non si può né rilanciare né chiudere.
      expect(must<HTMLButtonElement>("recalc-submit").disabled).toBe(true);
      expect(must<HTMLButtonElement>("recalc-close").disabled).toBe(true);
      const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
      await act(async () => {
        dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
      // Il fuoco va all'esito, così lo segue anche chi usa la tastiera.
      expect(document.activeElement).toBe(must("recalc-outcome"));

      await act(async () => {
        finish(doneResult());
      });
      await settle();

      expect(byTestId("recalc-progress")).toBeNull();
      expect(must("recalc-result").textContent).toContain(
        "Turni ricalcolati: 1, falliti: 0 (su 1 considerati, 1 lega).",
      );
      expect(must("recalc-result").textContent).toContain("Turni ricalcolati");
      expect(must<HTMLButtonElement>("recalc-close").disabled).toBe(false);
    });

    it("a lavoro finito rilegge elenco, registro e pagina: la riga mostra la formula nuova e la data", async () => {
      // Dopo il ricalcolo il server dice che il turno 13 è stato calcolato con la formula nuova.
      let recalculated = false;
      recalcRoundsMock.mockImplementation(async () => {
        recalculated = true;
        return doneResult();
      });
      fetchRecalcRoundsMock.mockImplementation((_token: string, leagueId?: string | null) =>
        Promise.resolve({
          rounds: leagueId
            ? LEAGUE_ROUNDS.map((item) =>
                recalculated && item.key === "league-1-13"
                  ? { ...item, formulaVersion: "beta-v0.2", calculatedAt: "2026-12-01T09:00:00Z" }
                  : item,
              )
            : ALL_ROUNDS,
        }),
      );
      fetchRoundRecalcLogMock.mockImplementation(() =>
        Promise.resolve({
          entries: recalculated
            ? [logEntry({ id: "log-2", at: "2026-12-01T09:00:00Z", reason: "Provo la variante C" }), logEntry()]
            : [logEntry()],
        }),
      );
      await openForLeague();
      expect(fetchAdminLeagueTurnStatusMock).toHaveBeenCalledTimes(1);
      expect(must("recalc-round-row-league-1-13").textContent).toContain("Formula attuale (beta-v0.1)");
      await fillValidChoice();
      await click("recalc-submit");

      await click("recalc-confirm-confirm");

      expect(fetchRecalcRoundsMock).toHaveBeenCalledTimes(2);
      expect(fetchRoundRecalcLogMock).toHaveBeenCalledTimes(2);
      expect(fetchAdminLeagueTurnStatusMock).toHaveBeenCalledTimes(2);
      expect(must("recalc-round-row-league-1-13").textContent).toContain(
        "Turno 13 · calcolato con Nuova formula (variante C) (beta-v0.2) il 01/12/2026",
      );
      expect(container.querySelectorAll('[data-testid^="recalc-log-entry-"]')).toHaveLength(2);
      // Scelta dei turni e motivo si svuotano; la formula scelta resta.
      expect(must<HTMLInputElement>("recalc-round-league-1-13").checked).toBe(false);
      expect(must<HTMLTextAreaElement>("recalc-reason").value).toBe("");
      expect(must<HTMLInputElement>("recalc-formula-beta-v0.2").checked).toBe(true);
      // La tabella della pagina non sparisce durante la rilettura (il pulsante che ha aperto la finestra resta).
      expect(byTestId("admin-turni-loading")).toBeNull();
      expect(byTestId("admin-turni-round-recalc-league-1")).not.toBeNull();
    });

    it("mostra quanti turni sono falliti e gli errori in elenco", async () => {
      recalcRoundsMock.mockResolvedValue(
        doneResult({
          roundsConsidered: 2,
          roundsRecalculated: 1,
          roundsFailed: 1,
          errors: [
            { leagueName: "Lega Uno", roundNumber: "12", message: "Mancano i voti di una partita." },
            { leagueName: "", roundNumber: "", message: "Lavoro interrotto." },
          ],
        }),
      );
      await openForLeague();
      await click("recalc-formula-beta-v0.2");
      await click("recalc-select-all");
      await typeReason("Provo la variante C");
      await click("recalc-submit");

      await click("recalc-confirm-confirm");

      expect(must("recalc-result").textContent).toContain("Ricalcolo finito con errori");
      expect(must("recalc-result").textContent).toContain(
        "Turni ricalcolati: 1, falliti: 1 (su 2 considerati, 1 lega).",
      );
      const errors = Array.from(container.querySelectorAll('[data-testid="recalc-result-errors"] li')).map(
        (item) => item.textContent,
      );
      expect(errors).toEqual([
        "Lega Lega Uno · turno 12 · Mancano i voti di una partita.",
        "Lavoro interrotto.",
      ]);
    });

    it("mostra l'errore del server (es. partite in corso) e tiene le scelte per riprovare", async () => {
      recalcRoundsMock.mockRejectedValue(
        new ApiError("Ci sono partite in corso: riprova quando sono finite.", 409, "round_recalc_blocked"),
      );
      await openForLeague();
      await fillValidChoice();
      await click("recalc-submit");

      await click("recalc-confirm-confirm");

      expect(must("recalc-error").textContent).toContain("Ricalcolo non riuscito");
      expect(must("recalc-error").textContent).toContain("Ci sono partite in corso: riprova quando sono finite.");
      expect(byTestId("recalc-result")).toBeNull();
      expect(must<HTMLTextAreaElement>("recalc-reason").value).toBe("Provo la variante C");
      expect(must<HTMLInputElement>("recalc-round-league-1-13").checked).toBe(true);
      expect(must<HTMLButtonElement>("recalc-submit").disabled).toBe(false);
      expect(must<HTMLButtonElement>("recalc-close").disabled).toBe(false);
    });

    it("per un errore che non è del server (rete) mostra un testo generico, senza dettagli tecnici", async () => {
      recalcRoundsMock.mockRejectedValue(new Error("TypeError: fetch failed at 127.0.0.1"));
      await openForLeague();
      await fillValidChoice();
      await click("recalc-submit");

      await click("recalc-confirm-confirm");

      expect(must("recalc-error").textContent).toContain("Ricalcolo del turno non riuscito.");
      expect(must("recalc-error").textContent).not.toContain("127.0.0.1");
    });
  });

  describe("registro dei ricalcoli", () => {
    it("mostra quando, chi, lega, turno, da → a, motivo ed esito", async () => {
      await openForLeague();

      const entry = must("recalc-log-entry-log-1").textContent!;
      expect(entry).toContain("Lega Uno · Turno 13");
      expect(entry).toContain("Riuscito");
      expect(entry).toContain("29/11/2026 21:30");
      expect(entry).toContain("Rosario");
      expect(entry).toContain("Da Formula attuale (beta-v0.1) a Nuova formula (variante C) (beta-v0.2)");
      expect(entry).toContain("Motivo: Provo la variante C");
      expect(must("recalc-log").querySelector("h3")!.textContent).toBe("Registro dei ricalcoli");
      expect(must("recalc-log").getAttribute("aria-labelledby")).toBe(must("recalc-log").querySelector("h3")!.id);
    });

    it("mostra al massimo gli ultimi 10", async () => {
      fetchRoundRecalcLogMock.mockResolvedValue({
        entries: Array.from({ length: 12 }, (_, index) => logEntry({ id: `log-${index + 1}` })),
      });
      await openForLeague();

      expect(container.querySelectorAll('[data-testid^="recalc-log-entry-"]')).toHaveLength(10);
    });

    it("un ricalcolo fallito mostra l'errore e non offre di tornare indietro", async () => {
      fetchRoundRecalcLogMock.mockResolvedValue({
        entries: [
          logEntry({ id: "log-ko", status: "failed", message: "Mancano i voti." }),
          logEntry({ id: "log-first", fromVersion: null }),
        ],
      });
      await openForLeague();

      expect(must("recalc-log-entry-log-ko").textContent).toContain("Non riuscito");
      expect(must("recalc-log-entry-log-ko").textContent).toContain("Errore: Mancano i voti.");
      expect(byTestId("recalc-revert-log-ko")).toBeNull();
      // Mai calcolato prima: non c'è una formula a cui tornare.
      expect(must("recalc-log-entry-log-first").textContent).toContain("Da mai calcolato a");
      expect(byTestId("recalc-revert-log-first")).toBeNull();
    });

    it("registro vuoto ed errore del registro hanno il loro messaggio", async () => {
      fetchRoundRecalcLogMock.mockResolvedValueOnce({ entries: [] });
      await openForLeague();
      expect(must("recalc-log-empty").textContent).toContain("Nessun ricalcolo");
    });

    it("se il registro non arriva lo dice e il resto della finestra funziona", async () => {
      fetchRoundRecalcLogMock.mockRejectedValue(new ApiError("Registro non disponibile adesso.", 500, "boom"));
      await openForLeague();

      expect(must("recalc-log-error").textContent).toContain("Non riesco a caricare i dati");
      expect(must("recalc-log-error").textContent).not.toContain("Registro non disponibile adesso.");
      expect(byTestId("recalc-load-error")).toBeNull();
      expect(byTestId("recalc-formula-beta-v0.2")).not.toBeNull();
    });

    it("«Torna alla formula precedente» NON applica nulla: sceglie formula e turno e lascia il motivo da scrivere", async () => {
      await openForLeague();
      const revert = must<HTMLButtonElement>("recalc-revert-log-1");
      expect(revert.textContent).toBe("Torna alla formula precedente");
      expect(revert.getAttribute("aria-label")).toBe("Torna alla formula precedente · Lega Uno · Turno 13");

      await click("recalc-revert-log-1");

      expect(recalcRoundsMock).not.toHaveBeenCalled();
      expect(must<HTMLInputElement>("recalc-formula-beta-v0.1").checked).toBe(true);
      expect(must<HTMLInputElement>("recalc-formula-beta-v0.2").checked).toBe(false);
      expect(must<HTMLInputElement>("recalc-round-league-1-13").checked).toBe(true);
      expect(must<HTMLTextAreaElement>("recalc-reason").value).toBe("");
      expect(document.activeElement).toBe(must("recalc-reason"));
      expect(byTestId("recalc-confirm-text")).toBeNull();
      // Per partire servono ancora il motivo e il pulsante.
      expect(must<HTMLButtonElement>("recalc-submit").disabled).toBe(true);
      expect(must("recalc-submit").textContent).toBe("Ricalcola con Formula attuale");

      await typeReason("Meglio la formula di prima");
      expect(must<HTMLButtonElement>("recalc-submit").disabled).toBe(false);
      await click("recalc-submit");
      expect(must("recalc-confirm-text").textContent).toContain(
        "Ricalcolo 1 turno della lega «Lega Uno» con «Formula attuale».",
      );
      expect(recalcRoundsMock).not.toHaveBeenCalled();
    });

    it("dal registro di tutte le leghe restringe il lavoro alla lega di quella riga, e si può tornare a tutte", async () => {
      fetchRoundRecalcLogMock.mockResolvedValue({
        entries: [logEntry({ id: "log-2", leagueId: "league-2", leagueName: "Lega Due", roundNumber: 13 })],
      });
      fetchRecalcRoundsMock.mockImplementation((_token: string, leagueId?: string | null) =>
        Promise.resolve({
          rounds: leagueId
            ? [row({ key: "league-2-13", roundIds: ["round-23"], leagueIds: ["league-2"] })]
            : ALL_ROUNDS,
        }),
      );
      await openForAll();
      expect(byTestId("recalc-back-to-all")).toBeNull();

      await click("recalc-revert-log-2");

      expect(fetchRecalcRoundsMock).toHaveBeenLastCalledWith("token-123", "league-2");
      expect(must("recalc-scope").textContent).toBe("Ambito: Lega Due");
      expect(must<HTMLInputElement>("recalc-round-league-2-13").checked).toBe(true);
      expect(must<HTMLInputElement>("recalc-formula-beta-v0.1").checked).toBe(true);
      // Il registro resta quello di tutte le leghe; il titolo della finestra non cambia.
      expect(fetchRoundRecalcLogMock).toHaveBeenCalledTimes(1);

      await typeReason("Torno indietro");
      await click("recalc-submit");
      expect(must("recalc-confirm-text").textContent).toContain("della lega «Lega Due»");
      await click("recalc-confirm-cancel");

      await click("recalc-back-to-all");

      expect(must("recalc-scope").textContent).toBe("Ambito: Tutte le leghe attive");
      expect(fetchRecalcRoundsMock).toHaveBeenLastCalledWith("token-123", null);
      expect(byTestId("recalc-back-to-all")).toBeNull();
    });

    it("se il turno del registro non è più ricalcolabile avvisa e prepara solo la formula", async () => {
      fetchRoundRecalcLogMock.mockResolvedValue({
        entries: [logEntry({ id: "log-14", roundNumber: 14 })],
      });
      await openForLeague();

      await click("recalc-revert-log-14");

      expect(must<HTMLInputElement>("recalc-formula-beta-v0.1").checked).toBe(true);
      // Il turno 14 è grigio: resta nascosto e non è scelto.
      expect(byTestId("recalc-round-league-1-14")).toBeNull();
      expect(must("recalc-count").textContent).toBe("Nessun turno scelto");
      expect(must("recalc-notice").textContent).toContain(
        "Turno 14 di Lega Uno non si può ricalcolare adesso: Ci sono partite in corso: aspetta che finiscano.",
      );
    });

    it("se il turno del registro non è più nell'elenco lo dice", async () => {
      fetchRoundRecalcLogMock.mockResolvedValue({
        entries: [logEntry({ id: "log-99", roundNumber: 99 })],
      });
      await openForLeague();

      await click("recalc-revert-log-99");

      expect(must("recalc-notice").textContent).toContain(
        "Turno 99 di Lega Uno non è tra i turni che si possono scegliere adesso.",
      );
    });
  });
});
