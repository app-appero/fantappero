import {
  RATING_VARIANT_RECALC_CHOICES,
  canSubmitRatingVariantChange,
  initialRatingVariantCode,
  ratingVariantChangeConfirmation,
  ratingVariantChangeResult,
  ratingVariantName,
  ratingVariantSubmitLabel,
  type RatingVariant,
  type RatingVariantList,
  type RatingVariantRecalcMode,
} from "@fantappero/contracts";
import { Button, Modal } from "@fantappero/ui";
import { useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { changeLeagueRatingVariant, fetchRatingVariants } from "../api/ratingVariants";
import { getApiErrorMessage } from "../api/client";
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
    try {
      const change = await changeLeagueRatingVariant(accessToken, leagueId, {
        ratingVariantCode: selectedVariant.code,
        recalcMode: mode,
      });
      setResult(ratingVariantChangeResult(change));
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
        {current ? <span className="fa-variant-panel__muted"> · {current.summary}</span> : null}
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
