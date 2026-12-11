import {
  CONFIRM_CANCEL_LABEL,
  ROUND_RECALC_REASON_REQUIRED,
  ROUND_RECALC_TEXTS,
  canSubmitRoundRecalc,
  formatRecalcDate,
  formulaByVersion,
  formulaChoiceTitle,
  isFormulaInUseForNewRounds,
  recalcBlockedToggleLabel,
  recalcRoundFormulaText,
  recalcRoundLine,
  recalcRoundStatusLabel,
  roundRecalcConfirmation,
  roundRecalcErrorLine,
  roundRecalcSubmitLabel,
  visibleRecalcRounds,
  type ConfirmCopy,
  type RatingFormulaInfo,
  type RecalcRoundRow,
  type RecalcRoundStatus,
  type RoundRecalcLogEntry,
  type RoundRecalcResult,
} from "@fantappero/contracts";
import {
  Badge,
  Button,
  Modal,
  ProgressBar,
  Textarea,
  UiStatePanel,
  type BadgeVariant,
} from "@fantappero/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  fetchRatingFormulas,
  fetchRecalcRounds,
  fetchRoundRecalcLog,
  recalcRounds,
} from "../api/admin";
import { getApiErrorMessage } from "../api/client";
import { loadStoredSession } from "../auth/sessionStorage";
import { RunConfirmModal } from "./RunConfirmModal";

/** Dove lavora la finestra: una lega (`leagueId`) oppure tutte le leghe attive (`leagueId: null`). */
export type RecalcScope = {
  leagueId: string | null;
  leagueName: string | null;
};

export type RoundRecalcModalProps = {
  scope: RecalcScope;
  onClose: () => void;
  /** Chiamata a ricalcolo finito: la pagina si rilegge (omologazioni e stati possono cambiare). */
  onChanged?: () => void;
};

const LOG_LIMIT = 10;
const T = ROUND_RECALC_TEXTS;
const ALL_LEAGUES_LABEL = T.scopeAll;
const NO_SESSION_MESSAGE = "Sessione non disponibile. Accedi di nuovo.";

/** «Chiudi» con un motivo già scritto: il motivo andrebbe perso (verifica 2/12, N18). */
const CLOSE_WITH_REASON_COPY: ConfirmCopy = {
  title: "Chiudere senza ricalcolare?",
  message: "Hai scritto un motivo: se chiudi la finestra va perso e non parte nessun ricalcolo.",
  confirmLabel: T.closeLabel,
  cancelLabel: "Resta qui",
};

function statusBadgeVariant(status: RecalcRoundStatus): BadgeVariant {
  switch (status) {
    case "homologated":
      return "success";
    case "provisional":
    case "in_progress":
      return "warning";
    default:
      return "neutral";
  }
}

function scopeLabel(scope: RecalcScope): string {
  return scope.leagueId ? (scope.leagueName ?? "Lega") : ALL_LEAGUES_LABEL;
}

const TIME_FORMAT = new Intl.DateTimeFormat("it-IT", {
  timeZone: "Europe/Rome",
  hour: "2-digit",
  minute: "2-digit",
});

/** «29/11/2026 21:00», ora di Roma: la data è quella del patto (`formatRecalcDate`). */
function formatWhen(iso: string): string {
  const date = formatRecalcDate(iso);
  if (date === "–") {
    return "–";
  }
  return `${date} ${TIME_FORMAT.format(new Date(iso))}`;
}

function resultSummary(result: RoundRecalcResult): string {
  const leagues = `${result.leagues} ${result.leagues === 1 ? "lega" : "leghe"}`;
  return (
    `Turni ricalcolati: ${result.roundsRecalculated}, falliti: ${result.roundsFailed} ` +
    `(su ${result.roundsConsidered} considerati, ${leagues}).`
  );
}

function roundLabel(entry: RoundRecalcLogEntry): string {
  return entry.roundNumber === null ? "Turno" : `Turno ${entry.roundNumber}`;
}

