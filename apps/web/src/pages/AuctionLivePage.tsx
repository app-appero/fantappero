import type {
  FantasyTeamSummary,
  LeagueListoneEntry,
  LiveAuctionSession,
  LiveLot,
  LiveRaise,
  MarketLiveNominationMode,
  PendingSwapDecision,
  RosterOccupancyEntry,
} from "@fantappero/contracts";
import { computeMinimumNextBid } from "@fantappero/contracts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Modal,
  Select,
  UiStatePanel,
  WireframeSection,
} from "@fantappero/ui";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchFantasyTeams,
  fetchLeagueListone,
  fetchLeagueMembersPublic,
  fetchMyCredits,
  fetchRosterOccupancy,
} from "../api/leagues";
import {
  cancelLiveAuctionLot,
  createLiveAuctionSession,
  declineLiveAuctionSwap,
  endLiveAuctionSession,
  fetchLiveAuctionLots,
  fetchLiveAuctionSessions,
  forceSellLiveAuctionLot,
  nominateLiveAuctionLot,
  passLiveAuctionLot,
  placeLiveAuctionRaise,
  resolveLiveAuctionSwap,
  startLiveAuctionSession,
} from "../api/marketLive";
import { AthleteName } from "../athletes/AthleteCard";
import { AthleteChooser } from "../components/AthleteChooser";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { useMarketGate } from "../market/MarketGateContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { useLiveAuctionPolling } from "../market/useLiveAuctionPolling";
import { AthleteMarketTags } from "../market/AthleteValueTags";
import { creditsLabel } from "../market/athleteValue";
import { LiveAuctionTable } from "./auction-live/LiveAuctionTable";

const SESSION_STATUS_LABEL: Record<string, string> = {
  scheduled: "Programmata",
  open: "In corso",
  resolved: "Terminata",
};

const LOT_STATUS_LABEL: Record<string, string> = {
  open: "In corso",
  sold: "Aggiudicato",
  passed: "Non assegnato",
  cancelled: "Annullato",
  pending_swap: "In attesa di scambio",
};

// Le 5 modalità di chiamata: due storiche (manual, sequential) più tre nuove
// (turn_based, alphabetical_by_role, random). Etichetta breve per lo stato
// sessione + opzione/spiegazione estesa per il form di creazione, così
// l'admin sa cosa sta scegliendo *prima* di avviare l'asta live.
const NOMINATION_MODE_SHORT_LABEL: Record<MarketLiveNominationMode, string> = {
  manual: "scelta libera",
  turn_based: "a richiamo (a turno)",
  sequential: "lista prestabilita",
  alphabetical_by_role: "alfabetico per ruolo",
  random: "casuale",
};

const NOMINATION_MODE_ICON: Record<MarketLiveNominationMode, string> = {
  manual: "☝",
  turn_based: "⟳",
  sequential: "☰",
  alphabetical_by_role: "A–Z",
  random: "⚄",
};

const NOMINATION_MODE_OPTIONS: Array<{ value: MarketLiveNominationMode; label: string }> = [
  { value: "manual", label: "Libera — sceglie l'admin/delegato" },
  { value: "turn_based", label: "A richiamo (a turno)" },
  { value: "sequential", label: "Lista prestabilita" },
  { value: "alphabetical_by_role", label: "Alfabetico per ruolo" },
  { value: "random", label: "Casuale" },
];

const NOMINATION_MODE_HINT: Record<MarketLiveNominationMode, string> = {
  manual:
    "L'amministratore (o il delegato) sceglie liberamente, in qualsiasi momento della sessione, quale calciatore mettere all'asta.",
  turn_based:
    "A ogni chiamata tocca a un fantallenatore diverso: l'ordine di turno viene estratto a sorte all'avvio della sessione e si ripete ciclicamente finché la sessione è aperta. L'admin/delegato può comunque chiamare in ogni momento, ad esempio se un fantallenatore non è disponibile: la sua chiamata usa il turno di chi era di turno.",
  sequential:
    "Prepari tu l'elenco esatto e ordinato dei calciatori: verranno chiamati automaticamente uno dopo l'altro, nell'ordine scelto qui sotto.",
  alphabetical_by_role:
    "I calciatori liberi vengono chiamati automaticamente in ordine alfabetico, raggruppati per ruolo: prima i portieri, poi difensori, centrocampisti e attaccanti.",
  random:
    "I calciatori liberi vengono chiamati automaticamente in un ordine casuale, estratto una sola volta all'avvio della sessione.",
};

