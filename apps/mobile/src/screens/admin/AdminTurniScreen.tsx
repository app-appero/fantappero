import {
  RUN_ALL_LABEL,
  isTurniBatchFinished,
  labelFantasyTurnStatus,
  turniBatchConfirmation,
  turniBatchOperationOutcome,
  turniBatchSummary,
  turniBatchTone,
  type AdminLeagueTurnStatus,
  type TurniBatch,
} from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { AppTextInput as TextInput } from "../../components/AppTextInput";
import {
  calculateCurrentRoundsAllLeagues,
  fetchAdminLeagueTurnStatus,
  generateAllAiLineups,
  importSeasonCalendar,
  recoverStaleResults,
  refreshPredictedLineups,
  repairHistoricalRounds,
  runTurniBatch,
  syncAllLeagueTurns,
  syncCalendarForAllLeagues,
} from "../../api/admin";
import { ApiError } from "../../api/client";
import {
  calculateCurrentRound,
  openFantasyTurn,
  recalculateFantasyTurnCutoff,
  runAiLineups,
} from "../../api/leagues";
import { adminUiStyles as styles } from "../../admin/adminUiStyles";
import {
  ROUND_RECALC_TEXTS,
  roundRecalcButtonA11yLabel,
  type RoundRecalcScope,
} from "../../admin/roundRecalcSelection";
import { RunOutcomeList } from "../../admin/RunOutcomeList";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { UiStatePanel } from "../../components/UiStatePanel";
import { PageContainer } from "../../layout/PageContainer";
import { getApiErrorMessage, useAuthSession } from "../../session/DemoSessionContext";
import { RoundRecalcWindow } from "./RoundRecalcWindow";

const { colors } = theme;

const HOMOLOGATION_LABEL: Record<string, string> = {
  provisional: "Provvisorio",
  homologated: "Omologato",
};

const COMMAND_LEGEND: { label: string; description: string }[] = [
  {
    label: RUN_ALL_LABEL,
    description:
      "Lancia una dopo l'altra Importa calendario stagione, Genera calendario, Sincronizza turni, Aggiorna probabili e Genera formazioni IA. Non omologa nessun turno e non ricalcola lo storico; se una operazione non riesce, le altre vanno avanti.",
  },
  {
    label: "Sincronizza turni",
    description: "Apre i turni pronti e ricalcola i cutoff per tutte le leghe attive.",
  },
  {
    label: "Genera calendario",
    description:
      "Sincronizza partite, date e Turni Europei con il provider e riallinea il calendario della lega.",
  },
  {
    label: "Importa calendario stagione",
    description:
      "Importa catalogo e calendario fixture ufficiali per tutti i campionati, indipendentemente dalle leghe esistenti. Da usare a inizio stagione (il giro automatico periodico lo fa comunque da solo, questo è l'override immediato).",
  },
  {
    label: "Genera formazioni IA",
    description:
      "Genera automaticamente le formazioni esclusivamente per gli utenti/squadre gestiti dall'AI secondo le regole previste.",
  },
  {
    label: "Calcola giornata corrente",
    description:
      "Calcola punteggi, risultati e classifica della giornata corrente utilizzando le formazioni disponibili (con fallback per quelle mancanti).",
  },
  {
    label: "Recupera risultati",
    description:
      "Forza il download di stati e statistiche delle partite già giocate rimaste «in programma», poi calcola e omologa i turni e apre il successivo se il cutoff non è passato.",
  },
  {
    label: "Ricalcola storico",
    description:
      "Riapre (se serve, motivo obbligatorio) e ricalcola i turni con formazioni mai risolte nello storico. Può correggere turni già omologati.",
  },
  {
    label: ROUND_RECALC_TEXTS.windowTitle,
    description:
      "Rifà i voti e i risultati di turni già giocati con la formula che scegli (anche per tornare a quella di prima). Chiede un motivo e una conferma; non invia notifiche. Nessuna formula viene cancellata.",
  },
  {
    label: "Aggiorna probabili",
    description:
      "Scarica da SportAPI7 le formazioni probabili e gli indisponibili delle partite non ancora iniziate, per tutte le leghe.",
  },
];

