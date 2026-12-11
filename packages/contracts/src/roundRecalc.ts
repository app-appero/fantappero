/**
 * «Ricalcola turno» del pannello operatore (1.6, richiesta di Rosario del 1/12): rifare i voti e i
 * risultati di un turno già giocato con una formula a scelta (quella di oggi o la nuova «variante C»)
 * e poter tornare indietro rifacendo il ricalcolo con la formula precedente. Nessuna formula si
 * cancella: ogni lega potrà in futuro scegliere la sua.
 *
 * Questo file è il PATTO fra server, sito e app: tipi dei dati, percorsi e testi italiani uguali
 * dappertutto. Solo logica pura, nessun import (i test `node:test` dell'app lo caricano dal sorgente).
 *
 * Percorsi (permesso `global:operate`, prefisso `/admin`):
 * - `GET  /admin/formule`                                  → `RatingFormulaList`
 * - `GET  /admin/turni/ricalcolo/turni?leagueId=<uuid>`    → `RecalcRoundList` (senza `leagueId`: tutte le leghe attive)
 * - `POST /admin/turni/ricalcolo`  `RoundRecalcRequest`     → `RoundRecalcJob` (lavoro in coda, come «Ricalcola storico»)
 * - `GET  /admin/turni/ricalcolo/{jobId}`                  → `RoundRecalcProgress`
 * - `GET  /admin/turni/ricalcolo/registro?leagueId=&limit=` → `RoundRecalcLog`
 */

export const ROUND_RECALC_PATHS = {
  formulas: "/admin/formule",
  rounds: "/admin/turni/ricalcolo/turni",
  start: "/admin/turni/ricalcolo",
  log: "/admin/turni/ricalcolo/registro",
} as const;

export function roundRecalcProgressPath(jobId: string): string {
  return `/admin/turni/ricalcolo/${jobId}`;
}

/** Una formula dei voti disponibile. La stessa lista serve al pannello e, in futuro, alla scelta della lega. */
export interface RatingFormulaInfo {
  /** Identificatore tecnico, es. «beta-v0.1» (formula di oggi) e «beta-v0.2» (variante C). */
  version: string;
  /** Nome per le persone, es. «Formula attuale» e «Nuova formula (variante C)». */
  label: string;
  /** Una frase in italiano semplice su cosa la distingue. */
  description: string;
  /** Data in cui la formula è stata creata, `AAAA-MM-GG`. */
  introducedOn: string;
  /**
   * È la formula predefinita GLOBALE (quella di chi non ha una lega, es. storico e valori di mercato).
   * NON dice quale formula usano i turni nuovi di una lega: ogni lega ha la sua variante, vedi
   * `RecalcRoundList.leagueFormulaVersion` e `isFormulaInUseForNewRounds`.
   */
  isDefault: boolean;
}

export interface RatingFormulaList {
  formulas: RatingFormulaInfo[];
}

export type RecalcRoundStatus =
  | "homologated"
  | "provisional"
  | "open"
  | "in_progress"
  | "upcoming"
  | "skipped";

/** Una riga della lista dei turni del ricalcolo. */
export interface RecalcRoundRow {
  /** Chiave stabile della riga (con tutte le leghe: un turno reale può avere un turno per lega). */
  key: string;
  /** I turni di lega che il ricalcolo toccherebbe scegliendo questa riga. */
  roundIds: string[];
  leagueIds: string[];
  leaguesCount: number;
  roundNumber: number | null;
  /** «Turno 13». */
  label: string;
  windowStart: string | null;
  windowEnd: string | null;
  status: RecalcRoundStatus;
  /** Falso per i turni con partite in corso o non ancora giocati: la riga resta in lista, grigia. */
  canRecalc: boolean;
  blockedReason: string | null;
  /** Formula con cui è stato calcolato il risultato; `null` = mai calcolato; `"mixed"` = leghe diverse. */
  formulaVersion: string | null;
  /** Ultimo calcolo o omologazione, ISO. */
  calculatedAt: string | null;
}

export interface RecalcRoundList {
  rounds: RecalcRoundRow[];
  /**
   * Con `leagueId`: la formula che la lega usa per i turni nuovi (quella della sua variante, es. «beta-v0.2»
   * per la variante C). Senza `leagueId` (tutte le leghe attive) `null`: ogni lega ha la sua.
   */
  leagueFormulaVersion?: string | null;
}

export interface RoundRecalcRequest {
  roundIds: string[];
  formulaVersion: string;
  /** Obbligatorio, finisce nel registro. */
  reason: string;
}

export interface RoundRecalcJob {
  jobId: string;
  status: string;
  message: string;
}

