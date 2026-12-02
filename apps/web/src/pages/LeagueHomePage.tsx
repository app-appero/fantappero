import {
  leagueHomeNextStep,
  type LeagueCalendar,
  type LeagueDetail,
  type LeagueMember,
  type LeagueNextStepTarget,
} from "@fantappero/contracts";
import { countWithNoun, pendingInvitesLabel } from "@fantappero/contracts";
import {
  AvatarInitials,
  Button,
  PageContainer,
  ScrollFade,
  UiStatePanel,
} from "@fantappero/ui";
import { LeagueBreadcrumb } from "../components/PageBreadcrumbs";
import { useCallback, useEffect, useState } from "react";
import {
  fetchLeague,
  fetchLeagueCalendar,
  fetchLeagueMembersPublic,
} from "../api/leagues";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { leagueStateChipClass, leagueStateLabel } from "../leagues/leagueLabels";
import { loadStoredSession } from "../auth/sessionStorage";
import { NoLeagueSelectedPanel } from "../components/NoLeagueSelectedPanel";
import { useIsPhone } from "../layout/useIsPhone";
import { Link, useLocation } from "../router/simpleRouter";
import { parseWireframeStateFromSearch } from "../wireframes/useWireframeState";

const DEMO_LEAGUE: LeagueDetail = {
  id: "lega-demo",
  name: "Lega Demo",
  seasonYear: 2026,
  state: "configuring",
  viewerRole: "member",
  marketOpen: true,
  competitions: [
    { id: "c1", providerId: 39, name: "Premier League", country: "England" },
    { id: "c2", providerId: 140, name: "La Liga", country: "Spain" },
    { id: "c3", providerId: 135, name: "Serie A", country: "Italy" },
  ],
  rules: {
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
    maxAutomaticSubstitutions: 5,
    voluntaryReleaseRefundPercent: 50,
    leagueExitRefundPercent: 100,
    maxActiveTradeProposalsPerTeam: 10,
    options: { allowTrades: true, allowManualInvites: true, requireTradeApproval: false },
  },
};

const DEMO_MEMBERS: LeagueMember[] = [
  {
    userId: "user-1",
    displayName: "Marco Rossi",
    userType: "human",
    role: "league_admin",
    joinedAt: "2026-07-01T10:00:00Z",
  },
  {
    userId: "user-2",
    displayName: "Giulia Bianchi",
    userType: "human",
    role: "member",
    joinedAt: "2026-07-02T10:00:00Z",
  },
];

const DEMO_CALENDAR: LeagueCalendar = {
  id: "cal-1",
  leagueId: "lega-demo",
  status: "confirmed",
  format: "single_round_robin",
  algorithmVersion: "v1",
  participantCount: 8,
  roundCount: 7,
  matchupCount: 28,
  byeCount: 0,
  generatedAt: "2026-08-01T10:00:00Z",
  confirmedAt: "2026-08-01T12:00:00Z",
  rounds: [],
  summary: { message: "Calendario confermato (demo)." },
};

const NEXT_STEP_PATH: Record<LeagueNextStepTarget, string> = {
  admin: "/lega/amministrazione",
  roster: "/rosa",
  auction: "/asta",
  formation: "/formazione",
  standings: "/classifica",
};

/** Link del «Prossimo passo»: porta con sé la lega (`?lega=`), anche per chi è in più leghe. */
export function leagueNextStepHref(target: LeagueNextStepTarget, leagueId: string): string {
  return `${NEXT_STEP_PATH[target]}?lega=${encodeURIComponent(leagueId)}`;
}

