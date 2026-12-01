/**
 * «Ricalcola turno» del pannello operatore (1.6): l'app avvia il lavoro sul server e ne rilegge
 * l'avanzamento finché non è finito (bene o male), come per «Ricalcola storico».
 *
 * Solo logica pura e import di tipo: gira nei test `node:test` con un'API finta e una pausa finta.
 * Percorsi e tipi: `packages/contracts/src/roundRecalc.ts`.
 */
import type {
  RoundRecalcJob,
  RoundRecalcProgress,
  RoundRecalcRequest,
  RoundRecalcResult,
} from "@fantappero/contracts";

export interface RoundRecalcJobApi {
  start(body: RoundRecalcRequest): Promise<RoundRecalcJob>;
  fetch(jobId: string): Promise<RoundRecalcProgress>;
}

export interface PollRoundRecalcOptions {
  onProgress?: (progress: RoundRecalcProgress) => void;
  /** Pausa tra una lettura e l'altra (millisecondi). */
  pollIntervalMs?: number;
  /** Oltre questo tempo si smette di aspettare (il lavoro sul server può andare avanti). */
  maxWaitMs?: number;
  /** Quante letture di fila possono fallire (rete) prima di rinunciare. */
  maxConsecutiveReadErrors?: number;
  /** Per i test: sostituisce l'attesa vera. */
  sleep?: (ms: number) => Promise<void>;
  /** Per i test: l'ora attuale in millisecondi. */
  now?: () => number;
}

export const DEFAULT_ROUND_RECALC_POLL_MS = 1500;
export const DEFAULT_ROUND_RECALC_MAX_WAIT_MS = 30 * 60 * 1000;
export const DEFAULT_ROUND_RECALC_MAX_READ_ERRORS = 3;

export const ROUND_RECALC_NO_JOB_MESSAGE = "Ricalcolo avviato ma senza jobId. Ricarica la schermata e riprova.";
export const ROUND_RECALC_NO_RESULT_MESSAGE = "Ricalcolo completato senza risultato.";
export const ROUND_RECALC_FAILED_MESSAGE = "Ricalcolo non riuscito.";
export const ROUND_RECALC_TIMEOUT_MESSAGE =
  "Il ricalcolo sta impiegando più del previsto. Guarda il registro più tardi: il lavoro può essere ancora in corso sul server.";
export const ROUND_RECALC_READ_ERROR_MESSAGE =
  "Non riesco a leggere l'avanzamento: il ricalcolo può essere ancora in corso sul server. Guarda il registro tra poco.";

/**
 * Avvia il ricalcolo e lo segue: `onProgress` riceve ogni stato letto, il risultato è quello del
 * lavoro completato. Un errore all'avvio (409 «già in corso», 422 motivo vuoto...) arriva come
 * eccezione e chi chiama mostra il messaggio del server; un lavoro fallito lancia un errore con il
 * messaggio del lavoro.
 */
export async function pollRoundRecalc(
  api: RoundRecalcJobApi,
  body: RoundRecalcRequest,
  options: PollRoundRecalcOptions = {},
): Promise<RoundRecalcResult> {
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_ROUND_RECALC_POLL_MS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_ROUND_RECALC_MAX_WAIT_MS;
  const maxReadErrors = options.maxConsecutiveReadErrors ?? DEFAULT_ROUND_RECALC_MAX_READ_ERRORS;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  const started = await api.start(body);
  if (!started.jobId) {
    throw new Error(ROUND_RECALC_NO_JOB_MESSAGE);
  }
  const startedAt = now();
  let readErrors = 0;
  for (;;) {
    let progress: RoundRecalcProgress | null = null;
    try {
      progress = await api.fetch(started.jobId);
      readErrors = 0;
    } catch {
      readErrors += 1;
      if (readErrors >= maxReadErrors) {
        throw new Error(ROUND_RECALC_READ_ERROR_MESSAGE);
      }
    }
    if (progress) {
      options.onProgress?.(progress);
      if (progress.status === "completed") {
        if (!progress.result) {
          throw new Error(ROUND_RECALC_NO_RESULT_MESSAGE);
        }
        return progress.result;
      }
      if (progress.status === "failed") {
        throw new Error(progress.message || ROUND_RECALC_FAILED_MESSAGE);
      }
    }
    if (now() - startedAt >= maxWaitMs) {
      throw new Error(ROUND_RECALC_TIMEOUT_MESSAGE);
    }
    await sleep(pollIntervalMs);
  }
}
