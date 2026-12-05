import {
  RATING_VARIANT_RECALC_CHOICES,
  canSubmitRatingVariantChange,
  initialRatingVariantCode,
  ratingVariantChangeConfirmCopy,
  ratingVariantChangeResult,
  ratingVariantName,
  ratingVariantSubmitLabel,
} from "@fantappero/contracts";
import type { RatingVariant, RatingVariantList, RatingVariantRecalcMode } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { changeLeagueRatingVariant, fetchRatingVariants } from "../api/ratingVariants";
import { lazyStyles } from "../theme/lazyStyles";
import { getApiErrorMessage } from "../session/DemoSessionContext";
import { ConfirmDialog } from "./ConfirmDialog";
import { RatingVariantPicker } from "./RatingVariantPicker";

const { colors, spacing, typography, radius } = theme;

/** Pulsante pieno o a bordo (sul pilota non c'è ancora `AppButton`, arriva con la 1.6 completa). */
function AppButton({
  label,
  variant = "primary",
  onPress,
  disabled = false,
  testID,
}: {
  label: string;
  variant?: "primary" | "secondary";
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}) {
  const primary = variant === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        buttonStyles.base,
        primary ? buttonStyles.primary : buttonStyles.secondary,
        disabled && buttonStyles.disabled,
      ]}
      testID={testID}
    >
      <Text style={primary ? buttonStyles.primaryLabel : buttonStyles.secondaryLabel}>{label}</Text>
    </Pressable>
  );
}

const buttonStyles = StyleSheet.create({
  base: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  primary: { backgroundColor: colors.brand },
  secondary: { borderWidth: 1, borderColor: colors.border },
  disabled: { opacity: 0.5 },
  primaryLabel: { color: colors.onBrand, fontWeight: typography.fontWeight.semibold },
  secondaryLabel: { color: colors.foreground, fontWeight: typography.fontWeight.semibold },
});

type Props = {
  accessToken: string | null;
  leagueId: string | null;
  /** La variante scelta adesso dalla lega (dal pannello di amministrazione). */
  current: RatingVariant | null;
  /** Dopo un cambio riuscito, con la nuova variante. */
  onChanged: (variant: RatingVariant) => void;
  testID?: string;
};

const LOAD_ERROR = "Non riesco a leggere le varianti del calcolo voti. Riprova tra poco.";
const CHANGE_ERROR = "Non riesco a cambiare la variante. Riprova tra poco.";

/**
 * «Calcolo dei voti» in Amministrazione lega (solo admin): la variante in uso e il cambio. Chi
 * cambia sceglie se ricalcolare TUTTI i turni già finiti o applicare la nuova variante solo dai
 * turni non ancora conclusi, poi conferma con «Sei sicuro?». Testi delle varianti dalla tabella
 * del server, il resto dal patto dei dati (`@fantappero/contracts`), gli stessi del sito.
 */
export function LeagueRatingVariantCard({
  accessToken,
  leagueId,
  current,
  onChanged,
  testID = "league-rating-variant",
}: Props) {
  const [list, setList] = useState<RatingVariantList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<RatingVariantRecalcMode>("from_next");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!accessToken) {
      return;
    }
    try {
      setList(await fetchRatingVariants(accessToken));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [accessToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentCode = current?.code ?? null;
  useEffect(() => {
    setSelected((previous) => previous ?? initialRatingVariantCode(list, currentCode));
  }, [list, currentCode]);

  if (!leagueId || !accessToken) {
    return null;
  }

  const variants = list?.variants ?? [];
  const selectedVariant = variants.find((item) => item.code === selected) ?? null;
  const canSubmit = canSubmitRatingVariantChange({
    currentCode,
    selectedCode: selectedVariant?.code ?? null,
    mode,
    busy,
  });

  async function submit() {
    if (!accessToken || !leagueId || !selectedVariant) {
      setConfirming(false);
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
    } catch (caught) {
      setError(getApiErrorMessage(caught, CHANGE_ERROR));
    } finally {
      setConfirming(false);
      setBusy(false);
    }
  }

  return (
    <>
      <View style={styles.card} testID={testID}>
        <Text style={styles.title} accessibilityRole="header">
          Calcolo dei voti
        </Text>
        <Text style={styles.body} testID={`${testID}-current`}>
          Variante in uso: <Text style={styles.strong}>{ratingVariantName(current)}</Text>
          {current ? ` · ${current.summary}` : ""}
        </Text>

        {loadFailed ? (
          <>
            <Text style={styles.error} accessibilityRole="alert" testID={`${testID}-load-error`}>
              {LOAD_ERROR}
            </Text>
            <AppButton
              label="Riprova"
              variant="secondary"
              onPress={() => void load()}
              testID={`${testID}-retry`}
            />
          </>
        ) : null}

        {variants.length > 0 ? (
          <>
            <Text style={styles.label}>Nuova variante</Text>
            <RatingVariantPicker
              variants={variants}
              value={selected}
              onChange={(code) => {
                setSelected(code);
                setResult(null);
                setError(null);
              }}
              disabled={busy}
              testIDPrefix={testID}
            />

            <Text style={styles.label}>Cosa fare dei turni già finiti</Text>
            {RATING_VARIANT_RECALC_CHOICES.map((choice) => {
              const checked = mode === choice.mode;
              return (
                <Pressable
                  key={choice.mode}
                  accessibilityRole="radio"
                  accessibilityState={{ checked, disabled: busy }}
                  accessibilityLabel={`${choice.label}. ${choice.description}`}
                  disabled={busy}
                  onPress={() => {
                    setMode(choice.mode);
                    setResult(null);
                  }}
                  style={[styles.modeRow, checked && styles.modeRowChecked]}
                  testID={`${testID}-mode-${choice.mode}`}
                >
                  <Text style={styles.strong}>{choice.label}</Text>
                  <Text style={styles.muted}>{choice.description}</Text>
                </Pressable>
              );
            })}

            {error ? (
              <Text style={styles.error} accessibilityRole="alert" testID={`${testID}-error`}>
                {error}
              </Text>
            ) : null}
            {result ? (
              <Text style={styles.body} accessibilityRole="alert" testID={`${testID}-result`}>
                {result}
              </Text>
            ) : null}

            <AppButton
              label={ratingVariantSubmitLabel(busy)}
              disabled={!canSubmit}
              onPress={() => {
                setError(null);
                setResult(null);
                setConfirming(true);
              }}
              testID={`${testID}-submit`}
            />
          </>
        ) : null}
      </View>
      <ConfirmDialog
        copy={
          confirming && selectedVariant
            ? ratingVariantChangeConfirmCopy({ from: current, to: selectedVariant, mode })
            : null
        }
        busy={busy}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void submit()}
        testID={`${testID}-confirm-dialog`}
      />
    </>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    card: {
      borderRadius: radius.xl,
      gap: spacing.sm,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundElevated,
    },
    title: {
      color: colors.foreground,
      fontSize: typography.fontSize.lg,
      fontWeight: typography.fontWeight.semibold,
    },
    label: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
      marginTop: spacing.sm,
    },
    body: { color: colors.foreground, fontSize: typography.fontSize.sm },
    strong: { color: colors.foreground, fontWeight: typography.fontWeight.semibold },
    muted: { color: colors.foregroundMuted, fontSize: typography.fontSize.xs },
    error: { color: colors.danger, fontSize: typography.fontSize.sm },
    modeRow: {
      gap: 2,
      minHeight: 48,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      backgroundColor: colors.backgroundElevated,
    },
    modeRowChecked: { borderColor: colors.accent },
  }),
);
