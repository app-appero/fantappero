import type {
  FixtureLineup,
  FixtureUnavailablePlayer,
  FixtureLineupPlayer,
  FixtureLiveDetail,
  FixtureTimelineEvent,
  MatchBadge,
  ProviderFeedState,
} from "@fantappero/contracts";
import { layoutFromGrid, layoutFromRoles, mapFixtureMatchStatus, pitchRoleCodeFromGrid, realMatchBadgesByAthlete,
  playerAvatarUrl,
  clubCrestUrl,
  absenceChipLabel,
  absenceLine,
  italianVarEventText,
} from "@fantappero/contracts";
import type { TimelineEntry } from "@fantappero/ui";
import {
  AssistIcon,
  Badge,
  Button,
  FootballPitch,
  GoalIcon,
  MatchTimeline,
  OwnGoalIcon,
  PageContainer,
  PenaltyIcon,
  PenaltyMissedIcon,
  RedCardIcon,
  RoleBadge,
  SubstitutionInIcon,
  SubstitutionOutIcon,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  UiStatePanel,
  VarIcon,
  YellowCardIcon,
} from "@fantappero/ui";
import { LeagueBreadcrumb } from "../components/PageBreadcrumbs";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { AthleteName, useAthleteCard } from "../athletes/AthleteCard";
import { fetchFixtureLiveDetail } from "../api/leagues";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { useIsPhone } from "../layout/useIsPhone";
import { useLiveFixturePolling } from "../matchday/useLiveFixturePolling";
import { Link, useLocation } from "../router/simpleRouter";

const KICKOFF_FORMAT = new Intl.DateTimeFormat("it-IT", {
  dateStyle: "short",
  timeStyle: "short",
});

/** Stato partita in copy italiano, senza inventare ciò che il provider non dice. */
const STATUS_LABELS: Record<string, string> = {
  NS: "Non iniziata",
  "1H": "Primo tempo",
  HT: "Intervallo",
  "2H": "Secondo tempo",
  ET: "Supplementari",
  BT: "Pausa supplementari",
  P: "Rigori",
  LIVE: "In corso",
  INT: "Interrotta",
  SUSP: "Sospesa",
  FT: "Finita",
  AET: "Finita dopo i supplementari",
  PEN: "Finita ai rigori",
  PST: "Rinviata",
  CANC: "Annullata",
  ABD: "Abbandonata",
  AWD: "Vittoria a tavolino",
  WO: "Walkover",
};

const FEED_VARIANTS: Record<ProviderFeedState, "success" | "warning" | "neutral"> = {
  fresh: "success",
  delayed: "warning",
  stale: "warning",
  degraded: "warning",
  unavailable: "neutral",
};

export function statusLabel(statusShort: string, statusElapsed: number | null): string {
  const base = STATUS_LABELS[statusShort.toUpperCase()] ?? statusShort;
  return statusElapsed === null ? base : `${base} · ${statusElapsed}'`;
}

