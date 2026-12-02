/**
 * «Ricalcola turno» del pannello operatore, finestra dell'app (1.6, richiesta di Rosario del
 * 1/12): scelta dei turni, abilitazione dei pulsanti, testi e «Torna alla formula precedente».
 *
 * Solo logica pura e import di tipo: i testi e le regole condivise con il sito (`formulaChoiceTitle`,
 * `recalcRoundLine`, `canSubmitRoundRecalc`, `roundRecalcConfirmation`...) restano in
 * `@fantappero/contracts` (`roundRecalc.ts`) e li chiama la finestra; qui non si copiano. Così il
 * file gira nei test `node:test`. Patto dei dati: `docs/api/round_recalc.md`.
 */
import type {
  RatingFormulaInfo,
  RecalcRoundRow,
  RoundRecalcError,
  RoundRecalcLogEntry,
  RoundRecalcRequest,
  RoundRecalcResult,
} from "@fantappero/contracts";

/** Dove lavora la finestra: tutte le leghe attive (`leagueId` nullo) oppure una lega sola. */
export interface RoundRecalcScope {
  leagueId: string | null;
  leagueName: string | null;
}

/** Quanti ricalcoli mostra il registro sotto la finestra. */
export const ROUND_RECALC_LOG_LIMIT = 10;

/**
 * Testi della finestra che il patto dei dati non fissa (titoli di sezione, pulsanti, avvisi).
 * I nomi «Ricalcola turno», «Registro dei ricalcoli», «Torna alla formula precedente»,
 * «Scegli tutti i ricalcolabili», «in uso per i turni nuovi» e «Tutte le leghe attive» sono quelli
 * concordati con il sito.
 */
export const ROUND_RECALC_TEXTS = {
  windowTitle: "Ricalcola turno",
  scopeAll: "Tutte le leghe attive",
  closeLabel: "Chiudi",
  formulaHeading: "Scegli la formula",
  formulaHint: "Scegli con quale formula rifare i voti. Le formule non si cancellano mai.",
  defaultBadge: "in uso per i turni nuovi",
  roundsHeading: "Turni da ricalcolare",
  selectAllLabel: "Scegli tutti i ricalcolabili",
  reasonHeading: "Motivo del ricalcolo",
  reasonPlaceholder: "Es. provo la nuova formula sul turno 13",
  reasonHint: "Resta nel registro dei ricalcoli con il tuo nome.",
  scopePrefix: "Ambito:",
  statusOk: "Riuscito",
  statusFailed: "Non riuscito",
  reasonLabel: "Motivo del ricalcolo",
  submitFallbackLabel: "Ricalcola turno",
  logHeading: "Registro dei ricalcoli",
  revertLabel: "Torna alla formula precedente",
  needFormula: "Scegli una formula.",
  needRounds: "Scegli almeno un turno.",
  loadingTitle: "Caricamento in corso",
  roundsEmptyTitle: "Nessun turno",
  roundsEmptyMessage: "Non ci sono turni da ricalcolare.",
  logEmptyTitle: "Nessun ricalcolo",
  logEmptyMessage: "Nessun turno è ancora stato ricalcolato da qui.",
  runningTitle: "Ricalcolo in corso",
  doneTitle: "Turni ricalcolati",
  doneWithErrorsTitle: "Ricalcolo finito con errori",
  failedTitle: "Ricalcolo non riuscito",
  startingMessage: "Avvio in corso…",
  // Uguali al patto (`roundRecalc.ts`) e al sito: il test di parità li confronta.
  showBlockedLabel: "Mostra anche i turni non ricalcolabili",
  hideBlockedLabel: "Nascondi i turni non ricalcolabili",
  loadErrorTitle: "Non riesco a caricare i dati",
  loadErrorMessage: "Controlla la connessione e riprova.",
  retryLabel: "Riprova",
} as const;

/** Senza accesso la richiesta non parte nemmeno: testo in italiano, non del server. */
export const ROUND_RECALC_SESSION_MESSAGE = "Sessione non disponibile. Accedi di nuovo.";

/** Quanti turni dell'elenco non si possono ricalcolare (restano nascosti finché non si chiede di vederli). */
export function blockedRoundsCount(rows: readonly Pick<RecalcRoundRow, "canRecalc">[]): number {
  return rows.filter((row) => !row.canRecalc).length;
}