/** Home lega minima M1: contesto, regolamento, partecipanti, placeholder M2 (EP03-UX-02). */
export function LeagueHomePage() {
  const { isDemoMode, activeLeagueId, activeLeague, can } = useAuth();
  const { search } = useLocation();
  const demoState = isDemoMode ? parseWireframeStateFromSearch(search) : null;
  const params = new URLSearchParams(search);
  const calendarDemo = params.get("calendario");
  // A telefono (Stile n. 12a) il regolamento è chiuso di serie, «Regolamento ▸»; da 768 px è sempre aperto.
  const isPhone = useIsPhone();
  const [rulesChoice, setRulesChoice] = useState<boolean | null>(null);
  const rulesOpen = rulesChoice ?? !isPhone;

  const [league, setLeague] = useState<LeagueDetail | null>(() =>
    isDemoMode && demoState !== "empty" && demoState !== "error" ? DEMO_LEAGUE : null,
  );
  const [members, setMembers] = useState<LeagueMember[]>(() =>
    isDemoMode && demoState !== "empty" && demoState !== "error" ? DEMO_MEMBERS : [],
  );
  const [calendar, setCalendar] = useState<LeagueCalendar | null>(() =>
    isDemoMode && calendarDemo !== "empty" && demoState !== "empty" && demoState !== "error"
      ? DEMO_CALENDAR
      : null,
  );
  const [loading, setLoading] = useState(() =>
    isDemoMode ? demoState === "loading" : true,
  );
  const [loadError, setLoadError] = useState<string | null>(() =>
    isDemoMode && demoState === "error" ? "Impossibile caricare la home lega (demo)." : null,
  );

  const loadHome = useCallback(async () => {
    if (isDemoMode) {
      if (demoState === "loading") {
        setLoading(true);
        setLeague(null);
        setMembers([]);
        setCalendar(null);
        setLoadError(null);
        return;
      }
      if (demoState === "error") {
        setLoading(false);
        setLeague(null);
        setMembers([]);
        setCalendar(null);
        setLoadError("Impossibile caricare la home lega (demo).");
        return;
      }
      if (demoState === "empty") {
        setLoading(false);
        setLeague(null);
        setMembers([]);
        setCalendar(null);
        setLoadError(null);
        return;
      }
      setLeague({
        ...DEMO_LEAGUE,
        id: activeLeagueId ?? DEMO_LEAGUE.id,
        name: activeLeague?.name ?? DEMO_LEAGUE.name,
        viewerRole: activeLeague?.role ?? "member",
      });
      setMembers(DEMO_MEMBERS);
      setCalendar(calendarDemo === "empty" ? null : DEMO_CALENDAR);
      setLoading(false);
      setLoadError(null);
      return;
    }

    if (!activeLeagueId) {
      setLoading(false);
      setLeague(null);
      setMembers([]);
      setCalendar(null);
      setLoadError(null);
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
      const [detail, roster, cal] = await Promise.all([
        fetchLeague(stored.accessToken, activeLeagueId),
        fetchLeagueMembersPublic(stored.accessToken, activeLeagueId),
        fetchLeagueCalendar(stored.accessToken, activeLeagueId),
      ]);
      setLeague(detail);
      setMembers(roster);
      setCalendar(cal);
    } catch (error) {
      setLoadError(getApiErrorMessage(error, "Impossibile caricare la home della lega."));
      setLeague(null);
      setMembers([]);
      setCalendar(null);
    } finally {
      setLoading(false);
    }
  }, [activeLeague, activeLeagueId, calendarDemo, demoState, isDemoMode]);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  const isAdmin = league?.viewerRole === "league_admin" || can(["league:admin"]);
  const nextStep = league ? leagueHomeNextStep(league.state, { isAdmin }) : null;

  return (
    <PageContainer
      title="Home lega"
      header={
        <LeagueBreadcrumb leagueName={league?.name} />
      }
    >
      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento home lega"
          message="Recupero contesto, regolamento e partecipanti…"
          testId="league-home-loading"
        />
      ) : null}

      {!loading && loadError ? (
        <div>
          <UiStatePanel
            state="error"
            title="Home non disponibile"
            message={loadError}
            testId="league-home-error"
          />
          <Button type="button" variant="ghost" onClick={() => void loadHome()}>
            Riprova
          </Button>
        </div>
      ) : null}

      {!loading && !loadError && !league ? (
        <NoLeagueSelectedPanel
          testId="league-home-empty"
          emptyMessage="Scegli una lega dal selettore in alto, creane una o unisciti con un codice invito."
        />
      ) : null}

      {!loading && !loadError && league ? (
        <div data-testid="league-home-content" className="fa-lhome">
          <section className="fa-lhome__hero" aria-labelledby="league-home-context-title">
            <div className="fa-lhome__hero-main">
              <div className="fa-lhome__chips">
                <span className={leagueStateChipClass(league.state)} data-testid="league-home-state-chip">
                  {leagueStateLabel(league.state)}
                </span>
                <span className="fa-lhome__chip">Stagione {league.seasonYear}</span>
                <span className="fa-lhome__chip">
                  {league.viewerRole === "league_admin" ? "Amministratore" : "Partecipante"}
                </span>
              </div>
              <h2 id="league-home-context-title" className="fa-lhome__name">
                {league.name}
              </h2>
              {isAdmin ? (
                <Link to={`/lega/amministrazione?leagueId=${league.id}`}>
                  <Button variant="secondary" data-testid="league-home-admin-link">
                    Amministrazione lega
                  </Button>
                </Link>
              ) : null}
            </div>
            <div className="fa-lhome__next" data-testid="league-home-next-step">
              <span className="fa-lhome__label">Prossimo passo</span>
              <strong className="fa-lhome__next-title">{nextStep?.title}</strong>
              {nextStep ? (
                <Link
                  to={leagueNextStepHref(nextStep.target, league.id)}
                  className="fa-btn fa-btn--primary"
                  data-testid="league-home-next-step-link"
                >
                  {nextStep.actionLabel}
                </Link>
              ) : null}
            </div>
          </section>

          {league.rules ? (
            <div className="fa-lhome__stats">
              <div className="fa-lhome__stat">
                <span className="fa-lhome__label">Partecipanti</span>
                <strong>
                  {members.length}/{league.rules.participantCount}
                </strong>
                {/* Inviti nominativi in attesa: tengono un posto (Rosario, 20/11). */}
                {(league.pendingInviteCount ?? 0) > 0 ? (
                  <small data-testid="league-home-pending-invites">
                    {pendingInvitesLabel(league.pendingInviteCount ?? 0)}
                  </small>
                ) : null}
                <small>
                  {league.rules.participantMin}–{league.rules.participantMax} consentiti
                </small>
              </div>
              <div className="fa-lhome__stat">
                <span className="fa-lhome__label">Crediti</span>
                <strong>{league.rules.totalCredits}</strong>
                <small>per squadra</small>
              </div>
              <div className="fa-lhome__stat">
                <span className="fa-lhome__label">Rosa</span>
                <strong>{league.rules.roster.rosterSize}</strong>
                <small>
                  {league.rules.roster.goalkeepers}P·{league.rules.roster.defenders}D·
                  {league.rules.roster.midfielders}C·{league.rules.roster.forwards}A
                </small>
              </div>
              <div className="fa-lhome__stat">
                <span className="fa-lhome__label">Campionati</span>
                <strong>{league.competitions.length}</strong>
                <small>{league.competitions.map((competition) => competition.name).join(" · ") || "—"}</small>
              </div>
            </div>
          ) : null}

          <div className="fa-lhome__cols">
            <section aria-labelledby="league-home-members-title" className="fa-lhome__card">
              <h2 id="league-home-members-title">Partecipanti</h2>
              {members.length === 0 ? (
                <UiStatePanel
                  state="empty"
                  title="Nessun partecipante"
                  message="Non risultano iscritti in questa lega."
                  testId="league-home-members-empty"
                />
              ) : (
                // A telefono i partecipanti sono una fila di avatar che scorre di lato, con la sfumatura sul bordo.
                <ScrollFade className="fa-lhome__members-scroll">
                  <ul className="fa-lhome__members" data-testid="league-home-members-list">
                    {members.map((member) => (
                      <li key={member.userId}>
                        <AvatarInitials name={member.displayName} className="fa-lhome__avatar" />
                        <span>
                          <strong>{member.displayName}</strong>
                          <small>{member.role === "league_admin" ? "Amministratore" : "Partecipante"}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </ScrollFade>
              )}
            </section>

            <section aria-labelledby="league-home-rules-title" className="fa-lhome__card">
              <h2 id="league-home-rules-title">
                {isPhone ? (
                  <button
                    type="button"
                    className="fa-lhome__rules-toggle"
                    aria-expanded={rulesOpen}
                    aria-controls="league-home-rules-body"
                    onClick={() => setRulesChoice(!rulesOpen)}
                    data-testid="league-home-rules-toggle"
                  >
                    <span>Regolamento</span>
                    <span aria-hidden="true">{rulesOpen ? "▾" : "▸"}</span>
                  </button>
                ) : (
                  "Regolamento"
                )}
              </h2>
              <div id="league-home-rules-body" hidden={!rulesOpen} data-testid="league-home-rules-body">
              {league.rules ? (
                <dl className="fa-lhome__rules">
                  <div>
                    <dt>Regole</dt>
                    <dd>{league.rules.presetName}</dd>
                  </div>
                  <div>
                    <dt>Crediti iniziali</dt>
                    <dd>{league.rules.totalCredits}</dd>
                  </div>
                  <div>
                    <dt>Soglia minuti per il voto</dt>
                    <dd>{league.rules.minutesThreshold} min</dd>
                  </div>
                  <div>
                    <dt>Blocco formazione</dt>
                    <dd>{league.rules.lineupLockMarginMinutes} min</dd>
                  </div>
                  {/* Le «Domande frequenti» (1.4) rimandano qui per il minimo di partite del turno. */}
                  <div>
                    <dt>Partite minime per turno</dt>
                    <dd>{league.rules.minFixturesPerRound}</dd>
                  </div>
                  <div>
                    <dt>Titolari minimi per il turno</dt>
                    <dd>{Math.round(league.rules.turnCoverageThreshold * 100)}%</dd>
                  </div>
                  {/* Le «Domande frequenti» (1.4) rimandano qui per il numero di cambi della lega. */}
                  {league.rules.maxAutomaticSubstitutions != null ? (
                    <div>
                      <dt>Cambi automatici (max)</dt>
                      <dd>{league.rules.maxAutomaticSubstitutions}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>Scambi</dt>
                    <dd>{league.rules.options.allowTrades ? "Attivi" : "Disattivati"}</dd>
                  </div>
                  <div>
                    <dt>Inviti manuali</dt>
                    <dd>{league.rules.options.allowManualInvites ? "Attivi" : "Disattivati"}</dd>
                  </div>
                  <div>
                    <dt>Approvazione scambi</dt>
                    <dd>{league.rules.options.requireTradeApproval ? "Richiesta" : "Non richiesta"}</dd>
                  </div>
                  <div>
                    <dt>Rimborso svincolo volontario</dt>
                    <dd>{league.rules.voluntaryReleaseRefundPercent}%</dd>
                  </div>
                  <div>
                    <dt>Rimborso uscita dai cinque campionati</dt>
                    <dd>{league.rules.leagueExitRefundPercent}%</dd>
                  </div>
                  <div>
                    <dt>Proposte di scambio attive (max)</dt>
                    <dd>{league.rules.maxActiveTradeProposalsPerTeam}</dd>
                  </div>
                </dl>
              ) : (
                <UiStatePanel
                  state="empty"
                  title="Regolamento non impostato"
                  message="L'amministratore deve ancora completare la configurazione."
                  testId="league-home-rules-empty"
                />
              )}
              </div>
            </section>
          </div>

          <section aria-labelledby="league-home-calendar-title" style={{ marginTop: "1.5rem" }}>
            <h2 id="league-home-calendar-title">Calendario</h2>
            {calendar ? (
              <UiStatePanel
                state="success"
                title="Calendario confermato"
                message={`${countWithNoun(calendar.roundCount, "turno", "turni")} · ${calendar.matchupCount} scontri · formato a girone unico.`}
                testId="league-home-calendar"
              />
            ) : (
              <UiStatePanel
                state="empty"
                title="Calendario non disponibile"
                message="Il calendario scontri diretti non è ancora stato generato o confermato."
                testId="league-home-calendar-empty"
              />
            )}
          </section>

          <section aria-labelledby="league-home-next-title" style={{ marginTop: "1.5rem" }}>
            <h2 id="league-home-next-title">Prossime fasi</h2>
            <p>Funzioni di gioco disponibili dalla prossima fase.</p>
            <div className="fa-ds-showcase__row">
              <Link to="/rosa" data-testid="league-home-roster-link">
                Vai alla rosa
              </Link>
              <Link to="/formazione">Vai alla formazione</Link>
              <Link to="/turni" data-testid="league-home-matchday-link">
                Vai ai turni
              </Link>
            </div>
          </section>
        </div>
      ) : null}
    </PageContainer>
  );
}
