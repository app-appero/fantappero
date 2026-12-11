import {
  CONFIRM_CANCEL_LABEL,
  ROUND_RECALC_REASON_REQUIRED,
  canSubmitRoundRecalc,
  formulaByVersion,
  formulaChoiceTitle,
  isFormulaInUseForNewRounds,
  recalcBlockedToggleLabel,
  recalcRoundFormulaText,
  recalcRoundLine,
  recalcRoundStatusLabel,
  roundRecalcConfirmation,
  visibleRecalcRounds,
  type ConfirmCopy,
  type RatingFormulaInfo,
  type RecalcRoundRow,
  type RoundRecalcLogEntry,
  type RoundRecalcResult,
} from "@fantappero/contracts";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { adminUiStyles as styles } from "../../admin/adminUiStyles";
import {
  ROUND_RECALC_LOG_LIMIT,
  ROUND_RECALC_TEXTS,
  blockedRoundsCount,
  buildRoundRecalcRequest,
  formatRecalcDateTime,
  isRecalcSubmitEnabled,
  missingRecalcInputs,
  pruneSelection,
  recalcCloseA11yLabel,
  recalcLoadError,
  recalcLogLines,
  recalcRoundA11yLabel,
  recalcScopeLabel,
  recalcSubmitLabel,
  revertPreset,
  roundIdsOfSelection,
  roundRecalcErrorLines,
  roundRecalcResultSummary,
  roundRecalcResultTitle,
  roundsSelectedText,
  selectAllRoundKeys,
  selectedRows,
  toggleRoundKey,
  type RecalcMissingInput,
  type RevertPreset,
  type RoundRecalcScope,
} from "../../admin/roundRecalcSelection";
import {
  fetchRatingFormulas,
  fetchRecalcRounds,
  fetchRoundRecalcLog,
  recalculateRounds,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import { AppTextInput as TextInput } from "../../components/AppTextInput";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ProgressBar } from "../../components/ProgressBar";
import { UiStatePanel } from "../../components/UiStatePanel";
import { HIT_SLOP_CHIP, HIT_SLOP_ICON } from "../../layout/touchTarget";
import { useKeyboardAwareScroll } from "../../layout/PageContainer";
import { standingRecordColors } from "../../leagues/standingRecordColors";
import { getApiErrorMessage, useAuthSession } from "../../session/DemoSessionContext";
import { lazyStyles } from "../../theme/lazyStyles";

const { colors, spacing, typography, radius } = theme;

export type RoundRecalcWindowProps = {
  /** Dove si ricalcola: tutte le leghe attive o una lega sola. */
  scope: RoundRecalcScope;
  onClose: () => void;
  /** A lavoro finito (bene o male): la schermata dei turni ricarica la sua lista. */
  onFinished: () => void;
};

function runErrorMessage(error: unknown): string {
  const fallback = "Ricalcolo non riuscito.";
  if (error instanceof ApiError) {
    return getApiErrorMessage(error, fallback);
  }
  // Gli errori del lavoro (fallito, troppo lungo, avanzamento illeggibile) hanno già un testo in italiano.
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
}

function missingHint(missing: RecalcMissingInput): string {
  switch (missing) {
    case "formula":
      return ROUND_RECALC_TEXTS.needFormula;
    case "rounds":
      return ROUND_RECALC_TEXTS.needRounds;
    case "reason":
      return ROUND_RECALC_REASON_REQUIRED;
  }
}

/**
 * Finestra «Ricalcola turno» del pannello operatore (1.6, richiesta di Rosario del 1/12): rifà i
 * voti e i risultati di turni già giocati con una formula a scelta, anche per tornare alla formula
 * di prima. Stesse parti, nomi e testi del sito (`docs/api/round_recalc.md`): ambito, scelta della
 * formula, elenco dei turni, motivo, «Sei sicuro?», avanzamento e risultato, registro.
 *
 * È una finestra a tutto schermo: la pagina sotto non si vede, quindi qui c'è un suo scorrimento
 * che porta il campo «Motivo» sopra la tastiera (stessa regola di `PageContainer`).
 */