/** Un turno non ricalcolato: chiavi fisse, `message` in italiano semplice. */
export interface RoundRecalcError {
  leagueName: string;
  /** Numero del turno, scritto come testo. */
  roundNumber: string;
  message: string;
}

export interface RoundRecalcResult {
  leagues: number;
  roundsConsidered: number;
  roundsRecalculated: number;
  roundsFailed: number;
  errors: RoundRecalcError[];
}

export interface RoundRecalcProgress {
  jobId: string;
  status: "queued" | "running" | "completed" | "failed" | string;
  percent: number;
  stage: string;
  message: string;
  errorCode?: string | null;
  result?: RoundRecalcResult | null;
}

export interface RoundRecalcLogEntry {
  id: string;
  /** ISO. */
  at: string;
  actorName: string;
  leagueId: string;
  leagueName: string;
  /** Il turno di lega ricalcolato (`null` solo se non esiste più): serve a «Torna alla formula precedente». */
  roundId: string | null;
  roundNumber: number | null;
  /** Formula del turno prima del ricalcolo (`null` se non risultava). */
  fromVersion: string | null;
  toVersion: string;
  reason: string;
  status: "ok" | "failed";
  message: string | null;
}

export interface RoundRecalcLog {
  entries: RoundRecalcLogEntry[];
}

/** `2026-11-12` → `12/11/2026` (senza fusi orari, la data resta quella scritta). */
export function formatFormulaDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "–";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return "–";
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Scheda della scelta formula: «Formula attuale · beta-v0.1 · creata il 12/11/2026». */
export function formulaChoiceTitle(formula: RatingFormulaInfo): string {
  return `${formula.label} · ${formula.version} · creata il ${formatFormulaDate(formula.introducedOn)}`;
}

export function formulaByVersion(
  formulas: readonly RatingFormulaInfo[],
  version: string | null | undefined,
): RatingFormulaInfo | null {
  if (!version) return null;
  return formulas.find((formula) => formula.version === version) ?? null;
}

/**
 * La scheda della formula porta «in uso per i turni nuovi» solo se è la formula della lega su cui si lavora
 * (`RecalcRoundList.leagueFormulaVersion`). Con «Tutte le leghe attive» (`null`) nessuna: ogni lega ha la sua.
 * Non si usa `isDefault`, che è la predefinita globale e non quella della lega (QA dell'11/12/2026).
 */
export function isFormulaInUseForNewRounds(
  formula: Pick<RatingFormulaInfo, "version">,
  leagueFormulaVersion: string | null | undefined,
): boolean {
  return !!leagueFormulaVersion && formula.version === leagueFormulaVersion;
}

/** Con quale formula è stato calcolato un turno: «Formula attuale (beta-v0.1)», «formule diverse», «mai calcolato». */
export function recalcRoundFormulaText(
  version: string | null,
  formulas: readonly RatingFormulaInfo[],
): string {
  if (version === null) return "mai calcolato";
  if (version === "mixed") return "formule diverse";
  const formula = formulaByVersion(formulas, version);
  return formula ? `${formula.label} (${formula.version})` : version;
}

