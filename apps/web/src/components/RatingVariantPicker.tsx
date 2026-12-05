import type { RatingVariant } from "@fantappero/contracts";
import { useId } from "react";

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
 * Scelta della variante del calcolo voti: una voce per variante con nome, spiegazione e «cosa
 * cambia», tutto letto dalla tabella del server (nessun testo delle varianti sta nel sito).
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
              {checked ? (
                <div
                  className="fa-variant-picker__details"
                  data-testid={`${testIdPrefix}-details-${variant.code}`}
                >
                  <p>{variant.description}</p>
                  {variant.details.length > 0 ? (
                    <>
                      <p className="fa-variant-picker__details-title">Cosa cambia</p>
                      <ul>
                        {variant.details.map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
