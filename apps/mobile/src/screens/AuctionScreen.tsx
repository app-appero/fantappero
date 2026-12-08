import type { LeagueListoneEntry } from "@fantappero/contracts";
import { useCallback, useMemo, useState } from "react";
import { fetchLeagueListone, fetchMyCredits, fetchRosterOccupancy } from "../api/leagues";
import {
  closeAuctionSession,
  createAuctionSession,
  fetchAuctionSessions,
  fetchMyAuctionBids,
  resolveAuctionSession,
  submitAuctionBid,
  withdrawAuctionBid,
} from "../api/market";
import { useScreenData } from "../hooks/useScreenData";
import { parseLocalDateTimeInput } from "../market/dateTimeInput";
import { OFFER_MINIMUM_CREDITS, offerPrefillHint, pricePrefill, suggestedDraft } from "../market/pricePrefill";
import { useMarketGate } from "../market/useMarketGate";
import { useSuggestedDraft } from "../market/useSuggestedDraft";
import { useMarketSessionFlow } from "../market/useMarketSessionFlow";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { AuctionAdminPanel } from "./auction/AuctionAdminPanel";
import { AuctionBidPanel } from "./auction/AuctionBidPanel";
import { AuctionListone } from "./auction/AuctionListone";
import type { RoleTab } from "./auction/auctionListoneHelpers";

export type { RoleTab as AuctionRoleTab } from "./auction/auctionListoneHelpers";

/**
 * Asta a buste chiuse: gestione sessione admin, offerte e listone ufficiale
 * (EP08-01/02). Contenuto puro, senza PageContainer/ScreenTabs propri —
 * viene montato dentro la sotto-scheda "Buste chiuse" di `AuctionHubScreen`,
 * che lo rimonta (via `key`) per il pull-to-refresh condiviso.
 */
