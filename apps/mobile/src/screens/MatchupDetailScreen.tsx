import { lazyStyles } from "../theme/lazyStyles";
import { cardShape } from "../theme/cardStyle";
import { AppButton } from "../components/AppButton";
import { GradientFill } from "../components/GradientFill";
import { selectedChipStyle } from "../theme/brandGradient";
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
  h2hMatchupRoundName,
  playerAvatarUrl,
} from "@fantappero/contracts";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AthleteCardRoundScope, useAthleteCard } from "../athletes/AthleteCard";
import { BenchTabs, MatchupPlayerRow, RosterVersus, SideMovesBadge, kickoffCountdown, useNow } from "../components/match/MatchupLists";
import { fetchH2HMatchup } from "../api/leagues";
import { PitchView } from "../components/match/PitchView";
import { SwipeTeams } from "../components/match/SwipeTeams";
import { TeamAvatar } from "../components/TeamAvatar";
import { probableTone } from "./formation/FormationParts";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { StatusBadge } from "../components/StatusBadge";
import { UiStatePanel } from "../components/UiStatePanel";
import { PageContainer } from "../layout/PageContainer";
import { usePullRefresh } from "../hooks/usePullRefresh";
import { useLiveMatchupPolling } from "../matchday/useLiveMatchupPolling";
import type { RootStackParamList } from "../navigation/types";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";

const { colors, spacing, typography, radius } = theme;

/** `"7,5"`, `"6,5 LIVE"`, `"6 LIVE"` (provvisorio) o `"S.V."`; `null` se non ancora sceso in campo (§21). */
function playerScoreLabel(player: H2HPlayerScore): string | null {
  return playerVoteState(player).label;
}

function toFantasyPitchPlayers(players: readonly H2HPlayerScore[], now: number) {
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
    // L'alone delle formazioni probabili serve prima della partita: con voto, voto LIVE o S.V. non c'è più.
    probable: showsProbableHalo(player) ? probableTone(player) : null,
    live: playerVoteState(player).live,
    voteKind: (() => {
      const kind = playerVoteState(player).kind;
      return kind === "sv" || kind === "provisional" ? kind : kind === "voted" ? ("final" as const) : null;
    })(),
  }));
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

/** Solo il nome dell'allenatore nel selettore delle due pagine (il modulo è già nel titolo del campo). */
function coachLabel(side: H2HSideLineup): string {
  return side.nickname?.trim() || side.displayName;
}

type MatchupView = "campo" | "affiancata";

function SideBlock({
  side,
  title,
  roundConcluded,
}: {
  side: H2HSideLineup;
  title: string;
  /** Turno concluso: la squadra senza formazione fa 0 punti. */
  roundConcluded: boolean;
}) {
  const athleteCard = useAthleteCard();
  const now = useNow();
  const teamLabel = side.teamName ?? side.displayName;
  const entered = enteredFromBench(side.bench);
  const module = sideModuleLabel(side);
  return (
    <View style={styles.side} testID={`matchup-side-${title}`}>
      <View style={styles.headingRow}>
        <Text style={styles.heading}>
          {teamLabel}
          {module ? ` · ${module}` : ""}
        </Text>
        <SideMovesBadge side={side} variant="text" />
      </View>
      <Text style={styles.body}>
        {H2H_POINTS_LABEL}: {formatFantasyPoints(side.totalScore)} · {H2H_GOALS_LABEL}:{" "}
        {formatFantasyGoals(side.fantasyGoals)} · Fonte:{" "}
        {side.lineupSource === "effective"
          ? "formazione effettiva"
          : side.lineupSource === "submitted"
            ? "formazione schierata"
            : "non disponibile"}
      </Text>
      {side.starters.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Formazione assente"
          message={emptyLineupMessage(roundConcluded)}
          testID={`matchup-lineup-empty-${title}`}
        />
      ) : (
        <View style={styles.lineupGroup}>
          <PitchView
            title={`Titolari — ${teamLabel}`}
            players={toFantasyPitchPlayers(side.starters, now)}
            positions={layoutFromModule(
              side.starters,
              side.module,
              (player) => player.role,
              (player) => player.athleteId,
              (player) => side.starters.indexOf(player),
            )}
            testID={`matchup-pitch-${title}`}
            onAthletePress={athleteCard?.open}
          />
          {entered.length > 0 ? (
            <>
              <Text style={styles.subheading}>Entrati dalla panchina</Text>
              <View style={styles.lineupGroup} testID={`matchup-auto-subs-${title}`}>
                {entered.map((player) => (
                  <MatchupPlayerRow key={player.athleteId} player={player} now={now} testIDPrefix="matchup-auto-sub" />
                ))}
              </View>
            </>
          ) : null}
          {side.bench.length > 0 ? (
            <>
              <Text style={styles.subheading}>Panchina e tribuna</Text>
              <BenchTabs side={side} title={title} />
            </>
          ) : null}
        </View>
      )}
    </View>
  );
}