// Modalità che generano da sole la coda di chiamata (nessun elenco da compilare).
const AUTO_QUEUE_MODES: MarketLiveNominationMode[] = ["sequential", "alphabetical_by_role", "random"];

// Solo per l'anteprima visiva del tavolo in modalità demo: nessun dato reale.
const DEMO_TABLE_TEAMS: FantasyTeamSummary[] = [
  { id: "d1", leagueId: "demo", membershipId: "d1", userId: "d1", userType: "human", name: "Romy", rosterSize: 35, filledSlots: 4, compositionStatus: "incomplete" },
  { id: "d2", leagueId: "demo", membershipId: "d2", userId: "d2", userType: "human", name: "Bomber FC", rosterSize: 35, filledSlots: 3, compositionStatus: "incomplete" },
  { id: "d3", leagueId: "demo", membershipId: "d3", userId: "d3", userType: "human", name: "Gli Invincibili", rosterSize: 35, filledSlots: 5, compositionStatus: "incomplete" },
  { id: "d4", leagueId: "demo", membershipId: "d4", userId: "d4", userType: "ai", name: "Rete e Fuga", rosterSize: 35, filledSlots: 2, compositionStatus: "incomplete" },
  { id: "d5", leagueId: "demo", membershipId: "d5", userId: "d5", userType: "human", name: "Fantavolpe", rosterSize: 35, filledSlots: 4, compositionStatus: "incomplete" },
  { id: "d6", leagueId: "demo", membershipId: "d6", userId: "d6", userType: "human", name: "Aquile Nere", rosterSize: 35, filledSlots: 3, compositionStatus: "incomplete" },
];

const DEMO_TABLE_LOT: LiveLot = {
  id: "demo-lot",
  sessionId: "demo-session",
  athleteId: "demo-athlete",
  athleteName: "L. Martinez",
  photoUrl: null,
  sequenceNumber: 4,
  status: "open",
  openedAt: new Date().toISOString(),
  closesAt: new Date(Date.now() + 18_000).toISOString(),
  minIncrementCredits: 5,
  currentLeaderTeamId: "d3",
  currentLeaderTeamName: "Gli Invincibili",
  currentAmountCredits: 45,
  minimumNextAmountCredits: 50,
  closedAt: null,
};

