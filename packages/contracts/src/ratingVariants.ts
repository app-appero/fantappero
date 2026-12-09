/**
 * Varianti del calcolo voti scelte dalla lega (richiesta di Rosario, 4/12/2026, release 1.6).
 *
 * Ogni lega ha una variante del calcolo voti (oggi due: «Voti classici» e «Voti severi»).
 * Le varianti stanno in una tabella del database con nome, spiegazione e «cosa cambia»:
 * sito e app mostrano quei testi così come arrivano, senza copiarli nel codice. Chi crea la lega la
 * sceglie; l'amministratore può cambiarla dopo, e sceglie se ricalcolare TUTTI i turni già finiti
 * oppure applicare la nuova variante solo dai turni non ancora conclusi.
 *
 * Questo file è il PATTO fra server, sito e app: tipi, percorsi e testi italiani. Solo logica pura,
 * nessun import (i test `node:test` dell'app lo caricano dal sorgente).
 *
 * Percorsi (permessi di lega):
 * - `GET /leagues/rating-variants`                              → `RatingVariantList` (solo varianti attive)
 * - `POST /leagues` con `ratingVariantCode?` (`CreateLeagueRequest`) → `LeagueDetail.ratingVariant`
 * - `GET /leagues/{id}` e `GET /leagues/{id}/amministrazione`   → `ratingVariant` (la scelta attuale)
 * - `PUT /leagues/{id}/amministrazione/variante-voti` `UpdateRatingVariantRequest` → `RatingVariantChange`
 *   (amministratore di lega). Il ricalcolo usa lo stesso lavoro di «Ricalcola turno»
 *   (un solo ricalcolo alla volta: 409 `round_recalc_already_running`).
 * - `GET /leagues/{id}/amministrazione/variante-voti/ricalcolo/{jobId}` → `RatingVariantRecalcProgress`
 *   (amministratore di lega, `league:admin`): l'avanzamento del ricalcolo avviato dal cambio. 404
 *   `round_recalc_job_not_found` se il lavoro non c'è, è scaduto o non è di questa lega. Il sito e l'app
 *   lo leggono ogni `RATING_VARIANT_RECALC_POLL_MS` finché non è finito (`ratingVariantRecalcView`).
 *   Il percorso `/admin/turni/ricalcolo/{jobId}` resta dell'operatore (`global:operate`).
 */

export const RATING_VARIANT_PATHS = {
  list: "/leagues/rating-variants",
} as const;

export function leagueRatingVariantPath(leagueId: string): string {
  return `/leagues/${leagueId}/amministrazione/variante-voti`;
}

/** Percorso per seguire il ricalcolo (`jobId` arriva da `RatingVariantChange`), amministratore di lega. */
export function leagueRatingVariantRecalcPath(leagueId: string, jobId: string): string {
  return `/leagues/${leagueId}/amministrazione/variante-voti/ricalcolo/${jobId}`;
}

/** Ogni quanti millisecondi si rilegge l'avanzamento del ricalcolo (un controllo ogni pochi secondi). */
export const RATING_VARIANT_RECALC_POLL_MS = 3000;

/** Una variante del calcolo voti, letta dalla tabella. */
export interface RatingVariant {
  /** Codice stabile, es. «variante_c». */
  code: string;
  name: string;
  /** Una riga che spiega la variante (elenchi e menu). */
  summary: string;
  /** Spiegazione in italiano semplice. */
  description: string;
  /** «Cosa cambia», un punto per riga. */
  details: string[];
  sortOrder: number;
}

export interface RatingVariantList {
  variants: RatingVariant[];
  /** La variante proposta di partenza (e quella delle leghe già esistenti). */
  defaultCode: string;
}

/** `all`: ricalcola tutti i turni già finiti. `from_next`: vale dai turni non ancora conclusi. */
export type RatingVariantRecalcMode = "all" | "from_next";

export interface UpdateRatingVariantRequest {
  ratingVariantCode: string;
  recalcMode: RatingVariantRecalcMode;
}

