import {
  RATING_VARIANT_RECALC_CHOICES,
  RATING_VARIANT_RECALC_POLL_MS,
  RATING_VARIANT_RECALC_TEXTS,
  canSubmitRatingVariantChange,
  initialRatingVariantCode,
  isRatingVariantRecalcFinished,
  ratingVariantChangeConfirmation,
  ratingVariantChangeResult,
  ratingVariantName,
  ratingVariantRecalcView,
  ratingVariantSubmitLabel,
  type RatingVariant,
  type RatingVariantList,
  type RatingVariantRecalcMode,
  type RatingVariantRecalcProgress,
} from "@fantappero/contracts";
import { Button, Modal } from "@fantappero/ui";
import { useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import {
  changeLeagueRatingVariant,
  fetchRatingVariantRecalcProgress,
  fetchRatingVariants,
} from "../api/ratingVariants";
import { ApiError, getApiErrorMessage } from "../api/client";
import { loadStoredSession } from "../auth/sessionStorage";
import { RatingVariantPicker } from "../components/RatingVariantPicker";

type Props = {
  leagueId: string | null;
  isDemoMode: boolean;
  /** La variante scelta adesso dalla lega (dal pannello di amministrazione). */
  current: RatingVariant | null;
  /** Chiamata dopo un cambio riuscito, con la nuova variante. */
  onChanged: (variant: RatingVariant) => void;
};

const LOAD_ERROR = "Non riesco a leggere le varianti del calcolo voti. Riprova tra poco.";
const CHANGE_ERROR = "Non riesco a cambiare la variante. Riprova tra poco.";

/**
 * «Calcolo dei voti» in Amministrazione lega (solo admin): mostra la variante scelta e permette di
 * cambiarla. Chi cambia sceglie se ricalcolare TUTTI i turni già finiti oppure applicare la nuova
 * variante solo dai turni non ancora conclusi. I testi delle varianti vengono dalla tabella del
 * server; quelli della scelta di ricalcolo dal patto in `@fantappero/contracts`.
 */
export function LeagueRatingVariantPanel({ leagueId, isDemoMode, current, onChanged }: Props) {
  const titleId = useId();
  const [list, setList] = useState<RatingVariantList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<RatingVariantRecalcMode>("from_next");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  // Il ricalcolo avviato dall'ultimo cambio (`jobId`) e come sta andando.
  const [jobId, setJobId] = useState<string | null>(null);
  const [recalc, setRecalc] = useState<RatingVariantRecalcProgress | null>(null);
  const [recalcLost, setRecalcLost] = useState(false);

  const load = useCallback(async () => {
    const accessToken = loadStoredSession()?.accessToken;
    if (isDemoMode || !accessToken) {
      return;
    }
    try {
      setList(await fetchRatingVariants(accessToken));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [isDemoMode]);

  useEffect(() => {
    void load();
  }, [load]);

  // La scelta di partenza è la variante già in uso (se ancora in elenco).
  const currentCode = current?.code ?? null;
  useEffect(() => {
    setSelected((previous) => previous ?? initialRatingVariantCode(list, currentCode));
  }, [list, currentCode]);

  // Un controllo ogni pochi secondi: si ferma a lavoro finito (o non più trovato) e quando la
  // scheda sparisce (cambio lega, uscita dalla pagina).
  useEffect(() => {
    if (!jobId || !leagueId) {
      return undefined;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const accessToken = loadStoredSession()?.accessToken;
      if (!accessToken) {
        return;
      }
      try {
        const progress = await fetchRatingVariantRecalcProgress(accessToken, leagueId, jobId);
        if (cancelled) {
          return;
        }
        setRecalc(progress);
        if (isRatingVariantRecalcFinished(progress)) {
          return;
        }
      } catch (caught) {
        if (cancelled) {
          return;
        }
        // Lavoro scaduto o non trovato: inutile insistere. Un errore di rete passa e si riprova.
        if (caught instanceof ApiError && caught.status === 404) {
          setRecalcLost(true);
          return;
        }
      }
      timer = setTimeout(() => void tick(), RATING_VARIANT_RECALC_POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    };
  }, [jobId, leagueId]);

  if (isDemoMode || !leagueId) {
    return null;
  }

  // Una variante ormai disattivata resta quella della lega ma non si può più scegliere.
  const variants = list?.variants ?? [];
  const selectedVariant = variants.find((item) => item.code === selected) ?? null;
  const canSubmit = canSubmitRatingVariantChange({
    currentCode,
    selectedCode: selectedVariant?.code ?? null,
    mode,
    busy,
  });

  async function submit() {
    const accessToken = loadStoredSession()?.accessToken;
    if (!accessToken || !leagueId || !selectedVariant) {
      setConfirming(false);
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    setJobId(null);
    setRecalc(null);
    setRecalcLost(false);
    try {
      const change = await changeLeagueRatingVariant(accessToken, leagueId, {
        ratingVariantCode: selectedVariant.code,
        recalcMode: mode,
      });
      setResult(ratingVariantChangeResult(change));
      setJobId(change.jobId);
      onChanged(change.ratingVariant);
      setConfirming(false);
    } catch (caught) {
      setConfirming(false);
      setError(getApiErrorMessage(caught, CHANGE_ERROR));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      className="fa-variant-panel"
      style={{ marginTop: "1.5rem" }}
      data-testid="league-rating-variant-panel"
    >
      <h2 id={titleId}>Calcolo dei voti</h2>
      <p data-testid="league-rating-variant-current">
        Variante in uso: <strong>{ratingVariantName(current)}</strong>
        {/* La sintesi sta già nell'elenco sotto: qui solo se l'elenco non c'è. */}
        {current && variants.length === 0 ? <span className="fa-variant-panel__muted"> · {current.summary}</span> : null}
      </p>

      {loadFailed ? (
        <div>
          <p role="alert" data-testid="league-rating-variant-load-error">
            {LOAD_ERROR}
          </p>
          <Button type="button" variant="secondary" onClick={() => void load()}>
            Riprova
          </Button>
        </div>
      ) : null}

      {variants.length > 0 ? (
        <>
          <RatingVariantPicker
            variants={variants}
            value={selected}
            onChange={(code) => {
              setSelected(code);
              setResult(null);
              setError(null);
            }}
            disabled={busy}
            testIdPrefix="league-rating-variant"
            legend="Nuova variante"
          />

          <fieldset className="fa-variant-recalc" data-testid="league-rating-variant-recalc">
            <legend>Cosa fare dei turni già finiti</legend>
            {RATING_VARIANT_RECALC_CHOICES.map((choice) => (
              <label key={choice.mode} className="fa-variant-recalc__option">
                <input
                  type="radio"
                  name={`${titleId}-recalc`}
                  value={choice.mode}
                  checked={mode === choice.mode}
                  disabled={busy}
                  onChange={() => {
                    setMode(choice.mode);
                    setResult(null);
                  }}
                  data-testid={`league-rating-variant-mode-${choice.mode}`}
                />
                <span>
                  <strong>{choice.label}</strong>
                  <span className="fa-variant-panel__muted"> {choice.description}</span>
                </span>
              </label>
            ))}
          </fieldset>

          {error ? (
            <p role="alert" data-testid="league-rating-variant-error">
              {error}
            </p>
          ) : null}
          {result ? (
            <p role="status" data-testid="league-rating-variant-result">
              {result}
            </p>
          ) : null}

          {jobId ? (
            <RecalcProgressLine progress={recalc} lost={recalcLost} />
          ) : null}

          <Button
            type="button"
            variant="primary"
            disabled={!canSubmit}
            onClick={() => {
              setError(null);
              setResult(null);
              setConfirming(true);
            }}
            data-testid="league-rating-variant-submit"
          >
            {ratingVariantSubmitLabel(busy)}
          </Button>
        </>
      ) : null}

      {typeof document !== "undefined" && confirming && selectedVariant
        ? createPortal(
            <Modal
              open
              onClose={() => {
                if (!busy) {
                  setConfirming(false);
                }
              }}
              title="Cambiare la variante?"
              footer={
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirming(false)}
                    data-testid="league-rating-variant-cancel"
                  >
                    Annulla
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    loading={busy}
                    onClick={() => void submit()}
                    data-testid="league-rating-variant-confirm"
                  >
                    Sì, cambia
                  </Button>
                </>
              }
            >
              <p data-testid="league-rating-variant-confirm-text">
                {ratingVariantChangeConfirmation({ from: current, to: selectedVariant, mode })}
              </p>
            </Modal>,
            document.body,
          )
        : null}
    </section>
  );
}

/** «3 di 8 turni ricalcolati», poi «Ricalcolo finito» (o l'errore), con una barra. */
function RecalcProgressLine({
  progress,
  lost,
}: {
  progress: RatingVariantRecalcProgress | null;
  lost: boolean;
}) {
  if (lost) {
    return (
      <p role="status" data-testid="league-rating-variant-recalc-lost">
        {RATING_VARIANT_RECALC_TEXTS.lost}
      </p>
    );
  }
  const view = ratingVariantRecalcView(progress);
  return (
    <div data-testid="league-rating-variant-recalc-progress" data-tone={view.tone}>
      <p role={view.tone === "error" ? "alert" : "status"} data-testid="league-rating-variant-recalc-text">
        {view.text}
      </p>
      {!view.finished ? (
        <progress max={100} value={view.percent} aria-label="Avanzamento del ricalcolo" />
      ) : null}
    </div>
  );
}