export function AuctionScreen() {
  const { can, accessToken, activeLeagueId, activeLeague } = useAuthSession();
  const canManageSession = can(["market:manage"]);
  // Aste solo a mercato attivo: interruttore acceso e lega al completo (decisione del 20/11).
  const { marketActive: marketOpen, blockedNotice, closedTitle } = useMarketGate();

  const [entries, setEntries] = useState<LeagueListoneEntry[]>([]);
  const [tab, setTab] = useState<RoleTab>("all");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [balance, setBalance] = useState<number | null>(null);
  const [ownedAthleteIds, setOwnedAthleteIds] = useState<Set<string>>(new Set());

  const loadListone = useCallback(async () => {
    if (!activeLeagueId) {
      setLoading(false);
      setEntries([]);
      setLoadError(null);
      return;
    }
    if (!accessToken) {
      setLoading(false);
      setEntries([]);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [rows, credits, occupancy] = await Promise.all([
        fetchLeagueListone(accessToken, activeLeagueId),
        fetchMyCredits(accessToken, activeLeagueId).catch(() => null),
        fetchRosterOccupancy(accessToken, activeLeagueId).catch(() => []),
      ]);
      setEntries(rows);
      setOwnedAthleteIds(new Set(occupancy.map((row) => row.athleteId)));
      if (credits) {
        setBalance(credits.balance);
      }
    } catch (error) {
      setEntries([]);
      setLoadError(getApiErrorMessage(error, "Impossibile caricare il listone."));
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeLeagueId]);

  useScreenData(loadListone);

  const flow = useMarketSessionFlow(
    {
      fetchSessions: fetchAuctionSessions,
      createSession: createAuctionSession,
      closeSession: closeAuctionSession,
      resolveSession: resolveAuctionSession,
      submitBid: submitAuctionBid,
      withdrawBid: withdrawAuctionBid,
      fetchMyBids: fetchMyAuctionBids,
    },
    { leagueId: activeLeagueId, accessToken, active: true },
  );
  // Al ritorno sulla schermata rilegge le sessioni: l'esito di una busta risolta compare senza riavvio.
  useScreenData(async (options) => {
    await flow.reload(options);
  });

  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [sessionFormError, setSessionFormError] = useState<string | null>(null);

  function handleCreateSession() {
    const opensAtIso = parseLocalDateTimeInput(opensAt);
    const closesAtIso = parseLocalDateTimeInput(closesAt);
    if (!opensAtIso || !closesAtIso) {
      setSessionFormError("Scegli data e ora di apertura e di chiusura.");
      return;
    }
    if (new Date(closesAtIso).getTime() <= new Date(opensAtIso).getTime()) {
      setSessionFormError("La chiusura deve essere dopo l'apertura.");
      return;
    }
    setSessionFormError(null);
    void flow.createSession({ opensAt: opensAtIso, closesAt: closesAtIso });
  }

  const [bidAthleteId, setBidAthleteId] = useState("");
  const selectedEntry = useMemo(
    () => (bidAthleteId ? (entries.find((entry) => entry.athleteId === bidAthleteId) ?? null) : null),
    [bidAthleteId, entries],
  );
  // L'offerta parte dal Valore (o dai crediti rimasti, se il Valore li supera); senza Valore
  // il campo resta vuoto come oggi (Rosario, 21/11).
  const prefill = selectedEntry
    ? pricePrefill({ marketValue: selectedEntry.marketValue, remainingCredits: balance, minimum: OFFER_MINIMUM_CREDITS })
    : null;
  const [bidAmount, setBidAmount] = useSuggestedDraft(suggestedDraft(prefill, ""));

  function handleSubmitBid() {
    const amount = Number(bidAmount);
    if (!bidAthleteId || !Number.isFinite(amount) || amount <= 0) {
      return;
    }
    void flow.submitBid(bidAthleteId, { amountCredits: amount }).then(() => {
      setBidAthleteId("");
      setBidAmount("");
    });
  }

  const playerOptions = useMemo(
    () => entries.map((entry) => ({ value: entry.athleteId, label: entry.canonicalName })),
    [entries],
  );

  const athleteNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of entries) {
      map.set(entry.athleteId, entry.canonicalName);
    }
    return map;
  }, [entries]);

  return (
    <>
      {canManageSession ? (
        <AuctionAdminPanel
          flow={flow}
          opensAt={opensAt}
          onOpensAtChange={setOpensAt}
          closesAt={closesAt}
          onClosesAtChange={setClosesAt}
          onCreateSession={handleCreateSession}
          formError={sessionFormError}
          closeLabel="Chiudi asta"
          resolveLabel="Risolvi asta"
          emptyTitle="Nessuna sessione d'asta"
          emptyMessage="Crea la finestra d'asta a buste chiuse per iniziare."
          testIdPrefix="auction"
          marketOpen={marketOpen}
        />
      ) : null}

      <AuctionBidPanel
        flow={flow}
        balance={balance}
        playerOptions={playerOptions}
        chooserEntries={entries}
        ownedAthleteIds={ownedAthleteIds}
        bidAthleteId={bidAthleteId}
        onBidAthleteIdChange={setBidAthleteId}
        bidAmount={bidAmount}
        onBidAmountChange={setBidAmount}
        onSubmit={handleSubmitBid}
        athleteNameById={athleteNameById}
        testIdPrefix="auction"
        marketOpen={marketOpen}
        closedMessage={blockedNotice}
        closedTitle={closedTitle}
        selectedAthlete={selectedEntry}
        prefillHint={offerPrefillHint(prefill)}
      />

      {/* Il listone si vede solo quando l'asta a buste chiuse è stata aperta dall'operatore. */}
      {marketOpen && flow.currentSession?.status === "open" ? (
        <AuctionListone
          entries={entries}
          loading={loading}
          loadError={loadError}
          onRetry={() => void loadListone()}
          activeLeagueId={activeLeagueId}
          activeLeague={activeLeague}
          ownedAthleteIds={ownedAthleteIds}
          bidding
        />
      ) : null}
    </>
  );
}
