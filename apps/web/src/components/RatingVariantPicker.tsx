import type { RatingVariant } from "@fantappero/contracts";
import { Modal } from "@fantappero/ui";
import { useId, useState } from "react";

type Props = {
  variants: RatingVariant[];
  value: string | null;
  onChange: (code: string) => void;
  disabled?: boolean;
  /** Prefisso dei `data-testid` (es. «create-league-variant»). */
  testIdPrefix: string;
  legend?: string;
};

/**
 * Scelta della variante del calcolo voti: una voce per variante con nome e sintesi; la spiegazione e
 * il «cosa cambia» stanno in una finestra che si apre dal tastino «i» (Rosario, 5/12: la descrizione
 * sotto la scelta occupava troppo spazio). Tutti i testi arrivano dalla tabella del server.
 */
export function RatingVariantPicker({
  variants,
  value,
  onChange,
  disabled = false,
  testIdPrefix,
  legend = "Calcolo dei voti",
}: Props) {
  const groupName = useId();
  const [infoCode, setInfoCode] = useState<string | null>(null);
  const infoVariant = variants.find((variant) => variant.code === infoCode) ?? null;
  return (
    <fieldset className="fa-variant-picker" data-testid={`${testIdPrefix}-picker`}>
      <legend className="fa-variant-picker__legend">{legend}</legend>
      <ul className="fa-variant-picker__list">
        {variants.map((variant) => {
          const checked = variant.code === value;
          return (
            <li key={variant.code}>
              <label
                className={
                  checked
                    ? "fa-variant-picker__option fa-variant-picker__option--checked"
                    : "fa-variant-picker__option"
                }
                data-testid={`${testIdPrefix}-option-${variant.code}`}
              >
                <input
                  type="radio"
                  name={groupName}
                  value={variant.code}
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onChange(variant.code)}
                />
                <span className="fa-variant-picker__text">
                  <span className="fa-variant-picker__name">{variant.name}</span>
                  <span className="fa-variant-picker__summary">{variant.summary}</span>
                </span>
              </label>
              <button
                type="button"
                className="fa-variant-picker__info"
                aria-label={`Informazioni su ${variant.name}`}
                onClick={() => setInfoCode(variant.code)}
                data-testid={`${testIdPrefix}-info-${variant.code}`}
              >
                i
              </button>
            </li>
          );
        })}
      </ul>
      <Modal
        open={infoVariant !== null}
        onClose={() => setInfoCode(null)}
        title={infoVariant?.name ?? ""}
      >
        {infoVariant ? (
          <div className="fa-variant-picker__details" data-testid={`${testIdPrefix}-details-${infoVariant.code}`}>
            <p>{infoVariant.description}</p>
            {infoVariant.details.length > 0 ? (
              <>
                <p className="fa-variant-picker__details-title">Cosa cambia</p>
                <ul>
                  {infoVariant.details.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </fieldset>
  );
}
