/**
 * Controllo ogni pochi secondi dell'avanzamento del ricalcolo dopo il cambio variante (1.6).
 *
 * Solo logica pura (nessun React, nessun import a runtime): gira nei test `node:test`. Il controllo
 * si ferma da solo a lavoro finito, se il lavoro non si trova più (404) e quando chi lo ha avviato
 * chiama la funzione di stop (la scheda sparisce).
 */
import type { RatingVariantRecalcProgress } from "@fantappero/contracts";

export interface RecalcPollOptions {
  /** Legge l'avanzamento (il client dell'app). */
  fetchProgress: () => Promise<RatingVariantRecalcProgress>;
  /** Ogni risposta ricevuta. */
  onProgress: (progress: RatingVariantRecalcProgress) => void;
  /** Il lavoro non c'è più (404): inutile insistere. */
  onLost: () => void;
  /** Ogni quanti millisecondi si rilegge. */
  intervalMs: number;
  /** Vero se il lavoro è finito (bene o male). */
  isFinished: (progress: RatingVariantRecalcProgress) => boolean;
  /** Per i test: orologio finto. */
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** Vero se l'errore è «non trovato» (404): il lavoro è scaduto o non è di questa lega. */
export function isRecalcNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { status?: unknown }).status === 404
  );
}

/** Avvia il controllo (subito la prima volta, poi ogni `intervalMs`). Restituisce lo stop. */
export function startRecalcPolling(options: RecalcPollOptions): () => void {
  const setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
  const clearTimer =
    options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let stopped = false;
  let handle: unknown = null;

  const tick = async (): Promise<void> => {
    try {
      const progress = await options.fetchProgress();
      if (stopped) {
        return;
      }
      options.onProgress(progress);
      if (options.isFinished(progress)) {
        stopped = true;
        return;
      }
    } catch (error) {
      if (stopped) {
        return;
      }
      if (isRecalcNotFound(error)) {
        stopped = true;
        options.onLost();
        return;
      }
      // Un errore di rete passa: si riprova al prossimo giro.
    }
    handle = setTimer(() => void tick(), options.intervalMs);
  };

  void tick();
  return () => {
    stopped = true;
    if (handle !== null) {
      clearTimer(handle);
    }
  };
}