/** Dettaglio scontro H2H — mobile port of `apps/web/src/pages/MatchupDetailPage.tsx`. */
export function MatchupDetailScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "MatchupDetail">>();
  const slotId = route.params?.slotId ?? null;
  const { accessToken, activeLeagueId, can } = useAuthSession();
  const canView = can(["matchday:view"]);

  const [detail, setDetail] = useState<H2HMatchupDetail | null>(null);
  const [view, setView] = useState<MatchupView>("campo");
  const resultDisplay = describeH2HResult(detail?.result);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDetail = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    if (!activeLeagueId || !slotId) {
      setLoading(false);
      setDetail(null);
      setError(slotId ? null : "Scontro non specificato.");
      return;
    }
    if (!accessToken) {
      setLoading(false);
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchH2HMatchup(accessToken, activeLeagueId, slotId);
      setDetail(next);
    } catch (err) {
      setError(getApiErrorMessage(err, "Impossibile caricare lo scontro."));
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeLeagueId, canView, slotId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);
  const pull = usePullRefresh(loadDetail);

  const { degraded: liveDegraded } = useLiveMatchupPolling(
    accessToken,
    activeLeagueId,
    slotId,
    detail,
    setDetail,
    true,
  );

  // Percorso del sito: «Leghe › lega › Turni › Scontro» («Turni» riporta ai turni).
  const matchupBreadcrumb = <LeagueBreadcrumb trail={[{ label: "Turni", target: "matchday" }, { label: "Scontro" }]} />;

  if (!canView) {
    return (
      <PageContainer title="Scontro diretto" header={matchupBreadcrumb} testID="screen-matchup-detail">
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non hai accesso al dettaglio dello scontro."
          testID="matchup-forbidden"
        />
      </PageContainer>
    );
  }

  return (
    <AthleteCardRoundScope roundId={detail?.fantasyRoundId ?? null}>
    <PageContainer
      title="Scontro diretto"
      header={matchupBreadcrumb}
      testID="screen-matchup-detail"
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
    >
      {/* Pulsante secondario vero (scelta di stile 3), alto almeno 44 dp: non più un piccolo link blu. */}
      <AppButton
        label="← Torna al calendario fantallenatori"
        variant="secondary"
        onPress={() => navigation.goBack()}
        style={styles.backSelf}
        testID="matchup-back"
      />

      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento scontro"
          message="Recupero formazioni e punteggi…"
          testID="matchup-loading"
        />
      ) : null}

      {!loading && error ? (
        <View style={styles.stack} testID="matchup-error-wrap">
          <UiStatePanel
            state="error"
            title="Scontro non disponibile"
            message={error}
            testID="matchup-error"
          />
          <Pressable style={styles.secondaryButton} onPress={() => void loadDetail()}>
            <Text style={styles.secondaryLabel}>Ricarica</Text>
          </Pressable>
        </View>
      ) : null}

      {!loading && !error && !detail ? (
        <UiStatePanel
          state="empty"
          title="Scontro non trovato"
          message="Lo scontro richiesto non è presente nel calendario confermato."
          testID="matchup-empty"
        />
      ) : null}

      {!loading && !error && detail ? (
        <View style={styles.stack} testID="matchup-detail">
          <View style={styles.badgeRow}>
            <Text style={styles.body}>{h2hMatchupRoundName(detail)}</Text>
            {detail.live ? (
              <StatusBadge
                label="Live"
                color={colors.warning}
                textColor={colors.accentContrast}
                testID="matchup-live-badge"
              />
            ) : null}
            {detail.result ? (
              <StatusBadge
                label={resultDisplay.statusLabel}
                color={resultDisplay.status === "final" ? colors.success : colors.warning}
                textColor={colors.accentContrast}
                testID="matchup-result-status"
              />
            ) : null}
            {liveDegraded ? (
              <Text style={styles.degraded} testID="matchup-live-degraded">
                Aggiornamento live rallentato…
              </Text>
            ) : null}
          </View>

          {detail.isBye ? (
            <UiStatePanel
              state="empty"
              title="Riposo"
              message={`${detail.home.teamName ?? detail.home.displayName} è a riposo in questa giornata.`}
              testID="matchup-bye"
            />
          ) : (
            <>
              <View style={styles.stack} testID="matchup-result-summary">
                <Text style={styles.body}>
                  {detail.home.teamName ?? detail.home.displayName} contro{" "}
                  {detail.away?.teamName ?? detail.away?.displayName ?? "Avversario"}
                </Text>
                <View style={styles.scoreBox} testID="matchup-result-score">
                  <View style={styles.scoreRow}>
                    <Text style={styles.scoreTerm}>{H2H_GOALS_LABEL}</Text>
                    <Text style={styles.scoreValue} testID="matchup-result-goals">
                      {resultDisplay.goalsLine}
                    </Text>
                  </View>
                  <View style={styles.scoreRow}>
                    <Text style={styles.scoreTerm}>{H2H_POINTS_LABEL}</Text>
                    <Text style={styles.scoreValue} testID="matchup-result-points">
                      {resultDisplay.pointsLine}
                    </Text>
                  </View>
                </View>
                {resultDisplay.unavailableHint ? (
                  <Text style={styles.body} testID="matchup-result-hint">
                    {resultDisplay.unavailableHint}
                  </Text>
                ) : null}
                <Text style={styles.body}>
                  {resultDisplay.statusLabel} · {outcomeLabel(detail.result?.outcome ?? null)}
                </Text>
              </View>
              <View style={styles.viewToggle} testID="matchup-view-toggle">
                {(
                  [
                    ["campo", "Campo"],
                    ["affiancata", "Affiancata"],
                  ] as const
                ).map(([id, label]) => (
                  <Pressable
                    key={id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: view === id }}
                    onPress={() => setView(id)}
                    style={[styles.viewButton, view === id ? styles.viewButtonActive : null]}
                    testID={`matchup-view-${id}`}
                  >
                    {view === id ? <GradientFill /> : null}
                    <Text style={[styles.viewLabel, view === id ? styles.viewLabelActive : null]}>{label}</Text>
                  </Pressable>
                ))}
              </View>
              {view === "affiancata" && detail.away ? (
                <RosterVersus home={detail.home} away={detail.away} />
              ) : (
              detail.away ? (
                <SwipeTeams
                  teams={[
                    { label: coachLabel(detail.home), icon: <TeamAvatar name={coachLabel(detail.home)} size={28} /> },
                    { label: coachLabel(detail.away), icon: <TeamAvatar name={coachLabel(detail.away)} size={28} /> },
                  ]}
                  testID="matchup-sides"
                  pages={[
                    <SideBlock key="home" side={detail.home} title="home" roundConcluded={isMatchupRoundConcluded(detail)} />,
                    <SideBlock key="away" side={detail.away} title="away" roundConcluded={isMatchupRoundConcluded(detail)} />,
                  ]}
                />
              ) : (
                <View style={styles.sides}>
                  <SideBlock side={detail.home} title="home" roundConcluded={isMatchupRoundConcluded(detail)} />
                </View>
              )
              )}
            </>
          )}
        </View>
      ) : null}
    </PageContainer>
    </AthleteCardRoundScope>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  scoreBox: {
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  scoreRow: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  scoreTerm: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  scoreValue: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: "700",
  },
  stack: {
    gap: spacing.md,
  },
  sides: {
    gap: spacing.md,
  },
  viewToggle: {
    flexDirection: "row",
    alignSelf: "flex-start",
    gap: 4,
    padding: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
  },
  viewButton: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: 999 },
  viewButtonActive: { ...selectedChipStyle(getActiveColorScheme()), borderColor: "transparent" },
  viewLabel: { color: colors.foreground, fontWeight: "600" },
  viewLabelActive: { color: colors.onBrand },
  side: {
    borderWidth: 1,
    borderColor: colors.border,
    ...cardShape(),
    padding: spacing.md,
    gap: spacing.xs,
    backgroundColor: colors.backgroundElevated,
  },
  lineupGroup: {
    gap: spacing.xs,
  },
  playerScore: {
    gap: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.xs,
  },
  playerName: {
    fontWeight: "700",
    color: colors.foreground,
  },
  benchLine: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
  },
  meta: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
  },
  headingRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm },
  heading: {
    color: colors.foreground,
    fontSize: typography.fontSize.lg,
    fontWeight: "700",
  },
  subheading: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: "600",
    marginTop: spacing.xs,
  },
  body: {
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
  },
  // «Torna al calendario fantallenatori»: pulsante secondario a larghezza del testo, a sinistra.
  backSelf: {
    alignSelf: "flex-start",
  },
  badgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  degraded: {
    color: colors.warning,
    fontSize: typography.fontSize.sm,
  },
  secondaryButton: {
    justifyContent: "center",
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    padding: spacing.sm,
    alignItems: "center",
  },
  secondaryLabel: {
    color: colors.foreground,
  },
}));
