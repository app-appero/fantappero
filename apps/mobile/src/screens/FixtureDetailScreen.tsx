import { lazyStyles } from "../theme/lazyStyles";
import { cardShape } from "../theme/cardStyle";
import { getActiveColorScheme } from "@fantappero/ui/theme";
import { GradientFill } from "../components/GradientFill";
import { selectedChipStyle } from "../theme/brandGradient";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import type {
  FixtureLineup,
  FixtureLineupPlayer,
  FixtureLiveDetail,
  FixtureTimelineEvent,
  FixtureUnavailablePlayer,
  MatchBadge,
  ProviderFeedState,
} from "@fantappero/contracts";
import { layoutFromGrid, layoutFromRoles, mapFixtureMatchStatus, pitchRoleCodeFromGrid, realMatchBadgesByAthlete, timelineFinalScore, timelineGoalSide,
  playerAvatarUrl,
  clubCrestUrl,
  absenceChipLabel,
  absenceLine,
  italianVarEventText,
} from "@fantappero/contracts";
import { darkColors, theme } from "@fantappero/ui/theme";
import { liveStringMap } from "../theme/liveColors";
import { useRoute, type RouteProp } from "@react-navigation/core";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Image, Pressable, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { fetchFixtureLiveDetail } from "../api/leagues";
import { AthleteName, useAthleteCard } from "../athletes/AthleteCard";
import { MatchTimeline, type TimelineEntry } from "../components/match/MatchTimeline";
import { SwipeTeams } from "../components/match/SwipeTeams";
import { PitchView } from "../components/match/PitchView";
import { RoleBadge } from "../components/match/RoleBadge";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { StatusBadge } from "../components/StatusBadge";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { PageContainer } from "../layout/PageContainer";
import { FIXTURE_FOCUS_LINEUPS, lineupsScrollY } from "./fixtureFocus";
import { useLiveFixturePolling } from "../matchday/useLiveFixturePolling";
import type { RootStackParamList } from "../navigation/types";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { AvatarImage } from "../components/AvatarImage";
import { HIT_SLOP_CHIP } from "../layout/touchTarget";

const { colors, spacing, typography, radius } = theme;

/** Stesse etichette del web: la parità è anche di copy. */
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

const FEED_COLORS = liveStringMap<ProviderFeedState>(() => ({
  fresh: colors.success,
  delayed: colors.warning,
  stale: colors.warning,
  degraded: colors.warning,
  unavailable: colors.foregroundMuted,
}));