/**
 * Errore di caricamento della finestra: UN solo riquadro, sempre con i testi fissi in italiano
 * del patto, anche se formule, turni e registro falliscono insieme (prima erano tre riquadri
 * «Dati non disponibili» con il testo del server, a volte in inglese: «Application failed to
 * respond»). Il testo del server non si mostra mai. `null` se non c'è nessun errore.
 */
export function recalcLoadError(input: {
  formulas: boolean;
  rounds: boolean;
  log: boolean;
  sessionMissing?: boolean;
}): { title: string; message: string } | null {
  if (input.sessionMissing) {
    return { title: ROUND_RECALC_TEXTS.loadErrorTitle, message: ROUND_RECALC_SESSION_MESSAGE };
  }
  if (input.formulas || input.rounds || input.log) {
    return { title: ROUND_RECALC_TEXTS.loadErrorTitle, message: ROUND_RECALC_TEXTS.loadErrorMessage };
  }
  return null;
}

/** Prima riga della finestra: «Tutte le leghe attive» oppure il nome della lega. */
export function recalcScopeLabel(scope: RoundRecalcScope): string {
  const name = scope.leagueName?.trim();
  return scope.leagueId && name ? name : ROUND_RECALC_TEXTS.scopeAll;
}

/** Nome del pulsante «Ricalcola turno» per il lettore di schermo: nomina sempre la lega. */
export function roundRecalcButtonA11yLabel(leagueName: string | null): string {
  const name = leagueName?.trim();
  return name
    ? `${ROUND_RECALC_TEXTS.windowTitle} della lega ${name}`
    : `${ROUND_RECALC_TEXTS.windowTitle} di tutte le leghe attive`;
}

/** Nome del pulsante «Chiudi» della finestra: dice anche per quale lega è aperta. */
export function recalcCloseA11yLabel(scope: RoundRecalcScope): string {
  const name = scope.leagueName?.trim();
  return name
    ? `${ROUND_RECALC_TEXTS.closeLabel} la finestra ${ROUND_RECALC_TEXTS.windowTitle} della lega ${name}`
    : `${ROUND_RECALC_TEXTS.closeLabel} la finestra ${ROUND_RECALC_TEXTS.windowTitle}`;
}

/** Pulsante dell'azione: «Ricalcola con <nome formula>»; senza formula scelta resta «Ricalcola». */
export function recalcSubmitLabel(formula: Pick<RatingFormulaInfo, "label"> | null): string {
  return formula ? `Ricalcola con ${formula.label}` : ROUND_RECALC_TEXTS.submitFallbackLabel;
}

/** Una riga si può scegliere solo se il server dice che si può ricalcolare (turno finito). */
export function isRoundSelectable(row: Pick<RecalcRoundRow, "canRecalc">): boolean {
  return row.canRecalc;
}

/**
 * «Scegli tutti i ricalcolabili»: le chiavi delle righe scegliibili, nell'ordine dell'elenco. La
 * finestra la chiama sulle righe VISIBILI (`visibleRecalcRounds` del patto), quindi non sceglie
 * mai un turno nascosto o grigio.
 */
export function selectAllRoundKeys(rows: readonly RecalcRoundRow[]): string[] {
  return rows.filter(isRoundSelectable).map((row) => row.key);
}

/** Tocco su una riga: la sceglie o la toglie. Le righe grigie (non ricalcolabili) non si muovono. */
export function toggleRoundKey(
  selected: readonly string[],
  rows: readonly RecalcRoundRow[],
  key: string,
): string[] {
  const row = rows.find((candidate) => candidate.key === key);
  if (!row || !isRoundSelectable(row)) {
    return [...selected];
  }
  return selected.includes(key) ? selected.filter((item) => item !== key) : [...selected, key];
}

/**
 * Dopo aver ricaricato l'elenco: tiene solo le righe che ci sono ancora e si possono ricalcolare,
 * nell'ordine dell'elenco (un turno che nel frattempo è tornato «in corso» non resta scelto).
 */
export function pruneSelection(selected: readonly string[], rows: readonly RecalcRoundRow[]): string[] {
  return rows.filter((row) => isRoundSelectable(row) && selected.includes(row.key)).map((row) => row.key);
}

export function selectedRows(
  rows: readonly RecalcRoundRow[],
  selected: readonly string[],
): RecalcRoundRow[] {
  return rows.filter((row) => isRoundSelectable(row) && selected.includes(row.key));
}

