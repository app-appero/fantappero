import type {
  CreditAccount,
  CreditLedgerList,
  FantasyRole,
  FantasyTeam,
  FantasyTeamSummary,
  LeagueListoneEntry,
  RosterImportPreview,
  RosterOccupancyEntry,
  RosterOwnershipHistory,
  RosterTurnSnapshotDetail,
  RosterTurnSnapshotSummary,
} from "@fantappero/contracts";
import {
  releaseSlotConfirmation,
  roleQuotaErrorMessage,
  rosterRoleQuota,
  teamUnderQuotaNotice,
} from "@fantappero/contracts";
import { useNavigation, useRoute, type NavigationProp, type RouteProp } from "@react-navigation/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  assignRandomAiRoster,
  assignRosterSlot,
  confirmRosterCsvImport,
  createRosterTurnSnapshot,
  downloadAllRostersExcelExport,
  downloadRosterExcelExport,
  downloadRosterExcelTemplate,
  ensureFantasyTeams,
  fetchFantasyTeamCreditsForAdmin,
  fetchFantasyTeamForAdmin,
  fetchFantasyTeams,
  fetchLeagueListone,
  fetchMyCreditMovements,
  fetchLeague,
  fetchMyCredits,
  fetchMyFantasyTeam,
  fetchMyRosterHistory,
  fetchRosterOccupancy,
  fetchRosterTurnSnapshot,
  fetchRosterTurnSnapshots,
  fetchTeamRosterHistoryForAdmin,
  postAdminCreditMovement,
  previewBulkRosterImport,
  previewRosterCsvImport,
  releaseRosterSlot,
} from "../api/leagues";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { ScreenTabs } from "../components/ScreenTabs";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { PageContainer } from "../layout/PageContainer";
import { MARKET_HUB_TABS } from "../navigation/marketHubTabs";
import type { AppTabParamList } from "../navigation/types";
import { useTradeReplacement } from "../market/TradeReplacementContext";
import { RosterQuotaNotice, RosterShortfallBanner } from "../market/TradeShortfall";
import { wantsReplacementSheet } from "../market/tradeReplacementPrompt";
import { MarketGateBar } from "../market/MarketGateBar";
import { manualAddMinimum } from "../market/pricePrefill";
import { useMarketGate } from "../market/useMarketGate";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { RosterAdminManualCard } from "./roster/RosterAdminManualCard";
import { RosterAdminToolsPanel } from "./roster/RosterAdminToolsPanel";
import { RosterCreditsPanel } from "./roster/RosterCreditsPanel";
import { RosterCsvImportCard } from "./roster/RosterCsvImportCard";
import { csvResolutionPayload, toggleCsvResolution } from "./roster/csvImportResolutions";
import { RosterEmptyState } from "./roster/RosterEmptyState";
import { RosterFilledSummary } from "./roster/RosterFilledSummary";
import {
  buildOwnership,
  LEDGER_PAGE_SIZE,
  sortLedgerNewestFirst,
  toSummary,
  type AthleteOwnership,
} from "./roster/rosterHelpers";
import { RosterHistorySection } from "./roster/RosterHistorySection";
import { RosterSectionTabs, type RosterSection } from "./roster/RosterSectionTabs";
import { rosterStyles as styles } from "./roster/rosterStyles";

/** Rosa fantasy, ledger crediti, inserimento manuale e import Excel admin. */