/** Schermata Asta a rilanci: sessioni live collegate alle API reali (EP08-09). */
export function AuctionLivePage() {
  const { isDemoMode, activeLeagueId, can, user } = useAuth();
  const canManageSession = can(["market:manage"]);
  // Asta a rilanci solo a mercato attivo: interruttore acceso e lega al completo (20/11).
  const { marketActive: marketOpen } = useMarketGate();

  const [entries, setEntries] = useState<LeagueListoneEntry[]>([]);
  const [members, setMembers] = useState<Array<{ userId: string; displayName: string }>>([]);
  const [teams, setTeams] = useState<FantasyTeamSummary[]>([]);
  const [occupancy, setOccupancy] = useState<RosterOccupancyEntry[]>([]);
  const [balance, setBalance] = useState<number | null>(null);

  const [sessions, setSessions] = useState<LiveAuctionSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [currentLot, setCurrentLot] = useState<LiveLot | null>(null);
  const [recentRaises, setRecentRaises] = useState<LiveRaise[]>([]);
  const [secondsRemaining, setSecondsRemaining] = useState<number | null>(null);
  const [lotHistory, setLotHistory] = useState<LiveLot[]>([]);
  const [pendingSwap, setPendingSwap] = useState<PendingSwapDecision | null>(null);
  const [currentTurnTeamId, setCurrentTurnTeamId] = useState<string | null>(null);
  const [currentTurnTeamName, setCurrentTurnTeamName] = useState<string | null>(null);

  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const currentSession = sessions.find((row) => row.status !== "resolved") ?? null;
  const isOperator =
    !!currentSession &&
    !!user &&
    (canManageSession || currentSession.operatorUserId === user.id);
  // Modalità "a richiamo": la squadra sul cui turno tocca chiamare può farlo
  // anche senza essere admin/delegato (autorizzazione fine lato server).
  const myTeam = useMemo(
    () => (user ? (teams.find((row) => row.userId === user.id) ?? null) : null),
    [teams, user],
  );
  const isMyTurnToNominate =
    !!currentSession &&
    currentSession.nominationMode === "turn_based" &&
    !!myTeam &&
    myTeam.id === currentTurnTeamId;
  const canNominate = isOperator || isMyTurnToNominate;
  const needsExplicitAthlete =
    currentSession?.nominationMode === "manual" || currentSession?.nominationMode === "turn_based";

  const load = useCallback(async () => {
    if (isDemoMode) {
      setLoading(false);
      setLoadError(null);
      return;
    }
    if (!activeLeagueId) {
      setLoading(false);
      setSessions([]);
      return;
    }
    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setLoading(false);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [rows, listone, memberRows, teamRows, occupancyRows, credits] = await Promise.all([
        fetchLiveAuctionSessions(stored.accessToken, activeLeagueId),
        fetchLeagueListone(stored.accessToken, activeLeagueId),
        fetchLeagueMembersPublic(stored.accessToken, activeLeagueId),
        fetchFantasyTeams(stored.accessToken, activeLeagueId),
        fetchRosterOccupancy(stored.accessToken, activeLeagueId).catch(() => []),
        fetchMyCredits(stored.accessToken, activeLeagueId).catch(() => null),
      ]);
      setSessions(rows);
      setEntries(listone);
      setMembers(memberRows);
      setTeams(teamRows);
      setOccupancy(occupancyRows);
      if (credits) setBalance(credits.balance);
    } catch (error) {
      setLoadError(getApiErrorMessage(error, "Impossibile caricare l'asta a rilanci."));
    } finally {
      setLoading(false);
    }
  }, [activeLeagueId, isDemoMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadLots = useCallback(async () => {
    if (isDemoMode || !activeLeagueId || !currentSession) {
      setLotHistory([]);
      return;
    }
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    try {
      const result = await fetchLiveAuctionLots(stored.accessToken, activeLeagueId, currentSession.id);
      setLotHistory(result.lots);
    } catch {
      // Storico non critico: la vista corrente resta comunque aggiornata dal polling.
    }
  }, [activeLeagueId, currentSession, isDemoMode]);

  useEffect(() => {
    void loadLots();
  }, [loadLots]);

  const { degraded } = useLiveAuctionPolling(
    activeLeagueId,
    currentSession?.status === "open" ? currentSession.id : null,
    (next) => {
      setSessions((prev) => prev.map((row) => (row.id === next.session.id ? next.session : row)));
      setCurrentLot(next.currentLot);
      setRecentRaises(next.recentRaises);
      setSecondsRemaining(next.secondsRemaining);
      setPendingSwap(next.pendingSwap);
      setCurrentTurnTeamId(next.currentTurnTeamId);
      setCurrentTurnTeamName(next.currentTurnTeamName);
      if (next.currentLot === null) {
        void loadLots();
      }
    },
    !isDemoMode && currentSession?.status === "open",
  );

  // -- creazione sessione (admin) --------------------------------------------

  const [opensAt, setOpensAt] = useState("");
  const [closesAt, setClosesAt] = useState("");
  const [nominationMode, setNominationMode] = useState<MarketLiveNominationMode>("manual");
  const [minIncrement, setMinIncrement] = useState("10");
  const [softClose, setSoftClose] = useState("15");
  const [lotDuration, setLotDuration] = useState("30");
  const [operatorUserId, setOperatorUserId] = useState("");
  const [queueAthleteIds, setQueueAthleteIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const freeAgents = useMemo(() => entries, [entries]);
  const ownedAthleteIds = useMemo(() => new Set(occupancy.map((row) => row.athleteId)), [occupancy]);

  function toggleQueueAthlete(athleteId: string) {
    setQueueAthleteIds((current) =>
      current.includes(athleteId)
        ? current.filter((id) => id !== athleteId)
        : [...current, athleteId],
    );
  }

  async function handleCreateSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeLeagueId || !opensAt || !closesAt) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createLiveAuctionSession(stored.accessToken, activeLeagueId, {
        opensAt: new Date(opensAt).toISOString(),
        closesAt: new Date(closesAt).toISOString(),
        nominationMode,
        minIncrementCredits: Number(minIncrement) || 1,
        softCloseSeconds: Number(softClose) || 5,
        lotDurationSeconds: Number(lotDuration) || 10,
        operatorUserId: operatorUserId || null,
        nominationQueueAthleteIds: nominationMode === "sequential" ? queueAthleteIds : null,
      });
      setSessions((prev) => [created, ...prev]);
    } catch (error) {
      setCreateError(getApiErrorMessage(error, "Impossibile creare la sessione."));
    } finally {
      setCreating(false);
    }
  }

  // -- azioni operatore (e, per la chiamata in modalità "a turno", anche il
  // fantallenatore di turno — vedi `canNominate`) -----------------------------

  async function runOperatorAction<T>(action: () => Promise<T>, successMessage: string) {
    setActionMessage(null);
    setActionError(null);
    setActionBusy(true);
    try {
      await action();
      setActionMessage(successMessage);
      await load();
      await loadLots();
    } catch (error) {
      setActionError(getApiErrorMessage(error, "Operazione non riuscita."));
    } finally {
      setActionBusy(false);
    }
  }

  const [manualAthleteId, setManualAthleteId] = useState("");

  function handleStart() {
    if (!activeLeagueId || !currentSession) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    void runOperatorAction(
      () => startLiveAuctionSession(stored.accessToken, activeLeagueId, currentSession.id),
      "Sessione avviata.",
    );
  }

  function handleEnd() {
    if (!activeLeagueId || !currentSession) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    void runOperatorAction(
      () => endLiveAuctionSession(stored.accessToken, activeLeagueId, currentSession.id),
      "Sessione terminata.",
    );
  }

  function handleNominate() {
    if (!activeLeagueId || !currentSession) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    void runOperatorAction(async () => {
      const lot = await nominateLiveAuctionLot(stored.accessToken, activeLeagueId, currentSession.id, {
        athleteId: needsExplicitAthlete ? manualAthleteId : null,
      });
      setCurrentLot(lot);
      setManualAthleteId("");
    }, "Calciatore chiamato.");
  }

  function handleForceSell() {
    if (!activeLeagueId || !currentSession || !currentLot) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    void runOperatorAction(
      () => forceSellLiveAuctionLot(stored.accessToken, activeLeagueId, currentSession.id, currentLot.id),
      "Lotto aggiudicato.",
    );
  }

  function handlePass() {
    if (!activeLeagueId || !currentSession || !currentLot) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    void runOperatorAction(
      () => passLiveAuctionLot(stored.accessToken, activeLeagueId, currentSession.id, currentLot.id),
      "Lotto saltato.",
    );
  }

  function handleCancel() {
    if (!activeLeagueId || !currentSession || !currentLot) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    void runOperatorAction(
      () => cancelLiveAuctionLot(stored.accessToken, activeLeagueId, currentSession.id, currentLot.id),
      "Nomina annullata.",
    );
  }

  // -- rilancio (qualunque partecipante) ---------------------------------------

  const [customBid, setCustomBid] = useState("");
  const [raiseBusy, setRaiseBusy] = useState(false);
  const [raiseError, setRaiseError] = useState<string | null>(null);

  const minimumNextBid = currentLot
    ? computeMinimumNextBid(
        currentLot.currentAmountCredits,
        currentLot.currentLeaderTeamId !== null,
        currentLot.minIncrementCredits,
      )
    : null;

  function handleRaise(amount: number) {
    if (!activeLeagueId || !currentSession || !currentLot) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    setRaiseBusy(true);
    setRaiseError(null);
    placeLiveAuctionRaise(stored.accessToken, activeLeagueId, currentSession.id, currentLot.id, {
      amountCredits: amount,
    })
      .then((lot) => {
        setCurrentLot(lot);
        return fetchMyCredits(stored.accessToken, activeLeagueId).catch(() => null);
      })
      .then((credits) => {
        if (credits) setBalance(credits.balance);
      })
      .catch((error) => setRaiseError(getApiErrorMessage(error, "Rilancio non riuscito.")))
      .finally(() => setRaiseBusy(false));
  }

  // -- scambio rosa piena (EP08-09) --------------------------------------------

  const [swapBusy, setSwapBusy] = useState(false);
  const [swapError, setSwapError] = useState<string | null>(null);

  function handleResolveSwap(releaseAthleteId: string) {
    if (!activeLeagueId || !currentSession || !pendingSwap) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    setSwapBusy(true);
    setSwapError(null);
    resolveLiveAuctionSwap(stored.accessToken, activeLeagueId, currentSession.id, pendingSwap.lotId, {
      releaseAthleteId,
    })
      .then(() => {
        setPendingSwap(null);
        return load();
      })
      .catch((error) => setSwapError(getApiErrorMessage(error, "Scambio non riuscito.")))
      .finally(() => setSwapBusy(false));
  }

  function handleDeclineSwap() {
    if (!activeLeagueId || !currentSession || !pendingSwap) return;
    const stored = loadStoredSession();
    if (!stored?.accessToken) return;
    setSwapBusy(true);
    setSwapError(null);
    declineLiveAuctionSwap(stored.accessToken, activeLeagueId, currentSession.id, pendingSwap.lotId)
      .then(() => {
        setPendingSwap(null);
        return load();
      })
      .catch((error) => setSwapError(getApiErrorMessage(error, "Operazione non riuscita.")))
      .finally(() => setSwapBusy(false));
  }

  if (isDemoMode) {
    return (
      <div data-testid="auction-live-demo-placeholder">
        <UiStatePanel
          state="empty"
          title="Non disponibile in demo"
          message="L'asta a rilanci richiede una sessione reale collegata alla lega. Sotto, un'anteprima solo visiva del tavolo (dati inventati)."
        />
        <LiveAuctionTable
          teams={DEMO_TABLE_TEAMS}
          currentLot={DEMO_TABLE_LOT}
          secondsRemaining={18}
          myTeamId="d1"
          nominationMode="turn_based"
          turnOrder={DEMO_TABLE_TEAMS.map((team, index) => ({
            fantasyTeamId: team.id,
            fantasyTeamName: team.name,
            position: index,
          }))}
        />
      </div>
    );
  }

  return (
    <>
      {loading ? (
        <UiStatePanel state="loading" title="Caricamento" message="Recupero l'asta a rilanci…" testId="auction-live-loading" />
      ) : null}

      {!loading && loadError ? (
        <UiStatePanel state="error" title="Errore" message={loadError} testId="auction-live-error" />
      ) : null}

      {!loading && !loadError && !activeLeagueId ? (
        <UiStatePanel
          state="empty"
          title="Nessuna lega selezionata"
          message="Scegli una lega dal selettore in alto."
          testId="auction-live-no-league"
        />
      ) : null}

      {!loading && !loadError && activeLeagueId ? (
        <div data-testid="wireframe-auction-live-success" className="fa-auction-live-page">
          {canManageSession && !currentSession ? (
            <form
              data-testid="auction-live-create-form"
              className="fa-live-config"
              onSubmit={handleCreateSession}
            >
              <div data-testid="auction-live-create" className="fa-live-config__main">
                <section className="fa-live-config__card">
                  <h3>1 · Quando</h3>
                  <p className="fa-live-config__sub">Finestra in cui l'asta resta aperta</p>
                  <div className="fa-live-config__grid">
                    <Input label="Apertura" name="opens-at" type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} required />
                    <Input label="Chiusura" name="closes-at" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} required />
                  </div>
                </section>

                <section className="fa-live-config__card">
                  <h3>2 · Come si chiama</h3>
                  <p className="fa-live-config__sub">Modalità di chiamata dei calciatori</p>
                  <div className="fa-live-config__modes" role="radiogroup" aria-label="Modalità di chiamata">
                    {NOMINATION_MODE_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={nominationMode === option.value}
                        className={
                          nominationMode === option.value
                            ? "fa-live-config__mode fa-live-config__mode--active"
                            : "fa-live-config__mode"
                        }
                        onClick={() => setNominationMode(option.value)}
                        data-testid={`auction-live-mode-${option.value}`}
                      >
                        <span className="fa-live-config__mode-icon">{NOMINATION_MODE_ICON[option.value]}</span>
                        <span className="fa-live-config__mode-label">{option.label}</span>
                        <span className="fa-live-config__radio" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                  <p className="fa-live-config__hint" data-testid="auction-live-mode-hint">
                    {NOMINATION_MODE_HINT[nominationMode]}
                  </p>
                  {nominationMode === "sequential" ? (
                    <AthleteChooser
                      testId="auction-live-queue-picker"
                      entries={freeAgents}
                      ownedAthleteIds={ownedAthleteIds}
                      selected={queueAthleteIds}
                      onToggle={toggleQueueAthlete}
                    />
                  ) : null}
                  {AUTO_QUEUE_MODES.includes(nominationMode) && nominationMode !== "sequential" ? (
                  <UiStatePanel
                    state="empty"
                    title="Lista generata automaticamente"
                    message={NOMINATION_MODE_HINT[nominationMode]}
                    testId="auction-live-auto-queue-hint"
                  />
                ) : null}
                </section>

                <section className="fa-live-config__card">
                  <h3>3 · Regole di rilancio</h3>
                  <p className="fa-live-config__sub">Come funzionano i rilanci al tavolo</p>
                  <div className="fa-live-config__grid fa-live-config__grid--3">
                    <Input label="Rilancio minimo (crediti)" name="min-increment" type="number" min={1} value={minIncrement} onChange={(e) => setMinIncrement(e.target.value)} />
                    <Input label="Soft-close (secondi)" name="soft-close" type="number" min={5} max={120} value={softClose} onChange={(e) => setSoftClose(e.target.value)} />
                    <Input label="Durata lotto (secondi)" name="lot-duration" type="number" min={10} max={300} value={lotDuration} onChange={(e) => setLotDuration(e.target.value)} />
                  </div>
                  <p className="fa-live-config__hint">Se rilanci nei secondi finali, il timer si ricarica.</p>
                </section>

                <section className="fa-live-config__card">
                  <h3>4 · Delegato</h3>
                  <p className="fa-live-config__sub">Può chiamare i calciatori al posto dell'admin</p>
                  <Select
                    label="Delegato (opzionale)"
                    name="operator-user-id"
                    value={operatorUserId}
                    onChange={(e) => setOperatorUserId(e.target.value)}
                    placeholder="Nessun delegato — solo admin"
                    options={members.map((row) => ({ value: row.userId, label: row.displayName }))}
                  />
                </section>
              </div>

              <aside className="fa-live-config__side">
                <section className="fa-live-config__card fa-live-config__summary">
                  <span className="fa-live-config__eyebrow">Riepilogo</span>
                  {(
                    [
                      ["Apertura", opensAt ? new Date(opensAt).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"],
                      ["Chiusura", closesAt ? new Date(closesAt).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"],
                      ["Chiamata", NOMINATION_MODE_SHORT_LABEL[nominationMode]],
                      ["Rilancio minimo", `+${Number(minIncrement) || 1} cr.`],
                      ["Soft-close", `${Number(softClose) || 5} s`],
                      ["Durata lotto", `${Number(lotDuration) || 10} s`],
                      ["Delegato", members.find((row) => row.userId === operatorUserId)?.displayName ?? "Solo admin"],
                    ] as Array<[string, string]>
                  ).map(([key, value]) => (
                    <div key={key} className="fa-live-config__row">
                      <span>{key}</span>
                      <strong>{value}</strong>
                    </div>
                  ))}
                </section>
                <section className="fa-live-config__card">
                  <span className="fa-live-config__eyebrow">Tavolo · {teams.length} squadre</span>
                  {teams.map((row) => (
                    <div key={row.id} className="fa-live-config__row">
                      <span>{row.name}</span>
                      <strong>{row.userType === "ai" ? "AI" : ""}</strong>
                    </div>
                  ))}
                </section>
                {createError ? (
                  <UiStatePanel state="error" title="Sessione non creata" message={createError} testId="auction-live-create-error" />
                ) : null}
                <Button type="submit" variant="primary" disabled={creating || !marketOpen}>
                  {creating ? "Creazione…" : "Crea sessione ed entra nel tavolo"}
                </Button>
              </aside>
            </form>
          ) : null}

          {!canManageSession && !currentSession ? (
            <UiStatePanel
              state="empty"
              title="Nessuna asta a rilanci in corso"
              message="L'amministratore della lega non ha ancora aperto una sessione."
              testId="auction-live-empty"
            />
          ) : null}

          {currentSession ? (
            <WireframeSection label="Sessione asta a rilanci" testId="auction-live-session">
              <p data-testid="auction-live-session-status">
                Stato: <Badge variant={currentSession.status === "open" ? "success" : "neutral"}>{SESSION_STATUS_LABEL[currentSession.status]}</Badge>
                {" · "}Modalità: {NOMINATION_MODE_SHORT_LABEL[currentSession.nominationMode] ?? currentSession.nominationMode}
                {AUTO_QUEUE_MODES.includes(currentSession.nominationMode)
                  ? ` (${currentSession.queueRemaining} rimasti)`
                  : null}
                {currentSession.nominationMode === "turn_based" && currentLot === null
                  ? ` · turno di: ${currentTurnTeamName ?? "—"}`
                  : null}
                {currentSession.pendingSwapCount > 0
                  ? ` · ${currentSession.pendingSwapCount} in attesa di scambio`
                  : null}
                {degraded ? " · aggiornamento in ritardo" : null}
              </p>

              {currentSession.nominationMode === "turn_based" && currentSession.turnOrder.length > 0 ? (
                <p data-testid="auction-live-turn-order" className="fa-field__hint">
                  Ordine di chiamata (estratto a sorte):{" "}
                  {currentSession.turnOrder.map((entry) => entry.fantasyTeamName).join(" → ")}
                </p>
              ) : null}

              <div className="fa-auction-live-layout">
                <div className="fa-auction-live-stage">
              {currentSession.status === "open" ? (
                    <LiveAuctionTable
                      teams={teams}
                      currentLot={currentLot}
                      secondsRemaining={secondsRemaining}
                      currentTurnTeamId={currentTurnTeamId}
                      myTeamId={myTeam?.id ?? null}
                      nominationMode={currentSession.nominationMode}
                      turnOrder={currentSession.turnOrder}
                    />
                  ) : null}

                </div>
                <div className="fa-auction-live-side">
              {isOperator && currentSession.status === "scheduled" ? (
                <Button variant="primary" disabled={actionBusy || !marketOpen} onClick={handleStart}>
                  Avvia sessione
                </Button>
              ) : null}

              {canNominate && currentSession.status === "open" && !currentLot ? (
                <div className="fa-auction-live-nominate" data-testid="auction-live-nominate">
                  {needsExplicitAthlete ? (
                    <div className="fa-auction-live-nominate__chooser">
                      <p className="fa-athlete-chooser__count">Calciatore da chiamare</p>
                      <AthleteChooser
                        testId="auction-live-manual-athlete"
                        entries={freeAgents}
                        ownedAthleteIds={ownedAthleteIds}
                        selected={manualAthleteId ? [manualAthleteId] : []}
                        onToggle={(id) => setManualAthleteId(id === manualAthleteId ? "" : id)}
                        single
                      />
                    </div>
                  ) : null}
                  {isOperator &&
                  currentSession.nominationMode === "turn_based" &&
                  currentTurnTeamId !== null &&
                  currentTurnTeamId !== (myTeam?.id ?? null) ? (
                    <p className="fa-field__hint" data-testid="auction-live-operator-turn-hint">
                      Chiami al posto di {currentTurnTeamName ?? "chi è di turno"}: la chiamata
                      usa il suo turno e poi tocca al successivo.
                    </p>
                  ) : null}
                  <Button
                    variant="primary"
                    disabled={actionBusy || !marketOpen || (needsExplicitAthlete && !manualAthleteId)}
                    onClick={handleNominate}
                  >
                    Chiama
                  </Button>
                </div>
              ) : null}

              {!canNominate &&
              !isOperator &&
              currentSession.nominationMode === "turn_based" &&
              currentSession.status === "open" &&
              !currentLot ? (
                <UiStatePanel
                  state="empty"
                  title="In attesa del tuo turno"
                  message={`Tocca a ${currentTurnTeamName ?? "un altro fantallenatore"}: aspetta il tuo turno per chiamare un calciatore.`}
                  testId="auction-live-waiting-turn"
                />
              ) : null}

              {isOperator && currentSession.status === "open" && !currentLot ? (
                <Button variant="secondary" disabled={actionBusy} onClick={handleEnd}>
                  Termina sessione
                </Button>
              ) : null}

              {actionMessage ? <UiStatePanel state="success" title="Fatto" message={actionMessage} testId="auction-live-action-ok" /> : null}
              {actionError ? <UiStatePanel state="error" title="Operazione non riuscita" message={actionError} testId="auction-live-action-error" /> : null}

              {currentLot ? (
                <Card data-testid="auction-live-current-lot" className="fa-auction-live-lot">
                  <CardHeader>
                    <h3 className="fa-card__title">
                      Il tuo rilancio · <AthleteName athleteId={currentLot.athleteId}>{currentLot.athleteName}</AthleteName>
                    </h3>
                  </CardHeader>
                  <CardBody>
                    {/* Valore e media del lotto (1.3): solo mostrati, il rilancio non parte dal Valore. */}
                    <AthleteMarketTags
                      className="fa-auction-live-lot__value"
                      marketValue={currentLot.marketValue}
                      seasonAverage={currentLot.seasonAverage}
                      testId="auction-live-lot-value"
                    />
                    <div className="fa-auction-live-lot__summary">
                      <p>
                        Prezzo attuale: <strong>{creditsLabel(currentLot.currentAmountCredits)}</strong>
                        {currentLot.currentLeaderTeamName ? ` · in testa: ${currentLot.currentLeaderTeamName}` : " · nessun rilancio"}
                      </p>
                      {secondsRemaining !== null ? <p data-testid="auction-live-countdown">Tempo residuo: {secondsRemaining}s</p> : null}
                    </div>
                    <div className="fa-auction-live-lot__budget">
                      <span>Budget residuo</span>
                      <strong>{balance !== null ? `${balance} cr` : "—"}</strong>
                    </div>

                    {minimumNextBid !== null ? (
                      <div className="fa-auction-live-quick" data-testid="auction-live-quick-raises">
                        {[1, 5, 10].map((step) => {
                          const amount = Math.max(minimumNextBid, currentLot.currentAmountCredits + step);
                          return (
                            <Button
                              key={step}
                              variant="secondary"
                              disabled={raiseBusy || !marketOpen}
                              onClick={() => handleRaise(amount)}
                              aria-label={`Rilancia a ${amount}`}
                            >
                              +{step}
                            </Button>
                          );
                        })}
                      </div>
                    ) : null}

                    <Input
                      label="Offerta personalizzata"
                      name="custom-bid"
                      type="number"
                      min={minimumNextBid ?? 1}
                      placeholder={minimumNextBid !== null ? `Es. ${minimumNextBid + 5}` : ""}
                      value={customBid}
                      onChange={(e) => setCustomBid(e.target.value)}
                    />

                    <div className="fa-auction-live-actions" data-testid="auction-live-lot-actions">
                      <Button
                        variant="primary"
                        disabled={raiseBusy || minimumNextBid === null || !marketOpen}
                        onClick={() => {
                          const custom = Number(customBid);
                          if (customBid && Number.isFinite(custom) && custom > 0) {
                            handleRaise(custom);
                            setCustomBid("");
                          } else if (minimumNextBid !== null) {
                            handleRaise(minimumNextBid);
                          }
                        }}
                        data-testid="auction-live-raise-min"
                      >
                        {customBid ? `Rilancia a ${customBid}` : `Rilancia a ${minimumNextBid ?? "—"}`}
                      </Button>
                      {isOperator ? (
                        <>
                          <Button variant="primary" disabled={actionBusy || !currentLot.currentLeaderTeamId} onClick={handleForceSell}>
                            Aggiudica
                          </Button>
                          <Button variant="secondary" disabled={actionBusy} onClick={handlePass}>
                            Salta
                          </Button>
                          <Button variant="secondary" disabled={actionBusy || !!currentLot.currentLeaderTeamId} onClick={handleCancel}>
                            Annulla
                          </Button>
                        </>
                      ) : null}
                    </div>
                    {raiseError ? <UiStatePanel state="error" title="Rilancio non riuscito" message={raiseError} testId="auction-live-raise-error" /> : null}

                    {recentRaises.length > 0 ? (
                      <ul data-testid="auction-live-recent-raises" className="fa-auction-live-raises">
                        {recentRaises.map((raise) => (
                          <li key={raise.id}>
                            <span>{raise.fantasyTeamName}</span>
                            <strong>{raise.amountCredits} cr</strong>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </CardBody>
                </Card>
              ) : null}

              {lotHistory.length > 0 ? (
                <div data-testid="auction-live-history" className="fa-auction-live-history">
                  <h3>Storico lotti</h3>
                  <ul>
                    {lotHistory.map((lot) => (
                      <li key={lot.id}>
                        <AthleteName athleteId={lot.athleteId}>{lot.athleteName}</AthleteName>:{" "}
                        {LOT_STATUS_LABEL[lot.status]}
                        {lot.status === "sold" ? ` (${lot.currentLeaderTeamName} · ${creditsLabel(lot.currentAmountCredits)})` : null}
                        <AthleteMarketTags marketValue={lot.marketValue} seasonAverage={lot.seasonAverage} />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
                </div>
              </div>
            </WireframeSection>
          ) : null}
        </div>
      ) : null}

      <Modal
        open={pendingSwap != null}
        onClose={() => setPendingSwap(null)}
        title="Rosa al completo"
        closeLabel="Chiudi"
      >
        {pendingSwap ? (
          <div data-testid="auction-live-swap-modal">
            <p>
              Hai aggiudicato{" "}
              <strong>
                <AthleteName athleteId={pendingSwap.athleteId}>{pendingSwap.athleteName}</AthleteName>
              </strong>{" "}
              per{" "}
              {creditsLabel(pendingSwap.amountCredits)}, ma la tua rosa di {pendingSwap.roleLabel} è al
              completo. Scegli chi scambiare, oppure rinuncia al giocatore.
            </p>
            {swapError ? (
              <UiStatePanel state="error" title="Scambio non riuscito" message={swapError} testId="auction-live-swap-error" />
            ) : null}
            <ul data-testid="auction-live-swap-candidates">
              {pendingSwap.candidates.map((candidate) => (
                <li key={candidate.athleteId} className="fa-ds-showcase__row">
                  <span>
                    <AthleteName athleteId={candidate.athleteId}>{candidate.athleteName}</AthleteName> (
                    {creditsLabel(candidate.purchaseCredits)})
                  </span>
                  <Button
                    variant="primary"
                    disabled={swapBusy}
                    onClick={() => handleResolveSwap(candidate.athleteId)}
                    data-testid={`auction-live-swap-with-${candidate.athleteId}`}
                  >
                    Scambia
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              variant="secondary"
              disabled={swapBusy}
              onClick={handleDeclineSwap}
              data-testid="auction-live-swap-decline"
            >
              Rinuncia al giocatore
            </Button>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
