import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { CLOSE_BUTTON_HEIGHT_DP, closeButtonFootprintMargin } from "../layout/touchTarget";

const { colors, spacing, radius, typography } = theme;

/**
 * Pulsanti (scelta di stile 3 di Rosario, 2/12/2026): TRE soli tipi, alti almeno 44 dp.
 * - principale: fondo di marca (`AppButton` ci mette la sfumatura indaco → viola);
 * - secondario: bordo e testo neutri;
 * - pericolo: bordo e testo rossi, UNO SOLO per «Elimina», «Ritira proposta», «Elimina il mio account».
 *
 * Si usano dentro `lazyStyles(...)` come `...secondaryButtonStyle()`: il punto d'uso aggiunge
 * soltanto margini, larghezza o `flex`. Così anche i pulsanti dichiarati a mano restano uguali.
 */
export const BUTTON_MIN_HEIGHT_DP = 44;

function buttonBase() {
  return {
    minHeight: BUTTON_MIN_HEIGHT_DP,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
}

export function primaryButtonStyle() {
  return { ...buttonBase(), backgroundColor: colors.brand };
}

export function primaryLabelStyle() {
  return { color: colors.onBrand, fontWeight: typography.fontWeight.semibold };
}

export function secondaryButtonStyle() {
  return {
    ...buttonBase(),
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
  };
}

export function secondaryLabelStyle() {
  return { color: colors.foreground, fontWeight: typography.fontWeight.semibold };
}

/**
 * Rosso di bordo e testo del pericolo: nel tema scuro il rosso più chiaro (`dangerMuted`, almeno
 * 4,5:1 sui fondi scuri), nel chiaro il rosso scuro (`danger`, almeno 4,5:1 sui fondi chiari).
 */
export function dangerColor(): string {
  return getActiveColorScheme() === "light" ? colors.danger : colors.dangerMuted;
}

export function dangerButtonStyle() {
  return {
    ...buttonBase(),
    borderWidth: 1,
    borderColor: dangerColor(),
    backgroundColor: "transparent",
  };
}

export function dangerLabelStyle() {
  return { color: dangerColor(), fontWeight: typography.fontWeight.semibold };
}

/**
 * «Chiudi» ed «Esci»: pulsante secondario alto 48 dp (mai sotto i 44, vedi `CLOSE_BUTTON_HEIGHT_DP`)
 * che occupa solo 44 dp di spazio (margine negativo): le altre voci non si spostano. Si aggiunge a uno
 * stile secondario già esistente con `closeButtonExtraStyle()`, o si usa intero con `closeButtonStyle()`.
 */
export function closeButtonExtraStyle() {
  return { minHeight: CLOSE_BUTTON_HEIGHT_DP, marginVertical: closeButtonFootprintMargin() };
}

export function closeButtonStyle() {
  return { ...secondaryButtonStyle(), ...closeButtonExtraStyle() };
}

/**
 * Pulsante SPENTO (non tappabile), leggibile in tutti e due i temi: fondo `backgroundSubtle`, bordo
 * `borderStrong` e testo `foregroundMuted` (almeno 4,5:1 sul fondo: #4f5c78 su #e8eef2 = 5,72:1
 * nel chiaro). Prima il pulsante di salvataggio della Formazione spento era bianco su `border`
 * (#d3dde4): 1,38:1, e il suo testo spiega perché non si può salvare («Mancano 11 titolari»).
 * Mai `opacity` sul testo: si fonde col fondo. Va con `disabledLabelStyle()` sull'etichetta.
 */
export function disabledButtonStyle() {
  return {
    backgroundColor: colors.backgroundSubtle,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  };
}

export function disabledLabelStyle() {
  return { color: colors.foregroundMuted, fontWeight: typography.fontWeight.semibold };
}

/**
 * «✕» dei fogli dal basso: bersaglio da 44×44 (prima 17×24 con `hitSlop`, QA 5/12). I margini
 * negativi tengono invariato l'ingombro nell'intestazione del foglio.
 */
export function closeIconButtonStyle() {
  return {
    width: 44,
    height: 44,
    margin: -10,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
}