export function RosterScreen() {
  const navigation = useNavigation<NavigationProp<AppTabParamList>>();
  const { can, accessToken, activeLeagueId, activeLeague } = useAuthSession();
  const isAdmin = can(["league:admin"]);
  const canView = can(["roster:view"]);
  const canEdit = can(["roster:edit"]);
  const { marketActive, roundInProgress } = useMarketGate();
  // Decisione del 20/11: il partecipante si inserisce calciatori solo a lega al completo e a
  // interruttore acceso; l'amministratore prepara le rose in anticipo (assegna, rettifica,
  // svincola, importa) e si ferma solo a turno in corso (21/11: «Mercato fermo: turno in corso»).
  const rosterLocked = roundInProgress || (!isAdmin && !marketActive);

  const [team, setTeam] = useState<FantasyTeam | null>(null);
  const [credits, setCredits] = useState<CreditAccount | null>(null);
  const [ledger, setLedger] = useState<CreditLedgerList | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ensuring, setEnsuring] = useState(false);
  const [ensureMessage, setEnsureMessage] = useState<string | null>(null);
  const [ensureError, setEnsureError] = useState<string | null>(null);
  const [randomAiBusy, setRandomAiBusy] = useState(false);
  const [randomAiMessage, setRandomAiMessage] = useState<string | null>(null);
  const [randomAiError, setRandomAiError] = useState<string | null>(null);
  const [adjustAmount, setAdjustAmount] = useState("-10");
  const [adjustNote, setAdjustNote] = useState("");
  const [adjusting, setAdjusting] = useState(false);
  const [adjustMessage, setAdjustMessage] = useState<string | null>(null);
  const [adjustError, setAdjustError] = useState<string | null>(null);

  const [leagueTeams, setLeagueTeams] = useState<FantasyTeamSummary[]>([]);
  const [adminTeamId, setAdminTeamId] = useState("");
  const [adminTeam, setAdminTeam] = useState<FantasyTeam | null>(null);
  const [releaseTargetId, setReleaseTargetId] = useState<string | null>(null);
  const [releaseRefundPercent, setReleaseRefundPercent] = useState<number | null>(null);
  const [teamDetails, setTeamDetails] = useState<FantasyTeam[]>([]);
  const [listone, setListone] = useState<LeagueListoneEntry[]>([]);
  const [occupancy, setOccupancy] = useState<RosterOccupancyEntry[]>([]);
  const [listoneQuery, setListoneQuery] = useState("");
  const [adminBusy, setAdminBusy] = useState(false);
  const [adminMessage, setAdminMessage] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [ledgerPage, setLedgerPage] = useState(0);
  const [csvPreview, setCsvPreview] = useState<RosterImportPreview | null>(null);
  // Calciatore scelto per ogni nome ambiguo dell'anteprima (QA 19-20/11).
  const [csvResolutions, setCsvResolutions] = useState<Record<number, string>>({});
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvMessage, setCsvMessage] = useState<string | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [pageSection, setPageSection] = useState<RosterSection>("rosa");
  const [history, setHistory] = useState<RosterOwnershipHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<RosterTurnSnapshotSummary[]>([]);
  const [snapshotDetail, setSnapshotDetail] = useState<RosterTurnSnapshotDetail | null>(null);
  const [snapshotRound, setSnapshotRound] = useState("1");
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [snapshotMessage, setSnapshotMessage] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const adminTeamIdRef = useRef(adminTeamId);
  adminTeamIdRef.current = adminTeamId;

  const ownership = useMemo(() => buildOwnership(occupancy), [occupancy]);
  const viewedTeam = isAdmin ? (adminTeam ?? team) : team;
  const targetTeam = viewedTeam;
  const targetTeamId = isAdmin ? adminTeamId : team?.id ?? "";

  const emptySlots = useMemo(
    () => targetTeam?.slots.filter((slot) => !slot.athleteId) ?? [],
    [targetTeam],
  );

  const canReleaseAthlete = useCallback(
    (ownerTeamId: string) => isAdmin || ownerTeamId === team?.id,
    [isAdmin, team?.id],
  );
  const applyTeamUpdate = useCallback((updated: FantasyTeam) => {
    setTeamDetails((current) =>
      current.some((row) => row.id === updated.id)
        ? current.map((row) => (row.id === updated.id ? updated : row))
        : [...current, updated],
    );
    setLeagueTeams((current) =>
      current.map((row) => (row.id === updated.id ? toSummary(updated) : row)),
    );
    setAdminTeam((current) => (current?.id === updated.id ? updated : current));
    setTeam((current) => (current?.id === updated.id ? updated : current));
    setOccupancy((current) => {
      const withoutTeam = current.filter((entry) => entry.fantasyTeamId !== updated.id);
      const fromTeam = updated.slots
        .filter((slot) => slot.athleteId)
        .map((slot) => ({
          athleteId: slot.athleteId!,
          fantasyTeamId: updated.id,
          teamName: updated.name,
          slotIndex: slot.slotIndex,
          purchaseCredits: slot.purchaseCredits,
        }));
      return [...withoutTeam, ...fromTeam];
    });
  }, []);

  const refreshMyCredits = useCallback(async () => {
    if (!accessToken || !activeLeagueId) {
      return;
    }
    const [nextCredits, nextLedger] = await Promise.all([
      fetchMyCredits(accessToken, activeLeagueId),
      fetchMyCreditMovements(accessToken, activeLeagueId),
    ]);
    setCredits(nextCredits);
    setLedger(nextLedger);
    setLedgerPage(0);
  }, [accessToken, activeLeagueId]);

  const applyLedgerResult = useCallback((result: CreditLedgerList) => {
    setCredits({
      fantasyTeamId: result.fantasyTeamId,
      balance: result.balance,
      version: result.version,
      reconstructedBalance: result.entries.reduce((sum, entry) => sum + entry.amount, 0),
    });
    setLedger(result);
    setLedgerPage(0);
  }, []);

  const refreshViewedCredits = useCallback(async () => {
    if (!accessToken || !activeLeagueId) {
      return;
    }
    try {
      const viewedId = adminTeamIdRef.current;
      if (isAdmin && viewedId) {
        const result = await fetchFantasyTeamCreditsForAdmin(accessToken, activeLeagueId, viewedId);
        applyLedgerResult(result);
        return;
      }
      await refreshMyCredits();
    } catch {
      // Il movimento è già stato registrato: se il ricarico del saldo fallisce non va annullato a schermo.
    }
  }, [accessToken, activeLeagueId, applyLedgerResult, isAdmin, refreshMyCredits]);

  const loadEditContext = useCallback(
    async (preferredTeamId?: string) => {
      if (!canEdit || !activeLeagueId || !accessToken) {
        setLeagueTeams([]);
        setAdminTeam(null);
        setTeamDetails([]);
        setListone([]);
        setOccupancy([]);
        return;
      }
      try {
        const [entries, occupancyData] = await Promise.all([
          fetchLeagueListone(accessToken, activeLeagueId),
          fetchRosterOccupancy(accessToken, activeLeagueId),
        ]);
        setListone(entries);
        setOccupancy(occupancyData);

        if (isAdmin) {
          const teams = await fetchFantasyTeams(accessToken, activeLeagueId);
          setLeagueTeams(teams);
          const details = await Promise.all(
            teams.map((row) => fetchFantasyTeamForAdmin(accessToken, activeLeagueId, row.id)),
          );
          setTeamDetails(details);
          const nextId = preferredTeamId || adminTeamIdRef.current || teams[0]?.id || "";
          setAdminTeamId(nextId);
          setAdminTeam(details.find((row) => row.id === nextId) ?? null);
        }
      } catch {
        setLeagueTeams([]);
        setAdminTeam(null);
        setTeamDetails([]);
        setListone([]);
        setOccupancy([]);
      }
    },
    [accessToken, activeLeagueId, canEdit, isAdmin],
  );

  const loadRoster = useCallback(
    async (options?: { silent?: boolean }) => {
      setEnsureMessage(null);
      setEnsureError(null);
      setAdjustMessage(null);
      setAdjustError(null);
      setAdminMessage(null);
      setAdminError(null);

      if (!canView) {
        setLoading(false);
        setTeam(null);
        setCredits(null);
        setLedger(null);
        setLoadError(null);
        return;
      }
      if (!activeLeagueId) {
        setLoading(false);
        setTeam(null);
        setCredits(null);
        setLedger(null);
        setLoadError(null);
        return;
      }
      if (!accessToken) {
        setLoading(false);
        setTeam(null);
        setCredits(null);
        setLedger(null);
        setLoadError("Sessione non disponibile. Accedi di nuovo.");
        return;
      }

      if (!options?.silent) {
        setLoading(true);
      }
      setLoadError(null);
      try {
        // Admin che guarda un'altra squadra: dopo un aggiornamento i crediti sono quelli di quella
        // squadra, non i propri (difetto 12.10 dell'8/12: 964 al posto di 949).
        const viewedId = isAdmin ? adminTeamIdRef.current : "";
        const [nextTeam, nextCredits, nextLedger] = await Promise.all([
          fetchMyFantasyTeam(accessToken, activeLeagueId),
          viewedId ? Promise.resolve(null) : fetchMyCredits(accessToken, activeLeagueId),
          viewedId
            ? fetchFantasyTeamCreditsForAdmin(accessToken, activeLeagueId, viewedId)
            : fetchMyCreditMovements(accessToken, activeLeagueId),
        ]);
        setTeam(nextTeam);
        if (nextCredits) {
          setCredits(nextCredits);
          setLedger(nextLedger);
        } else {
          applyLedgerResult(nextLedger);
        }
        if (canEdit) {
          await loadEditContext();
        }
      } catch (error) {
        setTeam(null);
        setCredits(null);
        setLedger(null);
        setLoadError(getApiErrorMessage(error, "Impossibile caricare i giocatori della rosa."));
      } finally {
        setLoading(false);
      }
    },
    [accessToken, activeLeagueId, applyLedgerResult, canView, canEdit, isAdmin, loadEditContext],
  );

  const { refreshing, onRefresh } = useScreenData(loadRoster);

  // 1.5: sostituto dopo uno scambio sbilanciato. Il riquadro resta finché la rosa non torna alla
  // misura; il link della notifica (`?sostituto=1`) apre la scelta; dopo l'acquisto si rilegge.
  const replacement = useTradeReplacement();
  const underQuotaNotice = teamUnderQuotaNotice(team);
  const route = useRoute<RouteProp<AppTabParamList, "Roster">>();
  const openFromNotification = wantsReplacementSheet(route.params);
  // Dipende da `refresh` (stabile), non dal contesto intero: ogni lettura dei sostituti cambia il
  // contesto e rifaceva partire la richiesta (anomalia del 24/11, foglio aperto due volte).
  const refreshReplacement = replacement.refresh;
  useEffect(() => {
    if (!openFromNotification) {
      return;
    }
    navigation.setParams({ sostituto: undefined } as never);
    void refreshReplacement({ openIfPending: true });
  }, [navigation, openFromNotification, refreshReplacement]);
  const lastPurchaseCount = useRef(replacement.purchaseCount);
  useEffect(() => {
    if (lastPurchaseCount.current !== replacement.purchaseCount) {
      lastPurchaseCount.current = replacement.purchaseCount;
      void loadRoster();
    }
  }, [loadRoster, replacement.purchaseCount]);

  useEffect(() => {
    if (!canEdit || isAdmin || !team) {
      return;
    }
    setAdminTeamId(team.id);
    setAdminTeam(team);
  }, [canEdit, isAdmin, team]);

  const loadHistory = useCallback(async () => {
    setHistoryError(null);
    setSnapshotError(null);
    if (!canView || !activeLeagueId || !accessToken) {
      setHistory(null);
      setSnapshots([]);
      setSnapshotDetail(null);
      return;
    }
    setHistoryLoading(true);
    try {
      const historyPromise =
        isAdmin && adminTeamId
          ? fetchTeamRosterHistoryForAdmin(accessToken, activeLeagueId, adminTeamId)
          : fetchMyRosterHistory(accessToken, activeLeagueId);
      const [nextHistory, nextSnapshots] = await Promise.all([
        historyPromise,
        fetchRosterTurnSnapshots(accessToken, activeLeagueId),
      ]);
      setHistory(nextHistory);
      setSnapshots(nextSnapshots);
      const preferred = nextSnapshots.at(-1);
      if (preferred) {
        setSnapshotRound(String(preferred.roundNumber));
        const detail = await fetchRosterTurnSnapshot(
          accessToken,
          activeLeagueId,
          preferred.roundNumber,
          isAdmin && adminTeamId ? { teamId: adminTeamId } : undefined,
        );
        setSnapshotDetail(detail);
      } else {
        setSnapshotDetail(null);
      }
    } catch (error) {
      setHistory(null);
      setSnapshots([]);
      setSnapshotDetail(null);
      setHistoryError(getApiErrorMessage(error, "Impossibile caricare lo storico rosa."));
    } finally {
      setHistoryLoading(false);
    }
  }, [accessToken, activeLeagueId, adminTeamId, canView, isAdmin]);

  useEffect(() => {
    if (pageSection !== "storico") {
      return;
    }
    void loadHistory();
  }, [loadHistory, pageSection]);

  const onCreateSnapshot = async () => {
    setSnapshotError(null);
    setSnapshotMessage(null);
    const roundNumber = Number(snapshotRound);
    if (!Number.isInteger(roundNumber) || roundNumber < 1) {
      setSnapshotError("Indica un numero di turno valido (≥ 1).");
      return;
    }
    if (!activeLeagueId || !accessToken) {
      setSnapshotError("Sessione o lega non disponibile.");
      return;
    }
    setSnapshotBusy(true);
    try {
      const detail = await createRosterTurnSnapshot(accessToken, activeLeagueId, { roundNumber });
      setSnapshotDetail(detail);
      setSnapshotMessage(
        detail.created
          ? `Snapshot turno ${roundNumber} creato.`
          : `Snapshot turno ${roundNumber} già presente.`,
      );
      setSnapshots(await fetchRosterTurnSnapshots(accessToken, activeLeagueId));
    } catch (error) {
      setSnapshotError(getApiErrorMessage(error, "Impossibile creare lo snapshot."));
    } finally {
      setSnapshotBusy(false);
    }
  };

  const onEnsureTeams = async () => {
    setEnsureMessage(null);
    setEnsureError(null);
    if (!activeLeagueId || !accessToken) {
      setEnsureError("Sessione o lega non disponibile.");
      return;
    }
    setEnsuring(true);
    try {
      const result = await ensureFantasyTeams(accessToken, activeLeagueId);
      setEnsureMessage(
        `Squadre aggiornate: ${result.created} create, ${result.existing} già presenti.`,
      );
      setLeagueTeams(result.teams);
      await loadRoster({ silent: true });
      await loadEditContext(result.teams[0]?.id);
    } catch (error) {
      setEnsureError(getApiErrorMessage(error, "Impossibile creare le squadre."));
    } finally {
      setEnsuring(false);
    }
  };

  const onAssignRandomAiRoster = async () => {
    setRandomAiMessage(null);
    setRandomAiError(null);
    const targetId = adminTeamId || viewedTeam?.id;
    const resolvedTarget =
      (targetId ? teamDetails.find((row) => row.id === targetId) : null) ??
      adminTeam ??
      viewedTeam;
    if (!resolvedTarget || resolvedTarget.userType !== "ai") {
      setRandomAiError("Seleziona una squadra di un fantallenatore IA.");
      return;
    }
    if (resolvedTarget.filledSlots >= resolvedTarget.rosterSize) {
      setRandomAiMessage("La rosa del fantallenatore IA è già completa.");
      return;
    }
    if (!activeLeagueId || !accessToken) {
      setRandomAiError("Sessione o lega non disponibile.");
      return;
    }
    setRandomAiBusy(true);
    try {
      const updated = await assignRandomAiRoster(accessToken, activeLeagueId, resolvedTarget.id);
      setAdminTeam(updated);
      setTeamDetails((current) => current.map((row) => (row.id === updated.id ? updated : row)));
      setLeagueTeams((current) =>
        current.map((row) =>
          row.id === updated.id
            ? {
                ...row,
                filledSlots: updated.filledSlots,
                compositionStatus: updated.compositionStatus,
                userType: updated.userType,
              }
            : row,
        ),
      );
      setRandomAiMessage(`Rosa random assegnata: ${updated.filledSlots}/${updated.rosterSize} giocatori.`);
      await loadEditContext(updated.id);
      await refreshViewedCredits();
    } catch (error) {
      setRandomAiError(getApiErrorMessage(error, "Impossibile assegnare la rosa random."));
    } finally {
      setRandomAiBusy(false);
    }
  };

  const shareExcel = async (buffer: ArrayBuffer, filename: string) => {
    const FileSystem = await import("expo-file-system");
    const Sharing = await import("expo-sharing");
    const file = new FileSystem.File(FileSystem.Paths.cache, filename);
    if (file.exists) {
      file.delete();
    }
    file.create();
    await file.write(new Uint8Array(buffer));
    const canShare = await Sharing.isAvailableAsync();
    if (!canShare) {
      setCsvMessage(`File pronto: ${filename}`);
      return;
    }
    await Sharing.shareAsync(file.uri, {
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      UTI: "org.openxmlformats.spreadsheetml.sheet",
      dialogTitle: filename,
    });
  };

  const onDownloadExcelTemplate = async () => {
    setCsvError(null);
    setCsvMessage(null);
    if (!activeLeagueId || !accessToken) {
      setCsvError("Sessione o lega non disponibile.");
      return;
    }
    setCsvBusy(true);
    try {
      const buffer = await downloadRosterExcelTemplate(accessToken, activeLeagueId);
      await shareExcel(buffer, "fantappero-import-rosa.xlsx");
      setCsvMessage("Modello Excel pronto.");
    } catch (error) {
      setCsvError(getApiErrorMessage(error, "Impossibile scaricare il modello Excel."));
    } finally {
      setCsvBusy(false);
    }
  };

  const onExportRosters = async () => {
    setCsvError(null);
    setCsvMessage(null);
    if (!activeLeagueId || !accessToken) {
      setCsvError("Sessione o lega non disponibile.");
      return;
    }
    if (!adminTeamId) {
      setCsvError("Seleziona la squadra da esportare.");
      return;
    }
    setCsvBusy(true);
    try {
      const buffer = await downloadRosterExcelExport(accessToken, activeLeagueId, adminTeamId);
      await shareExcel(buffer, "fantappero-rose.xlsx");
      setCsvMessage("Rosa esportata in Excel.");
    } catch (error) {
      setCsvError(getApiErrorMessage(error, "Impossibile esportare la rosa."));
    } finally {
      setCsvBusy(false);
    }
  };

  const onExportAllRosters = async () => {
    setCsvError(null);
    setCsvMessage(null);
    if (!activeLeagueId || !accessToken) {
      setCsvError("Sessione o lega non disponibile.");
      return;
    }
    setCsvBusy(true);
    try {
      const buffer = await downloadAllRostersExcelExport(accessToken, activeLeagueId);
      await shareExcel(buffer, "fantappero-rose-lega.xlsx");
      setCsvMessage("Rose di tutta la lega esportate in Excel.");
    } catch (error) {
      setCsvError(getApiErrorMessage(error, "Impossibile esportare le rose della lega."));
    } finally {
      setCsvBusy(false);
    }
  };

  const onPickExcel = async () => {
    setCsvError(null);
    setCsvMessage(null);
    setCsvPreview(null);
    setCsvResolutions({});
    if (!activeLeagueId || !accessToken) {
      setCsvError("Sessione o lega non disponibile.");
      return;
    }
    if (!adminTeamId) {
      setCsvError("Seleziona la squadra da importare.");
      return;
    }
    try {
      const DocumentPicker = await import("expo-document-picker");
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-excel",
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets[0]) {
        return;
      }
      const asset = picked.assets[0];
      setCsvBusy(true);
      const preview = await previewRosterCsvImport(
        accessToken,
        activeLeagueId,
        {
          uri: asset.uri,
          name: asset.name || "rose.xlsx",
          type:
            asset.mimeType || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
        adminTeamId,
      );
      setCsvPreview(preview);
      if (preview.errorCount > 0) {
        setCsvError("Anteprima con errori: correggi il file Excel.");
      }
    } catch (error) {
      setCsvError(getApiErrorMessage(error, "Impossibile elaborare il file Excel."));
    } finally {
      setCsvBusy(false);
    }
  };

  const onPickBulkExcel = async () => {
    setCsvError(null);
    setCsvMessage(null);
    setCsvPreview(null);
    setCsvResolutions({});
    if (!activeLeagueId || !accessToken) {
      setCsvError("Sessione o lega non disponibile.");
      return;
    }
    try {
      const DocumentPicker = await import("expo-document-picker");
      const picked = await DocumentPicker.getDocumentAsync({
        type: [
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-excel",
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets[0]) {
        return;
      }
      const asset = picked.assets[0];
      setCsvBusy(true);
      const preview = await previewBulkRosterImport(accessToken, activeLeagueId, {
        uri: asset.uri,
        name: asset.name || "rose.xlsx",
        type:
          asset.mimeType || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      setCsvPreview(preview);
      if (preview.errorCount > 0) {
        setCsvError("Anteprima con errori: correggi il file Excel.");
      }
    } catch (error) {
      setCsvError(getApiErrorMessage(error, "Impossibile elaborare il file Excel."));
    } finally {
      setCsvBusy(false);
    }
  };

  const onConfirmCsvImport = async () => {
    setCsvError(null);
    setCsvMessage(null);
    if (!csvPreview || !activeLeagueId || !accessToken) {
      setCsvError("Importa prima un file Excel.");
      return;
    }
    setCsvBusy(true);
    try {
      const result = await confirmRosterCsvImport(
        accessToken,
        activeLeagueId,
        csvPreview.importId,
        // Il calciatore scelto per ogni nome ambiguo (prima l'app mandava sempre []).
        { resolutions: csvResolutionPayload(csvResolutions) },
      );
      setCsvMessage(
        `Import completato: ${result.assignedCount} assegnazioni su ${result.teamsTouched} squadre.`,
      );
      setCsvPreview(null);
      setCsvResolutions({});
      await loadRoster({ silent: true });
      await loadEditContext(adminTeamId || undefined);
    } catch (error) {
      setCsvError(getApiErrorMessage(error, "Impossibile confermare l'import Excel."));
    } finally {
      setCsvBusy(false);
    }
  };

  const onSelectAdminTeam = (teamId: string) => {
    setAdminTeamId(teamId);
    setAdminMessage(null);
    setAdminError(null);
    setAdjustMessage(null);
    setAdjustError(null);
    setAdminTeam(teamDetails.find((row) => row.id === teamId) ?? null);
    if (!accessToken || !activeLeagueId) {
      return;
    }
    void (async () => {
      try {
        const result = await fetchFantasyTeamCreditsForAdmin(accessToken, activeLeagueId, teamId);
        applyLedgerResult(result);
        if (!teamDetails.some((row) => row.id === teamId)) {
          const fetched = await fetchFantasyTeamForAdmin(accessToken, activeLeagueId, teamId);
          setAdminTeam(fetched);
          setTeamDetails((current) =>
            current.some((row) => row.id === fetched.id)
              ? current.map((row) => (row.id === fetched.id ? fetched : row))
              : [...current, fetched],
          );
        }
      } catch {
        // Keep previous credits if switch fails.
      }
    })();
  };

  /** Assegna dal listone; in caso di rifiuto restituisce il motivo, che la riga mostra sotto di sé. */
  const onAssignAthlete = async (athleteId: string, creditsInput: number): Promise<string | null> => {
    setAdminMessage(null);
    setAdminError(null);
    const refuse = (message: string) => {
      setAdminError(message);
      return message;
    };
    if (!activeLeagueId || !accessToken || !targetTeamId || !targetTeam) {
      return refuse("Sessione o squadra non disponibile.");
    }
    const emptySlot = emptySlots[0];
    if (!emptySlot) {
      return refuse("Nessuno slot libero sulla squadra selezionata.");
    }
    if (ownership.has(athleteId)) {
      return refuse("Il calciatore appartiene già a una squadra di questa lega.");
    }
    const credits = creditsInput;
    // Partecipante almeno 1 credito, amministratore anche 0 (come il backend).
    const minimum = manualAddMinimum(isAdmin);
    if (!Number.isFinite(credits) || credits < minimum) {
      return refuse(`Inserisci crediti acquisto validi (minimo ${minimum}).`);
    }
    const athlete = listone.find((entry) => entry.athleteId === athleteId);
    const previousTeam = targetTeam;
    applyTeamUpdate(
      teamWithAssignedAthlete(previousTeam, emptySlot.slotIndex, athlete, athleteId, credits),
    );
    setAdminBusy(true);
    try {
      const updated = await assignRosterSlot(
        accessToken,
        activeLeagueId,
        targetTeamId,
        emptySlot.slotIndex,
        { athleteId, purchaseCredits: credits },
      );
      applyTeamUpdate(updated);
      await refreshViewedCredits();
      setAdminMessage(`Assegnato a slot ${emptySlot.slotIndex + 1}.`);
      return null;
    } catch (error) {
      applyTeamUpdate(previousTeam);
      void loadRoster({ silent: true });
      // Quota del ruolo superata: stesso testo dell'avviso del listone (contracts).
      const teamName = isAdmin && previousTeam.id !== team?.id ? previousTeam.name : null;
      return refuse(
        roleQuotaErrorMessage(error, athlete?.effectiveRole, rosterRoleQuota(previousTeam), { teamName }) ??
          getApiErrorMessage(error, "Impossibile assegnare il calciatore."),
      );
    } finally {
      setAdminBusy(false);
    }
  };

  const onUpdatePurchaseCredits = async (
    slotIndex: number,
    athleteId: string,
    purchaseCredits: number,
  ) => {
    setAdminMessage(null);
    setAdminError(null);
    if (!activeLeagueId || !accessToken || !targetTeamId || !targetTeam) {
      setAdminError("Sessione o squadra non disponibile.");
      return;
    }
    if (!Number.isFinite(purchaseCredits) || purchaseCredits < 0) {
      setAdminError("Inserisci un prezzo di acquisto valido (minimo 0).");
      return;
    }
    setAdminBusy(true);
    try {
      const updated = await assignRosterSlot(
        accessToken,
        activeLeagueId,
        targetTeamId,
        slotIndex,
        { athleteId, purchaseCredits },
      );
      applyTeamUpdate(updated);
      await refreshViewedCredits();
      setAdminMessage(`Prezzo di acquisto aggiornato a ${purchaseCredits} crediti.`);
    } catch (error) {
      setAdminError(getApiErrorMessage(error, "Impossibile aggiornare il prezzo di acquisto."));
    } finally {
      setAdminBusy(false);
    }
  };

  const onReleaseAthlete = async (athleteId: string) => {
    setAdminMessage(null);
    setAdminError(null);
    const owner = ownership.get(athleteId);
    if (!owner) {
      setAdminError("Il calciatore non risulta in rosa.");
      return;
    }
    if (!canReleaseAthlete(owner.teamId)) {
      setAdminError("Non puoi rimuovere calciatori di altre squadre.");
      return;
    }
    if (!activeLeagueId || !accessToken) {
      setAdminError("Sessione o lega non disponibile.");
      return;
    }
    const previousTeam =
      teamDetails.find((row) => row.id === owner.teamId) ??
      (team?.id === owner.teamId ? team : null) ??
      (adminTeam?.id === owner.teamId ? adminTeam : null);
    if (previousTeam) {
      applyTeamUpdate(teamWithReleasedAthlete(previousTeam, owner.slotIndex));
    }
    setAdminBusy(true);
    try {
      const updated = await releaseRosterSlot(
        accessToken,
        activeLeagueId,
        owner.teamId,
        owner.slotIndex,
      );
      applyTeamUpdate(updated);
      await refreshViewedCredits();
      setAdminMessage(`Rimosso da ${owner.teamName}.`);
    } catch (error) {
      if (previousTeam) {
        applyTeamUpdate(previousTeam);
      }
      setAdminError(getApiErrorMessage(error, "Impossibile liberare lo slot."));
      void loadRoster({ silent: true });
    } finally {
      setAdminBusy(false);
    }
  };

  // «Rimuovi» (trascinamento a sinistra o dal listone): prima conferma, con i crediti che tornano
  // (giro mercato dell'8/12: lo svincolo partiva subito, senza dire il rimborso).
  const requestReleaseAthlete = async (athleteId: string) => {
    if (!ownership.get(athleteId)) {
      void onReleaseAthlete(athleteId);
      return;
    }
    setAdminMessage(null);
    setAdminError(null);
    // L'allenatore riprende la percentuale del regolamento: la si legge prima di chiedere conferma.
    let percent: number | null = null;
    if (!isAdmin && accessToken && activeLeagueId) {
      try {
        const detail = await fetchLeague(accessToken, activeLeagueId);
        percent = detail.rules?.voluntaryReleaseRefundPercent ?? null;
      } catch {
        percent = null;
      }
    }
    setReleaseRefundPercent(percent);
    setReleaseTargetId(athleteId);
  };
  const releaseSlot = releaseTargetId
    ? [team, adminTeam, ...teamDetails]
        .flatMap((row) => row?.slots ?? [])
        .find((row) => row.athleteId === releaseTargetId)
    : undefined;
  const releaseConfirmCopy = releaseTargetId
    ? releaseSlotConfirmation({
        athleteName: releaseSlot?.athleteName ?? "il calciatore",
        teamName: ownership.get(releaseTargetId)?.teamName,
        purchaseCredits: releaseSlot?.purchaseCredits,
        asAdmin: isAdmin,
        refundPercent: releaseRefundPercent,
      })
    : null;

  const onAdminAdjust = async () => {
    setAdjustMessage(null);
    setAdjustError(null);
    const adjustTeamId = adminTeamId || team?.id;
    if (!activeLeagueId || !accessToken || !adjustTeamId) {
      setAdjustError("Sessione o squadra non disponibile.");
      return;
    }
    const amount = Number.parseInt(adjustAmount, 10);
    if (!Number.isFinite(amount) || amount === 0) {
      setAdjustError("Inserisci un importo diverso da zero.");
      return;
    }
    setAdjusting(true);
    try {
      const result = await postAdminCreditMovement(accessToken, activeLeagueId, {
        fantasyTeamId: adjustTeamId,
        amount,
        transactionId: `admin:${adjustTeamId}:${Date.now()}`,
        note: adjustNote.trim() || null,
      });
      applyLedgerResult(result);
      setAdjustMessage(`Movimento registrato. Nuovo saldo: ${result.balance} crediti.`);
    } catch (error) {
      setAdjustError(getApiErrorMessage(error, "Impossibile registrare il movimento."));
    } finally {
      setAdjusting(false);
    }
  };

  const filledSlots = useMemo(
    () => viewedTeam?.slots.filter((slot) => slot.athleteId) ?? [],
    [viewedTeam?.slots],
  );
  const filledByRole = useMemo(() => {
    const groups: Record<FantasyRole | "unknown", typeof filledSlots> = {
      P: [],
      D: [],
      C: [],
      A: [],
      unknown: [],
    };
    for (const slot of filledSlots) {
      if (slot.role === "P" || slot.role === "D" || slot.role === "C" || slot.role === "A") {
        groups[slot.role].push(slot);
      } else {
        groups.unknown.push(slot);
      }
    }
    return groups;
  }, [filledSlots]);
  const isEmpty = Boolean(viewedTeam && viewedTeam.filledSlots === 0);
  const hasLedger = Boolean(ledger && ledger.entries.length > 0);
  const ledgerEntriesNewestFirst = useMemo(
    () => (ledger ? sortLedgerNewestFirst(ledger.entries) : []),
    [ledger],
  );
  const ledgerPageCount = Math.max(1, Math.ceil(ledgerEntriesNewestFirst.length / LEDGER_PAGE_SIZE));
  const safeLedgerPage = Math.min(ledgerPage, ledgerPageCount - 1);
  const pagedLedgerEntries = ledgerEntriesNewestFirst.slice(
    safeLedgerPage * LEDGER_PAGE_SIZE,
    safeLedgerPage * LEDGER_PAGE_SIZE + LEDGER_PAGE_SIZE,
  );

  return (
    <PageContainer
      title="Rosa"
      header={<LeagueBreadcrumb trail={[{ label: "Rosa" }]} />}
      testID="screen-roster"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      <ScreenTabs
        items={MARKET_HUB_TABS}
        activeId="Roster"
        onSelect={(id) => navigation.navigate(id as keyof AppTabParamList)}
        testID="market-hub-tabs"
      />
      <MarketGateBar />
      {activeLeague ? null : <Text style={styles.meta}>Seleziona una lega dal selettore in alto.</Text>}
      {replacement.banner ? (
        <RosterShortfallBanner banner={replacement.banner} onChoose={replacement.open} />
      ) : underQuotaNotice ? (
        // Corsa Mercato del 25/11: rosa alla misura ma un ruolo sotto quota (solo un avviso).
        <RosterQuotaNotice text={underQuotaNotice} />
      ) : null}

      {!loading && canView && !loadError ? (
        <RosterSectionTabs pageSection={pageSection} onSelect={setPageSection} showListone={canEdit} />
      ) : null}

      {!loading && canView && !loadError && pageSection === "storico" ? (
        <RosterHistorySection
          historyLoading={historyLoading}
          historyError={historyError}
          history={history}
          snapshots={snapshots}
          snapshotDetail={snapshotDetail}
          snapshotRound={snapshotRound}
          onSnapshotRoundChange={setSnapshotRound}
          snapshotBusy={snapshotBusy}
          isAdmin={isAdmin}
          onCreateSnapshot={onCreateSnapshot}
          snapshotMessage={snapshotMessage}
          snapshotError={snapshotError}
          hasLedger={hasLedger}
          pagedLedgerEntries={pagedLedgerEntries}
          ledgerEntriesCount={ledgerEntriesNewestFirst.length}
          safeLedgerPage={safeLedgerPage}
          ledgerPageCount={ledgerPageCount}
          onLedgerPagePrev={() => setLedgerPage((page) => Math.max(0, page - 1))}
          onLedgerPageNext={() =>
            setLedgerPage((page) => Math.min(ledgerPageCount - 1, page + 1))
          }
        />
      ) : null}

      {pageSection === "rosa" && loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento rosa"
          message="Recupero giocatori e crediti…"
          testID="roster-loading"
        />
      ) : null}

      {pageSection === "rosa" && !loading && !canView ? (
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non hai i permessi per visualizzare la rosa."
          testID="roster-forbidden"
        />
      ) : null}

      {pageSection === "rosa" && !loading && canView && loadError ? (
        <View>
          <UiStatePanel
            state="error"
            title="Rosa non disponibile"
            message={loadError}
            testID="roster-error"
          />
          <Pressable style={styles.button} onPress={() => void loadRoster()}>
            <Text style={styles.buttonLabel}>Ricarica</Text>
          </Pressable>
        </View>
      ) : null}

      {pageSection === "rosa" && !loading && canView && !loadError && !activeLeagueId ? (
        <UiStatePanel
          state="empty"
          title="Nessuna lega attiva"
          message="Seleziona una lega per consultare la rosa."
          testID="roster-no-league"
        />
      ) : null}

      {pageSection !== "storico" && !loading && canView && !loadError && (viewedTeam || team) ? (
        <RosterCreditsPanel
          isAdmin={isAdmin}
          leagueTeams={leagueTeams}
          adminTeamId={adminTeamId}
          onSelectAdminTeam={onSelectAdminTeam}
          adminBusy={adminBusy}
          adjusting={adjusting}
          hasAdjustTarget={Boolean(adminTeamId || team)}
          credits={credits}
          adjustAmount={adjustAmount}
          onAdjustAmountChange={setAdjustAmount}
          adjustNote={adjustNote}
          onAdjustNoteChange={setAdjustNote}
          onAdminAdjust={onAdminAdjust}
          adjustMessage={adjustMessage}
          adjustError={adjustError}
          teamName={(viewedTeam ?? team)?.name ?? null}
          filledSlots={(viewedTeam ?? team)?.filledSlots ?? null}
          rosterSize={(viewedTeam ?? team)?.rosterSize ?? null}
          spent={((viewedTeam ?? team)?.slots ?? []).reduce((sum, slot) => sum + (slot.athleteId ? (slot.purchaseCredits ?? 0) : 0), 0)}
          leagueName={activeLeague?.name ?? null}
        />
      ) : null}

      {pageSection === "listone" && isAdmin && canView && !loading ? (
        <>
          <RosterCsvImportCard
            csvBusy={csvBusy}
            adminTeamName={adminTeam?.name}
            onDownloadTemplate={onDownloadExcelTemplate}
            onExportRosters={onExportRosters}
            onExportAllRosters={onExportAllRosters}
            onPickExcel={onPickExcel}
            onPickBulkExcel={onPickBulkExcel}
            csvPreview={csvPreview}
            csvResolutions={csvResolutions}
            onCsvResolutionPress={(rowNumber, athleteId) =>
              setCsvResolutions((current) => toggleCsvResolution(current, rowNumber, athleteId))
            }
            onConfirmCsvImport={onConfirmCsvImport}
            csvMessage={csvMessage}
            csvError={csvError}
          />

          <RosterAdminToolsPanel
            ensuring={ensuring}
            randomAiBusy={randomAiBusy}
            onEnsureTeams={onEnsureTeams}
            leagueTeams={leagueTeams}
            adminOrViewedTeam={adminTeam ?? viewedTeam}
            onAssignRandomAiRoster={onAssignRandomAiRoster}
            ensureMessage={ensureMessage}
            ensureError={ensureError}
            randomAiMessage={randomAiMessage}
            randomAiError={randomAiError}
          />
        </>
      ) : null}

      {pageSection === "rosa" && !loading && canView && !loadError && viewedTeam && isEmpty ? (
        <RosterEmptyState viewedTeam={viewedTeam} onGoAuction={() => navigation.navigate("Auction")} />
      ) : null}

      {pageSection === "rosa" && !loading && canView && !loadError && viewedTeam && !isEmpty ? (
        <RosterFilledSummary
          viewedTeam={viewedTeam}
          filledByRole={filledByRole}
          canEdit={canEdit}
          adminBusy={adminBusy || rosterLocked}
          onReleaseAthlete={requestReleaseAthlete}
          onUpdatePurchaseCredits={onUpdatePurchaseCredits}
        />
      ) : null}

      {pageSection === "listone" && canEdit && canView ? (
        <RosterAdminManualCard
          isAdmin={isAdmin}
          leagueTeams={leagueTeams}
          targetTeam={targetTeam}
          ownTeamId={team?.id ?? null}
          emptySlotsCount={emptySlots.length}
          listone={listone}
          listoneQuery={listoneQuery}
          onListoneQueryChange={setListoneQuery}
          ownership={ownership}
          canReleaseAthlete={canReleaseAthlete}
          adminBusy={adminBusy || rosterLocked}
          onReleaseAthlete={requestReleaseAthlete}
          onAssignAthlete={onAssignAthlete}
          onSelectTargetTeam={onSelectAdminTeam}
          adminMessage={adminMessage}
          adminError={adminError}
          remainingCredits={credits && targetTeam && credits.fantasyTeamId === targetTeam.id ? credits.balance : null}
        />
      ) : null}
      <ConfirmDialog
        copy={releaseConfirmCopy}
        destructive
        busy={adminBusy}
        onCancel={() => setReleaseTargetId(null)}
        onConfirm={() => {
          const athleteId = releaseTargetId;
          setReleaseTargetId(null);
          if (athleteId) {
            void onReleaseAthlete(athleteId);
          }
        }}
        testID="roster-release-confirm-dialog"
      />
    </PageContainer>
  );
}

function teamWithAssignedAthlete(
  team: FantasyTeam,
  slotIndex: number,
  athlete: LeagueListoneEntry | undefined,
  athleteId: string,
  purchaseCredits: number,
): FantasyTeam {
  const updated: FantasyTeam = {
    ...team,
    slots: team.slots.map((slot) =>
      slot.slotIndex === slotIndex
        ? {
            ...slot,
            athleteId,
            athleteName: athlete?.canonicalName ?? "Calciatore",
            clubName: athlete?.clubName ?? null,
            role: athlete?.effectiveRole ?? null,
            purchaseCredits,
          }
        : slot,
    ),
  };
  updated.filledSlots = updated.slots.filter((slot) => slot.athleteId).length;
  return updated;
}

function teamWithReleasedAthlete(team: FantasyTeam, slotIndex: number): FantasyTeam {
  const updated: FantasyTeam = {
    ...team,
    slots: team.slots.map((slot) =>
      slot.slotIndex === slotIndex
        ? {
            ...slot,
            athleteId: null,
            athleteName: null,
            clubName: null,
            role: null,
            purchaseCredits: null,
          }
        : slot,
    ),
  };
  updated.filledSlots = updated.slots.filter((slot) => slot.athleteId).length;
  return updated;
}
