import type {
  FantasyTeam,
  FantasyTeamSummary,
  LeagueListoneEntry,
  MarketReleasePreview,
  MarketReleaseReason,
  RosterOccupancyEntry,
  TeamRosterPlayer,
} from "@fantappero/contracts";
import { useNavigation, useRoute, type NavigationProp, type RouteProp } from "@react-navigation/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  fetchFantasyTeams,
  fetchLeagueListone,
  fetchMyCredits,
  fetchMyFantasyTeam,
  fetchRosterOccupancy,
  fetchTeamPlayersForTrade,
} from "../api/leagues";
import { applyVoluntaryRelease, previewTradeProposal, previewVoluntaryRelease } from "../api/market";
import { tradeAfterNotice, tradeProposeConfirmCopy, type TradeAfterNotice } from "@fantappero/contracts";
import { TradeShortfallConfirmSheet } from "../market/TradeShortfall";
import { tradePreviewDraft } from "../market/tradeNoticeFlow";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { ScreenTabs } from "../components/ScreenTabs";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { PageContainer } from "../layout/PageContainer";
import { marketUiStyles as styles } from "../market/marketUiStyles";
import { useMarketGate } from "../market/useMarketGate";
import { useMarketHistory } from "../market/useMarketHistory";
import { useTradeFlow } from "../market/useTradeFlow";
import { MARKET_HUB_TABS } from "../navigation/marketHubTabs";
import type { AppTabParamList } from "../navigation/types";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { MarketHistorySection } from "./market/MarketHistorySection";
import { MarketReleaseSection } from "./market/MarketReleaseSection";
import { MarketTradeCreateForm, type TradeAthleteMeta } from "./market/MarketTradeCreateForm";
import { MarketTradeList } from "./market/MarketTradeList";

const SHOW_VOLUNTARY_RELEASE = false;
const SHOW_MARKET_HISTORY = false;

/**
 * Scambi (ex "Mercato"): proposte di scambio tra squadre (EP08-05/06/07).
 *
 * Svincolo volontario e storico mercato sono nascosti (`SHOW_VOLUNTARY_RELEASE`,
 * `SHOW_MARKET_HISTORY`) — stessa decisione applicata al web, mai propagata al
 * mobile fino ad ora (ADR-0006). Stato, handler ed endpoint restano nel codice.
 */
