import { lazyStyles } from "../../theme/lazyStyles";
import { cardShape } from "../../theme/cardStyle";
import type { H2HCalendar, H2HCalendarMatchup, H2HCalendarRound } from "@fantappero/contracts";
import {
  H2H_GOALS_LABEL,
  H2H_POINTS_LABEL,
  describeH2HResult,
  h2hResultAriaLabel,
  labelFantasyTurnStatus,
  movesBadgeValue,
} from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ChipBar, type ChipItem } from "../../components/ChipBar";
import { PagedStrip } from "../../components/PagedStrip";
import { SegmentedToggle } from "../../components/SegmentedToggle";
import { loadViewPreference, saveViewPreference } from "../../storage/viewPreference";
import { StatusBadge } from "../../components/StatusBadge";
import { MovesBadge } from "../../components/MovesBadge";
import { TeamAvatar } from "../../components/TeamAvatar";
import { UiStatePanel } from "../../components/UiStatePanel";

const { colors, spacing, typography, radius } = theme;

type Props = {
  calendar: H2HCalendar | null;
  loading: boolean;
  error: string | null;
  liveDegraded: boolean;
  canAdmin: boolean;
  onRetry: () => void;
  onOpenAdmin: () => void;
  onOpenMatchup: (slotId: string) => void;
};

