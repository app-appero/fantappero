import type { RatingVariant, RatingVariantList, SessionUser } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchRatingVariantsMock = vi.fn();
const changeLeagueRatingVariantMock = vi.fn();
const fetchRecalcProgressMock = vi.fn();

vi.mock("../api/ratingVariants", () => ({
  fetchRatingVariants: (...args: unknown[]) => fetchRatingVariantsMock(...args),
  changeLeagueRatingVariant: (...args: unknown[]) => changeLeagueRatingVariantMock(...args),
  fetchRatingVariantRecalcProgress: (...args: unknown[]) => fetchRecalcProgressMock(...args),
}));

import { ApiError } from "../api/client";
import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { RatingVariantPicker } from "../components/RatingVariantPicker";
import { LeagueRatingVariantPanel } from "./LeagueRatingVariantPanel";

const USER: SessionUser = { id: "user-1", displayName: "Rosario", globalRole: "member" };

const VARIANT_C: RatingVariant = {
  code: "variante_c",
  name: "Voti severi",
  summary: "Voti più severi.",
  description: "Parte dagli stessi pesi ma è più severa.",
  details: ["Il risultato della squadra sposta il voto.", "Tetto +2,0."],
  sortOrder: 10,
};
const CLASSIC: RatingVariant = {
  code: "formula_attuale",
  name: "Voti classici",
  summary: "Voti più generosi.",
  description: "Conta solo il giocatore.",
  details: ["Il risultato della squadra non cambia il voto."],
  sortOrder: 20,
};
const LIST: RatingVariantList = { variants: [VARIANT_C, CLASSIC], defaultCode: "variante_c" };

describe("RatingVariantPicker", () => {
  it("mostra nome e sintesi di ogni variante e un tastino «i» per ognuna; la spiegazione sta nella finestra", () => {
    const html = renderToStaticMarkup(
      createElement(RatingVariantPicker, {
        variants: LIST.variants,
        value: "formula_attuale",
        onChange: () => undefined,
        testIdPrefix: "x",
      }),
    );
    expect(html).toContain("Voti severi");
    expect(html).toContain("Voti più generosi.");
    // Descrizione e «cosa cambia» non occupano più spazio sotto la scelta (Rosario, 5/12).
    expect(html).toContain('data-testid="x-info-variante_c"');
    expect(html).toContain('data-testid="x-info-formula_attuale"');
    expect(html).not.toContain("Il risultato della squadra non cambia il voto.");
    expect(html).not.toContain("Cosa cambia");
  });
});