/** I turni di lega che il ricalcolo toccherà, senza doppioni, nell'ordine dell'elenco. */
export function roundIdsOfSelection(
  rows: readonly RecalcRoundRow[],
  selected: readonly string[],
): string[] {
  const ids: string[] = [];
  for (const row of selectedRows(rows, selected)) {
    for (const id of row.roundIds) {
      if (!ids.includes(id)) {
        ids.push(id);
      }
    }
  }
  return ids;
}

/** «Nessun turno scelto» / «1 turno scelto» / «3 turni scelti». */
export function roundsSelectedText(count: number): string {
  if (count <= 0) return "Nessun turno scelto";
  return count === 1 ? "1 turno scelto" : `${count} turni scelti`;
}

/** Corpo della richiesta al server; `null` se manca qualcosa (turni, formula o motivo). */
export function buildRoundRecalcRequest(input: {
  rows: readonly RecalcRoundRow[];
  selectedKeys: readonly string[];
  formulaVersion: string | null;
  reason: string;
}): RoundRecalcRequest | null {
  const roundIds = roundIdsOfSelection(input.rows, input.selectedKeys);
  const reason = input.reason.trim();
  if (roundIds.length === 0 || !input.formulaVersion || reason.length === 0) {
    return null;
  }
  return { roundIds, formulaVersion: input.formulaVersion, reason };
}

export type RecalcMissingInput = "formula" | "rounds" | "reason";

/** Cosa manca prima di poter premere «Ricalcola», nell'ordine in cui compare nella finestra. */
export function missingRecalcInputs(input: {
  roundIds: readonly string[];
  formulaVersion: string | null;
  reason: string;
}): RecalcMissingInput[] {
  const missing: RecalcMissingInput[] = [];
  if (!input.formulaVersion) missing.push("formula");
  if (input.roundIds.length === 0) missing.push("rounds");
  if (input.reason.trim().length === 0) missing.push("reason");
  return missing;
}

/** Il pulsante «Ricalcola» è acceso solo con tutto compilato e senza un altro lavoro in corso. */
export function isRecalcSubmitEnabled(input: {
  /** Esito di `canSubmitRoundRecalc` (`@fantappero/contracts`). */
  canSubmit: boolean;
  busy: boolean;
  loading: boolean;
}): boolean {
  return input.canSubmit && !input.busy && !input.loading;
}

/** Cosa viene preimpostato nella finestra dal registro («Torna alla formula precedente»). */
export type RevertPreset =
  | { kind: "none" }
  | { kind: "unavailable"; reason: string }
  | { kind: "ready"; formulaVersion: string; selectedKeys: string[]; notice: string };

/**
 * «Torna alla formula precedente» NON applica niente: sceglie la formula di partenza
 * (`fromVersion`) e il turno della riga del registro, poi tocca all'operatore scrivere il motivo
 * e confermare. Senza pulsante per i ricalcoli falliti o senza formula di partenza; pulsante
 * spento (con il perché) se il turno non è più in elenco, non si può ricalcolare ora o usa già
 * quella formula.
 */
export function revertPreset(
  entry: Pick<RoundRecalcLogEntry, "leagueId" | "roundNumber" | "fromVersion" | "toVersion" | "status">,
  rows: readonly RecalcRoundRow[],
  formulas: readonly RatingFormulaInfo[],
): RevertPreset {
  if (entry.status !== "ok" || !entry.fromVersion || entry.fromVersion === entry.toVersion) {
    return { kind: "none" };
  }
  const formula = formulas.find((candidate) => candidate.version === entry.fromVersion);
  if (!formula) {
    return { kind: "unavailable", reason: "La formula di prima non è più disponibile." };
  }
  const row =
    entry.roundNumber === null
      ? undefined
      : rows.find(
          (candidate) =>
            candidate.roundNumber === entry.roundNumber && candidate.leagueIds.includes(entry.leagueId),
        );
  if (!row) {
    return { kind: "unavailable", reason: "Questo turno non è nell'elenco qui sopra." };
  }
  if (!row.canRecalc) {
    return {
      kind: "unavailable",
      reason: row.blockedReason ?? "Questo turno non si può ricalcolare adesso.",
    };
  }
  if (row.formulaVersion === entry.fromVersion) {
    return { kind: "unavailable", reason: "Il turno è già calcolato con questa formula." };
  }
  return {
    kind: "ready",
    formulaVersion: formula.version,
    selectedKeys: [row.key],
    notice:
      `Dal registro: ${row.label} e «${formula.label}». Non è ancora cambiato niente: ` +
      "scrivi il motivo e premi il pulsante «Ricalcola».",
  };
}