function formatDateTime(value: string | null): string {
  if (!value) {
    return "—";
  }
  try {
    return new Intl.DateTimeFormat("it-IT", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Rome",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

/**
 * Pannello operatore — turni, calendario, formazioni IA, calcolo giornata
 * (EP-turni-automazione / EP-turni-calcolo). Mobile port di
 * `apps/web/src/pages/AdminTurniPage.tsx`.
 */
export function AdminTurniScreen() {
  const { accessToken } = useAuthSession();

  const [leagues, setLeagues] = useState<AdminLeagueTurnStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");

  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [rowMessage, setRowMessage] = useState<string | null>(null);

  const [syncingTurns, setSyncingTurns] = useState(false);
  const [turnsResult, setTurnsResult] = useState<string | null>(null);
  const [turnsError, setTurnsError] = useState<string | null>(null);

  const [generatingLineups, setGeneratingLineups] = useState(false);
  const [lineupsResult, setLineupsResult] = useState<string | null>(null);
  const [lineupsError, setLineupsError] = useState<string | null>(null);

  const [syncingCalendar, setSyncingCalendar] = useState(false);
  const [calendarProgress, setCalendarProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [calendarResult, setCalendarResult] = useState<string | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);

  const [importingSeason, setImportingSeason] = useState(false);
  const [seasonImportProgress, setSeasonImportProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [seasonImportResult, setSeasonImportResult] = useState<string | null>(null);
  const [seasonImportError, setSeasonImportError] = useState<string | null>(null);

  const [calculatingRounds, setCalculatingRounds] = useState(false);
  const [calculateResult, setCalculateResult] = useState<string | null>(null);
  const [calculateError, setCalculateError] = useState<string | null>(null);

  const [recoveringResults, setRecoveringResults] = useState(false);
  const [recoveryProgress, setRecoveryProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [recoveryResult, setRecoveryResult] = useState<string | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const [repairReason, setRepairReason] = useState("");
  const [repairingHistory, setRepairingHistory] = useState(false);
  const [repairProgress, setRepairProgress] = useState<{
    percent: number;
    message: string;
  } | null>(null);
  const [repairResult, setRepairResult] = useState<string | null>(null);
  const [repairError, setRepairError] = useState<string | null>(null);
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batch, setBatch] = useState<TurniBatch | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  // «Ricalcola turno»: `null` = finestra chiusa; altrimenti tutte le leghe o una lega sola.
  const [recalcScope, setRecalcScope] = useState<RoundRecalcScope | null>(null);
  const [refreshingPredicted, setRefreshingPredicted] = useState(false);
  const [predictedResult, setPredictedResult] = useState<string | null>(null);
  const [predictedError, setPredictedError] = useState<string | null>(null);

  const visibleLeagues = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) {
      return leagues;
    }
    return leagues.filter(
      (league) =>
        league.leagueName.toLowerCase().includes(trimmed) ||
        league.leagueId.toLowerCase().includes(trimmed),
    );
  }, [leagues, query]);

  const load = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!options?.silent) {
        setLoading(true);
      }
      setLoadError(null);
      if (!accessToken) {
        setLoadError("Sessione non disponibile. Accedi di nuovo.");
        setLoading(false);
        return;
      }
      try {
        setLeagues(await fetchAdminLeagueTurnStatus(accessToken));
      } catch (error) {
        if (error instanceof ApiError && error.status === 403) {
          setLoadError("Non hai i permessi per consultare il pannello turni.");
        } else {
          setLoadError(getApiErrorMessage(error, "Impossibile caricare lo stato delle leghe."));
        }
        setLeagues([]);
      } finally {
        setLoading(false);
      }
    },
    [accessToken],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  async function onSyncTurns() {
    if (!accessToken) {
      return;
    }
    setSyncingTurns(true);
    setTurnsError(null);
    setTurnsResult(null);
    try {
      const result = await syncAllLeagueTurns(accessToken);
      setTurnsResult(
        `Leghe: ${result.leagues}. Turni creati: ${result.created}, aperti: ${result.opened}, ` +
          `aggiornati: ${result.upgraded}, in attesa: ${result.waiting}.`,
      );
      await load();
    } catch (error) {
      setTurnsError(getApiErrorMessage(error, "Sincronizzazione turni non riuscita."));
    } finally {
      setSyncingTurns(false);
    }
  }

  async function onRunBatch() {
    setBatchConfirmOpen(false);
    if (!accessToken) {
      return;
    }
    setBatchRunning(true);
    setBatchError(null);
    setBatch(null);
    try {
      const finished = await runTurniBatch(accessToken, { onProgress: setBatch });
      setBatch(finished);
      await load({ silent: true });
    } catch (error) {
      setBatchError(getApiErrorMessage(error, "Esegui tutti non riuscito."));
    } finally {
      setBatchRunning(false);
    }
  }

  async function onRefreshPredicted() {
    if (!accessToken) {
      return;
    }
    setRefreshingPredicted(true);
    setPredictedError(null);
    setPredictedResult(null);
    try {
      const result = await refreshPredictedLineups(accessToken);
      setPredictedResult(
        result.message ??
          `Formazioni probabili aggiornate: ${result.snapshotsSaved} salvate, ${result.skippedUnmatched} senza corrispondenza.`,
      );
    } catch (error) {
      setPredictedError(getApiErrorMessage(error, "Aggiornamento formazioni probabili non riuscito."));
    } finally {
      setRefreshingPredicted(false);
    }
  }

  async function onGenerateLineups() {
    if (!accessToken) {
      return;
    }
    setGeneratingLineups(true);
    setLineupsError(null);
    setLineupsResult(null);
    try {
      const result = await generateAllAiLineups(accessToken);
      setLineupsResult(
        `Turni processati: ${result.rounds}. Squadre aggiornate: ${result.teamsUpdated}, ` +
          `invariate: ${result.teamsSkipped}.`,
      );
    } catch (error) {
      setLineupsError(getApiErrorMessage(error, "Generazione formazioni IA non riuscita."));
    } finally {
      setGeneratingLineups(false);
    }
  }

  async function onSyncCalendar() {
    if (!accessToken) {
      return;
    }
    setSyncingCalendar(true);
    setCalendarError(null);
    setCalendarResult(null);
    setCalendarProgress({ percent: 0, message: "Avvio in corso…" });
    try {
      const result = await syncCalendarForAllLeagues(accessToken, {
        onProgress: (progress) =>
          setCalendarProgress({ percent: progress.percent, message: progress.message }),
      });
      setCalendarResult(
        `Leghe attive: ${result.leagues}, aggiornate: ${result.refreshed}, fallite: ${result.failed}. ` +
          `Fixture nuove: ${result.fixturesCreated}, aggiornate: ${result.fixturesUpdated}.`,
      );
      await load();
    } catch (error) {
      setCalendarError(getApiErrorMessage(error, "Aggiornamento calendario massivo non riuscito."));
    } finally {
      setSyncingCalendar(false);
      setCalendarProgress(null);
    }
  }

  async function onImportSeason() {
    if (!accessToken) {
      return;
    }
    setImportingSeason(true);
    setSeasonImportError(null);
    setSeasonImportResult(null);
    setSeasonImportProgress({ percent: 0, message: "Avvio in corso…" });
    try {
      const result = await importSeasonCalendar(accessToken, {
        onProgress: (progress) =>
          setSeasonImportProgress({ percent: progress.percent, message: progress.message }),
      });
      setSeasonImportResult(
        `Stagioni create: ${result.seasonsCreated}, aggiornate: ${result.seasonsUpdated}. ` +
          `Fixture nuove: ${result.fixturesCreated}, aggiornate: ${result.fixturesUpdated}.`,
      );
      await load();
    } catch (error) {
      setSeasonImportError(getApiErrorMessage(error, "Importazione calendario stagione non riuscita."));
    } finally {
      setImportingSeason(false);
      setSeasonImportProgress(null);
    }
  }

  async function onRecoverResults() {
    if (!accessToken) {
      return;
    }
    setRecoveringResults(true);
    setRecoveryError(null);
    setRecoveryResult(null);
    setRecoveryProgress({ percent: 0, message: "Avvio in corso…" });
    try {
      const result = await recoverStaleResults(accessToken, {
        onProgress: (progress) =>
          setRecoveryProgress({ percent: progress.percent, message: progress.message }),
      });
      setRecoveryResult(
        `Fixture nuove: ${result.fixturesCreated}, aggiornate: ${result.fixturesUpdated}. ` +
          `Dettagli: ${result.detailsFetched}. Turni elaborati: ${result.roundsProcessed}, ` +
          `omologati: ${result.roundsFinalized}.`,
      );
      await load();
    } catch (error) {
      setRecoveryError(getApiErrorMessage(error, "Recupero risultati non riuscito."));
    } finally {
      setRecoveringResults(false);
      setRecoveryProgress(null);
    }
  }

  async function onCalculateRounds() {
    if (!accessToken) {
      return;
    }
    setCalculatingRounds(true);
    setCalculateError(null);
    setCalculateResult(null);
    try {
      const result = await calculateCurrentRoundsAllLeagues(accessToken);
      setCalculateResult(
        `Turni considerati: ${result.roundsConsidered}, elaborati: ${result.roundsProcessed}, ` +
          `omologati: ${result.roundsFinalized}. Partite valutate: ${result.fixturesScored}.`,
      );
      await load();
    } catch (error) {
      setCalculateError(getApiErrorMessage(error, "Calcolo giornata corrente non riuscito."));
    } finally {
      setCalculatingRounds(false);
    }
  }

  async function onRepairHistory() {
    if (!accessToken || !repairReason.trim()) {
      return;
    }
    setRepairingHistory(true);
    setRepairError(null);
    setRepairResult(null);
    setRepairProgress({ percent: 0, message: "Avvio in corso…" });
    try {
      const result = await repairHistoricalRounds(accessToken, repairReason.trim(), {
        onProgress: (progress) =>
          setRepairProgress({ percent: progress.percent, message: progress.message }),
      });
      setRepairResult(
        `Leghe attive: ${result.leagues}, turni con un buco storico: ${result.roundsConsidered}, ` +
          `riparati: ${result.roundsRepaired}, falliti: ${result.roundsFailed}.`,
      );
      await load();
    } catch (error) {
      setRepairError(getApiErrorMessage(error, "Ricalcolo storico non riuscito."));
    } finally {
      setRepairingHistory(false);
      setRepairProgress(null);
    }
  }

  async function onGenerateRoundLineups(leagueId: string, roundId: string) {
    if (!accessToken) {
      return;
    }
    setRowBusy(`lineups-${roundId}`);
    setRowError(null);
    setRowMessage(null);
    try {
      const run = await runAiLineups(accessToken, leagueId, roundId, false);
      setRowMessage(run.summary);
    } catch (error) {
      setRowError(getApiErrorMessage(error, "Generazione formazioni IA non riuscita."));
    } finally {
      setRowBusy(null);
    }
  }

  async function onCalculateRound(leagueId: string, roundId: string) {
    if (!accessToken) {
      return;
    }
    setRowBusy(`calculate-${roundId}`);
    setRowError(null);
    setRowMessage(null);
    try {
      const result = await calculateCurrentRound(accessToken, leagueId, roundId);
      setRowMessage(
        result.homologated
          ? `Turno ${result.roundNumber} calcolato e omologato.`
          : `Turno ${result.roundNumber} calcolato (dati non ancora definitivi).`,
      );
      await load();
    } catch (error) {
      setRowError(getApiErrorMessage(error, "Calcolo giornata non riuscito."));
    } finally {
      setRowBusy(null);
    }
  }

  async function onOpenRound(leagueId: string, roundId: string) {
    if (!accessToken) {
      return;
    }
    setRowBusy(`open-${roundId}`);
    setRowError(null);
    setRowMessage(null);
    try {
      const detail = await openFantasyTurn(accessToken, leagueId, roundId);
      setRowMessage(`Turno ${detail.number} aperto.`);
      await load();
    } catch (error) {
      setRowError(getApiErrorMessage(error, "Apertura turno non riuscita."));
    } finally {
      setRowBusy(null);
    }
  }

  async function onRecalculateCutoff(leagueId: string, roundId: string) {
    if (!accessToken) {
      return;
    }
    setRowBusy(`recalc-${roundId}`);
    setRowError(null);
    setRowMessage(null);
    try {
      await recalculateFantasyTurnCutoff(accessToken, leagueId, roundId);
      setRowMessage("Cutoff aggiornato dagli orari correnti.");
      await load();
    } catch (error) {
      setRowError(getApiErrorMessage(error, "Ricalcolo cutoff non riuscito."));
    } finally {
      setRowBusy(null);
    }
  }

  return (
    <PageContainer
      title="Turni"
      testID="screen-admin-turni"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      <View style={styles.section} testID="admin-turni-legend">
        <Text style={styles.sectionTitle}>Cosa fanno questi comandi?</Text>
        {COMMAND_LEGEND.map((item) => (
          <View key={item.label}>
            <Text style={styles.name}>{item.label}</Text>
            <Text style={styles.meta}>{item.description}</Text>
          </View>
        ))}
      </View>

      <View style={styles.section} testID="admin-turni-massive">
        <Text style={styles.sectionTitle}>Azioni massive — tutte le leghe attive</Text>
        <Pressable
          style={[styles.button, batchRunning && styles.buttonDisabled]}
          disabled={batchRunning}
          accessibilityRole="button"
          onPress={() => setBatchConfirmOpen(true)}
          testID="admin-turni-run-all"
        >
          <Text style={[styles.buttonLabel, batchRunning && styles.buttonLabelDisabled]}>{RUN_ALL_LABEL}</Text>
        </Pressable>
        <Text style={styles.meta}>
          Lancia una dopo l'altra le operazioni che si possono rilanciare senza danni. Non omologa
          nessun turno: «Calcola giornata corrente», «Recupera risultati» e «Ricalcola storico»
          restano qui sotto, uno alla volta.
        </Text>
        {batch ? (
          <RunOutcomeList
            title={RUN_ALL_LABEL}
            summary={turniBatchSummary(batch)}
            tone={isTurniBatchFinished(batch) ? turniBatchTone(batch) : "neutral"}
            lines={batch.operations.map(turniBatchOperationOutcome)}
            testID="admin-turni-run-all-result"
          />
        ) : null}
        {batchError ? (
          <UiStatePanel
            state="error"
            title="Esegui tutti non riuscito"
            message={batchError}
            testID="admin-turni-run-all-error"
          />
        ) : null}
        <View style={styles.rowActions}>
          <Pressable
            style={[styles.secondaryButton, syncingTurns && styles.buttonDisabled]}
            disabled={syncingTurns}
            onPress={() => void onSyncTurns()}
            testID="admin-turni-sync-all"
          >
            <Text style={[styles.secondaryButtonLabel, syncingTurns && styles.buttonLabelDisabled]}>Sincronizza turni</Text>
          </Pressable>
          <Pressable
            style={[styles.secondaryButton, syncingCalendar && styles.buttonDisabled]}
            disabled={syncingCalendar}
            onPress={() => void onSyncCalendar()}
            testID="admin-turni-calendar-sync-all"
          >
            <Text style={[styles.secondaryButtonLabel, syncingCalendar && styles.buttonLabelDisabled]}>Genera calendario</Text>
          </Pressable>
          <Pressable
            style={[styles.secondaryButton, importingSeason && styles.buttonDisabled]}
            disabled={importingSeason}
            onPress={() => void onImportSeason()}
            testID="admin-turni-season-import"
          >
            <Text style={[styles.secondaryButtonLabel, importingSeason && styles.buttonLabelDisabled]}>Importa calendario stagione</Text>
          </Pressable>
          <Pressable
            style={[styles.secondaryButton, generatingLineups && styles.buttonDisabled]}
            disabled={generatingLineups}
            onPress={() => void onGenerateLineups()}
            testID="admin-turni-lineups-all"
          >
            <Text style={[styles.secondaryButtonLabel, generatingLineups && styles.buttonLabelDisabled]}>Genera formazioni IA</Text>
          </Pressable>
          <Pressable
            style={[styles.secondaryButton, calculatingRounds && styles.buttonDisabled]}
            disabled={calculatingRounds}
            onPress={() => void onCalculateRounds()}
            testID="admin-turni-calculate-all"
          >
            <Text style={[styles.secondaryButtonLabel, calculatingRounds && styles.buttonLabelDisabled]}>Calcola giornata corrente</Text>
          </Pressable>
          <Pressable
            style={[styles.secondaryButton, recoveringResults && styles.buttonDisabled]}
            disabled={recoveringResults}
            onPress={() => void onRecoverResults()}
            testID="admin-turni-recover-results"
          >
            <Text style={[styles.secondaryButtonLabel, recoveringResults && styles.buttonLabelDisabled]}>Recupera risultati</Text>
          </Pressable>
          <Pressable
            style={styles.secondaryButton}
            accessibilityRole="button"
            accessibilityLabel={roundRecalcButtonA11yLabel(null)}
            onPress={() => setRecalcScope({ leagueId: null, leagueName: null })}
            testID="admin-turni-round-recalc-all"
          >
            <Text style={styles.secondaryButtonLabel}>{ROUND_RECALC_TEXTS.windowTitle}</Text>
          </Pressable>
          <Pressable
            style={[styles.secondaryButton, refreshingPredicted && styles.buttonDisabled]}
            disabled={refreshingPredicted}
            onPress={() => void onRefreshPredicted()}
            testID="admin-turni-refresh-predicted"
          >
            <Text style={[styles.secondaryButtonLabel, refreshingPredicted && styles.buttonLabelDisabled]}>Aggiorna probabili</Text>
          </Pressable>
        </View>

        {turnsResult ? (
          <UiStatePanel state="success" title="Turni sincronizzati" message={turnsResult} testID="admin-turni-sync-all-success" />
        ) : null}
        {turnsError ? (
          <UiStatePanel state="error" title="Sincronizzazione non riuscita" message={turnsError} testID="admin-turni-sync-all-error" />
        ) : null}
        {predictedResult ? (
          <UiStatePanel
            state="success"
            title="Formazioni probabili aggiornate"
            message={predictedResult}
            testID="admin-turni-refresh-predicted-success"
          />
        ) : null}
        {predictedError ? (
          <UiStatePanel
            state="error"
            title="Formazioni probabili non aggiornate"
            message={predictedError}
            testID="admin-turni-refresh-predicted-error"
          />
        ) : null}

        {syncingCalendar ? (
          <UiStatePanel
            state="loading"
            title="Aggiornamento calendario in corso"
            message={calendarProgress ? `${calendarProgress.message} (${calendarProgress.percent}%)` : "Avvio in corso…"}
            testID="admin-turni-calendar-sync-all-progress"
          />
        ) : null}
        {!syncingCalendar && calendarResult ? (
          <UiStatePanel state="success" title="Calendario aggiornato" message={calendarResult} testID="admin-turni-calendar-sync-all-success" />
        ) : null}
        {!syncingCalendar && calendarError ? (
          <UiStatePanel state="error" title="Aggiornamento non riuscito" message={calendarError} testID="admin-turni-calendar-sync-all-error" />
        ) : null}

        {importingSeason ? (
          <UiStatePanel
            state="loading"
            title="Importazione calendario stagione in corso"
            message={seasonImportProgress ? `${seasonImportProgress.message} (${seasonImportProgress.percent}%)` : "Avvio in corso…"}
            testID="admin-turni-season-import-progress"
          />
        ) : null}
        {!importingSeason && seasonImportResult ? (
          <UiStatePanel state="success" title="Calendario stagione importato" message={seasonImportResult} testID="admin-turni-season-import-success" />
        ) : null}
        {!importingSeason && seasonImportError ? (
          <UiStatePanel state="error" title="Importazione non riuscita" message={seasonImportError} testID="admin-turni-season-import-error" />
        ) : null}

        {lineupsResult ? (
          <UiStatePanel state="success" title="Formazioni IA generate" message={lineupsResult} testID="admin-turni-lineups-all-success" />
        ) : null}
        {lineupsError ? (
          <UiStatePanel state="error" title="Generazione non riuscita" message={lineupsError} testID="admin-turni-lineups-all-error" />
        ) : null}

        {calculateResult ? (
          <UiStatePanel state="success" title="Giornata calcolata" message={calculateResult} testID="admin-turni-calculate-all-success" />
        ) : null}
        {calculateError ? (
          <UiStatePanel state="error" title="Calcolo non riuscito" message={calculateError} testID="admin-turni-calculate-all-error" />
        ) : null}

        {recoveringResults ? (
          <UiStatePanel
            state="loading"
            title="Recupero risultati in corso"
            message={
              recoveryProgress
                ? `${recoveryProgress.message} (${recoveryProgress.percent}%)`
                : "Avvio in corso…"
            }
            testID="admin-turni-recover-results-progress"
          />
        ) : null}
        {!recoveringResults && recoveryResult ? (
          <UiStatePanel
            state="success"
            title="Risultati recuperati"
            message={recoveryResult}
            testID="admin-turni-recover-results-success"
          />
        ) : null}
        {!recoveringResults && recoveryError ? (
          <UiStatePanel
            state="error"
            title="Recupero non riuscito"
            message={recoveryError}
            testID="admin-turni-recover-results-error"
          />
        ) : null}
      </View>

      <View style={styles.section} testID="admin-turni-repair">
        <Text style={styles.sectionTitle}>Ricalcola storico</Text>
        <Text style={styles.meta}>
          Riapre (se serve) e ricalcola i turni con formazioni mai risolte nello storico — azione
          rara, distinta dal calcolo di routine: può correggere turni già omologati e invia
          notifiche di correzione agli utenti coinvolti. Richiede un motivo.
        </Text>
        <TextInput
          style={styles.input}
          value={repairReason}
          onChangeText={setRepairReason}
          placeholder="Motivo della correzione"
          testID="admin-turni-repair-reason"
        />
        <Pressable
          style={[styles.secondaryButton, (repairingHistory || !repairReason.trim()) && styles.buttonDisabled]}
          disabled={repairingHistory || !repairReason.trim()}
          onPress={() => void onRepairHistory()}
          testID="admin-turni-repair-all"
        >
          <Text style={[styles.secondaryButtonLabel, (repairingHistory || !repairReason.trim()) && styles.buttonLabelDisabled]}>Ricalcola storico</Text>
        </Pressable>

        {repairingHistory ? (
          <UiStatePanel
            state="loading"
            title="Ricalcolo storico in corso"
            message={repairProgress ? `${repairProgress.message} (${repairProgress.percent}%)` : "Avvio in corso…"}
            testID="admin-turni-repair-all-progress"
          />
        ) : null}
        {!repairingHistory && repairResult ? (
          <UiStatePanel state="success" title="Storico ricalcolato" message={repairResult} testID="admin-turni-repair-all-success" />
        ) : null}
        {!repairingHistory && repairError ? (
          <UiStatePanel state="error" title="Ricalcolo non riuscito" message={repairError} testID="admin-turni-repair-all-error" />
        ) : null}
      </View>

      <View style={styles.section} testID="admin-turni-leagues">
        <Text style={styles.sectionTitle}>Leghe attive</Text>

        {rowMessage ? (
          <UiStatePanel state="success" title="Azione completata" message={rowMessage} testID="admin-turni-row-success" />
        ) : null}
        {rowError ? (
          <UiStatePanel state="error" title="Azione non riuscita" message={rowError} testID="admin-turni-row-error" />
        ) : null}

        {loading ? (
          <UiStatePanel state="loading" title="Caricamento leghe" message="Recupero stato turni…" testID="admin-turni-loading" />
        ) : null}
        {!loading && loadError ? (
          <UiStatePanel
            state={loadError.includes("permessi") ? "forbidden" : "error"}
            title="Leghe non disponibili"
            message={loadError}
            testID="admin-turni-load-error"
          />
        ) : null}
        {!loading && !loadError && leagues.length === 0 ? (
          <UiStatePanel state="empty" title="Nessuna lega attiva" message="Non ci sono leghe in stato attivo al momento." testID="admin-turni-empty" />
        ) : null}
        {!loading && !loadError && leagues.length > 0 ? (
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="Cerca per nome o id lega"
            autoCapitalize="none"
            autoCorrect={false}
            testID="admin-turni-search"
          />
        ) : null}
        {!loading && !loadError && leagues.length > 0 && visibleLeagues.length === 0 ? (
          <UiStatePanel state="empty" title="Nessuna lega corrisponde" message="Nessuna lega attiva corrisponde alla ricerca." testID="admin-turni-search-empty" />
        ) : null}

        {visibleLeagues.map((league) => (
          <View key={league.leagueId} style={styles.listRow} testID={`admin-turni-row-${league.leagueId}`}>
            <Text style={styles.name}>{league.leagueName}</Text>
            <Text style={styles.meta}>
              {league.currentRoundNumber != null ? `Turno ${league.currentRoundNumber}` : "—"}
            </Text>
            <View style={styles.rowActions}>
              {league.currentRoundStatus ? (
                <StatusBadge
                  label={labelFantasyTurnStatus(league.currentRoundStatus)}
                  color={colors.foregroundMuted}
                  textColor={colors.accentContrast}
                />
              ) : null}
              {league.homologationStatus ? (
                <StatusBadge
                  label={HOMOLOGATION_LABEL[league.homologationStatus] ?? league.homologationStatus}
                  color={league.homologationStatus === "homologated" ? colors.success : colors.warning}
                  textColor={colors.accentContrast}
                />
              ) : null}
            </View>
            <Text style={styles.meta}>
              Calendario aggiornato: {formatDateTime(league.calendarUpdatedAt)}
            </Text>
            {league.currentRoundId ? (
              <View style={styles.rowActions}>
                <Pressable
                  style={[styles.secondaryButton, (rowBusy !== null || league.currentRoundStatus !== "scheduled") && styles.buttonDisabled]}
                  disabled={rowBusy !== null || league.currentRoundStatus !== "scheduled"}
                  onPress={() => void onOpenRound(league.leagueId, league.currentRoundId as string)}
                  testID={`admin-turni-open-${league.leagueId}`}
                >
                  <Text style={[styles.secondaryButtonLabel, (rowBusy !== null || league.currentRoundStatus !== "scheduled") && styles.buttonLabelDisabled]}>Apri turno</Text>
                </Pressable>
                <Pressable
                  style={[styles.secondaryButton, (rowBusy !== null || league.currentRoundStatus === "skipped") && styles.buttonDisabled]}
                  disabled={rowBusy !== null || league.currentRoundStatus === "skipped"}
                  onPress={() => void onRecalculateCutoff(league.leagueId, league.currentRoundId as string)}
                  testID={`admin-turni-recalc-${league.leagueId}`}
                >
                  <Text style={[styles.secondaryButtonLabel, (rowBusy !== null || league.currentRoundStatus === "skipped") && styles.buttonLabelDisabled]}>Ricalcola cutoff</Text>
                </Pressable>
                <Pressable
                  style={[styles.secondaryButton, rowBusy !== null && styles.buttonDisabled]}
                  disabled={rowBusy !== null}
                  onPress={() => void onGenerateRoundLineups(league.leagueId, league.currentRoundId as string)}
                  testID={`admin-turni-lineups-${league.leagueId}`}
                >
                  <Text style={[styles.secondaryButtonLabel, rowBusy !== null && styles.buttonLabelDisabled]}>Formazioni IA</Text>
                </Pressable>
                <Pressable
                  style={[styles.secondaryButton, rowBusy !== null && styles.buttonDisabled]}
                  disabled={rowBusy !== null}
                  onPress={() => void onCalculateRound(league.leagueId, league.currentRoundId as string)}
                  testID={`admin-turni-calculate-${league.leagueId}`}
                >
                  <Text style={[styles.secondaryButtonLabel, rowBusy !== null && styles.buttonLabelDisabled]}>Calcola giornata corrente</Text>
                </Pressable>
              </View>
            ) : null}
            <View style={styles.rowActions}>
              <Pressable
                style={styles.secondaryButton}
                accessibilityRole="button"
                accessibilityLabel={roundRecalcButtonA11yLabel(league.leagueName)}
                onPress={() =>
                  setRecalcScope({ leagueId: league.leagueId, leagueName: league.leagueName })
                }
                testID={`admin-turni-round-recalc-${league.leagueId}`}
              >
                <Text style={styles.secondaryButtonLabel}>{ROUND_RECALC_TEXTS.windowTitle}</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>
      {recalcScope ? (
        <RoundRecalcWindow
          scope={recalcScope}
          onClose={() => setRecalcScope(null)}
          onFinished={() => void load({ silent: true })}
        />
      ) : null}
      <ConfirmDialog
        copy={batchConfirmOpen ? turniBatchConfirmation() : null}
        busy={batchRunning}
        onCancel={() => setBatchConfirmOpen(false)}
        onConfirm={() => void onRunBatch()}
        testID="admin-turni-run-all-confirm"
      />
    </PageContainer>
  );
}
