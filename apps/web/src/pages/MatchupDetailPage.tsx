import type { H2HMatchupDetail, H2HPlayerScore, H2HSideLineup } from "@fantappero/contracts";
import {
  H2H_GOALS_LABEL,
  H2H_POINTS_LABEL,
  describeH2HResult,
  emptyLineupMessage,
  enteredFromBench,
  isMatchupRoundConcluded,
  sideModuleLabel,
  fantasyBadgesFromBonusMalus,
  substitutionBadges,
  playerVoteState,
  showsProbableHalo,
  cleanDisplayName,
  formatFantasyGoals,
  formatFantasyPoints,
  layoutFromModule,
  probableToneOf, playerAvatarUrl
} from "@fantappero/contracts";
import {
  Badge,
  Breadcrumb,
  Button,
  FootballPitch,
  PageContainer,
  UiStatePanel,
  type PitchPlayer,
} from "@fantappero/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAthleteCard } from "../athletes/AthleteCard";
import { fetchH2HMatchup } from "../api/leagues";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { useLiveMatchupPolling } from "../matchday/useLiveMatchupPolling";
import { Link, useLocation } from "../router/simpleRouter";
import { BenchTabs, MatchupPlayerRow, RosterVersus, SideMovesBadge, kickoffCountdown, useNow } from "./MatchupSideParts";
import { parseWireframeStateFromSearch } from "../wireframes/useWireframeState";

const DEMO_DETAIL: H2HMatchupDetail = {
  slotId: "slot-demo-1",
  leagueId: "lega-demo",
  roundNumber: 1,
  fantasyRoundId: "turn-demo-1",
  homologationStatus: "provisional",
  europeanTurnStatus: "locked",
  live: true,
  isBye: false,
  home: {
    fantasyTeamId: "team-a",
    teamName: "Marco FC",
    displayName: "Marco",
    module: "4-3-3",
    lineupSource: "effective",
    totalScore: 72.5,
    fantasyGoals: 2,
    starters: [
      {
        athleteId: "a1",
        name: "Portiere",
        role: "P",
        fantasyScore: 6.5,
        isEffectiveStarter: true,
        isBench: false,
      },
      {
        athleteId: "a2",
        name: "Attaccante",
        role: "A",
        fantasyScore: 8,
        isEffectiveStarter: true,
        isBench: false,
      },
    ],
    bench: [
      {
        athleteId: "a3",
        name: "Panchinaro",
        role: "C",
        fantasyScore: 6,
        isEffectiveStarter: false,
        isBench: true,
      },
    ],
  },
  away: {
    fantasyTeamId: "team-b",
    teamName: "Giulia United",
    displayName: "Giulia",
    module: "3-5-2",
    lineupSource: "effective",
    totalScore: 68,
    fantasyGoals: 1,
    starters: [
      {
        athleteId: "b1",
        name: "Portiere",
        role: "P",
        fantasyScore: 6,
        isEffectiveStarter: true,
        isBench: false,
      },
      {
        athleteId: "b2",
        name: "Centrocampista",
        role: "C",
        fantasyScore: 7,
        isEffectiveStarter: true,
        isBench: false,
      },
    ],
    bench: [],
  },
  result: {
    homeScore: 72.5,
    awayScore: 68,
    homeFantasyGoals: 2,
    awayFantasyGoals: 1,
    outcome: "home",
    resultFinal: false,
    computedAt: "2026-08-17T18:00:00.000Z",
  },
};

/** `"7,5"`, `"6,5 LIVE"`, `"6 LIVE"` (provvisorio) o `"S.V."`; `null` se non ancora sceso in campo (§21). */
function playerScoreLabel(player: H2HPlayerScore): string | null {
  return playerVoteState(player).label;
}