export interface RatingVariantChange {
  ratingVariant: RatingVariant;
  recalcMode: RatingVariantRecalcMode;
  /** Turni messi in coda per il ricalcolo (0 con `from_next` o se non c'è niente da ricalcolare). */
  roundsToRecalc: number;
  /** Lavoro di ricalcolo da seguire con `roundRecalcProgressPath`, o `null`. */
  jobId: string | null;
  message: string;
}

export interface RatingVariantRecalcChoice {
  mode: RatingVariantRecalcMode;
  label: string;
  description: string;
}

/** Le due scelte del cambio, nell'ordine in cui si mostrano. La più prudente è la prima. */
export const RATING_VARIANT_RECALC_CHOICES: readonly RatingVariantRecalcChoice[] = [
  {
    mode: "from_next",
    label: "Solo dai turni non ancora conclusi",
    description:
      "I turni già finiti restano com'erano, con voti, punti e classifica di adesso. La nuova variante vale dai turni che non sono ancora conclusi.",
  },
  {
    mode: "all",
    label: "Ricalcola tutti i turni già finiti",
    description:
      "Voti, punti degli scontri e classifica dei turni finiti vengono rifatti con la nuova variante. Può cambiare chi ha vinto uno scontro già giocato.",
  },
];

export function ratingVariantRecalcChoice(mode: RatingVariantRecalcMode): RatingVariantRecalcChoice {
  const found = RATING_VARIANT_RECALC_CHOICES.find((choice) => choice.mode === mode);
  return found ?? RATING_VARIANT_RECALC_CHOICES[0]!;
}

/** Il nome da mostrare per una variante (o un trattino se la lega non la ha ancora letta). */
export function ratingVariantName(variant: Pick<RatingVariant, "name"> | null | undefined): string {
  return variant?.name ?? "—";
}

/**
 * La variante da preselezionare nel modulo: quella già scelta se è ancora in elenco, altrimenti la
 * proposta di partenza, altrimenti la prima. `null` se l'elenco è vuoto.
 */
export function initialRatingVariantCode(
  list: Pick<RatingVariantList, "variants" | "defaultCode"> | null | undefined,
  current?: string | null,
): string | null {
  const variants = list?.variants ?? [];
  if (variants.length === 0) return null;
  if (current && variants.some((variant) => variant.code === current)) return current;
  if (variants.some((variant) => variant.code === list?.defaultCode)) return list!.defaultCode;
  return variants[0]!.code;
}

/** Il cambio è possibile solo se la scelta è diversa da quella attuale oppure si vuole ricalcolare. */
export function canSubmitRatingVariantChange(input: {
  currentCode: string | null | undefined;
  selectedCode: string | null | undefined;
  mode: RatingVariantRecalcMode;
  busy: boolean;
}): boolean {
  if (input.busy || !input.selectedCode) return false;
  if (input.selectedCode !== input.currentCode) return true;
  // Stessa variante: serve solo per rifare i turni già finiti con quella variante.
  return input.mode === "all";
}

/** Il testo del pulsante di salvataggio. */
export function ratingVariantSubmitLabel(busy: boolean): string {
  return busy ? "Salvo…" : "Cambia variante";
}

/** La frase di conferma prima di cambiare la variante. */
export function ratingVariantChangeConfirmation(input: {
  from: Pick<RatingVariant, "name"> | null | undefined;
  to: Pick<RatingVariant, "name">;
  mode: RatingVariantRecalcMode;
}): string {
  const from = input.from ? `da «${input.from.name}» ` : "";
  const head = `Cambiare la variante del calcolo voti ${from}a «${input.to.name}»?`;
  return input.mode === "all"
    ? `${head} Tutti i turni già finiti verranno ricalcolati: voti, punti degli scontri e classifica possono cambiare.`
    : `${head} Vale dai turni non ancora conclusi: i turni già finiti restano com'erano.`;
}