/** «Leghe: 3. Turni considerati: 5, ricalcolati: 4, falliti: 1.» */
export function roundRecalcResultSummary(result: RoundRecalcResult): string {
  return (
    `Leghe: ${result.leagues}. Turni considerati: ${result.roundsConsidered}, ` +
    `ricalcolati: ${result.roundsRecalculated}, falliti: ${result.roundsFailed}.`
  );
}

/** Una riga per ogni errore del lavoro: «Lega X · turno 13 · motivo» (uguale a `roundRecalcErrorLine` del patto). */
export function roundRecalcErrorLines(errors: ReadonlyArray<RoundRecalcError> | null | undefined): string[] {
  if (!errors) return [];
  return errors.map((error) => {
    const parts = [
      error.leagueName ? `Lega ${error.leagueName}` : "",
      error.roundNumber ? `turno ${error.roundNumber}` : "",
      error.message,
    ].filter((part) => typeof part === "string" && part.length > 0);
    return parts.join(" · ") || "Errore sconosciuto.";
  });
}

/** Titolo del riquadro del risultato: tutto bene oppure con errori. */
export function roundRecalcResultTitle(result: RoundRecalcResult): string {
  return result.roundsFailed > 0 || result.errors.length > 0
    ? ROUND_RECALC_TEXTS.doneWithErrorsTitle
    : ROUND_RECALC_TEXTS.doneTitle;
}

export interface RecalcLogLines {
  /** «Lega Alfa · Turno 13» (il nome della lega solo se il registro è di tutte le leghe). */
  title: string;
  /** «Formula attuale (beta-v0.1) → Nuova formula (variante C) (beta-v0.2)». */
  change: string;
  /** «Mario Rossi · 1 dic 2026, 15:33». */
  by: string;
  reason: string;
  /** «Riuscito» o «Non riuscito: messaggio». */
  outcome: string;
  ok: boolean;
}

/**
 * Le righe di una voce del registro. `formulaText` è `recalcRoundFormulaText` del patto (arriva dal
 * chiamante), `dateTimeText` la data e ora già scritte in italiano, ora di Roma.
 */
export function recalcLogLines(
  entry: RoundRecalcLogEntry,
  options: {
    showLeague: boolean;
    formulaText: (version: string | null) => string;
    dateTimeText: string;
  },
): RecalcLogLines {
  const turn = entry.roundNumber === null ? "Turno" : `Turno ${entry.roundNumber}`;
  const message = entry.message?.trim();
  return {
    title: options.showLeague ? `${entry.leagueName} · ${turn}` : turn,
    change: `${options.formulaText(entry.fromVersion)} → ${options.formulaText(entry.toVersion)}`,
    by: `${entry.actorName} · ${options.dateTimeText}`,
    reason: entry.reason,
    outcome:
      entry.status === "ok"
        ? ROUND_RECALC_TEXTS.statusOk
        : message
          ? `${ROUND_RECALC_TEXTS.statusFailed}: ${message}`
          : ROUND_RECALC_TEXTS.statusFailed,
    ok: entry.status === "ok",
  };
}

/**
 * `2026-12-01T14:33:00Z` → `01/12/2026 15:33` (ora di Roma, sempre con lo stesso formato: non
 * dipende da come il telefono scrive le date).
 */
export function formatRecalcDateTime(iso: string | null | undefined): string {
  if (!iso) return "–";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "–";
  const parts = new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("day")}/${pick("month")}/${pick("year")} ${pick("hour")}:${pick("minute")}`;
}

/** Nome per il lettore di schermo di una riga dell'elenco dei turni (nomina la lega se è una sola). */
export function recalcRoundA11yLabel(input: {
  line: string;
  statusLabel: string;
  blockedReason: string | null;
  leagueName: string | null;
}): string {
  const parts = [input.line, input.statusLabel];
  if (input.blockedReason) parts.push(`non ricalcolabile: ${input.blockedReason}`);
  const name = input.leagueName?.trim();
  if (name) parts.push(`lega ${name}`);
  return parts.join(". ");
}

/** Aggiunge alla base del percorso solo i parametri valorizzati (`?leagueId=…&limit=10`). */
export function appendQuery(
  path: string,
  params: Record<string, string | number | null | undefined>,
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    query.set(key, String(value));
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}