function toFantasyPitchPlayers(players: readonly H2HPlayerScore[], now: number): PitchPlayer[] {
  return players.map((player) => ({
    id: player.athleteId,
    athleteId: player.athleteId,
    name: cleanDisplayName(player.name),
    role: player.role,
    badges: [...fantasyBadgesFromBonusMalus(player.bonusMalus ?? []), ...substitutionBadges(player)],
    // Finché il titolare non è sceso in campo, al posto del voto si mostra
    // il countdown al calcio d'inizio, come già succede nella panchina.
    scoreLabel: playerScoreLabel(player) ?? kickoffCountdown(player, now),
    photoUrl: playerAvatarUrl(player.athleteId, player.realTeamName),
    ...(() => {
      // L'alone delle formazioni probabili serve prima della partita: con voto, voto LIVE o S.V. non c'è più.
      const tone = showsProbableHalo(player) ? probableToneOf(player) : null;
      return {
        probableStarter: tone === "starter",
        probableState:
          tone === "bench" || tone === "expelled" || tone === "unavailable" || tone === "doubt" ? tone : null,
      };
    })(),
    live: playerVoteState(player).live,
    voteKind: (() => {
      const kind = playerVoteState(player).kind;
      return kind === "sv" || kind === "provisional" ? kind : kind === "voted" ? "final" : null;
    })(),
  }));
}

/**
 * Telefono: le due squadre sono due pagine affiancate (si sfoglia di lato) con un selettore
 * in alto; su schermi larghi restano due colonne come prima (il selettore è nascosto).
 */
function SidePager({ detail }: { detail: H2HMatchupDetail }) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState<0 | 1>(0);
  const concluded = isMatchupRoundConcluded(detail);
  const away = detail.away;
  const labelOf = (side: H2HSideLineup) => {
    const module = sideModuleLabel(side);
    return `${side.teamName ?? side.displayName}${module ? ` · ${module}` : ""}`;
  };
  const go = (index: 0 | 1) => {
    const row = rowRef.current;
    setActive(index);
    if (row && row.children[index]) {
      row.scrollTo?.({ left: (row.children[index] as HTMLElement).offsetLeft - row.offsetLeft, behavior: "smooth" });
    }
  };
  const onScroll = () => {
    const row = rowRef.current;
    if (!row || row.children.length < 2) {
      return;
    }
    const second = row.children[1] as HTMLElement;
    setActive(row.scrollLeft > (second.offsetLeft - row.offsetLeft) / 2 ? 1 : 0);
  };
  return (
    <>
      {away ? (
        <div className="fa-sidepager" role="tablist" aria-label="Squadra" data-testid="matchup-side-pager">
          {([detail.home, away] as const).map((side, index) => (
            <button
              key={index}
              type="button"
              role="tab"
              aria-selected={active === index}
              className={`fa-sidepager__tab${active === index ? " fa-sidepager__tab--active" : ""}`}
              onClick={() => go(index as 0 | 1)}
            >
              {labelOf(side)}
            </button>
          ))}
        </div>
      ) : null}
      <div className="fa-pitch-row" ref={rowRef} onScroll={onScroll}>
        <SideBlock side={detail.home} title="home" roundConcluded={concluded} />
        {away ? <SideBlock side={away} title="away" roundConcluded={concluded} /> : null}
      </div>
    </>
  );
}

type MatchupView = "campo" | "affiancata";


