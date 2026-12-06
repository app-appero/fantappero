import {
  RATING_VARIANT_RECALC_CHOICES,
  RATING_VARIANT_RECALC_POLL_MS,
  RATING_VARIANT_RECALC_TEXTS,
  canSubmitRatingVariantChange,
  initialRatingVariantCode,
  isRatingVariantRecalcFinished,
  ratingVariantChangeConfirmCopy,
  ratingVariantChangeResult,
  ratingVariantName,
  ratingVariantRecalcView,
  ratingVariantSubmitLabel,
} from "@fantappero/contracts";
import type {
  RatingVariant,
  RatingVariantList,
  RatingVariantRecalcMode,
  RatingVariantRecalcProgress,
} from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  changeLeagueRatingVariant,
  fetchRatingVariantRecalcProgress,
  fetchRatingVariants,
} from "../api/ratingVariants";
import { startRecalcPolling } from "../leagues/ratingVariantRecalcPoll";
import { cardShape } from "../theme/cardStyle";
import { lazyStyles } from "../theme/lazyStyles";
import { getApiErrorMessage } from "../session/DemoSessionContext";
import { AppButton } from "./AppButton";
import { ConfirmDialog } from "./ConfirmDialog";
import { RatingVariantPicker } from "./RatingVariantPicker";

const { colors, spacing, typography, radius } = theme;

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
  // Il ricalcolo avviato dall'ultimo cambio (`jobId`) e come sta andando.
  const [jobId, setJobId] = useState<string | null>(null);
  const [recalc, setRecalc] = useState<RatingVariantRecalcProgress | null>(null);
  const [recalcLost, setRecalcLost] = useState(false);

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

  // Un controllo ogni pochi secondi: si ferma a lavoro finito (o non più trovato) e quando la
  // scheda sparisce (cambio lega, uscita dalla schermata).
  useEffect(() => {
    if (!jobId || !leagueId || !accessToken) {
      return undefined;
    }
    return startRecalcPolling({
      fetchProgress: () => fetchRatingVariantRecalcProgress(accessToken, leagueId, jobId),
      onProgress: setRecalc,
      onLost: () => setRecalcLost(true),
      intervalMs: RATING_VARIANT_RECALC_POLL_MS,
      isFinished: isRatingVariantRecalcFinished,
    });
  }, [jobId, leagueId, accessToken]);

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
          {/* La sintesi sta già nell'elenco sotto: qui solo se l'elenco non c'è. */}
          {current && variants.length === 0 ? ` · ${current.summary}` : ""}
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

            {jobId ? <RecalcProgressLine progress={recalc} lost={recalcLost} testID={testID} /> : null}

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

/** «3 di 8 turni ricalcolati», poi «Ricalcolo finito» (o l'errore), con una barra. */
function RecalcProgressLine({
  progress,
  lost,
  testID,
}: {
  progress: RatingVariantRecalcProgress | null;
  lost: boolean;
  testID: string;
}) {
  if (lost) {
    return (
      <Text style={styles.body} accessibilityRole="alert" testID={`${testID}-recalc-lost`}>
        {RATING_VARIANT_RECALC_TEXTS.lost}
      </Text>
    );
  }
  const view = ratingVariantRecalcView(progress);
  return (
    <View style={styles.progressBox} testID={`${testID}-recalc-progress`}>
      <Text
        style={view.tone === "error" ? styles.error : styles.body}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        testID={`${testID}-recalc-text`}
      >
        {view.text}
      </Text>
      {!view.finished ? (
        <View
          style={styles.progressTrack}
          accessibilityRole="progressbar"
          accessibilityLabel="Avanzamento del ricalcolo"
          accessibilityValue={{ min: 0, max: 100, now: view.percent }}
        >
          <View style={[styles.progressFill, { width: `${view.percent}%` }]} />
        </View>
      ) : null}
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    card: {
      ...cardShape(),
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
    progressBox: { gap: spacing.xs },
    progressTrack: {
      height: 8,
      borderRadius: radius.md,
      backgroundColor: colors.border,
      overflow: "hidden",
    },
    progressFill: { height: 8, backgroundColor: colors.accent },
  }),
);