function statusLabel(statusShort: string, statusElapsed: number | null): string {
  const base = STATUS_LABELS[statusShort.toUpperCase()] ?? statusShort;
  return statusElapsed === null ? base : `${base} · ${statusElapsed}'`;
}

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
    <View style={styles.squad} testID={`fixture-squad-${side}`}>
      <Text style={styles.subheading}>Panchina e indisponibili</Text>
      <View style={styles.tabBar}>
        {(
          [
            ["panchina", "Panchina", bench.length],
            ["indisponibili", "Indisponibili", unavailable.length],
          ] as const
        ).map(([id, label, count]) => (
          <Pressable
            hitSlop={HIT_SLOP_CHIP}
            key={id}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === id }}
            onPress={() => setTab(id)}
            style={[styles.tab, tab === id ? styles.tabActive : null]}
            testID={`fixture-tab-${id}-${side}`}
          >
            {tab === id ? <GradientFill /> : null}
            <Text style={[styles.tabText, tab === id ? styles.tabTextActive : null]}>
              {label} {count}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.benchStatus}>
        {tab === "panchina" ? "Chi è entrato e chi è rimasto in panchina." : "Infortunati e squalificati di questa squadra."}
      </Text>
      {tab === "panchina" ? (
        bench.length === 0 ? (
          <Text style={styles.benchStatus}>Nessun panchinaro.</Text>
        ) : (
          <View style={styles.squadList} testID={`fixture-bench-${side}`}>
            {bench.map((player) => {
              const entered = events.find(
                (event) => event.eventType.toLowerCase() === "subst" && event.relatedAthleteId === player.athleteId,
              );
              const offEvent = events.find(
                (event) =>
                  event.athleteId === player.athleteId &&
                  event.eventType.toLowerCase() === "card" &&
                  (event.eventDetail ?? "").toLowerCase().includes("red"),
              );
              return (
                <View
                  key={pitchPlayerId(player)}
                  style={[styles.squadRow, offEvent ? styles.squadRowOut : null]}
                  testID={`fixture-bench-player-${pitchPlayerId(player)}`}
                >
                  {(player.position ?? player.role) ? <RoleBadge code={player.position ?? player.role ?? null} /> : null}
                  <View style={styles.squadBody}>
                    <View style={styles.eventLine}>
                      <Text style={styles.body}>{player.shirtNumber !== null ? `${player.shirtNumber}. ` : ""}</Text>
                      <AthleteName plain athleteId={player.athleteId} style={styles.squadName}>
                        {player.name}
                      </AthleteName>
                    </View>
                    <Text style={styles.benchStatus}>{benchStatusLabel(player, events)}</Text>
                  </View>
                  {entered ? <Text style={[styles.chip, styles.chipIn]}>↑ {entered.minuteLabel}</Text> : null}
                  {offEvent ? <Text style={[styles.chip, styles.chipOut]}>{offEvent.minuteLabel}</Text> : null}
                </View>
              );
            })}
          </View>
        )
      ) : unavailable.length === 0 ? (
        <Text style={styles.benchStatus}>Nessun indisponibile.</Text>
      ) : (
        <View style={styles.squadList} testID={`fixture-unavailable-${side}`}>
          {unavailable.map((player) => {
            const susp = isSuspension(player.kind);
            return (
              <View
                key={`${player.side}-${player.athleteId ?? player.name}`}
                style={[styles.squadRow, susp ? styles.squadRowOut : styles.squadRowGone]}
              >
                <View style={styles.squadBody}>
                  <AthleteName plain athleteId={player.athleteId} style={styles.squadName}>
                    {player.name}
                  </AthleteName>
                  <Text style={styles.benchStatus}>{absenceLine(player.kind, player.label)}</Text>
                </View>
                <Text style={[styles.chip, susp ? styles.chipOut : styles.chipGone]}>
                  {absenceChipLabel(player.kind)}
                </Text>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}

function LineupBlock({
  lineup,
  events,
  side,
  unavailable,
  embedded = false,
}: {
  lineup: FixtureLineup | null;
  events: readonly FixtureTimelineEvent[];
  side: string;
  unavailable: readonly FixtureUnavailablePlayer[];
  /** Dentro la scheda unica «Squadra A | Squadra B» (scelta di stile 12b): niente scheda propria. */
  embedded?: boolean;
}) {
  const athleteCard = useAthleteCard();
  const container = embedded ? styles.embedded : styles.section;
  if (lineup === null) {
    return (
      <View style={container} testID={`fixture-lineup-${side}`}>
        <UiStatePanel
          state="empty"
          title="Formazione non disponibile"
          message="Non c'è ancora né la formazione ufficiale né una formazione probabile per questa squadra."
          testID={`fixture-lineup-empty-${side}`}
        />
      </View>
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
    <View style={container} testID={`fixture-lineup-${side}`}>
      {predicted ? (
        <StatusBadge
          label="Formazione probabile"
          color={colors.accent}
          textColor={colors.accentContrast}
          testID={`fixture-lineup-kind-${side}`}
        />
      ) : null}
      {predicted && lineup.lineupNote ? <Text style={styles.body}>{lineup.lineupNote}</Text> : null}
      {positions.length > 0 ? (
        <PitchView
          title={title}
          players={toPitchPlayers(lineup.starters, badgesByAthlete, roleLayout?.roles ?? null, lineup.clubName)}
          positions={positions}
          testID={`fixture-pitch-${side}`}
          onAthletePress={athleteCard?.open}
        />
      ) : (
        <Text style={styles.subheading}>{title}</Text>
      )}
      {unplaced.map((player) => (
        <Text key={pitchPlayerId(player)} style={styles.body}>
          {player.shirtNumber !== null ? `${player.shirtNumber}. ` : ""}
          {player.name}
        </Text>
      ))}
      <SquadTabs bench={lineup.bench} unavailable={unavailable} events={events} side={side} />
    </View>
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

/**
 * Icona e testi di un evento della «Cronologia», come sul sito. Senza il nome del calciatore (il
 * fornitore a volte non lo dà) si scrive l'evento («Autogol», «Cartellino giallo», «Entra Rossi»,
 * «Cambio»): mai un «?» né un nome inventato (QA 11/12).
 */
function eventVisual(event: FixtureTimelineEvent): { icon: ReactNode; headline: ReactNode; detail?: ReactNode } {
  const type = event.eventType.toLowerCase();
  const detailText = (event.eventDetail ?? "").toLowerCase();
  const isOwnGoal = event.scoringKind === "own_goal" || detailText.includes("own");

  if (type === "goal") {
    if (isOwnGoal) {
      return {
        icon: <MaterialCommunityIcons name="soccer" size={16} color={colors.danger} />,
        headline: event.athleteName ? (
          <View style={styles.eventLine}>
            <AthleteName athleteId={event.athleteId} style={styles.eventName}>
              {event.athleteName}
            </AthleteName>
            <Text style={styles.eventName}> (autogol)</Text>
          </View>
        ) : (
          "Autogol"
        ),
      };
    }
    const isMissed = event.scoringKind === "penalty_missed" || detailText.includes("missed");
    if (isMissed) {
      return {
        icon: <MaterialCommunityIcons name="close-circle" size={16} color={colors.danger} />,
        headline: event.athleteName ? (
          <View style={styles.eventLine}>
            <AthleteName athleteId={event.athleteId} style={styles.eventName}>
              {event.athleteName}
            </AthleteName>
            <Text style={styles.eventName}> — rigore sbagliato</Text>
          </View>
        ) : (
          "Rigore sbagliato"
        ),
      };
    }
    const isPenalty = event.scoringKind === "penalty_scored" || detailText.includes("penalty");
    return {
      icon: <MaterialCommunityIcons name="soccer" size={16} color="#fff" />,
      headline: event.athleteName ? (
        <View style={styles.eventLine}>
          <AthleteName athleteId={event.athleteId} style={styles.eventName}>
            {event.athleteName}
          </AthleteName>
          {isPenalty ? <Text style={styles.eventName}> (rigore)</Text> : null}
        </View>
      ) : isPenalty ? (
        "Gol (rigore)"
      ) : (
        "Gol"
      ),
      detail: event.relatedAthleteName ? (
        <View style={styles.eventLine}>
          <Text style={styles.eventDetail}>Assist: </Text>
          <AthleteName athleteId={event.relatedAthleteId} style={styles.eventDetail}>
            {event.relatedAthleteName}
          </AthleteName>
        </View>
      ) : undefined,
    };
  }
  if (event.scoringKind === "penalty_saved" || type === "penalty_saved") {
    return {
      icon: <MaterialCommunityIcons name="hand-back-right" size={16} color="#fff" />,
      headline: (
        <View style={styles.eventLine}>
          <Text style={styles.eventName}>Rigore parato</Text>
          {event.athleteName ? (
            <>
              <Text style={styles.eventName}> — </Text>
              <AthleteName athleteId={event.athleteId} style={styles.eventName}>
                {event.athleteName}
              </AthleteName>
            </>
          ) : null}
        </View>
      ),
    };
  }
  if (type === "card") {
    const isRed = detailText.includes("red");
    return {
      // Il cartellino giallo resta giallo anche nel tema chiaro, come `YellowCardIcon` sul web.
      icon: <MaterialCommunityIcons name="card" size={16} color={isRed ? colors.danger : darkColors.warning} />,
      headline: event.athleteName ? (
        <AthleteName athleteId={event.athleteId} style={styles.eventName}>
          {event.athleteName}
        </AthleteName>
      ) : isRed ? (
        "Cartellino rosso"
      ) : (
        "Cartellino giallo"
      ),
    };
  }
  if (type === "subst") {
    if (!event.athleteName) {
      // Il fornitore non dice chi esce: «Entra Rossi» con la sola freccia d'ingresso, o «Cambio».
      return event.relatedAthleteName
        ? {
            icon: <MaterialCommunityIcons name="arrow-up-bold-box" size={16} color={colors.success} />,
            headline: (
              <View style={styles.eventLine}>
                <Text style={styles.eventName}>Entra </Text>
                <AthleteName athleteId={event.relatedAthleteId} style={styles.eventName}>
                  {event.relatedAthleteName}
                </AthleteName>
              </View>
            ),
          }
        : {
            icon: <MaterialCommunityIcons name="arrow-down-bold-box" size={16} color={colors.danger} />,
            headline: "Cambio",
          };
    }
    return {
      icon: <MaterialCommunityIcons name="arrow-down-bold-box" size={16} color={colors.danger} />,
      headline: (
        <AthleteName athleteId={event.athleteId} style={styles.eventName}>
          {event.athleteName}
        </AthleteName>
      ),
      detail: event.relatedAthleteName ? (
        <View style={styles.eventLine}>
          <Text style={styles.eventDetail}>↑ </Text>
          <AthleteName athleteId={event.relatedAthleteId} style={styles.eventDetail}>
            {event.relatedAthleteName}
          </AthleteName>
        </View>
      ) : undefined,
    };
  }
  if (type === "var") {
    return {
      icon: <MaterialCommunityIcons name="alert-decagram" size={16} color="#fff" />,
      headline: `VAR — ${italianVarEventText(event.eventDetail)}`,
      detail: event.athleteId && event.athleteName ? (
        <AthleteName athleteId={event.athleteId} style={styles.eventDetail}>
          {event.athleteName}
        </AthleteName>
      ) : (
        event.athleteName ?? undefined
      ),
    };
  }
  return { icon: undefined, headline: `${event.eventType}${event.eventDetail ? ` (${event.eventDetail})` : ""}` };
}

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
    // L'autogol arriva già dal lato di chi ne beneficia: niente seconda inversione.
    const scoringSide = timelineGoalSide({
      side,
      eventType: event.eventType,
      scoringKind: event.scoringKind,
      eventDetail: event.eventDetail,
    });
    if (scoringSide === "home") {
      homeScore += 1;
    } else if (scoringSide === "away") {
      awayScore += 1;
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
    entries.push({
      type: "marker",
      id: "end",
      label: `Fine partita · ${timelineFinalScore(detail.homeGoals, detail.awayGoals, homeScore, awayScore)}`,
    });
  }

  return entries;
}

/** Dettaglio partita del turno europeo — parità con il web (EP13-P04-quater). */
export function FixtureDetailScreen() {
  const route = useRoute<RouteProp<RootStackParamList, "FixtureDetail">>();
  const { accessToken, activeLeagueId, can } = useAuthSession();
  const { turnId, fixtureId, vai } = route.params;

  // Da «Formazioni ufficiali» (?vai=formazioni): una sola volta, a pagina disegnata, scorre alle
  // formazioni in campo. Le posizioni arrivano da onLayout: figli prima, poi la colonna.
  const pageScrollRef = useRef<ScrollViewInstance>(null);
  const lineupsYInStack = useRef<number | null>(null);
  const scrolledToLineups = useRef(false);
  const scrollToLineups = useCallback((stackY: number) => {
    if (vai !== FIXTURE_FOCUS_LINEUPS || scrolledToLineups.current || lineupsYInStack.current === null) {
      return;
    }
    scrolledToLineups.current = true;
    pageScrollRef.current?.scrollTo({ y: lineupsScrollY(stackY, lineupsYInStack.current), animated: true });
  }, [vai]);

  // Scelta di stile 12b: quale squadra mostra la scheda unica delle formazioni (di serie la prima).
  const [detail, setDetail] = useState<FixtureLiveDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeLeagueId || !accessToken) {
      setLoading(false);
      setDetail(null);
      setLoadError(!activeLeagueId ? null : "Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      setDetail(await fetchFixtureLiveDetail(accessToken, activeLeagueId, turnId, fixtureId));
    } catch (error) {
      setLoadError(getApiErrorMessage(error, "Impossibile caricare la partita."));
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeLeagueId, fixtureId, turnId]);

  const { refreshing, onRefresh } = useScreenData(load);

  useLiveFixturePolling(
    accessToken,
    activeLeagueId,
    turnId,
    fixtureId,
    detail,
    setDetail,
    !loading && !loadError,
  );

  // Percorso del sito: «Leghe › lega › Turni › Partita» («Turni» riporta ai turni).
  const fixtureBreadcrumb = <LeagueBreadcrumb trail={[{ label: "Turni", target: "matchday" }, { label: "Partita" }]} />;

  if (!can(["matchday:view"])) {
    return (
      <PageContainer title="Partita" header={fixtureBreadcrumb} testID="screen-fixture-detail">
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non hai accesso ai turni di questa lega."
          testID="fixture-forbidden"
        />
      </PageContainer>
    );
  }

  const matchStatus = detail ? mapFixtureMatchStatus(detail.statusShort) : null;
  const isFinished = matchStatus === "finished";

  return (
    <PageContainer
      title={detail ? `${detail.homeClubName} – ${detail.awayClubName}` : "Partita"}
      header={fixtureBreadcrumb}
      testID="screen-fixture-detail"
      refreshing={refreshing}
      onRefresh={onRefresh}
      scrollRef={pageScrollRef}
    >
      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento partita"
          message="Recupero formazioni ed eventi…"
          testID="fixture-loading"
        />
      ) : null}

      {!loading && loadError ? (
        <UiStatePanel
          state="error"
          title="Partita non disponibile"
          message={loadError}
          testID="fixture-error"
        />
      ) : null}

      {!loading && !loadError && detail ? (
        <View
          style={styles.stack}
          testID="fixture-detail"
          onLayout={(event) => scrollToLineups(event.nativeEvent.layout.y)}
        >
          <View style={styles.scoreRow}>
            <AvatarImage uri={clubCrestUrl(detail.homeClubName)} style={styles.clubLogo} size={26} />
            <Text style={styles.score} testID="fixture-score">
              {detail.homeClubName} {detail.homeGoals ?? "—"} – {detail.awayGoals ?? "—"}{" "}
              {detail.awayClubName}
            </Text>
            <AvatarImage uri={clubCrestUrl(detail.awayClubName)} style={styles.clubLogo} size={26} />
          </View>
          <View style={styles.badgeRow}>
            <StatusBadge
              label={statusLabel(detail.statusShort, detail.statusElapsed)}
              color={isFinished ? colors.success : colors.accent}
              textColor={colors.accentContrast}
              testID="fixture-status"
            />
            {/* A partita finita "Aggiornato" non aggiunge informazione (§13). */}
            {!isFinished ? (
              <StatusBadge
                label={detail.feedStateLabel}
                color={FEED_COLORS[detail.feedState]}
                textColor={colors.accentContrast}
                testID="fixture-feed-state"
              />
            ) : null}
          </View>
          <Text style={styles.body}>
            {detail.competitionName ? `${detail.competitionName} · ` : ""}
            Inizio: {formatDateTime(detail.kickoffAt)}
          </Text>
          {detail.venueName || detail.referee ? (
            <Text style={styles.body} testID="fixture-venue-referee">
              {detail.venueName
                ? `${detail.venueName}${detail.venueCity ? ` (${detail.venueCity})` : ""}`
                : ""}
              {detail.venueName && detail.referee ? " · " : ""}
              {detail.referee ? `Arbitro: ${detail.referee}` : ""}
            </Text>
          ) : null}

          {/* «Squadra A | Squadra B» in alto e due pagine a tutta larghezza da sfogliare di lato
              (come lo Scontro diretto); la cronologia resta sotto. */}
          <View
            style={[styles.section, styles.lineupsCard]}
            onLayout={(event) => {
              lineupsYInStack.current = event.nativeEvent.layout.y;
            }}
            testID="fixture-lineups"
          >
            <SwipeTeams
              teams={[
                { label: detail.homeClubName, icon: <AvatarImage uri={clubCrestUrl(detail.homeClubName)} size={28} /> },
                { label: detail.awayClubName, icon: <AvatarImage uri={clubCrestUrl(detail.awayClubName)} size={28} /> },
              ]}
              tabTestIDs={["fixture-lineups-tab-home", "fixture-lineups-tab-away"]}
              testID="fixture-sides"
              pages={[
                <LineupBlock
                  key="home"
                  embedded
                  lineup={detail.homeLineup}
                  events={detail.events}
                  side="home"
                  unavailable={(detail.unavailablePlayers ?? []).filter((player) => player.side === "home")}
                />,
                <LineupBlock
                  key="away"
                  embedded
                  lineup={detail.awayLineup}
                  events={detail.events}
                  side="away"
                  unavailable={(detail.unavailablePlayers ?? []).filter((player) => player.side === "away")}
                />,
              ]}
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.heading}>Cronologia</Text>
            {detail.events.length === 0 ? (
              <UiStatePanel
                state="empty"
                title="Nessun evento"
                message="Il provider non ha ancora pubblicato eventi per questa partita."
                testID="fixture-timeline-empty"
              />
            ) : (
              <MatchTimeline
                homeLabel={detail.homeClubName}
                awayLabel={detail.awayClubName}
                entries={buildTimelineEntries(detail)}
              />
            )}
          </View>
        </View>
      ) : null}
    </PageContainer>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  stack: {
    gap: spacing.md,
  },
  // Dentro la scheda unica delle formazioni: nessun bordo né margine propri.
  embedded: { gap: spacing.xs },
  lineupsCard: { gap: spacing.sm },
  section: {
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    ...cardShape(),
    padding: spacing.sm,
    backgroundColor: colors.backgroundElevated,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  score: {
    color: colors.foreground,
    fontSize: typography.fontSize.lg,
    fontWeight: "700",
  },
  heading: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: "700",
  },
  subheading: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: "600",
    textTransform: "uppercase",
    marginTop: spacing.xs,
  },
  body: {
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
  },
  eventLine: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
  },
  eventName: {
    color: colors.foreground,
    fontWeight: "600",
    fontSize: typography.fontSize.sm,
  },
  eventDetail: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
  },
  squad: { gap: spacing.xs },
  tabBar: { flexDirection: "row", gap: 4, padding: 4, borderRadius: 999, borderWidth: 1, borderColor: colors.border },
  tab: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: 999 },
  tabActive: { ...selectedChipStyle(getActiveColorScheme()), borderColor: "transparent" },
  tabText: { color: colors.foreground, fontWeight: "600", fontSize: typography.fontSize.sm, textAlign: "center" },
  tabTextActive: { color: colors.onBrand },
  squadList: { gap: spacing.xs },
  squadRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElevated,
  },
  squadRowOut: { borderColor: "#ef4444", backgroundColor: "rgba(239,68,68,0.12)" },
  squadRowGone: { borderColor: "#9ca3af", backgroundColor: "rgba(156,163,175,0.1)", opacity: 0.85 },
  squadBody: { flex: 1, minWidth: 0 },
  squadName: { color: colors.foreground, fontWeight: "700", fontSize: typography.fontSize.md },
  chip: {
    // Colore del tema, non bianco fisso: nel tema chiaro «Infortunio» era bianco su grigio chiaro
    // (1,25:1, QA 29/11).
    color: colors.foreground,
    fontSize: 12,
    fontWeight: "700",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.12)",
  },
  chipIn: { backgroundColor: "rgba(52,211,153,0.25)" },
  chipOut: { backgroundColor: "rgba(239,68,68,0.35)" },
  chipGone: { backgroundColor: "rgba(156,163,175,0.3)" },
  benchStatus: {
    fontStyle: "italic",
    color: colors.foregroundMuted,
  },
  playerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  scoreRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  clubLogo: {
    width: 24,
    height: 24,
    resizeMode: "contain",
  },
}));