export function RoundRecalcWindow({ scope, onClose, onFinished }: RoundRecalcWindowProps) {
  const { accessToken } = useAuthSession();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollViewInstance | null>(null);
  const { keyboardInset, setScrollRef, handleScroll } = useKeyboardAwareScroll(scrollRef, undefined);
  const alive = useRef(true);

  const [formulas, setFormulas] = useState<RatingFormulaInfo[]>([]);
  const [rows, setRows] = useState<RecalcRoundRow[]>([]);
  // Formula dei turni nuovi della lega (dal server); `null` con tutte le leghe attive: nessuna è «in uso».
  const [leagueFormulaVersion, setLeagueFormulaVersion] = useState<string | null>(null);
  const [log, setLog] = useState<RoundRecalcLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  // Un solo riquadro d'errore con testi fissi in italiano: qui basta sapere COSA non si è caricato.
  const [formulasFailed, setFormulasFailed] = useState(false);
  const [roundsFailed, setRoundsFailed] = useState(false);
  const [logFailed, setLogFailed] = useState(false);
  const [sessionMissing, setSessionMissing] = useState(false);
  // Di serie solo i turni ricalcolabili; i grigi (in corso, futuri, saltati) si vedono a richiesta.
  const [showBlocked, setShowBlocked] = useState(false);

  const [formulaVersion, setFormulaVersion] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ percent: number; message: string } | null>(null);
  const [result, setResult] = useState<RoundRecalcResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reload = useCallback(async () => {
    if (!accessToken) {
      setSessionMissing(true);
      setLoading(false);
      return;
    }
    setSessionMissing(false);
    setLoading(true);
    const [formulasResult, roundsResult, logResult] = await Promise.allSettled([
      fetchRatingFormulas(accessToken),
      fetchRecalcRounds(accessToken, scope.leagueId),
      fetchRoundRecalcLog(accessToken, { leagueId: scope.leagueId, limit: ROUND_RECALC_LOG_LIMIT }),
    ]);
    if (!alive.current) {
      return;
    }
    if (formulasResult.status === "fulfilled") {
      const next = formulasResult.value.formulas;
      setFormulas(next);
      setFormulasFailed(false);
      setFormulaVersion((current) => (current && formulaByVersion(next, current) ? current : null));
    } else {
      setFormulasFailed(true);
    }
    if (roundsResult.status === "fulfilled") {
      const next = roundsResult.value.rounds;
      setRows(next);
      setLeagueFormulaVersion(roundsResult.value.leagueFormulaVersion ?? null);
      setRoundsFailed(false);
      setSelectedKeys((current) => pruneSelection(current, next));
    } else {
      setRoundsFailed(true);
    }
    if (logResult.status === "fulfilled") {
      setLog(logResult.value.entries);
      setLogFailed(false);
    } else {
      setLogFailed(true);
    }
    setLoading(false);
  }, [accessToken, scope.leagueId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const formula = formulaByVersion(formulas, formulaVersion);
  const roundIds = roundIdsOfSelection(rows, selectedKeys);
  const chosenRows = selectedRows(rows, selectedKeys);
  const canSubmit = canSubmitRoundRecalc({ roundIds, formulaVersion, reason });
  const submitEnabled = isRecalcSubmitEnabled({ canSubmit, busy: running, loading });
  const missing = missingRecalcInputs({ roundIds, formulaVersion, reason });
  const showLeagues = scope.leagueId === null;
  const leagueName = scope.leagueId ? scope.leagueName : null;
  const loadError = recalcLoadError({
    formulas: formulasFailed,
    rounds: roundsFailed,
    log: logFailed,
    sessionMissing,
  });
  const visibleRows = visibleRecalcRounds(rows, showBlocked);
  const blockedCount = blockedRoundsCount(rows);
  const selectableVisibleKeys = selectAllRoundKeys(visibleRows);

  const confirmCopy: ConfirmCopy | null =
    confirmOpen && formula
      ? {
          ...roundRecalcConfirmation({
            roundsCount: chosenRows.length,
            formulaLabel: formula.label,
            leagueName,
          }),
          cancelLabel: CONFIRM_CANCEL_LABEL,
        }
      : null;

  function chooseFormula(version: string) {
    setFormulaVersion(version);
    setNotice(null);
  }

  function toggleRound(key: string) {
    setSelectedKeys((current) => toggleRoundKey(current, rows, key));
    setNotice(null);
  }

  function applyRevert(preset: Extract<RevertPreset, { kind: "ready" }>) {
    // Niente parte da sola: si preparano formula e turno, il motivo lo scrive l'operatore.
    setFormulaVersion(preset.formulaVersion);
    setSelectedKeys(preset.selectedKeys);
    setReason("");
    setNotice(preset.notice);
    setResult(null);
    setRunError(null);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  }

  async function onConfirmRun() {
    setConfirmOpen(false);
    const request = buildRoundRecalcRequest({ rows, selectedKeys, formulaVersion, reason });
    if (!accessToken || !request) {
      return;
    }
    setRunning(true);
    setRunError(null);
    setResult(null);
    setNotice(null);
    setProgress({ percent: 0, message: ROUND_RECALC_TEXTS.startingMessage });
    // Avanzamento e risultato stanno in alto: si porta lì la lista (il piede resta dov'è).
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    try {
      const done = await recalculateRounds(accessToken, request, {
        onProgress: (update) => {
          if (alive.current) {
            setProgress({ percent: update.percent, message: update.message });
          }
        },
      });
      if (alive.current) {
        setResult(done);
        setSelectedKeys([]);
        setReason("");
      }
    } catch (error) {
      if (alive.current) {
        setRunError(runErrorMessage(error));
      }
    } finally {
      if (alive.current) {
        setRunning(false);
        setProgress(null);
      }
    }
    // A fine lavoro (anche se è andato male) si ricarica l'elenco e si avvisa la schermata dei turni.
    await reload();
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    onFinished();
  }

  function requestClose() {
    if (!running) {
      onClose();
    }
  }

  const errorLines = roundRecalcErrorLines(result?.errors);
  const emptyRounds = !loading && !roundsFailed && !sessionMissing && visibleRows.length === 0;

  return (
    <Modal visible animationType="slide" onRequestClose={requestClose} statusBarTranslucent>
      <View
        style={[local.window, { paddingTop: insets.top }]}
        accessibilityViewIsModal
        testID="admin-round-recalc-window"
      >
        <View style={local.header}>
          <Text style={local.title} accessibilityRole="header" testID="admin-round-recalc-title">
            {ROUND_RECALC_TEXTS.windowTitle}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={recalcCloseA11yLabel(scope)}
            accessibilityState={{ disabled: running }}
            disabled={running}
            hitSlop={HIT_SLOP_ICON}
            onPress={requestClose}
            style={[local.closeButton, running && styles.buttonDisabled]}
            testID="admin-round-recalc-close"
          >
            <Text style={[styles.secondaryButtonLabel, running && styles.buttonLabelDisabled]}>
              {ROUND_RECALC_TEXTS.closeLabel}
            </Text>
          </Pressable>
        </View>

        {/* Corpo: scorre da solo. «Motivo» e il pulsante stanno nel piede qui sotto, fuori dallo scorrimento. */}
        <ScrollView
          ref={setScrollRef}
          style={local.scroll}
          contentContainerStyle={local.content}
          keyboardShouldPersistTaps="handled"
          onScroll={handleScroll}
          scrollEventThrottle={32}
          testID="admin-round-recalc-scroll"
        >
          {/* 1. Ambito */}
          <View
            style={local.scope}
            accessible
            accessibilityLabel={`Ambito: ${recalcScopeLabel(scope)}`}
            testID="admin-round-recalc-scope"
          >
            <Text style={local.scopeText}>{recalcScopeLabel(scope)}</Text>
          </View>

          {notice ? (
            <View style={local.notice} testID="admin-round-recalc-notice">
              <Text style={styles.meta}>{notice}</Text>
            </View>
          ) : null}

          {loading && formulas.length === 0 && rows.length === 0 && !loadError ? (
            <UiStatePanel
              state="loading"
              title={ROUND_RECALC_TEXTS.loadingTitle}
              message="Recupero formule e turni…"
              testID="admin-round-recalc-loading"
            />
          ) : null}
          {/* Errore di caricamento: UN solo riquadro, testi fissi in italiano (mai il testo del server). */}
          {loadError ? (
            <View style={local.cardList} testID="admin-round-recalc-load-error-box">
              <UiStatePanel
                state="error"
                title={loadError.title}
                message={loadError.message}
                testID="admin-round-recalc-load-error"
              />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: loading || running }}
                disabled={loading || running}
                hitSlop={HIT_SLOP_CHIP}
                onPress={() => void reload()}
                style={[styles.secondaryButton, (loading || running) && styles.buttonDisabled]}
                testID="admin-round-recalc-retry"
              >
                <Text style={[styles.secondaryButtonLabel, (loading || running) && styles.buttonLabelDisabled]}>
                  {ROUND_RECALC_TEXTS.retryLabel}
                </Text>
              </Pressable>
            </View>
          ) : null}

          {/* Avanzamento e risultato: in alto, dove si vedono senza scorrere (il piede resta in basso). */}
          {running ? (
            <View style={local.cardList}>
              <UiStatePanel
                state="loading"
                title={ROUND_RECALC_TEXTS.runningTitle}
                message={
                  progress
                    ? `${progress.message} (${progress.percent}%)`
                    : ROUND_RECALC_TEXTS.startingMessage
                }
                testID="admin-round-recalc-progress"
              />
              <ProgressBar percent={progress?.percent ?? 0} testID="admin-round-recalc-progress-bar" />
            </View>
          ) : null}
          {!running && result ? (
            <UiStatePanel
              state={result.roundsFailed > 0 || result.errors.length > 0 ? "error" : "success"}
              title={roundRecalcResultTitle(result)}
              message={[roundRecalcResultSummary(result), ...errorLines].join("\n")}
              testID="admin-round-recalc-result"
            />
          ) : null}
          {!running && runError ? (
            <UiStatePanel
              state="error"
              title={ROUND_RECALC_TEXTS.failedTitle}
              message={runError}
              testID="admin-round-recalc-error"
            />
          ) : null}

          {/* 2. Scelta della formula */}
          <View style={styles.section} testID="admin-round-recalc-formulas">
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {ROUND_RECALC_TEXTS.formulaHeading}
            </Text>
            <Text style={styles.meta}>{ROUND_RECALC_TEXTS.formulaHint}</Text>
            <View accessibilityRole="radiogroup" style={local.cardList}>
              {formulas.map((item) => {
                const chosen = item.version === formulaVersion;
                const inUse = isFormulaInUseForNewRounds(item, leagueFormulaVersion);
                return (
                  <Pressable
                    key={item.version}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: chosen, disabled: running }}
                    accessibilityLabel={
                      `${formulaChoiceTitle(item)}. ${item.description}` +
                      (inUse ? `. ${ROUND_RECALC_TEXTS.defaultBadge}` : "")
                    }
                    disabled={running}
                    hitSlop={HIT_SLOP_CHIP}
                    onPress={() => chooseFormula(item.version)}
                    style={[local.card, chosen && local.cardChosen, running && styles.disabled]}
                    testID={`admin-round-recalc-formula-${item.version}`}
                  >
                    <View style={local.cardHeader}>
                      <View style={[local.mark, local.markRound, chosen && local.markOn]}>
                        {chosen ? <View style={local.markDot} /> : null}
                      </View>
                      <Text style={local.cardTitle}>{formulaChoiceTitle(item)}</Text>
                    </View>
                    {inUse ? (
                      <View style={local.defaultPill}>
                        <Text style={local.defaultPillLabel}>{ROUND_RECALC_TEXTS.defaultBadge}</Text>
                      </View>
                    ) : null}
                    <Text style={styles.meta}>{item.description}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* 3. Elenco dei turni: di serie solo i ricalcolabili */}
          <View style={styles.section} testID="admin-round-recalc-rounds">
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {ROUND_RECALC_TEXTS.roundsHeading}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: running || selectableVisibleKeys.length === 0 }}
              disabled={running || selectableVisibleKeys.length === 0}
              hitSlop={HIT_SLOP_CHIP}
              onPress={() => {
                // Solo i turni che si vedono e si possono ricalcolare: mai quelli nascosti o grigi.
                setSelectedKeys(selectAllRoundKeys(visibleRecalcRounds(rows, showBlocked)));
                setNotice(null);
              }}
              style={[
                styles.chip,
                local.selectAll,
                (running || selectableVisibleKeys.length === 0) && styles.disabled,
              ]}
              testID="admin-round-recalc-select-all"
            >
              <Text style={styles.chipLabelActive}>{ROUND_RECALC_TEXTS.selectAllLabel}</Text>
            </Pressable>
            <Text style={styles.meta} accessibilityLiveRegion="polite" testID="admin-round-recalc-count">
              {roundsSelectedText(chosenRows.length)}
            </Text>
            {blockedCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showBlocked }}
                hitSlop={HIT_SLOP_CHIP}
                onPress={() => setShowBlocked((current) => !current)}
                style={[styles.chip, local.toggleBlocked]}
                testID="admin-round-recalc-toggle-blocked"
              >
                <Text style={styles.chipLabelActive}>{recalcBlockedToggleLabel(blockedCount, showBlocked)}</Text>
              </Pressable>
            ) : null}
            {emptyRounds ? (
              <UiStatePanel
                state="empty"
                title={ROUND_RECALC_TEXTS.roundsEmptyTitle}
                message={ROUND_RECALC_TEXTS.roundsEmptyMessage}
                testID="admin-round-recalc-rounds-empty"
              />
            ) : null}
            <View style={local.cardList}>
              {visibleRows.map((row) => {
                const checked = selectedKeys.includes(row.key);
                const blocked = !row.canRecalc;
                const line = recalcRoundLine(row, formulas, { showLeagues });
                const statusLabel = recalcRoundStatusLabel(row.status);
                return (
                  <Pressable
                    key={row.key}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked, disabled: blocked || running }}
                    accessibilityLabel={recalcRoundA11yLabel({
                      line,
                      statusLabel,
                      blockedReason: blocked ? row.blockedReason : null,
                      leagueName,
                    })}
                    disabled={blocked || running}
                    hitSlop={HIT_SLOP_CHIP}
                    onPress={() => toggleRound(row.key)}
                    style={[
                      local.roundRow,
                      checked && local.cardChosen,
                      blocked && local.roundRowBlocked,
                      running && !blocked && styles.disabled,
                    ]}
                    testID={`admin-round-recalc-round-${row.key}`}
                  >
                    <View
                      style={[local.mark, local.markSquare, checked && local.markOn, blocked && local.markBlocked]}
                    >
                      {checked ? <Text style={local.markCheck}>✓</Text> : null}
                    </View>
                    <View style={local.roundBody}>
                      <Text style={[local.roundLine, blocked && local.roundLineBlocked]}>{line}</Text>
                      <Text style={[local.roundStatus, blocked && local.roundStatusBlocked]}>{statusLabel}</Text>
                      {blocked && row.blockedReason ? (
                        <Text style={local.blockedReason}>{row.blockedReason}</Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* 4. Registro dei ricalcoli */}
          <View style={styles.section} testID="admin-round-recalc-log">
            <Text style={styles.sectionTitle} accessibilityRole="header">
              {ROUND_RECALC_TEXTS.logHeading}
            </Text>
            {!loading && !logFailed && log.length === 0 ? (
              <Text style={styles.meta} testID="admin-round-recalc-log-empty">
                {ROUND_RECALC_TEXTS.logEmptyMessage}
              </Text>
            ) : null}
            <View style={local.cardList}>
              {log.map((entry) => {
                const lines = recalcLogLines(entry, {
                  showLeague: showLeagues,
                  formulaText: (version) => recalcRoundFormulaText(version, formulas),
                  dateTimeText: formatRecalcDateTime(entry.at),
                });
                const preset = revertPreset(entry, rows, formulas);
                const outcomeColors = standingRecordColors(getActiveColorScheme());
                return (
                  <View key={entry.id} style={styles.listRow} testID={`admin-round-recalc-log-${entry.id}`}>
                    <Text style={styles.name}>{lines.title}</Text>
                    <Text style={styles.meta}>{lines.change}</Text>
                    <Text style={styles.meta}>{lines.by}</Text>
                    <Text style={local.logReason}>{`Motivo: ${lines.reason}`}</Text>
                    <Text
                      style={[
                        local.logOutcome,
                        { color: lines.ok ? outcomeColors.won : outcomeColors.lost },
                      ]}
                    >
                      {lines.outcome}
                    </Text>
                    {preset.kind !== "none" ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${ROUND_RECALC_TEXTS.revertLabel}: ${lines.title}${
                          leagueName ? `, lega ${leagueName}` : ""
                        }`}
                        accessibilityState={{ disabled: preset.kind !== "ready" || running }}
                        disabled={preset.kind !== "ready" || running}
                        hitSlop={HIT_SLOP_CHIP}
                        onPress={() => {
                          if (preset.kind === "ready") {
                            applyRevert(preset);
                          }
                        }}
                        style={[
                          styles.chip,
                          local.revertChip,
                          (preset.kind !== "ready" || running) && styles.disabled,
                        ]}
                        testID={`admin-round-recalc-revert-${entry.id}`}
                      >
                        <Text style={styles.chipLabelActive}>{ROUND_RECALC_TEXTS.revertLabel}</Text>
                      </Pressable>
                    ) : null}
                    {preset.kind === "unavailable" ? (
                      <Text style={styles.meta}>{preset.reason}</Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>

        {/* Piede sempre visibile: «Motivo» e «Ricalcola con…» fuori dalla lista, sopra la tastiera. */}
        <View
          style={[local.footer, { paddingBottom: spacing.sm + insets.bottom + keyboardInset }]}
          testID="admin-round-recalc-footer"
        >
          <Text style={local.footerTitle} accessibilityRole="header" testID="admin-round-recalc-footer-title">
            {ROUND_RECALC_TEXTS.reasonHeading}
          </Text>
          <TextInput
            style={[styles.input, local.reasonInput]}
            value={reason}
            onChangeText={setReason}
            placeholder={ROUND_RECALC_TEXTS.reasonPlaceholder}
            accessibilityLabel={ROUND_RECALC_TEXTS.reasonLabel}
            multiline
            textAlignVertical="top"
            editable={!running}
            testID="admin-round-recalc-reason"
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !submitEnabled }}
            disabled={!submitEnabled}
            onPress={() => setConfirmOpen(true)}
            style={[styles.button, !submitEnabled && styles.buttonDisabled]}
            testID="admin-round-recalc-submit"
          >
            <Text
              style={[
                styles.buttonLabel,
                local.submitLabel,
                !submitEnabled && styles.buttonLabelDisabled,
              ]}
            >
              {recalcSubmitLabel(formula)}
            </Text>
          </Pressable>
          {/* Cosa manca: con la tastiera aperta non c'è posto, si legge appena si chiude. */}
          {missing.length > 0 && !running && keyboardInset === 0 ? (
            <Text style={styles.meta} testID="admin-round-recalc-missing">
              {missing.map(missingHint).join(" ")}
            </Text>
          ) : null}
        </View>

        <ConfirmDialog
          copy={confirmCopy}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => void onConfirmRun()}
          testID="admin-round-recalc-confirm"
        />
      </View>
    </Modal>
  );
}

const local = lazyStyles(() =>
  StyleSheet.create({
    window: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    title: {
      flex: 1,
      flexShrink: 1,
      color: colors.foreground,
      fontSize: typography.fontSize.xl,
      fontWeight: typography.fontWeight.semibold,
    },
    closeButton: {
      flexShrink: 0,
      minHeight: 44,
      minWidth: 44,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: spacing.md,
      backgroundColor: colors.backgroundElevated,
    },
    scroll: {
      flex: 1,
    },
    content: {
      paddingHorizontal: spacing.md,
      paddingTop: spacing.xs,
      paddingBottom: spacing.md,
      gap: spacing.md,
    },
    // Piede fisso: «Motivo» e il pulsante restano sempre sotto la lista dei turni.
    footer: {
      gap: spacing.xs,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      backgroundColor: colors.background,
    },
    footerTitle: {
      color: colors.foreground,
      fontSize: typography.fontSize.md,
      fontWeight: typography.fontWeight.semibold,
    },
    scope: {
      alignSelf: "stretch",
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.accent,
      backgroundColor: colors.backgroundElevated,
    },
    scopeText: {
      color: colors.foreground,
      fontSize: typography.fontSize.md,
      fontWeight: typography.fontWeight.semibold,
    },
    notice: {
      padding: spacing.md,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.warning,
      backgroundColor: colors.backgroundElevated,
    },
    cardList: {
      gap: spacing.sm,
    },
    card: {
      padding: spacing.md,
      gap: spacing.xs,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.background,
    },
    cardChosen: {
      borderWidth: 2,
      borderColor: colors.accent,
    },
    cardHeader: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.sm,
    },
    cardTitle: {
      flex: 1,
      flexShrink: 1,
      color: colors.foreground,
      fontSize: typography.fontSize.md,
      fontWeight: typography.fontWeight.semibold,
    },
    mark: {
      width: 24,
      height: 24,
      flexShrink: 0,
      borderWidth: 2,
      borderColor: colors.borderStrong,
      alignItems: "center",
      justifyContent: "center",
    },
    markRound: {
      borderRadius: 12,
    },
    markSquare: {
      borderRadius: radius.sm,
    },
    markOn: {
      borderColor: colors.accent,
    },
    markDot: {
      width: 12,
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.accent,
    },
    markCheck: {
      color: colors.accent,
      fontSize: typography.fontSize.md,
      fontWeight: typography.fontWeight.bold,
      lineHeight: 18,
    },
    defaultPill: {
      alignSelf: "flex-start",
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: standingRecordColors(getActiveColorScheme()).won,
    },
    defaultPillLabel: {
      color: standingRecordColors(getActiveColorScheme()).won,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
    selectAll: {
      alignSelf: "flex-start",
    },
    // «Mostra anche i turni non ricalcolabili (N)»: il testo va a capo se la riga è stretta.
    toggleBlocked: {
      alignSelf: "flex-start",
      maxWidth: "100%",
    },
    roundRow: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.sm,
      minHeight: 44,
      padding: spacing.md,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.background,
    },
    // Riga grigia (turno non ricalcolabile): fondo spento, bordo tratteggiato, casella senza colore.
    // Il testo resta leggibile (niente trasparenza): il motivo del blocco va letto.
    roundRowBlocked: {
      backgroundColor: colors.backgroundSubtle,
      borderStyle: "dashed",
    },
    markBlocked: {
      borderColor: colors.border,
    },
    roundBody: {
      flex: 1,
      flexShrink: 1,
      gap: 2,
    },
    roundLine: {
      color: colors.foreground,
      fontSize: typography.fontSize.md,
      fontWeight: typography.fontWeight.semibold,
    },
    // Turno non ricalcolabile («Saltato», «Non ancora giocato», «Partite in corso»): il testo resta
    // ben leggibile (almeno 4,5:1 in entrambi i temi, verificato dal test); a dirlo grigio sono
    // il fondo spento, il bordo tratteggiato e la casella senza colore, non il testo.
    roundLineBlocked: {
      color: colors.foreground,
    },
    roundStatusBlocked: {
      color: colors.foregroundMuted,
    },
    roundStatus: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
    },
    blockedReason: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
      fontStyle: "italic",
    },
    reasonInput: {
      minHeight: 64,
      maxHeight: 120,
    },
    submitLabel: {
      textAlign: "center",
    },
    logReason: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
    },
    logOutcome: {
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
    revertChip: {
      alignSelf: "flex-start",
      marginTop: spacing.xs,
    },
  }),
);