/**
 * «Ricalcola turno» del pannello operatore (1.6): sceglie la formula dei voti, i turni e il
 * motivo, chiede «Sei sicuro?», segue il lavoro in coda e rilegge l'elenco. In fondo il registro
 * dei ricalcoli, con «Torna alla formula precedente» che prepara la scelta senza applicare nulla.
 * Titoli e testi vengono da `@fantappero/contracts` (gli stessi dell'app).
 */
export function RoundRecalcModal({ scope, onClose, onChanged }: RoundRecalcModalProps) {
  const ids = useId();
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const outcomeRef = useRef<HTMLDivElement>(null);
  const roundsTicket = useRef(0);
  const logTicket = useRef(0);

  /** Lega su cui si lavora adesso: parte da quella aperta, ma «Torna alla formula precedente» la restringe. */
  const [workScope, setWorkScope] = useState<RecalcScope>(scope);

  const [formulas, setFormulas] = useState<RatingFormulaInfo[] | null>(null);
  const [formulasError, setFormulasError] = useState<string | null>(null);
  const [formulaVersion, setFormulaVersion] = useState<string | null>(null);

  const [rounds, setRounds] = useState<RecalcRoundRow[] | null>(null);
  /** Formula dei turni nuovi della lega su cui si lavora (dal server); `null` con tutte le leghe attive. */
  const [leagueFormulaVersion, setLeagueFormulaVersion] = useState<string | null>(null);
  const [roundsLoading, setRoundsLoading] = useState(true);
  const [roundsError, setRoundsError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  /** Di serie solo i turni ricalcolabili; i grigi (in corso, futuri, saltati) si aprono a richiesta. */
  const [showBlocked, setShowBlocked] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; message: string } | null>(null);
  const [result, setResult] = useState<RoundRecalcResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  const [log, setLog] = useState<RoundRecalcLogEntry[] | null>(null);
  const [logLoading, setLogLoading] = useState(true);
  const [logError, setLogError] = useState<string | null>(null);

  const loadFormulas = useCallback(async () => {
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setFormulasError(NO_SESSION_MESSAGE);
      return;
    }
    setFormulasError(null);
    try {
      const list = await fetchRatingFormulas(session.accessToken);
      setFormulas(list.formulas);
    } catch (error) {
      setFormulas(null);
      setFormulasError(getApiErrorMessage(error, "Impossibile caricare le formule."));
    }
  }, []);

  /** Rilegge i turni di una lega (o di tutte). Con `reset` svuota prima l'elenco (cambio di lega). */
  const loadRounds = useCallback(
    async (leagueId: string | null, options?: { reset?: boolean }): Promise<RecalcRoundRow[] | null> => {
      const session = loadStoredSession();
      if (!session?.accessToken) {
        setRoundsError(NO_SESSION_MESSAGE);
        setRoundsLoading(false);
        return null;
      }
      const ticket = ++roundsTicket.current;
      if (options?.reset) {
        setRounds(null);
        setLeagueFormulaVersion(null);
      }
      setRoundsLoading(true);
      setRoundsError(null);
      try {
        const list = await fetchRecalcRounds(session.accessToken, leagueId);
        if (ticket !== roundsTicket.current) {
          return null;
        }
        setRounds(list.rounds);
        setLeagueFormulaVersion(list.leagueFormulaVersion ?? null);
        setSelectedKeys((current) =>
          current.filter((key) => list.rounds.some((row) => row.key === key && row.canRecalc)),
        );
        return list.rounds;
      } catch (error) {
        if (ticket === roundsTicket.current) {
          setRounds([]);
          setRoundsError(getApiErrorMessage(error, "Impossibile caricare i turni."));
        }
        return null;
      } finally {
        if (ticket === roundsTicket.current) {
          setRoundsLoading(false);
        }
      }
    },
    [],
  );

  const loadLog = useCallback(async () => {
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setLogError(NO_SESSION_MESSAGE);
      setLogLoading(false);
      return;
    }
    const ticket = ++logTicket.current;
    setLogLoading(true);
    setLogError(null);
    try {
      const list = await fetchRoundRecalcLog(session.accessToken, scope.leagueId, LOG_LIMIT);
      if (ticket === logTicket.current) {
        setLog(list.entries.slice(0, LOG_LIMIT));
      }
    } catch (error) {
      if (ticket === logTicket.current) {
        setLog([]);
        setLogError(getApiErrorMessage(error, "Impossibile caricare il registro dei ricalcoli."));
      }
    } finally {
      if (ticket === logTicket.current) {
        setLogLoading(false);
      }
    }
  }, [scope.leagueId]);

  // La finestra nasce aperta: carica formule, turni e registro una volta sola
  // (dopo, i turni si rileggono solo da «Torna alla formula precedente» e a fine ricalcolo).
  useEffect(() => {
    void loadFormulas();
    void loadRounds(scope.leagueId);
    void loadLog();
  }, []);

  // Durante il lavoro il fuoco passa all'esito, così chi usa la tastiera o uno screen reader lo segue.
  useEffect(() => {
    if (running) {
      outcomeRef.current?.focus();
    }
  }, [running]);

  const chosenFormula = formulaByVersion(formulas ?? [], formulaVersion);
  const allRounds = rounds ?? [];
  const visibleRounds = visibleRecalcRounds(allRounds, showBlocked);
  const blockedCount = allRounds.filter((row) => !row.canRecalc).length;
  /** «Scegli tutti» agisce solo sui turni che si vedono e si possono ricalcolare. */
  const recalcable = visibleRounds.filter((row) => row.canRecalc);
  const selectedRows = (rounds ?? []).filter((row) => row.canRecalc && selectedKeys.includes(row.key));
  const roundIds = selectedRows.flatMap((row) => row.roundIds);
  const canSubmit =
    !running &&
    chosenFormula !== null &&
    canSubmitRoundRecalc({ roundIds, formulaVersion: chosenFormula?.version ?? null, reason });
  const showLeagues = workScope.leagueId === null;
  const narrowed = scope.leagueId === null && workScope.leagueId !== null;

  function requestClose() {
    if (running) {
      return;
    }
    // Con un motivo già scritto chiudere (Esc, ✕, «Chiudi», clic fuori) lo perderebbe senza avviso: si chiede prima.
    if (reason.trim().length > 0) {
      setCloseConfirmOpen(true);
      return;
    }
    onClose();
  }

  function toggleRound(key: string) {
    setSelectedKeys((current) =>
      current.includes(key) ? current.filter((item) => item !== key) : [...current, key],
    );
  }

  function selectAllRecalcable() {
    setSelectedKeys(recalcable.map((row) => row.key));
  }

  function resetOutcome() {
    setResult(null);
    setRunError(null);
  }

  /** Rilegge solo quello che non era arrivato. */
  function retryLoad() {
    if (formulasError) {
      void loadFormulas();
    }
    if (roundsError) {
      void loadRounds(workScope.leagueId, { reset: true });
    }
    if (logError) {
      void loadLog();
    }
  }

  function backToAllLeagues() {
    setWorkScope(scope);
    setSelectedKeys([]);
    setNotice(null);
    void loadRounds(scope.leagueId, { reset: true });
  }

  /**
   * «Torna alla formula precedente»: prepara la finestra (formula di partenza, lega e turno scelti)
   * ma NON applica nulla: il motivo lo scrive chi opera e il ricalcolo parte solo dal pulsante.
   */
  async function onRevert(entry: RoundRecalcLogEntry) {
    if (running || !entry.fromVersion) {
      return;
    }
    setWorkScope({ leagueId: entry.leagueId, leagueName: entry.leagueName });
    setFormulaVersion(entry.fromVersion);
    setSelectedKeys([]);
    setReason("");
    setNotice(null);
    resetOutcome();
    const loaded = await loadRounds(entry.leagueId, { reset: true });
    if (loaded) {
      const row = loaded.find(
        (item) => item.roundNumber === entry.roundNumber && item.leagueIds.includes(entry.leagueId),
      );
      if (row?.canRecalc) {
        setSelectedKeys([row.key]);
      } else if (row) {
        setNotice(
          `${row.label} di ${entry.leagueName} non si può ricalcolare adesso: ` +
            `${row.blockedReason ?? "non è ancora finito."}`,
        );
      } else {
        setNotice(`${roundLabel(entry)} di ${entry.leagueName} non è tra i turni che si possono scegliere adesso.`);
      }
    }
    reasonRef.current?.focus();
  }

  async function onConfirmRun() {
    setConfirmOpen(false);
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setRunError(NO_SESSION_MESSAGE);
      return;
    }
    if (!canSubmit || !chosenFormula) {
      return;
    }
    setRunning(true);
    setRunError(null);
    setResult(null);
    setNotice(null);
    setProgress({ percent: 0, message: T.startingMessage });
    try {
      const finished = await recalcRounds(
        session.accessToken,
        { roundIds, formulaVersion: chosenFormula.version, reason: reason.trim() },
        {
          onProgress: (state) =>
            setProgress({ percent: state.percent, message: state.message || "Ricalcolo in corso…" }),
        },
      );
      setResult(finished);
      setReason("");
      setSelectedKeys([]);
      await Promise.all([loadRounds(workScope.leagueId), loadLog()]);
      onChanged?.();
    } catch (error) {
      setRunError(getApiErrorMessage(error, "Ricalcolo del turno non riuscito."));
      await Promise.all([loadRounds(workScope.leagueId), loadLog()]);
    } finally {
      setRunning(false);
      setProgress(null);
    }
  }

  const confirmCopy = confirmOpen
    ? {
        ...roundRecalcConfirmation({
          roundsCount: selectedRows.length,
          formulaLabel: chosenFormula?.label ?? "",
          leagueName: workScope.leagueId ? workScope.leagueName : null,
        }),
        cancelLabel: CONFIRM_CANCEL_LABEL,
      }
    : null;

  const title = scope.leagueId ? `${T.windowTitle} · ${scopeLabel(scope)}` : T.windowTitle;
  const submitLabel = roundRecalcSubmitLabel(chosenFormula);
  const missing: string[] = [];
  if (!chosenFormula) {
    missing.push("una formula");
  }
  if (selectedRows.length === 0) {
    missing.push("almeno un turno");
  }
  if (reason.trim().length === 0) {
    missing.push("il motivo");
  }
  const missingText = `Per ricalcolare scegli ${missing.join(", ")}.`.replace(/, ([^,]*)$/, " e $1");
  const missingId = `${ids}-missing`;
  const logTitleId = `${ids}-log-title`;

  // Se formule, turni e registro non arrivano, un solo riquadro con un solo «Riprova» (non tre).
  const loadErrors = [formulasError, roundsError, logError].filter((error): error is string => !!error);
  const mergedLoadError = loadErrors.length >= 2;

  /** Riquadro dell'errore di caricamento: testi uguali sul sito e nell'app; il server non parla qui. */
  const loadErrorPanel = (testId: string, errors: readonly string[]) => (
    <div className="fa-recalc__load-error">
      <UiStatePanel
        state="error"
        title={T.loadErrorTitle}
        message={errors.every((error) => error === NO_SESSION_MESSAGE) ? NO_SESSION_MESSAGE : T.loadErrorMessage}
        testId={testId}
      />
      <div>
        <Button type="button" variant="secondary" size="sm" onClick={retryLoad} data-testid={`${testId}-retry`}>
          {T.retryLabel}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      {/* Intestazione (titolo e ✕) e piede (motivo, «Ricalcola con…», «Chiudi») restano sempre in vista:
          scorre solo il corpo, con le formule, i turni e il registro. */}
      <Modal
        open
        onClose={requestClose}
        title={title}
        className="fa-recalc-dialog"
        footer={
          <div className="fa-recalc-footer" data-testid="recalc-footer">
            <Textarea
              ref={reasonRef}
              label={T.reasonLabel}
              name="recalc-reason"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={running}
              required
              placeholder={T.reasonPlaceholder}
              hint={
                reason.trim().length === 0
                  ? ROUND_RECALC_REASON_REQUIRED
                  : T.reasonHint
              }
              data-testid="recalc-reason"
            />
            {notice ? (
              <p className="fa-recalc__notice" role="status" data-testid="recalc-notice">
                {notice}
              </p>
            ) : null}
            <div className="fa-recalc-footer__actions">
              <div className="fa-recalc__submit">
                <Button
                  type="button"
                  disabled={!canSubmit}
                  loading={running}
                  onClick={() => setConfirmOpen(true)}
                  aria-describedby={canSubmit ? undefined : missingId}
                  data-testid="recalc-submit"
                >
                  {submitLabel}
                </Button>
                {canSubmit ? null : (
                  <p className="fa-recalc__hint" id={missingId} data-testid="recalc-missing">
                    {missingText}
                  </p>
                )}
              </div>
              <Button
                type="button"
                variant="ghost"
                onClick={requestClose}
                disabled={running}
                data-testid="recalc-close"
              >
                {T.closeLabel}
              </Button>
            </div>
          </div>
        }
      >
        <div className="fa-recalc" data-testid="recalc-modal">
          <p className="fa-recalc__scope" data-testid="recalc-scope">
            <span className="fa-recalc__scope-label">{T.scopePrefix}</span>{" "}
            <strong>{scopeLabel(workScope)}</strong>
          </p>
          {narrowed ? (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={backToAllLeagues}
                disabled={running}
                data-testid="recalc-back-to-all"
              >
                Torna a tutte le leghe attive
              </Button>
            </div>
          ) : null}

          {mergedLoadError ? loadErrorPanel("recalc-load-error", loadErrors) : null}

          {formulasError ? (
            mergedLoadError ? null : loadErrorPanel("recalc-formulas-error", [formulasError])
          ) : (
            <fieldset className="fa-recalc__fieldset" disabled={running} data-testid="recalc-formulas">
              <legend>{T.formulaHeading}</legend>
              {formulas === null ? (
                <UiStatePanel
                  state="loading"
                  title="Caricamento formule"
                  message="Recupero le formule dei voti…"
                  testId="recalc-formulas-loading"
                />
              ) : formulas.length === 0 ? (
                <UiStatePanel
                  state="empty"
                  title="Nessuna formula"
                  message="Il server non ha mandato nessuna formula dei voti."
                  testId="recalc-formulas-empty"
                />
              ) : (
                formulas.map((formula) => {
                  const titleId = `${ids}-formula-${formula.version}-title`;
                  const descriptionId = `${ids}-formula-${formula.version}-description`;
                  return (
                    <label
                      key={formula.version}
                      className="fa-recalc-card"
                      data-testid={`recalc-formula-card-${formula.version}`}
                    >
                      <input
                        type="radio"
                        name={`${ids}-formula`}
                        value={formula.version}
                        checked={formulaVersion === formula.version}
                        onChange={() => {
                          setFormulaVersion(formula.version);
                          resetOutcome();
                        }}
                        aria-labelledby={titleId}
                        aria-describedby={descriptionId}
                        data-testid={`recalc-formula-${formula.version}`}
                      />
                      <span className="fa-recalc-card__body">
                        <strong className="fa-recalc-card__title" id={titleId}>
                          {formulaChoiceTitle(formula)}
                        </strong>
                        <span className="fa-recalc-card__description" id={descriptionId}>
                          {formula.description}
                        </span>
                        {isFormulaInUseForNewRounds(formula, leagueFormulaVersion) ? (
                          <Badge variant="accent" data-testid={`recalc-formula-default-${formula.version}`}>
                            {T.defaultBadge}
                          </Badge>
                        ) : null}
                      </span>
                    </label>
                  );
                })
              )}
            </fieldset>
          )}

          {mergedLoadError && roundsError ? null : (
          <fieldset className="fa-recalc__fieldset" disabled={running} data-testid="recalc-rounds">
            <legend>{T.roundsHeading}</legend>
            <div className="fa-recalc__toolbar">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={selectAllRecalcable}
                disabled={recalcable.length === 0}
                data-testid="recalc-select-all"
              >
                {T.selectAllLabel}
              </Button>
              {selectedKeys.length > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedKeys([])}
                  data-testid="recalc-select-none"
                >
                  Togli la scelta
                </Button>
              ) : null}
              <span className="fa-recalc__count" aria-live="polite" data-testid="recalc-count">
                {selectedRows.length === 0
                  ? "Nessun turno scelto"
                  : selectedRows.length === 1
                    ? "1 turno scelto"
                    : `${selectedRows.length} turni scelti`}
              </span>
              {blockedCount > 0 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="fa-recalc__toggle-blocked"
                  aria-expanded={showBlocked}
                  onClick={() => setShowBlocked((current) => !current)}
                  data-testid="recalc-toggle-blocked"
                >
                  {recalcBlockedToggleLabel(blockedCount, showBlocked)}
                </Button>
              ) : null}
            </div>

            {rounds === null && roundsLoading ? (
              <UiStatePanel
                state="loading"
                title="Caricamento turni"
                message="Recupero l'elenco dei turni…"
                testId="recalc-rounds-loading"
              />
            ) : null}
            {roundsError ? loadErrorPanel("recalc-rounds-error", [roundsError]) : null}
            {rounds !== null && !roundsError && visibleRounds.length === 0 ? (
              <UiStatePanel
                state="empty"
                title={T.roundsEmptyTitle}
                message={T.roundsEmptyMessage}
                testId="recalc-rounds-empty"
              />
            ) : null}
            {rounds !== null && visibleRounds.length > 0 ? (
              <ul className="fa-recalc__rounds" data-testid="recalc-rounds-list" aria-busy={roundsLoading || undefined}>
                {visibleRounds.map((row) => {
                  const blocked = !row.canRecalc;
                  const blockedId = `${ids}-blocked-${row.key.replace(/\s+/g, "_")}`;
                  return (
                    <li
                      key={row.key}
                      className={`fa-recalc-round${blocked ? " fa-recalc-round--blocked" : ""}${
                        selectedKeys.includes(row.key) ? " fa-recalc-round--checked" : ""
                      }`}
                      data-testid={`recalc-round-row-${row.key}`}
                    >
                      <label className="fa-recalc-round__label">
                        <input
                          type="checkbox"
                          checked={!blocked && selectedKeys.includes(row.key)}
                          disabled={blocked}
                          onChange={() => toggleRound(row.key)}
                          aria-describedby={blocked ? blockedId : undefined}
                          data-testid={`recalc-round-${row.key}`}
                        />
                        <span className="fa-recalc-round__text">
                          <span className="fa-recalc-round__line">
                            {recalcRoundLine(row, formulas ?? [], { showLeagues })}
                          </span>
                          <span className="fa-recalc-round__meta">
                            <Badge variant={statusBadgeVariant(row.status)}>
                              {recalcRoundStatusLabel(row.status)}
                            </Badge>
                            {blocked ? (
                              <span
                                className="fa-recalc-round__blocked"
                                id={blockedId}
                                data-testid={`recalc-round-blocked-${row.key}`}
                              >
                                {row.blockedReason ?? "Non si può ricalcolare adesso."}
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </fieldset>
          )}

          <div
            className="fa-recalc__outcome"
            ref={outcomeRef}
            tabIndex={-1}
            aria-live="polite"
            data-testid="recalc-outcome"
          >
            {running ? (
              <>
                <UiStatePanel
                  state="loading"
                  title={T.runningTitle}
                  message={
                    progress ? `${progress.message} (${progress.percent}%)` : T.startingMessage
                  }
                  testId="recalc-progress"
                />
                <ProgressBar percent={progress?.percent ?? 0} label={`${progress?.percent ?? 0}%`} />
                <p className="fa-recalc__hint">
                  Aspetta che finisca: la finestra si può chiudere solo a lavoro terminato.
                </p>
              </>
            ) : null}
            {!running && result ? (
              <>
                <UiStatePanel
                  state={result.roundsFailed > 0 ? "error" : "success"}
                  title={result.roundsFailed > 0 ? T.doneWithErrorsTitle : T.doneTitle}
                  message={resultSummary(result)}
                  testId="recalc-result"
                />
                {result.errors.length > 0 ? (
                  <ul className="fa-recalc__errors" data-testid="recalc-result-errors">
                    {result.errors.map((error, index) => (
                      <li key={index}>{roundRecalcErrorLine(error)}</li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : null}
            {!running && runError ? (
              <UiStatePanel
                state="error"
                title={T.failedTitle}
                message={runError}
                testId="recalc-error"
              />
            ) : null}
          </div>

          {mergedLoadError && logError ? null : (
          <section className="fa-recalc__log" aria-labelledby={logTitleId} data-testid="recalc-log">
            <h3 className="fa-recalc__log-title" id={logTitleId}>
              {T.logHeading}
            </h3>
            <p className="fa-recalc__hint">
              Gli ultimi {LOG_LIMIT} · {scopeLabel(scope)}
            </p>
            {logLoading && log === null ? (
              <UiStatePanel
                state="loading"
                title="Caricamento registro"
                message="Recupero i ricalcoli fatti…"
                testId="recalc-log-loading"
              />
            ) : null}
            {logError ? loadErrorPanel("recalc-log-error", [logError]) : null}
            {log !== null && !logError && log.length === 0 ? (
              <UiStatePanel
                state="empty"
                title={T.logEmptyTitle}
                message={T.logEmptyMessage}
                testId="recalc-log-empty"
              />
            ) : null}
            {log !== null && log.length > 0 ? (
              <ol className="fa-recalc__log-list">
                {log.map((entry) => {
                  const canRevert =
                    entry.status === "ok" &&
                    !!entry.fromVersion &&
                    entry.fromVersion !== entry.toVersion &&
                    formulaByVersion(formulas ?? [], entry.fromVersion) !== null;
                  const where = `${entry.leagueName} · ${roundLabel(entry)}`;
                  return (
                    <li key={entry.id} className="fa-recalc-log-entry" data-testid={`recalc-log-entry-${entry.id}`}>
                      <div className="fa-recalc-log-entry__head">
                        <strong>{where}</strong>
                        <Badge variant={entry.status === "ok" ? "success" : "danger"}>
                          {entry.status === "ok" ? T.statusOk : T.statusFailed}
                        </Badge>
                      </div>
                      <p className="fa-recalc-log-entry__line">
                        {formatWhen(entry.at)} · {entry.actorName}
                      </p>
                      <p className="fa-recalc-log-entry__line">
                        Da {recalcRoundFormulaText(entry.fromVersion, formulas ?? [])} a{" "}
                        {recalcRoundFormulaText(entry.toVersion, formulas ?? [])}
                      </p>
                      <p className="fa-recalc-log-entry__line">Motivo: {entry.reason}</p>
                      {entry.status === "failed" && entry.message ? (
                        <p className="fa-recalc-log-entry__line">Errore: {entry.message}</p>
                      ) : null}
                      {canRevert ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={running}
                          onClick={() => void onRevert(entry)}
                          aria-label={`${T.revertLabel} · ${where}`}
                          data-testid={`recalc-revert-${entry.id}`}
                        >
                          {T.revertLabel}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            ) : null}
          </section>
          )}
        </div>
      </Modal>
      <RunConfirmModal
        copy={confirmCopy}
        onConfirm={() => void onConfirmRun()}
        onCancel={() => setConfirmOpen(false)}
        testId="recalc-confirm"
      />
      <RunConfirmModal
        copy={closeConfirmOpen ? CLOSE_WITH_REASON_COPY : null}
        onConfirm={() => {
          setCloseConfirmOpen(false);
          onClose();
        }}
        onCancel={() => setCloseConfirmOpen(false)}
        testId="recalc-close-confirm"
      />
    </>
  );
}