/** Due grandezze nominate, come sul web (EP13-P02). */
function H2HScoreLines({
  display,
  slotId,
}: {
  display: ReturnType<typeof describeH2HResult>;
  slotId: string;
}) {
  return (
    <View style={styles.scoreBox} testID={`h2h-score-${slotId}`}>
      <View style={styles.scoreRow}>
        <Text style={styles.scoreTerm}>{H2H_GOALS_LABEL}</Text>
        <Text style={styles.scoreValue} testID={`h2h-score-goals-${slotId}`}>
          {display.goalsLine}
        </Text>
      </View>
      <View style={styles.scoreRow}>
        <Text style={styles.scoreTerm}>{H2H_POINTS_LABEL}</Text>
        <Text style={styles.scoreValue} testID={`h2h-score-points-${slotId}`}>
          {display.pointsLine}
        </Text>
      </View>
      {display.unavailableHint ? (
        <Text style={styles.scoreHint} testID={`h2h-score-hint-${slotId}`}>
          {display.unavailableHint}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Prima giornata non ancora conclusa; se tutte finite, l'ultima. Port of the web helper.
 * Una giornata ospitata da un turno saltato non si gioca mai: non è la prossima.
 */
export function resolveDefaultH2HRound(calendar: H2HCalendar): number {
  for (const round of calendar.rounds) {
    if (
      round.beforeLeagueCreation ||
      round.homologationStatus === "homologated" ||
      round.europeanTurnStatus === "skipped"
    ) {
      continue;
    }
    const played = round.matchups.filter((matchup) => !matchup.isBye);
    const allFinal =
      played.length > 0 && played.every((matchup) => matchup.result?.resultFinal === true);
    if (!allFinal) {
      return round.roundNumber;
    }
  }
  const last = calendar.rounds[calendar.rounds.length - 1];
  return last?.roundNumber ?? 1;
}

function roundStatusHint(round: H2HCalendarRound): string {
  if (round.beforeLeagueCreation) {
    return "Lega creata dopo questo turno";
  }
  if (round.homologationStatus === "homologated") {
    return "Risultati finali (storico)";
  }
  const played = round.matchups.filter((matchup) => !matchup.isBye);
  if (played.some((matchup) => matchup.live)) {
    return "LIVE / risultati provvisori";
  }
  const hasResult = played.some((matchup) => matchup.result != null);
  if (hasResult) {
    return "Risultati provvisori / in attesa";
  }
  if (round.europeanTurnStatus === "skipped") {
    // Decisione di Rosario del 21/11: non «Da disputare» né «Turno europeo: …».
    return labelFantasyTurnStatus("skipped");
  }
  if (round.europeanTurnStatus) {
    return `Turno europeo: ${labelFantasyTurnStatus(round.europeanTurnStatus)}`;
  }
  return "Giornata da disputare";
}

function MovesFor({ used, max }: { used?: number | null; max?: number | null }) {
  const value = movesBadgeValue(used, max);
  return value ? <MovesBadge used={value.used} max={value.max} /> : null;
}

type H2HView = "pages" | "list";
const H2H_VIEWS = ["pages", "list"] as const;

function MatchupRow({
  matchup,
  onOpenMatchup,
  compact = false,
}: {
  matchup: H2HCalendarMatchup;
  onOpenMatchup: (slotId: string) => void;
  /** Vista «Lista»: senza il riquadro Gol fantasy / Punti, per vedere più scontri insieme. */
  compact?: boolean;
}) {
  const homeName =
    matchup.homeNickname?.trim() || matchup.homeDisplayName || matchup.homeTeamName || "Fantallenatore";

  if (matchup.isBye) {
    return (
      <View style={styles.matchup} testID={`h2h-matchup-${matchup.slotId}`}>
        <View style={styles.matchupTeams}>
          <View style={styles.team}>
            <TeamAvatar name={homeName} avatarUrl={matchup.homeAvatarUrl} />
            <Text style={styles.teamLine} numberOfLines={2}>{homeName}</Text>
          </View>
          <Text style={styles.vs}>vs</Text>
          <View style={styles.team}>
            <TeamAvatar name="Riposo" />
            <Text style={styles.teamLine}>Riposo</Text>
          </View>
        </View>
        <Text style={styles.body}>Riposo in questa giornata.</Text>
      </View>
    );
  }

  const awayName =
    matchup.awayNickname?.trim() || matchup.awayDisplayName || matchup.awayTeamName || "Avversario";
  const display = describeH2HResult(matchup.result);
  const statusLabel = matchup.live
    ? "LIVE / provvisorio"
    : display.status === "provisional"
      ? "Provvisorio / in attesa"
      : display.statusLabel;
  const statusColor =
    display.status === "final"
      ? colors.success
      : matchup.live
        ? colors.warning
        : colors.foregroundMuted;

  return (
    <Pressable
      style={styles.matchup}
      onPress={() => onOpenMatchup(matchup.slotId)}
      testID={`h2h-matchup-${matchup.slotId}`}
      accessibilityRole="button"
      accessibilityLabel={h2hResultAriaLabel(display, homeName, awayName)}
    >
      <View style={styles.matchupTeams}>
        <View style={styles.team}>
          <TeamAvatar name={homeName} avatarUrl={matchup.homeAvatarUrl} />
          <Text style={styles.teamLine} numberOfLines={2}>{homeName}</Text>
          <MovesFor used={matchup.homeMovesUsed} max={matchup.maxMoves} />
        </View>
        {display.goalsAvailable && matchup.result ? (
          <Text style={styles.bigScore}>
            {matchup.result.homeFantasyGoals} - {matchup.result.awayFantasyGoals}
          </Text>
        ) : (
          <Text style={styles.vs}>vs</Text>
        )}
        <View style={styles.team}>
          <TeamAvatar name={awayName} avatarUrl={matchup.awayAvatarUrl} />
          <Text style={styles.teamLine} numberOfLines={2}>{awayName}</Text>
          <MovesFor used={matchup.awayMovesUsed} max={matchup.maxMoves} />
        </View>
      </View>
      <View style={styles.matchupHeader}>
        <StatusBadge
          label={statusLabel}
          color={statusColor}
          textColor={colors.accentContrast}
        />
      </View>
      {compact ? null : <H2HScoreLines display={display} slotId={matchup.slotId} />}
    </Pressable>
  );
}

/** Tab "Calendario fantallenatori" — mobile port of `apps/web/src/pages/MatchdayH2HPanel.tsx`. */
export function MatchdayH2HPanel({
  calendar,
  loading,
  error,
  liveDegraded,
  canAdmin,
  onRetry,
  onOpenAdmin,
  onOpenMatchup,
}: Props) {
  const [selectedRound, setSelectedRound] = useState<number | null>(() =>
    calendar ? resolveDefaultH2HRound(calendar) : null,
  );
  // «Pagine» (si sfoglia di lato) o «Lista» (compatta): si ricorda sul dispositivo.
  const [view, setView] = useState<H2HView>("pages");
  useEffect(() => {
    let alive = true;
    void loadViewPreference("h2h", H2H_VIEWS, "pages").then((stored) => {
      if (alive) {
        setView(stored);
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  const chooseView = (next: H2HView) => {
    setView(next);
    void saveViewPreference("h2h", next);
  };

  useEffect(() => {
    if (!calendar || calendar.rounds.length === 0) {
      setSelectedRound(null);
      return;
    }
    setSelectedRound((current) => {
      if (current != null && calendar.rounds.some((round) => round.roundNumber === current)) {
        return current;
      }
      return resolveDefaultH2HRound(calendar);
    });
  }, [calendar]);

  const activeRoundNumber = selectedRound ?? (calendar ? resolveDefaultH2HRound(calendar) : null);

  const activeRound = useMemo(() => {
    if (!calendar || activeRoundNumber == null) {
      return null;
    }
    return calendar.rounds.find((round) => round.roundNumber === activeRoundNumber) ?? null;
  }, [calendar, activeRoundNumber]);

  if (loading) {
    return (
      <UiStatePanel
        state="loading"
        title="Caricamento calendario"
        message="Recupero degli scontri tra fantallenatori…"
        testID="h2h-loading"
      />
    );
  }

  if (error) {
    return (
      <View testID="h2h-error-wrap" style={styles.stack}>
        <UiStatePanel
          state="error"
          title="Calendario non disponibile"
          message={error}
          testID="h2h-error"
        />
        <Pressable style={styles.secondaryButton} onPress={onRetry} testID="h2h-retry">
          <Text style={styles.secondaryLabel}>Ricarica</Text>
        </Pressable>
      </View>
    );
  }

  if (!calendar) {
    return (
      <View testID="h2h-empty-wrap" style={styles.stack}>
        <UiStatePanel
          state="empty"
          title="Calendario non ancora confermato"
          message={
            canAdmin
              ? "Genera e conferma il calendario scontri diretti in Amministrazione lega."
              : "L'amministratore deve generare e confermare il calendario H2H prima che compaia qui."
          }
          testID="h2h-empty"
        />
        {canAdmin ? (
          <Pressable style={styles.secondaryButton} onPress={onOpenAdmin} testID="h2h-admin-link">
            <Text style={styles.secondaryLabel}>Vai ad Amministrazione lega</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const roundChips: ChipItem[] = calendar.rounds.map((round) => {
    const played = round.matchups.filter((matchup) => !matchup.isBye);
    const finals = played.filter((matchup) => matchup.result?.resultFinal).length;
    const detail = round.beforeLeagueCreation
      ? "lega creata dopo"
      : round.homologationStatus === "homologated"
        ? "storico"
        : finals > 0
          ? `${finals}/${played.length} finali`
          : "";
    return {
      id: String(round.roundNumber),
      label: `G${round.roundNumber}`,
      accessibilityLabel: `Giornata ${round.roundNumber}${detail ? ` · ${detail}` : ""}`,
    };
  });

  return (
    <View style={styles.stack} testID="h2h-calendar">
      <View style={styles.header}>
        <Text style={styles.lede}>
          {calendar.roundCount} giornate · {calendar.matchupCount} scontri
          {calendar.byeCount > 0 ? ` · ${calendar.byeCount} riposi` : ""}
        </Text>
        <ChipBar
          items={roundChips}
          activeId={activeRoundNumber != null ? String(activeRoundNumber) : ""}
          onSelect={(id) => setSelectedRound(Number(id))}
          testID="h2h-round-select"
        />
        <SegmentedToggle
          options={[
            { id: "pages", label: "▭ Pagine" },
            { id: "list", label: "≡ Lista" },
          ]}
          activeId={view}
          onSelect={chooseView}
          accessibilityLabel="Vista scontri"
          testID="h2h-view-toggle"
        />
        <View style={styles.badgeRow}>
          {calendar.live ? (
            <StatusBadge
              label="Aggiornamento live"
              color={colors.warning}
              textColor={colors.accentContrast}
              testID="h2h-live-badge"
            />
          ) : null}
          {liveDegraded ? (
            <Text style={styles.degraded} testID="h2h-live-degraded">
              Aggiornamento live rallentato…
            </Text>
          ) : null}
        </View>
      </View>

      {activeRound ? (
        <View style={styles.round} testID={`h2h-round-${activeRound.roundNumber}`}>
          <View style={styles.roundHeader}>
            <Text style={styles.heading}>Giornata {activeRound.roundNumber}</Text>
            <StatusBadge
              label={roundStatusHint(activeRound)}
              color={activeRound.homologationStatus === "homologated" ? colors.success : colors.warning}
              textColor={colors.accentContrast}
              style={styles.roundBadge}
              small
              testID="h2h-round-status"
            />
          </View>
          {activeRound.beforeLeagueCreation ? (
            <UiStatePanel
              state="empty"
              title="Lega creata dopo questo turno"
              message="Questo turno europeo è già trascorso al momento della creazione della lega: non ospita scontri fantasy."
              testID="h2h-round-before-creation"
            />
          ) : (
            view === "pages" ? (
              <View style={styles.stack}>
                <PagedStrip testID="h2h-pages">
                  {activeRound.matchups.map((matchup) => (
                    <MatchupRow key={matchup.slotId} matchup={matchup} onOpenMatchup={onOpenMatchup} />
                  ))}
                </PagedStrip>
                {activeRound.matchups.length > 1 ? (
                  <Pressable
                    style={styles.secondaryButton}
                    onPress={() => chooseView("list")}
                    accessibilityRole="button"
                    testID="h2h-see-all"
                  >
                    <Text style={styles.secondaryLabel}>
                      Vedi tutti gli scontri della giornata ({activeRound.matchups.length})
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <View style={styles.stack}>
                {activeRound.matchups.map((matchup) => (
                  <MatchupRow
                    key={matchup.slotId}
                    matchup={matchup}
                    onOpenMatchup={onOpenMatchup}
                    compact
                  />
                ))}
              </View>
            )
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  stack: {
    gap: spacing.md,
  },
  header: {
    gap: spacing.sm,
  },
  lede: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
  },
  hint: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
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
  round: {
    gap: spacing.sm,
  },
  adminBox: {
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    backgroundColor: colors.backgroundElevated,
  },
  primaryButton: {
    justifyContent: "center",
    minHeight: 44,
    borderRadius: radius.pill,
    padding: spacing.sm,
    alignItems: "center",
    backgroundColor: colors.brand,
  },
  primaryLabel: {
    color: colors.onBrand,
    fontWeight: "700",
  },
  disabled: {
    opacity: 0.5,
  },
  roundHeader: {
    gap: spacing.xs,
  },
  roundBadge: {
    alignSelf: "flex-start",
  },
  heading: {
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontWeight: "700",
    flexShrink: 1,
  },
  matchup: {
    borderWidth: 1,
    borderColor: colors.border,
    ...cardShape(),
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.backgroundElevated,
  },
  matchupTeams: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: spacing.xs,
  },
  team: {
    flex: 1,
    alignItems: "center",
    gap: spacing.xs,
    minWidth: 0,
  },
  bigScore: {
    color: colors.foreground,
    flexShrink: 0,
    marginTop: 8,
    minWidth: 76,
    textAlign: "center",
    fontSize: 28,
    fontStyle: "italic",
    fontWeight: "800",
  },
  vs: {
    flexShrink: 0,
    marginTop: 14,
    minWidth: 76,
    textAlign: "center",
    color: colors.foregroundMuted,
    fontWeight: "600",
  },
  matchupHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  teamLine: {
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
    fontWeight: "600",
    flexShrink: 1,
    textAlign: "center",
  },
  body: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  scoreBox: {
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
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
  scoreHint: {
    color: colors.foregroundMuted,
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