/** Titolo e pulsanti della finestra «Sei sicuro?» del cambio (forma di `ConfirmCopy`, `confirmations.ts`). */
export function ratingVariantChangeConfirmCopy(input: {
  from: Pick<RatingVariant, "name"> | null | undefined;
  to: Pick<RatingVariant, "name">;
  mode: RatingVariantRecalcMode;
}): { title: string; message: string; confirmLabel: string; cancelLabel: string } {
  return {
    title: "Cambiare la variante?",
    message: ratingVariantChangeConfirmation(input),
    confirmLabel: "Sì, cambia",
    cancelLabel: "Annulla",
  };
}

/** La riga che dice come va il ricalcolo dopo il cambio (per il messaggio sotto il pulsante). */
export function ratingVariantChangeResult(change: RatingVariantChange): string {
  return change.message;
}

export type RatingVariantRecalcStatus = "queued" | "running" | "completed" | "failed";

/** L'avanzamento del ricalcolo dopo il cambio variante. */
export interface RatingVariantRecalcProgress {
  jobId: string;
  status: RatingVariantRecalcStatus | string;
  percent: number;
  message: string;
  /** Turni già elaborati e turni totali del lavoro («3 di 8»). */
  roundsDone: number;
  roundsTotal: number;
  /** Turni che non si sono potuti ricalcolare (solo a lavoro finito). */
  roundsFailed: number;
  errorCode: string | null;
}

/** Il lavoro è finito (bene o male): non serve più controllarlo. */
export function isRatingVariantRecalcFinished(
  progress: Pick<RatingVariantRecalcProgress, "status"> | null | undefined,
): boolean {
  return progress?.status === "completed" || progress?.status === "failed";
}

export interface RatingVariantRecalcView {
  tone: "running" | "done" | "error";
  /** La riga da mostrare: «3 di 8 turni ricalcolati», «Ricalcolo finito», «Ricalcolo non riuscito…». */
  text: string;
  /** Percentuale 0-100 per la barra. */
  percent: number;
  finished: boolean;
}

export const RATING_VARIANT_RECALC_TEXTS = {
  queued: "Ricalcolo in coda…",
  finished: "Ricalcolo finito",
  failed: "Ricalcolo non riuscito. Riprova tra poco o scrivi al supporto.",
  lost: "Non riesco a leggere l'avanzamento del ricalcolo.",
} as const;

function roundsWord(count: number): string {
  return count === 1 ? "turno" : "turni";
}

/**
 * Cosa mostrare nella scheda «Calcolo dei voti» per l'avanzamento. Senza risposta ancora (`null`)
 * è «in coda»; a lavoro finito «Ricalcolo finito» (con i turni non ricalcolati, se ci sono) oppure
 * l'errore.
 */
export function ratingVariantRecalcView(
  progress: RatingVariantRecalcProgress | null | undefined,
): RatingVariantRecalcView {
  if (!progress || progress.status === "queued") {
    return { tone: "running", text: RATING_VARIANT_RECALC_TEXTS.queued, percent: 0, finished: false };
  }
  if (progress.status === "failed") {
    return { tone: "error", text: RATING_VARIANT_RECALC_TEXTS.failed, percent: 0, finished: true };
  }
  if (progress.status === "completed") {
    const failed = progress.roundsFailed;
    const text =
      failed > 0
        ? `${RATING_VARIANT_RECALC_TEXTS.finished}: ${failed} ${roundsWord(failed)} non ${failed === 1 ? "ricalcolato" : "ricalcolati"}`
        : RATING_VARIANT_RECALC_TEXTS.finished;
    return { tone: failed > 0 ? "error" : "done", text, percent: 100, finished: true };
  }
  const total = Math.max(progress.roundsTotal, 0);
  const done = Math.min(Math.max(progress.roundsDone, 0), total || progress.roundsDone);
  const text =
    total > 0
      ? `${done} di ${total} ${roundsWord(total)} ${total === 1 ? "ricalcolato" : "ricalcolati"}`
      : RATING_VARIANT_RECALC_TEXTS.queued;
  return {
    tone: "running",
    text,
    percent: Math.min(Math.max(progress.percent, 0), 99),
    finished: false,
  };
}