function formatKickoff(value: string | null): string {
  if (!value) {
    return "Orario non disponibile";
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Orario non disponibile" : KICKOFF_FORMAT.format(parsed);
}

/** Id stabile per collegare un giocatore alla sua posizione sul campo; l'id dell'atleta resta la chiave per i badge evento. */
function pitchPlayerId(player: FixtureLineupPlayer): string {
  return player.athleteId ?? `${player.name}-${player.shirtNumber ?? ""}`;
}

function toPitchPlayers(
  players: readonly FixtureLineupPlayer[],
  badgesByAthlete: Map<string, MatchBadge[]>,
  assignedRoles: ReadonlyMap<string, string> | null,
  clubName: string,
) {
  // Se il layout è costruito dai ruoli reali (vedi `layoutFromRoles`) il
  // badge mostra il ruolo assegnato. Altrimenti si ricade sul grid, che decide la riga
  // su cui il giocatore viene disegnato, così badge e riga restano coerenti.
  const allGrids = players.map((player) => player.grid);
  return players.map((player) => ({
    id: pitchPlayerId(player),
    athleteId: player.athleteId,
    shirtNumber: player.shirtNumber,
    name: player.name,
    role: assignedRoles
      ? (assignedRoles.get(pitchPlayerId(player)) ?? player.position ?? null)
      : (pitchRoleCodeFromGrid(player.grid, allGrids) ?? player.position),
    badges: player.athleteId ? badgesByAthlete.get(player.athleteId) : undefined,
    photoUrl: playerAvatarUrl(player.athleteId ?? `${clubName}-${player.name}-${player.shirtNumber ?? ""}`, clubName),
  }));
}

/** Stato reale del panchinaro (§14): non un fisso "può subentrare" a partita finita. */
function benchStatusLabel(player: FixtureLineupPlayer, events: readonly FixtureTimelineEvent[]): string {
  if (!player.athleteId) {
    return "Non utilizzato";
  }
  const entered = events.find(
    (event) => event.eventType.toLowerCase() === "subst" && event.relatedAthleteId === player.athleteId,
  );
  if (entered) {
    return `Entrato al ${entered.minuteLabel}`;
  }
  const sentOff = events.find(
    (event) =>
      event.athleteId === player.athleteId &&
      event.eventType.toLowerCase() === "card" &&
      (event.eventDetail ?? "").toLowerCase().includes("red"),
  );
  if (sentOff) {
    return `Espulso dalla panchina al ${sentOff.minuteLabel}`;
  }
  return "Non utilizzato";
}

function subMinute(player: FixtureLineupPlayer, events: readonly FixtureTimelineEvent[]): string | null {
  const entered = events.find(
    (event) => event.eventType.toLowerCase() === "subst" && event.relatedAthleteId === player.athleteId,
  );
  return entered ? entered.minuteLabel : null;
}

function isSentOff(player: FixtureLineupPlayer, events: readonly FixtureTimelineEvent[]): boolean {
  return events.some(
    (event) =>
      event.athleteId === player.athleteId &&
      event.eventType.toLowerCase() === "card" &&
      (event.eventDetail ?? "").toLowerCase().includes("red"),
  );
}

function isSuspension(kind: string | null): boolean {
  const normalized = (kind ?? "").toLowerCase();
  return ["suspension", "suspended", "red", "red_card", "redcard"].includes(normalized);
}

/** Panchina e indisponibili di una squadra: due tab con righe a scheda (stile turni fantallenatori). */
function SquadTabs({
  bench,
  unavailable,
  events,
  side,
}: {
  bench: readonly FixtureLineupPlayer[];
  unavailable: readonly FixtureUnavailablePlayer[];
  events: readonly FixtureTimelineEvent[];
  side: string;
}) {
  const [tab, setTab] = useState<"panchina" | "indisponibili">(bench.length > 0 ? "panchina" : "indisponibili");
  if (bench.length === 0 && unavailable.length === 0) {
    return null;
  }
  return (
    <div className="fa-mtabs" data-testid={`fixture-squad-${side}`}>
      <h4>Panchina e indisponibili</h4>
      <div className="fa-mtabs__bar" role="tablist" aria-label="Panchina e indisponibili">
        {(
          [
            ["panchina", "Panchina", bench.length],
            ["indisponibili", "Indisponibili", unavailable.length],
          ] as const
        ).map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`fa-mtabs__tab${tab === id ? " fa-mtabs__tab--active" : ""}`}
            onClick={() => setTab(id)}
            data-testid={`fixture-tab-${id}-${side}`}
          >
            {label} <span className="fa-mtabs__count">{count}</span>
          </button>
        ))}
      </div>
      <p className="fa-mtabs__hint">
        {tab === "panchina" ? "Chi è entrato e chi è rimasto in panchina." : "Infortunati e squalificati di questa squadra."}
      </p>
      {tab === "panchina" ? (
        bench.length === 0 ? (
          <p className="fa-mtabs__empty">Nessun panchinaro.</p>
        ) : (
          <ul className="fa-mlist" data-testid={`fixture-bench-${side}`}>
            {bench.map((player) => {
              const minute = subMinute(player, events);
              const off = isSentOff(player, events);
              const offEvent = events.find(
                (event) =>
                  event.athleteId === player.athleteId &&
                  event.eventType.toLowerCase() === "card" &&
                  (event.eventDetail ?? "").toLowerCase().includes("red"),
              );
              return (
                <li
                  key={pitchPlayerId(player)}
                  className={`fa-mrow${off ? " fa-mrow--out" : ""}`}
                  data-testid={`fixture-bench-player-${pitchPlayerId(player)}`}
                >
                  <RoleBadge code={player.position} />
                  <span className="fa-mrow__body">
                    <span className="fa-mrow__name">
                      {player.shirtNumber !== null ? `${player.shirtNumber}. ` : ""}
                      <AthleteName athleteId={player.athleteId}>{player.name}</AthleteName>
                    </span>
                    <span className="fa-mrow__team">{benchStatusLabel(player, events)}</span>
                  </span>
                  {minute ? <span className="fa-mrow__chip fa-mrow__chip--in">↑ {minute}</span> : null}
                  {off && offEvent ? <span className="fa-mrow__chip fa-mrow__chip--out">{offEvent.minuteLabel}</span> : null}
                </li>
              );
            })}
          </ul>
        )
      ) : unavailable.length === 0 ? (
        <p className="fa-mtabs__empty">Nessun indisponibile.</p>
      ) : (
        <ul className="fa-mlist" data-testid={`fixture-unavailable-${side}`}>
          {unavailable.map((player) => {
            const susp = isSuspension(player.kind);
            return (
              <li
                key={`${player.side}-${player.athleteId ?? player.name}`}
                className={`fa-mrow ${susp ? "fa-mrow--out" : "fa-mrow--gone"}`}
              >
                <span className="fa-mrow__body">
                  <span className="fa-mrow__name">
                    <AthleteName athleteId={player.athleteId}>{player.name}</AthleteName>
                  </span>
                  <span className="fa-mrow__team">{absenceLine(player.kind, player.label)}</span>
                </span>
                <span className={`fa-mrow__chip ${susp ? "fa-mrow__chip--out" : "fa-mrow__chip--gone"}`}>
                  {absenceChipLabel(player.kind)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LineupBlock({
  lineup,
  events,
  side,
  unavailable,
}: {
  lineup: FixtureLineup | null;
  events: readonly FixtureTimelineEvent[];
  side: string;
  unavailable: readonly FixtureUnavailablePlayer[];
}) {
  const athleteCard = useAthleteCard();
  if (lineup === null) {
    return (
      <section data-testid={`fixture-lineup-${side}`}>
        <UiStatePanel
          state="empty"
          title="Formazione non disponibile"
          message="Non c'è ancora né la formazione ufficiale né una formazione probabile per questa squadra."
          testId={`fixture-lineup-empty-${side}`}
        />
        <SquadTabs bench={[]} unavailable={unavailable} events={events} side={side} />
      </section>
    );
  }
  const predicted = lineup.lineupKind === "predicted";

  const badgesByAthlete = realMatchBadgesByAthlete(events);
  // Il grid del provider a volte attribuisce la riga sbagliata (portiere in
  // difesa, centrocampista in porta): si parte dai ruoli dichiarati + modulo e
  // si usa il grid solo se i dati non sono coerenti.
  const roleLayout = layoutFromRoles(
    lineup.starters.map((player) => ({
      id: pitchPlayerId(player),
      position: player.position ?? null,
      fantasyRole: player.role ?? null,
      grid: player.grid,
    })),
    lineup.formation,
  );
  const positions =
    roleLayout?.positions ??
    layoutFromGrid(
      lineup.starters.map((player) => ({ id: pitchPlayerId(player), grid: player.grid })),
    );
  const title = [lineup.clubName, lineup.formation, lineup.coachName ? `All. ${lineup.coachName}` : null]
    .filter(Boolean)
    .join(" · ");

  const placed = new Set(positions.map((position) => position.id));
  const unplaced = lineup.starters.filter((player) => !placed.has(pitchPlayerId(player)));

  return (
    <section data-testid={`fixture-lineup-${side}`}>
      {predicted ? (
        <p>
          <Badge variant="accent" data-testid={`fixture-lineup-kind-${side}`}>
            Formazione probabile
          </Badge>
          {lineup.lineupNote ? <span> {lineup.lineupNote}</span> : null}
        </p>
      ) : null}
      {positions.length > 0 ? (
        <FootballPitch
          title={title}
          players={toPitchPlayers(lineup.starters, badgesByAthlete, roleLayout?.roles ?? null, lineup.clubName)}
          positions={positions}
          pitchAriaLabel={`Titolari ${lineup.clubName}`}
          onAthletePress={athleteCard?.open}
        />
      ) : (
        <h3>{title}</h3>
      )}
      {unplaced.length > 0 ? (
        <ul data-testid={`fixture-starters-list-${side}`}>
          {unplaced.map((player) => (
            <li key={pitchPlayerId(player)}>
              {player.shirtNumber !== null ? `${player.shirtNumber}. ` : ""}
              <AthleteName athleteId={player.athleteId}>{player.name}</AthleteName>
            </li>
          ))}
        </ul>
      ) : null}
      <SquadTabs bench={lineup.bench} unavailable={unavailable} events={events} side={side} />
    </section>
  );
}

function eventSide(event: FixtureTimelineEvent, detail: FixtureLiveDetail): "home" | "away" | null {
  if (!event.clubId) {
    return null;
  }
  if (event.clubId === detail.homeClubId) {
    return "home";
  }
  if (event.clubId === detail.awayClubId) {
    return "away";
  }
  return null;
}

function eventVisual(event: FixtureTimelineEvent): { icon: ReactNode; headline: ReactNode; detail?: ReactNode } {
  const type = event.eventType.toLowerCase();
  const detailText = (event.eventDetail ?? "").toLowerCase();
  const isOwnGoal = event.scoringKind === "own_goal" || detailText.includes("own");

  if (type === "goal") {
    if (isOwnGoal) {
      return {
        icon: <OwnGoalIcon />,
        headline: (
          <>
            <AthleteName athleteId={event.athleteId}>{event.athleteName ?? "?"}</AthleteName> (autogol)
          </>
        ),
      };
    }
    const isMissed = event.scoringKind === "penalty_missed" || detailText.includes("missed");
    if (isMissed) {
      return {
        icon: <PenaltyMissedIcon />,
        headline: (
          <>
            <AthleteName athleteId={event.athleteId}>{event.athleteName ?? "?"}</AthleteName> — rigore sbagliato
          </>
        ),
      };
    }
    const isPenalty = event.scoringKind === "penalty_scored" || detailText.includes("penalty");
    return {
      icon: isPenalty ? <PenaltyIcon /> : <GoalIcon />,
      headline: (
        <>
          <AthleteName athleteId={event.athleteId}>{event.athleteName ?? "?"}</AthleteName>
          {isPenalty ? " (rigore)" : ""}
        </>
      ),
      detail: event.relatedAthleteName ? (
        <>
          <AssistIcon size={12} /> Assist:{" "}
          <AthleteName athleteId={event.relatedAthleteId}>{event.relatedAthleteName}</AthleteName>
        </>
      ) : undefined,
    };
  }
  if (event.scoringKind === "penalty_saved" || type === "penalty_saved") {
    return {
      icon: <PenaltyIcon />,
      headline: (
        <>
          Rigore parato
          {event.athleteName ? (
            <>
              {" — "}
              <AthleteName athleteId={event.athleteId}>{event.athleteName}</AthleteName>
            </>
          ) : null}
        </>
      ),
    };
  }
  if (type === "card") {
    const isRed = detailText.includes("red");
    return {
      icon: isRed ? <RedCardIcon /> : <YellowCardIcon />,
      headline: <AthleteName athleteId={event.athleteId}>{event.athleteName ?? "?"}</AthleteName>,
    };
  }
  if (type === "subst") {
    return {
      icon: <SubstitutionOutIcon />,
      headline: <AthleteName athleteId={event.athleteId}>{event.athleteName ?? "?"}</AthleteName>,
      detail: event.relatedAthleteName ? (
        <>
          <SubstitutionInIcon size={12} />{" "}
          <AthleteName athleteId={event.relatedAthleteId}>{event.relatedAthleteName}</AthleteName>
        </>
      ) : undefined,
    };
  }
  if (type === "var") {
    return {
      icon: <VarIcon />,
      headline: <>VAR — {italianVarEventText(event.eventDetail)}</>,
      detail: event.athleteId ? (
        <AthleteName athleteId={event.athleteId}>{event.athleteName ?? "?"}</AthleteName>
      ) : (
        event.athleteName ?? undefined
      ),
    };
  }
  return { icon: undefined, headline: <>{event.eventType}{event.eventDetail ? ` (${event.eventDetail})` : ""}</> };
}

/** Timeline verticale con marcatori di periodo e punteggio progressivo (§9-§12). */
function buildTimelineEntries(detail: FixtureLiveDetail): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let homeScore = 0;
  let awayScore = 0;
  let insertedHalftime = false;
  const hasFirstHalf = detail.events.some((e) => (e.minuteElapsed ?? 0) <= 45);
  const hasSecondHalf = detail.events.some((e) => (e.minuteElapsed ?? 0) > 45);

  if (detail.events.length > 0) {
    entries.push({ type: "marker", id: "start", label: "Inizio partita" });
  }

  for (const event of detail.events) {
    if (!insertedHalftime && hasFirstHalf && hasSecondHalf && (event.minuteElapsed ?? 0) > 45) {
      entries.push({ type: "marker", id: "halftime", label: `Intervallo · ${homeScore}-${awayScore}` });
      insertedHalftime = true;
    }

    const side = eventSide(event, detail);
    const detailText = (event.eventDetail ?? "").toLowerCase();
    const isOwnGoal = event.scoringKind === "own_goal" || detailText.includes("own");
    const isMissed = event.scoringKind === "penalty_missed" || detailText.includes("missed");
    const isGoal = event.eventType.toLowerCase() === "goal" && !isMissed;
    if (isGoal && side) {
      const scoringSide = isOwnGoal ? (side === "home" ? "away" : "home") : side;
      if (scoringSide === "home") {
        homeScore += 1;
      } else {
        awayScore += 1;
      }
    }

    if (!side) {
      continue;
    }
    const visual = eventVisual(event);
    entries.push({
      type: "event",
      id: event.id,
      side,
      minuteLabel: event.minuteLabel,
      icon: visual.icon,
      headline: visual.headline,
      detail: visual.detail,
    });
  }

  if (mapFixtureMatchStatus(detail.statusShort) === "finished") {
    entries.push({ type: "marker", id: "end", label: `Fine partita · ${homeScore}-${awayScore}` });
  }

  return entries;
}

/** Id del blocco con le due formazioni in campo: la meta dello scorrimento da notifica. */
export const FIXTURE_LINEUPS_ANCHOR = "fixture-lineups";

/**
 * «?vai=formazioni» (notifica «Formazioni ufficiali», Rosario 30/11): la pagina scorre da sola alle
 * formazioni in campo invece di restare in cima.
 */
export function wantsLineupsFocus(search: string): boolean {
  return new URLSearchParams(search).get("vai") === "formazioni";
}

export function FixtureDetailBody({ detail }: { detail: FixtureLiveDetail }) {
  const isPhone = useIsPhone();
  const [sideTab, setSideTab] = useState<"home" | "away">("home");
  const matchStatus = mapFixtureMatchStatus(detail.statusShort);
  const isFinished = matchStatus === "finished";
  const isLive = matchStatus === "live";
  const unavailableFor = (side: "home" | "away") =>
    (detail.unavailablePlayers ?? []).filter((player) => player.side === side);

  return (
    <div className="fa-ds-showcase__stack" data-testid="fixture-detail">
      <p>
        <img className="fa-match-card__team-logo" src={clubCrestUrl(detail.homeClubName)} alt="" aria-hidden="true" />{" "}
        <strong>{detail.homeClubName}</strong>{" "}
        <span data-testid="fixture-score">
          {detail.homeGoals ?? "—"} – {detail.awayGoals ?? "—"}
        </span>{" "}
        <strong>{detail.awayClubName}</strong>{" "}
        <img className="fa-match-card__team-logo" src={clubCrestUrl(detail.awayClubName)} alt="" aria-hidden="true" />
      </p>
      <p>
        <Badge
          variant={isFinished ? "success" : "accent"}
          className={isLive ? "fa-live-badge" : undefined}
          data-testid="fixture-status"
        >
          {statusLabel(detail.statusShort, detail.statusElapsed)}
        </Badge>{" "}
        {/* A partita finita "Aggiornato" non aggiunge informazione: si mostra solo mentre conta sapere quanto fidarsi del dato (§13). */}
        {!isFinished ? (
          <Badge variant={FEED_VARIANTS[detail.feedState]} data-testid="fixture-feed-state">
            {detail.feedStateLabel}
          </Badge>
        ) : null}
      </p>
      <p>
        {detail.competitionName ? `${detail.competitionName} · ` : ""}
        Inizio: {formatKickoff(detail.kickoffAt)}
      </p>
      {detail.venueName || detail.referee ? (
        <p data-testid="fixture-venue-referee">
          {detail.venueName ? `${detail.venueName}${detail.venueCity ? ` (${detail.venueCity})` : ""}` : ""}
          {detail.venueName && detail.referee ? " · " : ""}
          {detail.referee ? `Arbitro: ${detail.referee}` : ""}
        </p>
      ) : null}

      <div className="fa-pitch-row" id={FIXTURE_LINEUPS_ANCHOR}>
        {isPhone ? (
          // A telefono (Stile n. 12b) una sola scheda «Squadra A | Squadra B» invece di due blocchi in fila:
          // le formazioni restano tutte e due raggiungibili, la cronologia sta sotto, uguale a prima.
          <div className="fa-fixture-sides" data-testid="fixture-sides">
            <Tabs value={sideTab} onValueChange={(value) => setSideTab(value === "away" ? "away" : "home")} aria-label="Squadre">
              <TabList>
                <Tab value="home" testId="fixture-side-tab-home">
                  {detail.homeClubName}
                </Tab>
                <Tab value="away" testId="fixture-side-tab-away">
                  {detail.awayClubName}
                </Tab>
              </TabList>
              <TabPanel value="home">
                <LineupBlock lineup={detail.homeLineup} events={detail.events} side="home" unavailable={unavailableFor("home")} />
              </TabPanel>
              <TabPanel value="away">
                <LineupBlock lineup={detail.awayLineup} events={detail.events} side="away" unavailable={unavailableFor("away")} />
              </TabPanel>
            </Tabs>
          </div>
        ) : (
          <>
            <LineupBlock lineup={detail.homeLineup} events={detail.events} side="home" unavailable={unavailableFor("home")} />
            <LineupBlock lineup={detail.awayLineup} events={detail.events} side="away" unavailable={unavailableFor("away")} />
          </>
        )}
      </div>

      <section aria-labelledby="fixture-timeline-title">
        <h3 id="fixture-timeline-title">Cronologia</h3>
        {detail.events.length === 0 ? (
          <UiStatePanel
            state="empty"
            title="Nessun evento"
            message="Il fornitore non ha ancora pubblicato eventi per questa partita."
            testId="fixture-timeline-empty"
          />
        ) : (
          <MatchTimeline
            homeLabel={detail.homeClubName}
            awayLabel={detail.awayClubName}
            entries={buildTimelineEntries(detail)}
          />
        )}
      </section>
    </div>
  );
}

/** Dettaglio partita del turno europeo (EP13-P04). */
export function FixtureDetailPage() {
  const { can } = useAuth();
  const { pathname, search } = useLocation();
  const segments = pathname.split("/").filter(Boolean);
  // /turni/:turnId/partite/:fixtureId
  const turnId = segments[1] ?? null;
  const fixtureId = segments[3] ?? null;

  const [detail, setDetail] = useState<FixtureLiveDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { activeLeagueId } = useAuth();
  // Conta solo l'ultima richiesta: aprendo il link da fuori con un'altra lega attiva la pagina
  // carica prima con la lega salvata e poi con quella del link; l'errore della prima non deve
  // sovrascrivere il risultato giusto della seconda.
  const loadRequestId = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++loadRequestId.current;
    if (!activeLeagueId || !turnId || !fixtureId) {
      setLoading(false);
      setDetail(null);
      return;
    }
    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setLoading(false);
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await fetchFixtureLiveDetail(stored.accessToken, activeLeagueId, turnId, fixtureId);
      if (requestId === loadRequestId.current) {
        setDetail(result);
      }
    } catch (err) {
      if (requestId === loadRequestId.current) {
        setError(getApiErrorMessage(err, "Impossibile caricare la partita."));
        setDetail(null);
      }
    } finally {
      if (requestId === loadRequestId.current) {
        setLoading(false);
      }
    }
  }, [activeLeagueId, fixtureId, turnId]);

  useEffect(() => {
    void load();
  }, [load]);

  useLiveFixturePolling(activeLeagueId, turnId, fixtureId, detail, setDetail, !loading && !error);

  // Da notifica «Formazioni ufficiali»: una sola volta, appena i dati ci sono, scorre alle
  // formazioni in campo (non a ogni aggiornamento live).
  const scrolledToLineups = useRef(false);
  const focusLineups = wantsLineupsFocus(search);
  useEffect(() => {
    if (!focusLineups || scrolledToLineups.current || loading || error || !detail) {
      return;
    }
    scrolledToLineups.current = true;
    document.getElementById(FIXTURE_LINEUPS_ANCHOR)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [detail, error, focusLineups, loading]);

  if (!can(["matchday:view"])) {
    return (
      <PageContainer title="Partita">
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non hai accesso ai turni di questa lega."
          testId="fixture-forbidden"
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer
      title={detail ? `${detail.homeClubName} – ${detail.awayClubName}` : "Partita"}
      header={
        <LeagueBreadcrumb trail={[{ label: "Turni", href: "/turni" }, { label: "Partita" }]} />
      }
    >
      <p>
        <Link to="/turni" data-testid="fixture-back">
          Torna ai turni
        </Link>
      </p>

      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento partita"
          message="Recupero formazioni ed eventi…"
          testId="fixture-loading"
        />
      ) : null}

      {!loading && error ? (
        <div data-testid="fixture-error-wrap">
          <UiStatePanel state="error" title="Partita non disponibile" message={error} testId="fixture-error" />
          <Button type="button" variant="secondary" onClick={() => void load()}>
            Riprova
          </Button>
        </div>
      ) : null}

      {!loading && !error && detail ? <FixtureDetailBody detail={detail} /> : null}
    </PageContainer>
  );
}
