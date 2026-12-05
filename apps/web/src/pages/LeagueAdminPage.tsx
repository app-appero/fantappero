import type {
  LeagueLifecycle,
  LeagueLifecycleActionHint,
  LeagueRules,
  RatingVariant,
  UpdateLeagueRulesRequest,
} from "@fantappero/contracts";
import {
  Breadcrumb,
  Button,
  Input,
  PageContainer,
  Select,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  UiStatePanel,
} from "@fantappero/ui";
import {
  type ComponentProps,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { fetchLeagueAdminPanel, updateLeagueRules } from "../api/leagues";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { ManagerDirectory } from "../components/ManagerDirectory";
import { loadStoredSession } from "../auth/sessionStorage";
import { NoLeagueSelectedPanel } from "../components/NoLeagueSelectedPanel";
import { MarketGateBar } from "../market/MarketGateBar";
import { MarketGateProvider, useMarketGate } from "../market/MarketGateContext";
import { useLocation } from "../router/simpleRouter";
import { parseWireframeStateFromSearch } from "../wireframes/useWireframeState";
import { LeagueDeletePanel } from "./LeagueDeletePanel";
import { LeagueInvitesPanel } from "./LeagueInvitesPanel";
import { LeagueMembersPanel } from "./LeagueMembersPanel";
import { LeagueMovedFixturesPanel } from "./LeagueMovedFixturesPanel";
import { LeagueRatingVariantPanel } from "./LeagueRatingVariantPanel";
import { LeagueSeasonPanel } from "./LeagueSeasonPanel";

type SetupHint = Exclude<LeagueLifecycleActionHint, "calendar" | "teams">;
type SetupScrollTarget = "form" | "members";

const DEMO_RULES: LeagueRules = {
  presetName: "standard",
  participantCount: 8,
  participantMin: 4,
  participantMax: 10,
  roster: {
    rosterSize: 35,
    goalkeepers: 3,
    defenders: 11,
    midfielders: 11,
    forwards: 10,
  },
  totalCredits: 1000,
  minFixturesPerRound: 25,
  turnCoverageThreshold: 0.75,
  lineupLockMarginMinutes: 15,
  minutesThreshold: 15,
  voluntaryReleaseRefundPercent: 50,
  leagueExitRefundPercent: 100,
  maxActiveTradeProposalsPerTeam: 10,
  options: {
    allowTrades: true,
    allowManualInvites: true,
    requireTradeApproval: false,
  },
};

const DEMO_LIFECYCLE: LeagueLifecycle = {
  state: "configuring",
  allowedTransitions: [],
  blockers: [
    {
      code: "participant_count_mismatch",
      message: "Il numero di partecipanti iscritti deve coincidere con il regolamento.",
      actionHint: "members",
    },
    {
      code: "fantasy_teams_not_configured",
      message: "Completa squadre e rose prima di avviare la stagione.",
      actionHint: "teams",
    },
    {
      code: "calendar_not_configured",
      message: "Genera il calendario prima di avviare la stagione.",
      actionHint: "calendar",
    },
  ],
};

type SetupTab = "configurazione" | "invitati";

function demoForceInvitesTab(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.has("inviti") || params.has("partecipanti");
}

/** Deep-link da Turni / prerequisiti: apre Configurazione o Invitati. */
function setupHintFromSearch(search: string): SetupHint | null {
  const setup = new URLSearchParams(search).get("setup");
  if (setup === "configurazione" || setup === "rules") {
    return "rules";
  }
  if (setup === "invitati" || setup === "members" || setup === "partecipanti") {
    return "members";
  }
  return null;
}

function scrollToSetupTarget(target: SetupScrollTarget): boolean {
  const selector =
    target === "form"
      ? '[data-testid="league-admin-form"]'
      : '[data-testid="league-members-panel"]';
  const element = document.querySelector(selector);
  if (!(element instanceof HTMLElement)) {
    return false;
  }
  element.scrollIntoView({ behavior: "smooth", block: "start" });
  return true;
}

function resolveSetupNavigation(
  hint: SetupHint,
  configurationSaved: boolean,
): { tab: SetupTab; scroll: SetupScrollTarget } {
  if (hint === "rules" || !configurationSaved) {
    return { tab: "configurazione", scroll: "form" };
  }
  return { tab: "invitati", scroll: "members" };
}

function toParticipantOptions(min: number, max: number): Array<{ value: string; label: string }> {
  const options: Array<{ value: string; label: string }> = [];
  for (let value = min; value <= max; value += 1) {
    options.push({ value: String(value), label: String(value) });
  }
  return options;
}

function buildPayloadFromRules(rules: LeagueRules): UpdateLeagueRulesRequest {
  return {
    presetName: rules.presetName,
    participantCount: rules.participantCount,
    roster: { ...rules.roster },
    totalCredits: rules.totalCredits,
    minFixturesPerRound: rules.minFixturesPerRound,
    turnCoverageThreshold: rules.turnCoverageThreshold,
    lineupLockMarginMinutes: rules.lineupLockMarginMinutes,
    minutesThreshold: rules.minutesThreshold,
    voluntaryReleaseRefundPercent: rules.voluntaryReleaseRefundPercent,
    leagueExitRefundPercent: rules.leagueExitRefundPercent,
    maxActiveTradeProposalsPerTeam: rules.maxActiveTradeProposalsPerTeam,
    options: { ...rules.options },
  };
}

/** Il conto degli iscritti con gli inviti nominativi in attesa dello stato del mercato (20/11). */
function LeagueMembersPanelWithPendingInvites(
  props: Omit<ComponentProps<typeof LeagueMembersPanel>, "pendingInviteCount">,
) {
  const { pendingInviteCount } = useMarketGate();
  return <LeagueMembersPanel {...props} pendingInviteCount={pendingInviteCount} />;
}

/** Configurazione regolamento lega prima dell'avvio stagione (EP03-02). */
export function LeagueAdminPage() {
  const { isDemoMode, activeLeagueId, activeLeague } = useAuth();
  const { search } = useLocation();
  const demoState = isDemoMode ? parseWireframeStateFromSearch(search) : null;

  const [rules, setRules] = useState<LeagueRules | null>(() =>
    isDemoMode && demoState === "success" ? DEMO_RULES : null,
  );
  const [lifecycle, setLifecycle] = useState<LeagueLifecycle | null>(() =>
    isDemoMode && demoState === "success" ? DEMO_LIFECYCLE : null,
  );
  // Variante del calcolo voti scelta dalla lega (dal pannello di amministrazione).
  const [ratingVariant, setRatingVariant] = useState<RatingVariant | null>(null);
  const [configurationSaved, setConfigurationSaved] = useState(() =>
    isDemoMode && demoState === "success" ? demoForceInvitesTab(search) : false,
  );
  const [setupTab, setSetupTab] = useState<SetupTab>(() =>
    isDemoMode && demoState === "success" && demoForceInvitesTab(search)
      ? "invitati"
      : "configurazione",
  );
  const [pendingScrollTarget, setPendingScrollTarget] = useState<SetupScrollTarget | null>(null);
  const [loading, setLoading] = useState(() => (isDemoMode ? demoState === "loading" : true));
  const [loadError, setLoadError] = useState<string | null>(() =>
    isDemoMode && demoState === "error" ? "Impossibile caricare il regolamento (demo)." : null,
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  const [membersReloadToken, setMembersReloadToken] = useState(0);
  // Un invito nominativo inviato o annullato cambia gli inviti in attesa accanto al conto.
  const [invitesReloadToken, setInvitesReloadToken] = useState(0);
  const refreshAfterInvitesChange = useCallback(() => {
    setInvitesReloadToken((current) => current + 1);
  }, []);
  // «Salva regolamento» può cambiare i partecipanti: il banner del mercato («(1/8)») va riletto.
  const [rulesReloadToken, setRulesReloadToken] = useState(0);
  const [memberCount, setMemberCount] = useState<number | null>(null);
  const configurationSavedRef = useRef(configurationSaved);
  configurationSavedRef.current = configurationSaved;

  const openSetupHint = useCallback((hint: SetupHint) => {
    const next = resolveSetupNavigation(hint, configurationSavedRef.current);
    setSetupTab(next.tab);
    setPendingScrollTarget(next.scroll);
  }, []);

  const refreshAfterMembershipChange = useCallback(() => {
    if (isDemoMode || !activeLeagueId) {
      return;
    }
    setMembersReloadToken((current) => current + 1);
    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      return;
    }
    void fetchLeagueAdminPanel(stored.accessToken, activeLeagueId)
      .then((panel) => {
        setLifecycle(panel.lifecycle);
        setRules(panel.rules);
        setConfigurationSaved(panel.configurationSaved);
      })
      .catch(() => {
        // I membri si aggiornano comunque; il lifecycle al prossimo refresh.
      });
  }, [activeLeagueId, isDemoMode]);

  const loadPanel = useCallback(async () => {
    setSaveSuccess(false);
    setSaveError(null);
    if (isDemoMode) {
      if (demoState === "loading") {
        setLoading(true);
        setRules(null);
        setLifecycle(null);
        setConfigurationSaved(false);
        setLoadError(null);
        return;
      }
      if (demoState === "error") {
        setLoading(false);
        setRules(null);
        setLifecycle(null);
        setConfigurationSaved(false);
        setLoadError("Impossibile caricare il regolamento (demo).");
        return;
      }
      if (demoState === "empty") {
        setLoading(false);
        setRules(null);
        setLifecycle(null);
        setConfigurationSaved(false);
        setLoadError(null);
        return;
      }
      setLoading(false);
      setRules(DEMO_RULES);
      setLifecycle(DEMO_LIFECYCLE);
      // Wireframe inviti/partecipanti: sblocca la tab per ispezionare quegli stati.
      const params = new URLSearchParams(search);
      const forceInvitesTab = params.has("inviti") || params.has("partecipanti");
      const setupHint = setupHintFromSearch(search);
      const saved = forceInvitesTab || setupHint === "members";
      setConfigurationSaved(saved);
      if (setupHint) {
        const next = resolveSetupNavigation(setupHint, saved);
        setSetupTab(next.tab);
        setPendingScrollTarget(next.scroll);
      } else {
        setSetupTab(forceInvitesTab ? "invitati" : "configurazione");
      }
      setLoadError(null);
      return;
    }

    if (!activeLeagueId) {
      setLoading(false);
      setRules(null);
      setLifecycle(null);
      setConfigurationSaved(false);
      setLoadError(null);
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setLoading(false);
      setRules(null);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const panel = await fetchLeagueAdminPanel(stored.accessToken, activeLeagueId);
      setRules(panel.rules);
      setLifecycle(panel.lifecycle);
      setRatingVariant(panel.ratingVariant ?? null);
      setConfigurationSaved(panel.configurationSaved);
      const setupHint = setupHintFromSearch(search);
      if (setupHint) {
        const next = resolveSetupNavigation(setupHint, panel.configurationSaved);
        setSetupTab(next.tab);
        setPendingScrollTarget(next.scroll);
      } else {
        setSetupTab("configurazione");
      }
    } catch (error) {
      setLoadError(getApiErrorMessage(error, "Impossibile caricare il regolamento."));
      setRules(null);
      setLifecycle(null);
      setConfigurationSaved(false);
    } finally {
      setLoading(false);
    }
  }, [activeLeagueId, demoState, isDemoMode, search]);

  useEffect(() => {
    void loadPanel();
  }, [loadPanel]);

  useEffect(() => {
    if (!pendingScrollTarget || loading) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      if (scrollToSetupTarget(pendingScrollTarget)) {
        setPendingScrollTarget(null);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loading, pendingScrollTarget, setupTab]);

  const participantOptions = useMemo(
    () =>
      rules
        ? toParticipantOptions(rules.participantMin, rules.participantMax)
        : toParticipantOptions(DEMO_RULES.participantMin, DEMO_RULES.participantMax),
    [rules],
  );
  const canConfigure =
    lifecycle?.state === "draft" || lifecycle?.state === "configuring";

  function updateLocalRules(next: Partial<LeagueRules>) {
    setRules((current: LeagueRules | null) => {
      if (!current) {
        return current;
      }
      return { ...current, ...next };
    });
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rules) {
      return;
    }
    setSaveError(null);
    setSaveSuccess(false);

    if (isDemoMode) {
      setSaveSuccess(true);
      setConfigurationSaved(true);
      setSetupTab("invitati");
      return;
    }

    if (!activeLeagueId) {
      setSaveError("Seleziona una lega prima di salvare il regolamento.");
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setSaveError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }

    setSaving(true);
    try {
      const saved = await updateLeagueRules(
        stored.accessToken,
        activeLeagueId,
        buildPayloadFromRules(rules),
      );
      setRules(saved);
      setRulesReloadToken((current) => current + 1);
      setSaveSuccess(true);
      setConfigurationSaved(true);
      setSetupTab("invitati");
      try {
        const panel = await fetchLeagueAdminPanel(stored.accessToken, activeLeagueId);
        setLifecycle(panel.lifecycle);
        setConfigurationSaved(panel.configurationSaved);
      } catch {
        // Salvataggio già riuscito; il lifecycle si aggiorna al prossimo refresh.
      }
    } catch (error) {
      setSaveError(getApiErrorMessage(error, "Impossibile salvare il regolamento."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <PageContainer
      title="Amministrazione lega"
      header={
        <Breadcrumb
          items={[
            { label: "Leghe", href: "/leghe" },
            { label: "Amministrazione" },
          ]}
        />
      }
    >
      {/* «Partite spostate»: in cima alla pagina, solo se ci sono casi da decidere o già decisi.
          `?vai=partite-spostate` (link della notifica agli admin) porta alla scheda. */}
      <LeagueMovedFixturesPanel
        leagueId={activeLeagueId}
        isDemoMode={isDemoMode}
        scrollToOnLoad={new URLSearchParams(search).get("vai") === "partite-spostate"}
      />

      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento configurazione"
          message="Recupero regolamento e opzioni in corso…"
          testId="league-admin-loading"
        />
      ) : null}

      {!loading && loadError ? (
        <UiStatePanel
          state="error"
          title="Errore di caricamento"
          message={loadError}
          testId="league-admin-error"
        />
      ) : null}

      {!loading && !loadError && !rules ? (
        <NoLeagueSelectedPanel
          testId="league-admin-empty"
          emptyMessage="Seleziona una lega e imposta il regolamento prima dell'avvio."
        />
      ) : null}

      {!loading && !loadError && rules ? (
        // Lo stato del mercato serve all'interruttore e al conto degli iscritti (inviti in attesa
        // compresi, Rosario 20/11): si rilegge quando cambiano iscritti, inviti nominativi o
        // regolamento (numero di partecipanti, QA 24-25/11).
        <MarketGateProvider reloadToken={membersReloadToken + invitesReloadToken + rulesReloadToken}>
          {lifecycle ? (
            <LeagueSeasonPanel
              leagueId={activeLeagueId}
              lifecycle={lifecycle}
              isDemoMode={isDemoMode}
              search={search}
              onOpenSetupHint={openSetupHint}
            />
          ) : null}

          {/* Interruttore «Mercato aperto»: a lega incompleta non si accende (decisione del 20/11). */}
          <section
            aria-label="Mercato"
            style={{ marginTop: "1.5rem" }}
            data-testid="league-admin-market"
          >
            <MarketGateBar />
          </section>

          <LeagueRatingVariantPanel
            leagueId={activeLeagueId}
            isDemoMode={isDemoMode}
            current={ratingVariant}
            onChanged={setRatingVariant}
          />

          <section
            aria-labelledby="league-admin-next-title"
            style={{ marginTop: "1.5rem" }}
            data-testid="league-admin-setup"
          >
            <h2 id="league-admin-next-title">Prossime fasi</h2>
            {/* Solo finché la configurazione non è salvata: una lega avviata conta come
                configurata anche senza un salvataggio del regolamento (Rosario 22/11). */}
            {!configurationSaved ? (
              <p data-testid="league-admin-save-first">
                Prima salva la configurazione della lega, poi invita i fantallenatori.
              </p>
            ) : null}

            <Tabs
              value={setupTab}
              onValueChange={(value) => {
                if (value === "invitati" && !configurationSaved) {
                  return;
                }
                setSetupTab(value as SetupTab);
              }}
              aria-label="Fasi di setup lega"
            >
              <TabList>
                <Tab value="configurazione">Configurazione</Tab>
                <Tab value="invitati" disabled={!configurationSaved}>
                  Invitati
                </Tab>
              </TabList>

              <TabPanel value="configurazione">
                <form
                  className="fa-league-admin-form"
                  data-testid="league-admin-form"
                  onSubmit={(event) => void onSubmit(event)}
                >
                  <Select
                    label="Preset regolamento"
                    name="preset"
                    value={rules.presetName}
                    onChange={() => undefined}
                    options={[{ value: "standard", label: "Standard" }]}
                    disabled
                  />

                  <Select
                    label="Partecipanti"
                    name="participants"
                    value={String(rules.participantCount)}
                    onChange={(event) =>
                      updateLocalRules({ participantCount: Number(event.target.value) })
                    }
                    options={participantOptions}
                    disabled={!canConfigure}
                  />

                  <Input
                    label="Crediti iniziali"
                    name="credits"
                    type="number"
                    min={1}
                    disabled={!canConfigure}
                    value={String(rules.totalCredits)}
                    onChange={(event) =>
                      updateLocalRules({ totalCredits: Number(event.target.value) || 0 })
                    }
                  />

                  <Input
                    label="Soglia minuti per il voto"
                    name="minutesThreshold"
                    type="number"
                    min={1}
                    max={30}
                    disabled={!canConfigure}
                    value={String(rules.minutesThreshold)}
                    onChange={(event) =>
                      updateLocalRules({ minutesThreshold: Number(event.target.value) || 0 })
                    }
                  />

                  <Input
                    label="Margine di preavviso lock formazione (minuti)"
                    name="lineupLockMarginMinutes"
                    type="number"
                    min={0}
                    max={60}
                    disabled={!canConfigure}
                    value={String(rules.lineupLockMarginMinutes)}
                    onChange={(event) =>
                      updateLocalRules({
                        lineupLockMarginMinutes: Number(event.target.value) || 0,
                      })
                    }
                  />
                  <p className="fa-field-hint" data-testid="league-admin-lock-margin-hint">
                    Un giocatore si blocca in formazione questi minuti prima dell&apos;inizio della
                    sua partita reale — non del turno intero: la formazione a step resta invariata.
                  </p>

                  <Input
                    label="Titolari minimi schierabili per giocare il turno (%)"
                    name="turnCoverageThreshold"
                    type="number"
                    min={50}
                    max={100}
                    disabled={!canConfigure}
                    value={String(Math.round(rules.turnCoverageThreshold * 100))}
                    onChange={(event) =>
                      updateLocalRules({
                        turnCoverageThreshold: (Number(event.target.value) || 0) / 100,
                      })
                    }
                  />
                  <p className="fa-field-hint" data-testid="league-admin-turn-coverage-hint">
                    Percentuale dei titolari che ogni fantallenatore deve poter schierare perché una
                    giornata diventi un Turno Europeo valido e quindi giocabile (minimo 50%, massimo
                    100%).
                  </p>

                  <fieldset data-testid="league-admin-roster" style={{ marginBottom: "1rem" }}>
                    <legend>Rosa standard (fissa)</legend>
                    <p>{`${rules.roster.rosterSize} giocatori: ${rules.roster.goalkeepers}P-${rules.roster.defenders}D-${rules.roster.midfielders}C-${rules.roster.forwards}A`}</p>
                  </fieldset>

                  <fieldset data-testid="league-admin-options" style={{ marginBottom: "1rem" }}>
                    <legend>Opzioni lega</legend>
                    <label>
                      <input
                        type="checkbox"
                        disabled={!canConfigure}
                        checked={rules.options.allowTrades}
                        onChange={(event) =>
                          updateLocalRules({
                            options: {
                              ...rules.options,
                              allowTrades: event.target.checked,
                            },
                          })
                        }
                      />{" "}
                      Abilita scambi
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        disabled={!canConfigure}
                        checked={rules.options.allowManualInvites}
                        onChange={(event) =>
                          updateLocalRules({
                            options: {
                              ...rules.options,
                              allowManualInvites: event.target.checked,
                            },
                          })
                        }
                      />{" "}
                      Abilita inviti manuali
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        disabled={!canConfigure}
                        checked={rules.options.requireTradeApproval}
                        onChange={(event) =>
                          updateLocalRules({
                            options: {
                              ...rules.options,
                              requireTradeApproval: event.target.checked,
                            },
                          })
                        }
                      />{" "}
                      Richiedi approvazione amministratore per gli scambi
                    </label>
                  </fieldset>

                  <fieldset
                    data-testid="league-admin-market-rules"
                    style={{ marginBottom: "1rem" }}
                  >
                    <legend>Regole mercato</legend>

                    <Input
                      label="Rimborso svincolo volontario (%)"
                      name="voluntaryReleaseRefundPercent"
                      type="number"
                      min={0}
                      max={100}
                      disabled={!canConfigure}
                      value={String(rules.voluntaryReleaseRefundPercent)}
                      onChange={(event) =>
                        updateLocalRules({
                          voluntaryReleaseRefundPercent: Number(event.target.value) || 0,
                        })
                      }
                    />

                    <Input
                      label="Rimborso svincolo per uscita dai cinque campionati (%)"
                      name="leagueExitRefundPercent"
                      type="number"
                      min={0}
                      max={100}
                      disabled={!canConfigure}
                      value={String(rules.leagueExitRefundPercent)}
                      onChange={(event) =>
                        updateLocalRules({
                          leagueExitRefundPercent: Number(event.target.value) || 0,
                        })
                      }
                    />

                    <Input
                      label="Proposte di scambio attive per squadra (max)"
                      name="maxActiveTradeProposalsPerTeam"
                      type="number"
                      min={1}
                      disabled={!canConfigure}
                      value={String(rules.maxActiveTradeProposalsPerTeam)}
                      onChange={(event) =>
                        updateLocalRules({
                          maxActiveTradeProposalsPerTeam: Number(event.target.value) || 1,
                        })
                      }
                    />
                  </fieldset>

                  {saveError ? (
                    <UiStatePanel
                      state="error"
                      title="Configurazione non salvata"
                      message={saveError}
                      testId="league-admin-save-error"
                    />
                  ) : null}

                  {saveSuccess ? (
                    <UiStatePanel
                      state="success"
                      title="Configurazione salvata"
                      message="Regolamento aggiornato. Puoi passare alla tab Invitati."
                      testId="league-admin-save-success"
                    />
                  ) : null}

                  <div className="fa-ds-showcase__row">
                    <Button
                      type="submit"
                      variant="primary"
                      disabled={saving || !canConfigure}
                      data-testid="league-admin-submit"
                    >
                      {saving ? "Salvataggio…" : "Salva configurazione"}
                    </Button>
                    {loadError ? (
                      <Button type="button" variant="ghost" onClick={() => void loadPanel()}>
                        Riprova
                      </Button>
                    ) : null}
                  </div>
                </form>
              </TabPanel>

              <TabPanel value="invitati">
                {!configurationSaved ? (
                  <UiStatePanel
                    state="empty"
                    title="Salva prima la configurazione"
                    message="La tab Invitati si sblocca dopo aver salvato il regolamento."
                    testId="league-admin-invites-locked"
                  />
                ) : (
                  <>
                    <LeagueMembersPanelWithPendingInvites
                      leagueId={activeLeagueId}
                      isDemoMode={isDemoMode}
                      search={search}
                      participantCount={rules.participantCount}
                      participantMin={rules.participantMin}
                      reloadToken={membersReloadToken}
                      onMembersLoaded={setMemberCount}
                      onMembersChanged={refreshAfterMembershipChange}
                      canEditMembers={canConfigure}
                    />
                    <LeagueInvitesPanel
                      leagueId={activeLeagueId}
                      isDemoMode={isDemoMode}
                      search={search}
                    />
                    <ManagerDirectory
                      leagueId={activeLeagueId}
                      isDemoMode={isDemoMode}
                      search={search}
                      title="Inviti nominativi"
                      compact
                      memberCount={memberCount}
                      participantCount={rules.participantCount}
                      reloadToken={membersReloadToken}
                      onMembershipChanged={refreshAfterMembershipChange}
                      onInvitesChanged={refreshAfterInvitesChange}
                    />
                  </>
                )}
              </TabPanel>
            </Tabs>
          </section>

          {lifecycle ? (
            <LeagueDeletePanel
              leagueId={activeLeagueId}
              state={lifecycle.state}
              leagueName={activeLeague?.name ?? "questa lega"}
              isDemoMode={isDemoMode}
            />
          ) : null}
        </MarketGateProvider>
      ) : null}
    </PageContainer>
  );
}