/** «oggi 14:32»-style è compito della schermata; qui solo la data `GG/MM/AAAA` di un istante ISO (ora di Roma). */
export function formatRecalcDate(iso: string | null | undefined): string {
  if (!iso) return "–";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "–";
  const parts = new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("day")}/${pick("month")}/${pick("year")}`;
}

/** Riga della lista: «Turno 13 · calcolato con Formula attuale (beta-v0.1) il 29/11/2026». */
export function recalcRoundLine(
  row: Pick<RecalcRoundRow, "label" | "formulaVersion" | "calculatedAt" | "leaguesCount">,
  formulas: readonly RatingFormulaInfo[],
  options: { showLeagues?: boolean } = {},
): string {
  const formula = recalcRoundFormulaText(row.formulaVersion, formulas);
  const base =
    row.formulaVersion === null
      ? `${row.label} · mai calcolato`
      : `${row.label} · calcolato con ${formula}${row.calculatedAt ? ` il ${formatRecalcDate(row.calculatedAt)}` : ""}`;
  return options.showLeagues && row.leaguesCount > 1 ? `${base} · ${row.leaguesCount} leghe` : base;
}

/** Testi della finestra «Ricalcola turno»: UGUALI sul sito e nell'app. */
export const ROUND_RECALC_TEXTS = {
  windowTitle: "Ricalcola turno",
  scopeAll: "Tutte le leghe attive",
  scopePrefix: "Ambito:",
  closeLabel: "Chiudi",
  formulaHeading: "Scegli la formula",
  defaultBadge: "in uso per i turni nuovi",
  roundsHeading: "Turni da ricalcolare",
  selectAllLabel: "Scegli tutti i ricalcolabili",
  reasonLabel: "Motivo del ricalcolo",
  reasonPlaceholder: "Es. provo la nuova formula sul turno 13",
  reasonHint: "Resta nel registro dei ricalcoli con il tuo nome.",
  submitFallbackLabel: "Ricalcola turno",
  startingMessage: "Avvio in corso…",
  runningTitle: "Ricalcolo in corso",
  doneTitle: "Turni ricalcolati",
  doneWithErrorsTitle: "Ricalcolo finito con errori",
  failedTitle: "Ricalcolo non riuscito",
  roundsEmptyTitle: "Nessun turno",
  roundsEmptyMessage: "Non ci sono turni da ricalcolare.",
  logHeading: "Registro dei ricalcoli",
  logEmptyTitle: "Nessun ricalcolo",
  logEmptyMessage: "Nessun turno è ancora stato ricalcolato da qui.",
  statusOk: "Riuscito",
  statusFailed: "Non riuscito",
  revertLabel: "Torna alla formula precedente",
  showBlockedLabel: "Mostra anche i turni non ricalcolabili",
  hideBlockedLabel: "Nascondi i turni non ricalcolabili",
  loadErrorTitle: "Non riesco a caricare i dati",
  loadErrorMessage: "Controlla la connessione e riprova.",
  retryLabel: "Riprova",
} as const;

/** Elenco dei turni da mostrare: di serie solo i ricalcolabili; i grigi (in corso, futuri, saltati) solo a richiesta. */
export function visibleRecalcRounds<T extends { canRecalc: boolean }>(rows: readonly T[], showBlocked: boolean): T[] {
  return showBlocked ? [...rows] : rows.filter((row) => row.canRecalc);
}

/** Testo del pulsante che mostra o nasconde i turni non ricalcolabili: «Mostra anche i turni non ricalcolabili (73)». */
export function recalcBlockedToggleLabel(blockedCount: number, showBlocked: boolean): string {
  return showBlocked
    ? ROUND_RECALC_TEXTS.hideBlockedLabel
    : `${ROUND_RECALC_TEXTS.showBlockedLabel} (${blockedCount})`;
}

/** Pulsante dell'azione: «Ricalcola con <nome formula>»; senza formula scelta «Ricalcola turno». */
export function roundRecalcSubmitLabel(formula: { label: string } | null | undefined): string {
  return formula ? `Ricalcola con ${formula.label}` : ROUND_RECALC_TEXTS.submitFallbackLabel;
}

/** Una frase per un errore di ricalcolo: «Lega X · turno 13 · motivo». */
export function roundRecalcErrorLine(error: RoundRecalcError): string {
  const parts = [error.leagueName ? `Lega ${error.leagueName}` : "", error.roundNumber ? `turno ${error.roundNumber}` : "", error.message]
    .filter((part) => part.length > 0);
  return parts.join(" · ") || "Errore sconosciuto.";
}

export const ROUND_RECALC_REASON_REQUIRED = "Indica il motivo del ricalcolo.";

/** Il pulsante «Ricalcola» si accende solo con almeno un turno, una formula e un motivo. */
export function canSubmitRoundRecalc(input: {
  roundIds: readonly string[];
  formulaVersion: string | null;
  reason: string;
}): boolean {
  return input.roundIds.length > 0 && !!input.formulaVersion && input.reason.trim().length > 0;
}

/** Testo della finestra «Sei sicuro?» prima di applicare. */
export function roundRecalcConfirmation(input: {
  roundsCount: number;
  formulaLabel: string;
  leagueName?: string | null;
}): { title: string; message: string; confirmLabel: string } {
  const turns = input.roundsCount === 1 ? "1 turno" : `${input.roundsCount} turni`;
  const where = input.leagueName ? ` della lega «${input.leagueName}»` : " di tutte le leghe scelte";
  return {
    title: "Sei sicuro?",
    message:
      `Ricalcolo ${turns}${where} con «${input.formulaLabel}». Cambiano i voti, i risultati degli scontri ` +
      "e la classifica di quei turni. Nessuna notifica parte. Per tornare indietro basta rifare il ricalcolo " +
      "con la formula precedente.",
    confirmLabel: "Ricalcola",
  };
}

/** Stato del turno in parole semplici per la lista. */
export function recalcRoundStatusLabel(status: RecalcRoundStatus): string {
  switch (status) {
    case "homologated":
      return "Omologato";
    case "provisional":
      return "Provvisorio";
    case "open":
      return "Aperto";
    case "in_progress":
      return "Partite in corso";
    case "upcoming":
      return "Non ancora giocato";
    case "skipped":
      return "Saltato";
    default:
      return status;
  }
}