describe("«Calcolo dei voti» in Amministrazione lega", () => {
  let container: HTMLDivElement;
  let root: Root;
  const onChanged = vi.fn();

  const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  async function render(props: { isDemoMode?: boolean; current?: RatingVariant | null } = {}) {
    await act(async () => {
      root.render(
        createElement(LeagueRatingVariantPanel, {
          leagueId: "league-1",
          isDemoMode: props.isDemoMode ?? false,
          current: props.current === undefined ? VARIANT_C : props.current,
          onChanged,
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
    fetchRatingVariantsMock.mockReset();
    changeLeagueRatingVariantMock.mockReset();
    fetchRecalcProgressMock.mockReset();
    onChanged.mockReset();
    fetchRatingVariantsMock.mockResolvedValue(LIST);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    clearStoredSession();
  });

  it("mostra la variante in uso e le varianti lette dal server, con il pulsante spento", async () => {
    await render();

    expect(fetchRatingVariantsMock).toHaveBeenCalledWith("access-token");
    expect(byTestId("league-rating-variant-current")?.textContent).toContain(
      "Voti severi",
    );
    expect(byTestId("league-rating-variant-option-formula_attuale")).not.toBeNull();
    // La sintesi della variante in uso compare una volta sola (nell'elenco), non anche nella riga «in uso».
    expect(byTestId("league-rating-variant-current")?.textContent).not.toContain("Voti più severi.");
    // La spiegazione si apre dal tastino «i» (finestra), non sta sotto la scelta.
    expect(byTestId("league-rating-variant-details-variante_c")).toBeNull();
    await click("league-rating-variant-info-variante_c");
    expect(byTestId("league-rating-variant-details-variante_c")?.textContent).toContain(
      "Tetto +2,0.",
    );
    await click("league-rating-variant-info-variante_c");
    expect(
      (byTestId("league-rating-variant-submit") as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("cambio «solo dai turni non ancora conclusi»: conferma, chiamata e messaggio", async () => {
    changeLeagueRatingVariantMock.mockResolvedValue({
      ratingVariant: CLASSIC,
      recalcMode: "from_next",
      roundsToRecalc: 0,
      jobId: null,
      message: "Variante cambiata in «Voti classici»: vale dai turni non ancora conclusi.",
    });
    await render();

    await act(async () => {
      byTestId("league-rating-variant-option-formula_attuale")
        ?.querySelector("input")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(
      (byTestId("league-rating-variant-submit") as HTMLButtonElement).disabled,
    ).toBe(false);

    await click("league-rating-variant-submit");
    expect(byTestId("league-rating-variant-confirm-text")?.textContent).toContain(
      "da «Voti severi» a «Voti classici»",
    );
    expect(byTestId("league-rating-variant-confirm-text")?.textContent).toContain(
      "non ancora conclusi",
    );
    expect(changeLeagueRatingVariantMock).not.toHaveBeenCalled();

    await click("league-rating-variant-confirm");
    expect(changeLeagueRatingVariantMock).toHaveBeenCalledWith("access-token", "league-1", {
      ratingVariantCode: "formula_attuale",
      recalcMode: "from_next",
    });
    expect(onChanged).toHaveBeenCalledWith(CLASSIC);
    expect(byTestId("league-rating-variant-result")?.textContent).toContain("non ancora conclusi");
  });

  it("«ricalcola tutti i turni già finiti» manda recalcMode=all e avvisa nella conferma", async () => {
    changeLeagueRatingVariantMock.mockResolvedValue({
      ratingVariant: CLASSIC,
      recalcMode: "all",
      roundsToRecalc: 3,
      jobId: "job-1",
      message: "Variante cambiata in «Voti classici». Ricalcolo avviato per 3 turni.",
    });
    await render();

    await act(async () => {
      byTestId("league-rating-variant-option-formula_attuale")
        ?.querySelector("input")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {
      byTestId("league-rating-variant-mode-all")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });
    await click("league-rating-variant-submit");
    expect(byTestId("league-rating-variant-confirm-text")?.textContent).toContain("ricalcolati");

    await click("league-rating-variant-confirm");
    expect(changeLeagueRatingVariantMock).toHaveBeenCalledWith("access-token", "league-1", {
      ratingVariantCode: "formula_attuale",
      recalcMode: "all",
    });
    expect(byTestId("league-rating-variant-result")?.textContent).toContain("3 turni");
  });

  it("dopo «ricalcola tutti» segue l'avanzamento ogni pochi secondi e si ferma a fine lavoro", async () => {
    vi.useFakeTimers();
    try {
      changeLeagueRatingVariantMock.mockResolvedValue({
        ratingVariant: CLASSIC,
        recalcMode: "all",
        roundsToRecalc: 8,
        jobId: "job-1",
        message: "Variante cambiata. Ricalcolo avviato per 8 turni.",
      });
      const progress = (patch: Record<string, unknown>) => ({
        jobId: "job-1",
        status: "running",
        percent: 0,
        message: "",
        roundsDone: 0,
        roundsTotal: 8,
        roundsFailed: 0,
        errorCode: null,
        ...patch,
      });
      fetchRecalcProgressMock
        .mockResolvedValueOnce(progress({ roundsDone: 3, percent: 35 }))
        .mockResolvedValueOnce(progress({ status: "completed", roundsDone: 8, percent: 100 }));
      await render();
      await act(async () => {
        byTestId("league-rating-variant-option-formula_attuale")
          ?.querySelector("input")
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await act(async () => {
        byTestId("league-rating-variant-mode-all")?.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      });
      await click("league-rating-variant-submit");
      await click("league-rating-variant-confirm");

      expect(fetchRecalcProgressMock).toHaveBeenCalledWith("access-token", "league-1", "job-1");
      expect(byTestId("league-rating-variant-recalc-text")?.textContent).toBe(
        "3 di 8 turni ricalcolati",
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(fetchRecalcProgressMock).toHaveBeenCalledTimes(2);
      expect(byTestId("league-rating-variant-recalc-text")?.textContent).toBe("Ricalcolo finito");

      // A lavoro finito non si controlla più.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20000);
      });
      expect(fetchRecalcProgressMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("se il lavoro fallisce mostra l'errore e smette di controllare", async () => {
    vi.useFakeTimers();
    try {
      changeLeagueRatingVariantMock.mockResolvedValue({
        ratingVariant: CLASSIC,
        recalcMode: "all",
        roundsToRecalc: 2,
        jobId: "job-2",
        message: "Ricalcolo avviato per 2 turni.",
      });
      fetchRecalcProgressMock.mockResolvedValue({
        jobId: "job-2",
        status: "running",
        percent: 10,
        message: "",
        roundsDone: 1,
        roundsTotal: 2,
        roundsFailed: 0,
        errorCode: null,
      });
      await render();
      await act(async () => {
        byTestId("league-rating-variant-mode-all")?.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      });
      await click("league-rating-variant-submit");
      await click("league-rating-variant-confirm");
      expect(fetchRecalcProgressMock).toHaveBeenCalledTimes(1);

      fetchRecalcProgressMock.mockResolvedValue({
        jobId: "job-2",
        status: "failed",
        percent: 0,
        message: "",
        roundsDone: 1,
        roundsTotal: 2,
        roundsFailed: 0,
        errorCode: "round_formula_recalc_failed",
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(byTestId("league-rating-variant-recalc-text")?.textContent).toContain("non riuscito");
      expect(fetchRecalcProgressMock).toHaveBeenCalledTimes(2);

    } finally {
      vi.useRealTimers();
    }
  });

  it("se la scheda sparisce il controllo dell'avanzamento si ferma", async () => {
    vi.useFakeTimers();
    try {
      changeLeagueRatingVariantMock.mockResolvedValue({
        ratingVariant: CLASSIC,
        recalcMode: "all",
        roundsToRecalc: 2,
        jobId: "job-4",
        message: "x",
      });
      fetchRecalcProgressMock.mockResolvedValue({
        jobId: "job-4",
        status: "running",
        percent: 10,
        message: "",
        roundsDone: 1,
        roundsTotal: 2,
        roundsFailed: 0,
        errorCode: null,
      });
      await render();
      await act(async () => {
        byTestId("league-rating-variant-mode-all")?.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      });
      await click("league-rating-variant-submit");
      await click("league-rating-variant-confirm");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(fetchRecalcProgressMock).toHaveBeenCalledTimes(2);

      await act(async () => root.unmount());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30000);
      });
      expect(fetchRecalcProgressMock).toHaveBeenCalledTimes(2);
      root = createRoot(container);
    } finally {
      vi.useRealTimers();
    }
  });

  it("un lavoro non più trovato smette di controllare e lo dice", async () => {
    vi.useFakeTimers();
    try {
      changeLeagueRatingVariantMock.mockResolvedValue({
        ratingVariant: CLASSIC,
        recalcMode: "all",
        roundsToRecalc: 2,
        jobId: "job-3",
        message: "x",
      });
      fetchRecalcProgressMock.mockRejectedValue(
        new ApiError("Ricalcolo non trovato (o scaduto).", 404, "round_recalc_job_not_found"),
      );
      await render();
      await act(async () => {
        byTestId("league-rating-variant-mode-all")?.dispatchEvent(
          new MouseEvent("click", { bubbles: true }),
        );
      });
      await click("league-rating-variant-submit");
      await click("league-rating-variant-confirm");
      expect(byTestId("league-rating-variant-recalc-lost")).not.toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20000);
      });
      expect(fetchRecalcProgressMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("con la stessa variante si può rifare il ricalcolo dei turni finiti", async () => {
    await render();
    await act(async () => {
      byTestId("league-rating-variant-mode-all")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true }),
      );
    });
    expect(
      (byTestId("league-rating-variant-submit") as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("un errore del server (ricalcolo già in corso) si legge e la variante non cambia", async () => {
    changeLeagueRatingVariantMock.mockRejectedValue(
      new ApiError(
        "Un ricalcolo dei turni è già in corso: aspetta che finisca e riprova.",
        409,
        "round_recalc_already_running",
      ),
    );
    await render();
    await act(async () => {
      byTestId("league-rating-variant-option-formula_attuale")
        ?.querySelector("input")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await click("league-rating-variant-submit");
    await click("league-rating-variant-confirm");

    expect(byTestId("league-rating-variant-error")?.textContent).toContain("già in corso");
    expect(onChanged).not.toHaveBeenCalled();
    expect(byTestId("league-rating-variant-confirm-text")).toBeNull();
  });

  it("se l'elenco non si legge dice di riprovare", async () => {
    fetchRatingVariantsMock.mockRejectedValue(new ApiError("boom", 500, "server_error"));
    await render();
    expect(byTestId("league-rating-variant-load-error")?.textContent).toContain("Riprova");
  });

  it("in demo non si vede e non chiede nulla", async () => {
    await render({ isDemoMode: true });
    expect(fetchRatingVariantsMock).not.toHaveBeenCalled();
    expect(byTestId("league-rating-variant-panel")).toBeNull();
  });
});