export function SideBlock({
  side,
  title,
  roundConcluded = false,
}: {
  side: H2HSideLineup;
  title: string;
  /** Turno concluso: la squadra senza formazione fa 0 punti. */
  roundConcluded?: boolean;
}) {
  const athleteCard = useAthleteCard();
  const now = useNow();
  const teamLabel = side.teamName ?? side.displayName;
  const entered = enteredFromBench(side.bench);
  const module = sideModuleLabel(side);
  return (
    <section data-testid={`matchup-side-${title}`}>
      <h2 className="fa-matchup-side-title">
        <span>
          {teamLabel}
          {module ? ` · ${module}` : ""}
        </span>
        <SideMovesBadge side={side} variant="text" />
      </h2>
      <p>
        {H2H_POINTS_LABEL}: <strong>{formatFantasyPoints(side.totalScore)}</strong>
        {" · "}
        {H2H_GOALS_LABEL}: <strong>{formatFantasyGoals(side.fantasyGoals)}</strong>
        {" · "}
        Fonte:{" "}
        {side.lineupSource === "effective"
          ? "formazione effettiva"
          : side.lineupSource === "submitted"
            ? "formazione schierata"
            : "non disponibile"}
      </p>
      {side.starters.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Formazione assente"
          message={emptyLineupMessage(roundConcluded)}
          testId={`matchup-lineup-empty-${title}`}
        />
      ) : (
        <>
          <FootballPitch
            title={`Titolari — ${teamLabel}`}
            players={toFantasyPitchPlayers(side.starters, now)}
            onAthletePress={athleteCard?.open}
            positions={layoutFromModule(
              side.starters,
              side.module,
              (player) => player.role,
              (player) => player.athleteId,
              (player) => side.starters.indexOf(player),
            )}
            pitchAriaLabel={`Titolari ${teamLabel}`}
          />
          {entered.length > 0 ? (
            <>
              <h3>Entrati dalla panchina</h3>
              <ul className="fa-mlist" data-testid={`matchup-auto-subs-${title}`}>
                {entered.map((player) => (
                  <MatchupPlayerRow key={player.athleteId} player={player} now={now} testIdPrefix="matchup-auto-sub" />
                ))}
              </ul>
            </>
          ) : null}
          {side.bench.length > 0 ? (
            <>
              <h3>Panchina e tribuna</h3>
              <BenchTabs side={side} title={title} />
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

function outcomeLabel(outcome: "home" | "away" | "draw" | null): string {
  if (outcome === "home") {
    return "Vittoria casa";
  }
  if (outcome === "away") {
    return "Vittoria trasferta";
  }
  if (outcome === "draw") {
    return "Pareggio";
  }
  return "Esito non disponibile";
}

/** Dettaglio scontro H2H: confronto formazioni + punteggi live. */
export function MatchupDetailPage() {
  const { isDemoMode, activeLeagueId, can } = useAuth();
  const { pathname, search } = useLocation();
  const demoState = isDemoMode ? parseWireframeStateFromSearch(search) : null;
  const slotId = pathname.startsWith("/turni/scontro/")
    ? pathname.slice("/turni/scontro/".length).split("/")[0] || null
    : null;

  const canView = can(["matchday:view"]);
  const [detail, setDetail] = useState<H2HMatchupDetail | null>(() =>
    isDemoMode && demoState === "success" ? DEMO_DETAIL : null,
  );
  const resultDisplay = describeH2HResult(detail?.result);
  const [view, setView] = useState<MatchupView>(() => {
    try {
      return window.localStorage.getItem("fantappero.matchupView") === "affiancata" ? "affiancata" : "campo";
    } catch {
      return "campo";
    }
  });
  const chooseView = (next: MatchupView) => {
    setView(next);
    try {
      window.localStorage.setItem("fantappero.matchupView", next);
    } catch {
      /* preferenza non salvata */
    }
  };
  const [loading, setLoading] = useState(() => (isDemoMode ? demoState === "loading" : true));
  const [error, setError] = useState<string | null>(() =>
    isDemoMode && demoState === "error" ? "Impossibile caricare lo scontro (demo)." : null,
  );

  const loadDetail = useCallback(async () => {
    if (isDemoMode) {
      if (demoState === "loading") {
        setLoading(true);
        return;
      }
      if (demoState === "error") {
        setLoading(false);
        setError("Impossibile caricare lo scontro (demo).");
        setDetail(null);
        return;
      }
      if (demoState === "empty") {
        setLoading(false);
        setError(null);
        setDetail(null);
        return;
      }
      setLoading(false);
      setError(null);
      setDetail(DEMO_DETAIL);
      return;
    }

    if (!activeLeagueId || !slotId) {
      setLoading(false);
      setDetail(null);
      setError(slotId ? null : "Scontro non specificato.");
      return;
    }

    const session = loadStoredSession();
    if (!session?.accessToken) {
      setLoading(false);
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const next = await fetchH2HMatchup(session.accessToken, activeLeagueId, slotId);
      setDetail(next);
    } catch (err) {
      setError(getApiErrorMessage(err, "Impossibile caricare lo scontro."));
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [activeLeagueId, demoState, isDemoMode, slotId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const { degraded: liveDegraded } = useLiveMatchupPolling(
    activeLeagueId,
    slotId,
    detail,
    setDetail,
    !isDemoMode,
  );

  const showForbidden = (isDemoMode && demoState === "forbidden") || !canView;

  return (
    <PageContainer
      title="Scontro diretto"
      header={
        <Breadcrumb
          items={[
            { label: "Leghe", href: "/leghe" },
            { label: "Turni", href: "/turni?tab=calendario" },
            { label: "Scontro" },
          ]}
        />
      }
    >
      <p>
        <Link to="/turni?tab=calendario" data-testid="matchup-back">
          ← Torna al calendario fantallenatori
        </Link>
      </p>

      {showForbidden ? (
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non hai accesso al dettaglio dello scontro."
          testId="matchup-forbidden"
        />
      ) : null}

      {!showForbidden && loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento scontro"
          message="Recupero formazioni e punteggi…"
          testId="matchup-loading"
        />
      ) : null}

      {!showForbidden && !loading && error ? (
        <div data-testid="matchup-error-wrap">
          <UiStatePanel
            state="error"
            title="Scontro non disponibile"
            message={error}
            testId="matchup-error"
          />
          <Button type="button" variant="secondary" onClick={() => void loadDetail()}>
            Ricarica
          </Button>
        </div>
      ) : null}

      {!showForbidden && !loading && !error && !detail ? (
        <UiStatePanel
          state="empty"
          title="Scontro non trovato"
          message="Lo scontro richiesto non è presente nel calendario confermato."
          testId="matchup-empty"
        />
      ) : null}

      {!showForbidden && !loading && !error && detail ? (
        <div className="fa-ds-showcase__stack" data-testid="matchup-detail">
          <p>
            Giornata {detail.roundNumber}
            {detail.live ? (
              <>
                {" · "}
                <Badge variant="warning" data-testid="matchup-live-badge">
                  Live
                </Badge>
              </>
            ) : null}
            {detail.result ? (
              <>
                {" · "}
                <Badge
                  variant={resultDisplay.status === "final" ? "success" : "warning"}
                  data-testid="matchup-result-status"
                >
                  {resultDisplay.statusLabel}
                </Badge>
              </>
            ) : null}
            {liveDegraded ? (
              <span data-testid="matchup-live-degraded"> · Aggiornamento live rallentato…</span>
            ) : null}
          </p>

          {detail.isBye ? (
            <UiStatePanel
              state="empty"
              title="Riposo"
              message={`${detail.home.teamName ?? detail.home.displayName} è a riposo in questa giornata.`}
              testId="matchup-bye"
            />
          ) : (
            <>
              <div data-testid="matchup-result-summary">
                <p>
                  <strong>{detail.home.teamName ?? detail.home.displayName}</strong>
                  {" contro "}
                  <strong>{detail.away?.teamName ?? detail.away?.displayName ?? "Avversario"}</strong>
                </p>
                <dl className="fa-h2h-score" data-testid="matchup-result-score">
                  <div className="fa-h2h-score__row">
                    <dt className="fa-h2h-score__term">{H2H_GOALS_LABEL}</dt>
                    <dd className="fa-h2h-score__value" data-testid="matchup-result-goals">
                      {resultDisplay.goalsLine}
                    </dd>
                  </div>
                  <div className="fa-h2h-score__row">
                    <dt className="fa-h2h-score__term">{H2H_POINTS_LABEL}</dt>
                    <dd className="fa-h2h-score__value" data-testid="matchup-result-points">
                      {resultDisplay.pointsLine}
                    </dd>
                  </div>
                </dl>
                {resultDisplay.unavailableHint ? (
                  <p className="fa-h2h-score__hint" data-testid="matchup-result-hint">
                    {resultDisplay.unavailableHint}
                  </p>
                ) : null}
                <p>
                  {resultDisplay.statusLabel}
                  {" · "}
                  {outcomeLabel(detail.result?.outcome ?? null)}
                </p>
              </div>
              <div className="fa-mview" role="group" aria-label="Vista" data-testid="matchup-view-toggle">
                {(
                  [
                    ["campo", "Campo"],
                    ["affiancata", "Affiancata"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={view === id}
                    className={`fa-mview__btn${view === id ? " fa-mview__btn--active" : ""}`}
                    onClick={() => chooseView(id)}
                    data-testid={`matchup-view-${id}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {view === "affiancata" && detail.away ? (
                <RosterVersus home={detail.home} away={detail.away} />
              ) : (
                <SidePager detail={detail} />
              )}
            </>
          )}
        </div>
      ) : null}
    </PageContainer>
  );
}