export function MarketScreen() {
  const navigation = useNavigation<NavigationProp<AppTabParamList>>();
  const route = useRoute<RouteProp<AppTabParamList, "Market">>();
  const { can, accessToken, activeLeagueId } = useAuthSession();
  const canManageMarket = can(["market:manage"]);
  // Decisione del 20/11: a lega non al completo gli scambi sono fermi (proporre, accettare,
  // approvare); il banner dice perché invece di lasciar fallire le azioni.
  // Decisione del 21/11: a turno in corso gli scambi sono fermi per tutti («Mercato fermo:
  // turno in corso»).
  const { leagueFull, roundInProgress, blockedNotice, closedTitle } = useMarketGate();
  const tradesLocked = !leagueFull || roundInProgress;
  // Apertura da una notifica di scambio (vedi notificationDestination.ts).
  const highlightedProposalId = route.params?.scambio ?? null;

  const [team, setTeam] = useState<FantasyTeam | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [teams, setTeams] = useState<FantasyTeamSummary[]>([]);
  const [occupancy, setOccupancy] = useState<RosterOccupancyEntry[]>([]);
  const [listoneEntries, setListoneEntries] = useState<LeagueListoneEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadTeam = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    if (!activeLeagueId) {
      setLoading(false);
      setTeam(null);
      setLoadError(null);
      return;
    }
    if (!accessToken) {
      setLoading(false);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    if (!silent) {
      setLoading(true);
      setLoadError(null);
    }
    try {
      const [myTeam, credits, allTeams, allOccupancy, listone] = await Promise.all([
        fetchMyFantasyTeam(accessToken, activeLeagueId),
        fetchMyCredits(accessToken, activeLeagueId).catch(() => null),
        fetchFantasyTeams(accessToken, activeLeagueId).catch(() => []),
        fetchRosterOccupancy(accessToken, activeLeagueId).catch(() => []),
        fetchLeagueListone(accessToken, activeLeagueId).catch(() => []),
      ]);
      setTeam(myTeam);
      if (credits) {
        setBalance(credits.balance);
      }
      setTeams(allTeams);
      setOccupancy(allOccupancy);
      setListoneEntries(listone);
    } catch (error) {
      if (!silent) {
        setTeam(null);
        setLoadError(getApiErrorMessage(error, "Impossibile caricare la rosa."));
      }
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeLeagueId]);

  const { refreshing, onRefresh } = useScreenData(loadTeam);

  const athleteNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of listoneEntries) {
      map.set(entry.athleteId, entry.canonicalName);
    }
    return map;
  }, [listoneEntries]);

  const athleteMeta = useMemo(() => {
    const map = new Map<string, TradeAthleteMeta>();
    for (const entry of listoneEntries) {
      // Valore e media stagionale dal listone (1.3), accanto a ogni giocatore della proposta.
      map.set(entry.athleteId, {
        role: entry.effectiveRole ?? null,
        club: entry.clubName ?? null,
        marketValue: entry.marketValue,
        seasonAverage: entry.seasonAverage,
      });
    }
    for (const slot of team?.slots ?? []) {
      if (slot.athleteId && !map.has(slot.athleteId)) {
        map.set(slot.athleteId, { role: slot.role ?? null, club: slot.clubName ?? null });
      }
    }
    return map;
  }, [listoneEntries, team]);

  const otherTeams = useMemo(() => teams.filter((row) => row.id !== team?.id), [teams, team]);

  const trade = useTradeFlow({
    leagueId: activeLeagueId,
    accessToken,
    active: true,
    // Accettare/controproporre uno scambio può spostare crediti e calciatori:
    // ricarica saldo e rosa così restano aggiornati subito.
    onBalanceAffectingAction: () => void loadTeam({ silent: true }),
  });
  const [showForm, setShowForm] = useState(false);
  // "accepted" e "countered" sono già stati finali — vedi la stessa nota in
  // MarketTradeList.tsx.
  const openStatuses = ["proposed", "pending_approval"];
  const pendingForMe = trade.proposals.filter(
    (row) => row.recipientTeamId === team?.id && row.status === "proposed" && !row.awaitingCredits,
  ).length;
  const awaitingCreditsForMe = trade.proposals.filter(
    (row) => row.recipientTeamId === team?.id && row.status === "proposed" && row.awaitingCredits === true,
  ).length;
  // Stesse 4 statistiche del web (Crediti residui / Da gestire / Inviate in
  // corso / Scambi conclusi), per non mostrare numeri diversi tra le piattaforme.
  const sentOpenCount = trade.proposals.filter(
    (row) => row.proposerTeamId === team?.id && openStatuses.includes(row.status),
  ).length;
  // Solo gli scambi davvero eseguiti (accettati senza approvazione o approvati), come sul web.
  const doneCount = trade.proposals.filter(
    (row) => row.status === "accepted" || row.status === "executed",
  ).length;
  const toApproveCount = trade.proposals.filter((row) => row.status === "pending_approval").length;
  const history = useMarketHistory({ leagueId: activeLeagueId, accessToken, active: true });

  const ownedSlots = useMemo(
    () => (team?.slots ?? []).filter((slot) => slot.athleteId !== null),
    [team],
  );

  const slotOptions = useMemo(
    () =>
      ownedSlots.map((slot) => ({
        value: String(slot.slotIndex),
        label: `${slot.athleteName} (${slot.purchaseCredits ?? 0} crediti)`,
      })),
    [ownedSlots],
  );

  // -- Svincolo volontario (EP08-04) -------------------------------------------

  const [selectedSlotIndex, setSelectedSlotIndex] = useState("");
  const [reason, setReason] = useState<MarketReleaseReason>("voluntary");
  const [preview, setPreview] = useState<MarketReleasePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applySuccess, setApplySuccess] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  async function handlePreview() {
    if (!activeLeagueId || selectedSlotIndex === "") {
      return;
    }
    if (!accessToken) {
      setPreviewError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    setPreview(null);
    setApplySuccess(null);
    try {
      const result = await previewVoluntaryRelease(
        accessToken,
        activeLeagueId,
        Number(selectedSlotIndex),
        reason,
      );
      setPreview(result);
    } catch (error) {
      setPreviewError(getApiErrorMessage(error, "Impossibile calcolare il rimborso."));
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleApply() {
    if (!activeLeagueId || selectedSlotIndex === "") {
      return;
    }
    if (!accessToken) {
      setApplyError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setApplying(true);
    setApplyError(null);
    try {
      const result = await applyVoluntaryRelease(
        accessToken,
        activeLeagueId,
        Number(selectedSlotIndex),
        reason,
        preview?.athleteId,
      );
      setBalance(result.balance);
      setApplySuccess(`${result.athleteName} svincolato: rimborsati ${result.refundCredits} crediti.`);
      setPreview(null);
      setSelectedSlotIndex("");
      await loadTeam();
    } catch (error) {
      setApplyError(getApiErrorMessage(error, "Impossibile completare lo svincolo."));
    } finally {
      setApplying(false);
    }
  }

  // -- Scambi tra partecipanti (EP08-05/06) ------------------------------------

  const [recipientTeamId, setRecipientTeamId] = useState("");
  const [recipientPlayers, setRecipientPlayers] = useState<TeamRosterPlayer[]>([]);
  const [recipientRosterLoading, setRecipientRosterLoading] = useState(false);
  const [recipientRosterError, setRecipientRosterError] = useState<string | null>(null);
  const [offeredAthleteIds, setOfferedAthleteIds] = useState<string[]>([]);
  const [requestedAthleteIds, setRequestedAthleteIds] = useState<string[]>([]);
  // Un solo campo "Crediti" + verso (offri/chiedi): raramente si offre E si chiede
  // credito nella stessa proposta, avere due campi impilati era confusionario.
  const [creditsDirection, setCreditsDirection] = useState<"offer" | "request">("offer");
  const [creditsAmount, setCreditsAmount] = useState("0");
  const [expiresAt, setExpiresAt] = useState("");

  const recipientOptions = useMemo(
    () => otherTeams.map((row) => ({ value: row.id, label: row.name })),
    [otherTeams],
  );

  const loadRecipientRoster = useCallback(
    async (teamId: string) => {
      if (!teamId || !activeLeagueId) {
        setRecipientPlayers([]);
        setRecipientRosterLoading(false);
        setRecipientRosterError(null);
        return;
      }
      if (!accessToken) {
        setRecipientPlayers([]);
        setRecipientRosterError("Sessione non disponibile. Accedi di nuovo.");
        return;
      }
      setRecipientRosterLoading(true);
      setRecipientRosterError(null);
      try {
        const players = await fetchTeamPlayersForTrade(accessToken, activeLeagueId, teamId);
        setRecipientPlayers(players);
      } catch (error) {
        setRecipientPlayers([]);
        setRecipientRosterError(
          getApiErrorMessage(error, "Impossibile caricare la rosa della squadra selezionata."),
        );
      } finally {
        setRecipientRosterLoading(false);
      }
    },
    [accessToken, activeLeagueId],
  );

  function handleRecipientTeamIdChange(nextId: string) {
    setRecipientTeamId(nextId);
    setRequestedAthleteIds([]);
    void loadRecipientRoster(nextId);
  }

  function toggleAthleteId(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((row) => row !== id) : [...list, id];
  }

  function resetTradeForm() {
    setRecipientTeamId("");
    setRecipientPlayers([]);
    setRecipientRosterError(null);
    setOfferedAthleteIds([]);
    setRequestedAthleteIds([]);
    setCreditsDirection("offer");
    setCreditsAmount("0");
    setExpiresAt("");
  }

  // 1.5: chi propone uno scambio che lo lascerebbe sotto la misura della rosa lo vede prima di
  // inviarlo («Dopo lo scambio avrai 34/35»). Il server dice come resterebbe la rosa: anche i
  // crediti dopo lo scambio (se non bastano per il sostituto) e i ruoli che resterebbero sotto
  // quota con la rosa alla misura (corsa Mercato del 25/11).
  const [proposeConfirm, setProposeConfirm] = useState<{
    notice: TradeAfterNotice;
    submit: () => void;
  } | null>(null);
  const proposeCopy = tradeProposeConfirmCopy("propose");

  async function withShortfallCheck(submit: () => void) {
    const draft = tradePreviewDraft({
      recipientTeamId,
      offeredAthleteIds,
      requestedAthleteIds,
      direction: creditsDirection,
      amount: creditsAmount,
    });
    if (!draft || !accessToken || !activeLeagueId) {
      submit();
      return;
    }
    try {
      const preview = await previewTradeProposal(accessToken, activeLeagueId, draft);
      const notice = tradeAfterNotice(preview.proposerRosterAfter, "propose");
      if (notice) {
        setProposeConfirm({ notice, submit });
        return;
      }
    } catch {
      // Anteprima non disponibile: l'invio vero controlla comunque tutto.
    }
    submit();
  }

  function handleCreateProposal() {
    // La scadenza è facoltativa (come sul web): senza, la proposta resta valida
    // finché non viene decisa o annullata — non blocca più l'invio.
    if (ownedSlots.length === 0 || !recipientTeamId) {
      return;
    }
    let expiresIso: string | null = null;
    if (expiresAt.trim()) {
      const parsed = new Date(expiresAt.trim().replace(" ", "T"));
      if (Number.isNaN(parsed.getTime())) {
        return;
      }
      expiresIso = parsed.toISOString();
    }
    const credits = Number(creditsAmount) || 0;
    const body = {
      recipientTeamId,
      offeredAthleteIds,
      requestedAthleteIds,
      offeredCredits: creditsDirection === "offer" ? credits : 0,
      requestedCredits: creditsDirection === "request" ? credits : 0,
      expiresAt: expiresIso,
    };
    void withShortfallCheck(() => {
      void trade.createProposal(body).then((sent) => {
        // Con un errore del server (es. turno in corso) il form resta aperto, con quanto
        // compilato e il messaggio sopra «Invia proposta», come sul web (QA 20-21/11).
        if (sent) {
          resetTradeForm();
          setShowForm(false);
        }
      });
    });
  }

  useEffect(() => {
    if (!recipientTeamId) {
      return;
    }
    // Re-fetch if the active league changes while a recipient is selected.
    void loadRecipientRoster(recipientTeamId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLeagueId]);

  return (
    <PageContainer
      title="Scambi"
      header={<LeagueBreadcrumb trail={[{ label: "Scambi" }]} />}
      testID="screen-market"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      <ScreenTabs
        items={MARKET_HUB_TABS}
        activeId="Market"
        onSelect={(id) => navigation.navigate(id as keyof AppTabParamList)}
        testID="market-hub-tabs"
      />
      {blockedNotice ? (
        <UiStatePanel
          state="empty"
          title={closedTitle}
          message={blockedNotice}
          testID={roundInProgress ? "market-round-in-progress" : "market-not-full"}
        />
      ) : null}
      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento"
          message="Recupero la tua rosa…"
          testID="wireframe-market-loading"
        />
      ) : null}

      {!loading && loadError ? (
        <View style={styles.field}>
          <UiStatePanel
            state="error"
            title="Rosa non disponibile"
            message={loadError}
            testID="wireframe-market-error"
          />
          <Pressable style={styles.secondaryButton} onPress={() => void loadTeam()} testID="market-reload">
            <Text style={styles.secondaryButtonLabel}>Ricarica</Text>
          </Pressable>
        </View>
      ) : null}

      {!loading && !loadError && !activeLeagueId ? (
        <UiStatePanel
          state="empty"
          title="Nessuna lega selezionata"
          message="Scegli una lega per accedere al mercato."
          testID="wireframe-market-no-league"
        />
      ) : null}

      {SHOW_VOLUNTARY_RELEASE && !loading && !loadError && activeLeagueId ? (
        <MarketReleaseSection
          ownedSlots={ownedSlots}
          balance={balance}
          slotOptions={slotOptions}
          selectedSlotIndex={selectedSlotIndex}
          onSelectedSlotIndexChange={(value) => {
            setSelectedSlotIndex(value);
            setPreview(null);
            setApplySuccess(null);
          }}
          reason={reason}
          onReasonChange={(value) => {
            setReason(value);
            setPreview(null);
          }}
          onPreview={() => void handlePreview()}
          onApply={() => void handleApply()}
          previewLoading={previewLoading}
          applying={applying}
          preview={preview}
          previewError={previewError}
          applyError={applyError}
          applySuccess={applySuccess}
        />
      ) : null}

      {!loading && !loadError && activeLeagueId ? (
        <View style={{ gap: 12 }}>
          <View style={{ gap: 8 }} testID="market-trade-stats">
            <View style={styles.statRow}>
              <View style={styles.statTile}>
                <Text style={styles.heroLabel}>Crediti residui</Text>
                <Text style={styles.heroValue}>{balance ?? "—"}</Text>
              </View>
              <View style={styles.statTile}>
                <Text style={styles.heroLabel}>Da gestire</Text>
                <Text style={styles.heroValue}>{pendingForMe}</Text>
                {awaitingCreditsForMe > 0 ? (
                  <Text style={styles.heroLabel}>{`+ ${awaitingCreditsForMe} in attesa di crediti`}</Text>
                ) : null}
              </View>
            </View>
            {canManageMarket ? (
              <View style={styles.statRow}>
                <View style={styles.statTile} testID="market-trade-stat-to-approve">
                  <Text style={styles.heroLabel}>Da approvare</Text>
                  <Text style={styles.heroValue}>{toApproveCount}</Text>
                </View>
              </View>
            ) : null}
            <View style={styles.statRow}>
              <View style={styles.statTile}>
                <Text style={styles.heroLabel}>Inviate in corso</Text>
                <Text style={styles.heroValue}>{sentOpenCount}</Text>
              </View>
              <View style={styles.statTile}>
                <Text style={styles.heroLabel}>Scambi conclusi</Text>
                <Text style={styles.heroValue}>{doneCount}</Text>
              </View>
            </View>
          </View>
          <Pressable
            style={[styles.bigButton, tradesLocked && styles.disabled]}
            disabled={tradesLocked}
            onPress={() => setShowForm((value) => !value)}
            testID="market-trade-new-toggle"
          >
            <Text style={styles.bigButtonLabel}>{showForm ? "Chiudi" : "+ Nuova proposta"}</Text>
          </Pressable>
        </View>
      ) : null}

      {!loading && !loadError && activeLeagueId && showForm && !tradesLocked ? (
        <MarketTradeCreateForm
          recipientOptions={recipientOptions}
          recipientTeamId={recipientTeamId}
          onRecipientTeamIdChange={handleRecipientTeamIdChange}
          ownedSlots={ownedSlots}
          offeredAthleteIds={offeredAthleteIds}
          onToggleOffered={(id) => setOfferedAthleteIds((prev) => toggleAthleteId(prev, id))}
          recipientPlayers={recipientPlayers}
          recipientRosterLoading={recipientRosterLoading}
          recipientRosterError={recipientRosterError}
          onRetryRecipientRoster={() => void loadRecipientRoster(recipientTeamId)}
          requestedAthleteIds={requestedAthleteIds}
          onToggleRequested={(id) => setRequestedAthleteIds((prev) => toggleAthleteId(prev, id))}
          creditsDirection={creditsDirection}
          onCreditsDirectionChange={setCreditsDirection}
          creditsAmount={creditsAmount}
          onCreditsAmountChange={setCreditsAmount}
          expiresAt={expiresAt}
          onExpiresAtChange={setExpiresAt}
          createError={trade.createError}
          creating={trade.creating}
          onSubmit={handleCreateProposal}
          athleteMeta={athleteMeta}
        />
      ) : null}

      {activeLeagueId ? (
        <MarketTradeList
          trade={trade}
          selfTeamId={team?.id}
          selfTeamName={team?.name}
          teams={teams}
          occupancy={occupancy}
          highlightedProposalId={highlightedProposalId}
          athleteNameById={athleteNameById}
          ownedSlots={ownedSlots}
          canManageMarket={canManageMarket}
          athleteMeta={athleteMeta}
          locked={tradesLocked}
        />
      ) : null}

      {SHOW_MARKET_HISTORY && activeLeagueId ? (
        <MarketHistorySection history={history} teams={teams} />
      ) : null}
      <TradeShortfallConfirmSheet
        visible={proposeConfirm !== null}
        title={proposeCopy.title}
        notices={proposeConfirm ? [proposeConfirm.notice] : []}
        confirmLabel={proposeCopy.label}
        onCancel={() => setProposeConfirm(null)}
        onConfirm={() => {
          const pendingSubmit = proposeConfirm?.submit;
          setProposeConfirm(null);
          pendingSubmit?.();
        }}
        testID="market-trade-propose-shortfall"
      />
    </PageContainer>
  );
}
