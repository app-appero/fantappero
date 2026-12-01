import { lazyStyles } from "../theme/lazyStyles";
import type { LeagueStanding } from "@fantappero/contracts";
import {
  STANDING_RECORD_LABEL,
  formatFantasyPoints,
  standingRecordA11yLabel,
  standingRecordCount,
} from "@fantappero/contracts";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { useNavigation } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { fetchLeagueStandings, fetchMyFantasyTeam } from "../api/leagues";
import { TeamAvatar } from "../components/TeamAvatar";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { standingRecordColors } from "../leagues/standingRecordColors";
import { PageContainer } from "../layout/PageContainer";
import type { RootStackParamList } from "../navigation/types";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";

const { colors, spacing, typography, radius } = theme;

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

/** Classifica lega — porting mobile di StandingsPage (EP07-06 parity). */
export function StandingsScreen() {
  const { accessToken, activeLeagueId, activeLeague, can } = useAuthSession();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const [standings, setStandings] = useState<LeagueStanding[]>([]);
  const [myTeamId, setMyTeamId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadStandings = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!activeLeagueId) {
        setLoading(false);
        setStandings([]);
        setMyTeamId(null);
        setLoadError(null);
        return;
      }
      if (!accessToken) {
        setLoading(false);
        setStandings([]);
        setMyTeamId(null);
        setLoadError("Sessione non disponibile. Accedi di nuovo.");
        return;
      }

      if (!options?.silent) {
        setLoading(true);
      }
      setLoadError(null);
      try {
        const [rows, myTeam] = await Promise.all([
          fetchLeagueStandings(accessToken, activeLeagueId),
          fetchMyFantasyTeam(accessToken, activeLeagueId).catch(() => null),
        ]);
        setStandings(rows);
        setMyTeamId(myTeam?.id ?? null);
      } catch (error) {
        setLoadError(getApiErrorMessage(error, "Impossibile caricare la classifica."));
        setStandings([]);
        setMyTeamId(null);
      } finally {
        setLoading(false);
      }
    },
    [accessToken, activeLeagueId],
  );

  const { refreshing, onRefresh } = useScreenData(loadStandings);

  const computedAt = standings[0]?.computedAt ?? null;

  return (
    <PageContainer
      title="Classifica"
      testID="screen-standings"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      <Text style={styles.meta}>
        {activeLeague ? `Lega: ${activeLeague.name}` : "Seleziona una lega dal selettore in alto."}
      </Text>

      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento classifica"
          message="Recupero posizione, punti e gol fantasy…"
          testID="standings-loading"
        />
      ) : null}

      {!loading && loadError ? (
        <View>
          <UiStatePanel
            state="error"
            title="Classifica non disponibile"
            message={loadError}
            testID="standings-error"
          />
          <Pressable style={styles.button} onPress={() => void loadStandings()} testID="standings-reload">
            <Text style={styles.buttonLabel}>Riprova</Text>
          </Pressable>
        </View>
      ) : null}

      {!loading && !loadError && !activeLeagueId ? (
        <UiStatePanel
          state="empty"
          title="Nessuna lega selezionata"
          message="Seleziona una lega dall'elenco per vedere la classifica."
          testID="standings-no-league"
        />
      ) : null}

      {!loading && !loadError && activeLeagueId && standings.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Classifica non ancora disponibile"
          message="La classifica si aggiorna automaticamente quando i risultati dei turni diventano finali."
          testID="standings-empty"
        />
      ) : null}

      {!loading && !loadError && standings.length > 0 ? (
        <View style={styles.stack} testID="standings-success">
          {computedAt ? (
            <Text style={styles.meta}>Aggiornata: {formatDateTime(computedAt)}</Text>
          ) : null}
          <StandingsTableBlock
            standings={standings}
            myTeamId={myTeamId}
            onManagerPress={
              activeLeagueId
                ? (managerUserId) =>
                    navigation.navigate("CoachProfile", {
                      userId: managerUserId,
                      leagueId: activeLeagueId,
                    })
                : undefined
            }
          />
        </View>
      ) : null}
    </PageContainer>
  );
}

/** In classifica si vede solo il nickname (se manca, il nome; in ultimo la squadra). */
function Stat({ label, value, tone }: { label: string; value: string; tone?: "danger" }) {
  // «Gol subiti» (1/12): il rosa chiaro del tema scuro era quasi illeggibile su bianco (2,2:1, 1,5:1
  // sulla scheda «tu»). Stessa tavolozza delle perse di «V · N · P», con almeno 4,5:1 in entrambi i temi.
  const dangerColor = tone === "danger" ? standingRecordColors(getActiveColorScheme()).lost : null;
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel} numberOfLines={1}>{label}</Text>
      <Text style={[styles.statValue, dangerColor ? { color: dangerColor } : null]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

/**
 * «V · N · P» (29/11): vinte, pareggiate e perse al posto di «Gare» (le gare giocate sono la
 * somma). I numeri hanno il loro colore ma si leggono anche senza; lo screen reader legge
 * «7 vinte, 3 pareggiate, 1 persa». Un dato mancante è «—».
 */
function RecordStat({ row }: { row: Pick<LeagueStanding, "won" | "drawn" | "lost"> }) {
  const palette = standingRecordColors(getActiveColorScheme());
  return (
    <View
      style={[styles.stat, styles.statRecord]}
      accessible
      accessibilityLabel={standingRecordA11yLabel(row)}
      testID="standings-record"
    >
      <Text style={styles.statLabel} numberOfLines={1}>{STANDING_RECORD_LABEL}</Text>
      <Text style={styles.statValue} numberOfLines={1}>
        <Text style={{ color: palette.won }}>{standingRecordCount(row.won)}</Text>
        <Text style={styles.statSeparator}>{" · "}</Text>
        <Text style={{ color: palette.drawn }}>{standingRecordCount(row.drawn)}</Text>
        <Text style={styles.statSeparator}>{" · "}</Text>
        <Text style={{ color: palette.lost }}>{standingRecordCount(row.lost)}</Text>
      </Text>
    </View>
  );
}

function standingLabel(row: LeagueStanding): string {
  return row.managerNickname?.trim() || row.managerDisplayName?.trim() || row.teamName;
}

function StandingsTableBlock({
  standings,
  myTeamId,
  onManagerPress,
}: {
  standings: LeagueStanding[];
  myTeamId: string | null;
  onManagerPress?: (managerUserId: string) => void;
}) {
  const rows = useMemo(
    () =>
      standings.map((row) => ({
        ...row,
        isCurrentUser: myTeamId !== null && row.fantasyTeamId === myTeamId,
      })),
    [myTeamId, standings],
  );

  const first = rows.find((row) => row.position === 1);
  const second = rows.find((row) => row.position === 2);
  const third = rows.find((row) => row.position === 3);
  // Podio: 2° · 1° · 3° affiancati, ognuno con una sola riga di nome.
  const podium = [second, first, third].filter((row): row is (typeof rows)[number] => Boolean(row));

  return (
    <View style={styles.stack}>
      {podium.length > 0 ? (
        <View style={styles.podium} testID="standings-podium">
          {podium.map((row) => {
            const isFirst = row.position === 1;
            return (
              <View
                key={row.fantasyTeamId}
                style={[
                  styles.podiumCard,
                  isFirst ? styles.podiumFirst : styles.podiumSide,
                  row.isCurrentUser ? styles.podiumCurrent : null,
                ]}
              >
                <Text style={[styles.podiumRank, isFirst ? styles.podiumRankFirst : null]}>
                  {row.position}°
                </Text>
                <TeamAvatar
                  name={row.managerNickname ?? row.managerDisplayName ?? row.teamName}
                  avatarUrl={row.managerAvatarUrl}
                  size={isFirst ? 46 : 38}
                />
                <Text style={styles.podiumName} numberOfLines={1}>
                  {standingLabel(row)}
                </Text>
                <Text style={styles.podiumPoints}>
                  {row.points}
                  <Text style={styles.podiumPointsUnit}> pt</Text>
                </Text>
              </View>
            );
          })}
        </View>
      ) : null}

      <StandingsGrid rows={rows} onManagerPress={onManagerPress} />
    </View>
  );
}

const ROW_H = 52;
const COLS: Array<{ key: string; label: string; width: number }> = [
  { key: "pt", label: "Pt", width: 52 },
  { key: "g", label: "G", width: 40 },
  { key: "v", label: "V", width: 40 },
  { key: "n", label: "N", width: 40 },
  { key: "p", label: "P", width: 40 },
  { key: "gf", label: "GF", width: 48 },
  { key: "gs", label: "GS", width: 48 },
  { key: "fp", label: "Fantapunti", width: 96 },
];

/**
 * Classifica a tabella: la colonna dell'allenatore resta ferma a sinistra e le statistiche
 * (Pt, G, V, N, P, GF, GS, Fantapunti) scorrono di lato, una riga per squadra.
 */
function StandingsGrid({
  rows,
  onManagerPress,
}: {
  rows: Array<LeagueStanding & { isCurrentUser: boolean }>;
  onManagerPress?: (managerUserId: string) => void;
}) {
  const palette = standingRecordColors(getActiveColorScheme());
  const cell = (row: LeagueStanding, key: string): { text: string; color?: string } => {
    switch (key) {
      case "pt":
        return { text: String(row.points) };
      case "g":
        return { text: String(row.played) };
      case "v":
        return { text: standingRecordCount(row.won), color: palette.won };
      case "n":
        return { text: standingRecordCount(row.drawn), color: palette.drawn };
      case "p":
        return { text: standingRecordCount(row.lost), color: palette.lost };
      case "gf":
        return { text: String(row.fantasyGoalsFor) };
      case "gs":
        return { text: String(row.fantasyGoalsAgainst), color: palette.lost };
      default:
        return { text: formatFantasyPoints(row.fantasyPointsFor) };
    }
  };
  return (
    <View style={styles.grid} testID="standings-table">
      <View>
        <View style={[styles.gridHeadCell, styles.gridLeftHead]}>
          <Text style={styles.gridHeadText}>Pos. · Allenatore</Text>
        </View>
        {rows.map((row) => {
          const label = standingLabel(row);
          const inner = (
            <>
              <Text style={styles.rowPos}>{row.position}</Text>
              <TeamAvatar
                name={row.managerNickname ?? row.managerDisplayName ?? row.teamName}
                avatarUrl={row.managerAvatarUrl}
                size={30}
              />
              <Text style={[styles.gridName, onManagerPress ? styles.teamNameLink : null]} numberOfLines={1}>
                {label}
              </Text>
            </>
          );
          const style = [styles.gridLeftCell, row.isCurrentUser ? styles.rowCurrent : null];
          return onManagerPress ? (
            <Pressable
              key={row.fantasyTeamId}
              accessibilityRole="button"
              accessibilityLabel={`Apri il profilo di ${label}`}
              onPress={() => onManagerPress(row.managerUserId)}
              style={style}
              testID={`standings-manager-${row.fantasyTeamId}`}
            >
              {inner}
            </Pressable>
          ) : (
            <View key={row.fantasyTeamId} style={style} testID={row.isCurrentUser ? "standings-row-current" : undefined}>
              {inner}
            </View>
          );
        })}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.gridScroll}>
        <View>
          <View style={styles.gridRow}>
            {COLS.map((col) => (
              <View key={col.key} style={[styles.gridHeadCell, { width: col.width }]}>
                <Text style={styles.gridHeadText}>{col.label}</Text>
              </View>
            ))}
          </View>
          {rows.map((row) => (
            <View
              key={row.fantasyTeamId}
              style={[styles.gridRow, styles.gridBodyRow, row.isCurrentUser ? styles.rowCurrent : null]}
              accessible
              accessibilityLabel={`${standingLabel(row)}: ${row.points} punti, ${standingRecordA11yLabel(row)}`}
            >
              {COLS.map((col) => {
                const value = cell(row, col.key);
                return (
                  <View key={col.key} style={[styles.gridCell, { width: col.width }]}>
                    <Text
                      style={[styles.gridCellText, col.key === "pt" ? styles.gridPoints : null, value.color ? { color: value.color } : null]}
                      numberOfLines={1}
                    >
                      {value.text}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  grid: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.backgroundElevated,
    overflow: "hidden",
  },
  gridScroll: { flex: 1 },
  gridLeftHead: { width: 176, alignItems: "flex-start", paddingLeft: spacing.sm },
  gridLeftCell: {
    width: 176,
    height: ROW_H,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingLeft: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  gridName: { flex: 1, color: colors.foreground, fontSize: typography.fontSize.sm, fontWeight: "700" },
  gridRow: { flexDirection: "row" },
  gridBodyRow: { borderTopWidth: 1, borderTopColor: colors.border },
  gridHeadCell: { height: 36, justifyContent: "center", alignItems: "center" },
  gridHeadText: { color: colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.5 },
  gridCell: { height: ROW_H, justifyContent: "center", alignItems: "center" },
  gridCellText: { color: colors.foreground, fontSize: typography.fontSize.sm, fontWeight: "600" },
  gridPoints: { fontSize: typography.fontSize.md, fontWeight: "800" },
  meta: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  stack: {
    gap: spacing.sm,
  },
  button: {
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    padding: spacing.sm,
    alignItems: "center",
    marginTop: spacing.sm,
  },
  buttonLabel: {
    color: colors.onBrand,
    fontWeight: "600",
  },
  podium: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: spacing.sm,
  },
  podiumCard: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    gap: 6,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElevated,
  },
  podiumSide: { marginBottom: 0, paddingTop: spacing.md },
  podiumFirst: {
    borderColor: colors.accentSecondary,
    borderWidth: 2,
    paddingVertical: spacing.md,
  },
  podiumCurrent: {
    backgroundColor: "rgba(79, 92, 245, 0.22)",
  },
  podiumRank: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xl,
    fontStyle: "italic",
    fontWeight: "800",
  },
  podiumRankFirst: {
    color: "#ffd23f",
  },
  podiumName: {
    width: "100%",
    textAlign: "center",
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
  },
  podiumPoints: {
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontStyle: "italic",
    fontWeight: "800",
  },
  podiumPointsUnit: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: "600",
  },
  listHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: spacing.xs,
  },
  list: {
    gap: spacing.sm,
  },
  rowTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  statsRow: {
    flexDirection: "row",
    gap: spacing.xs,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  stat: {
    flex: 1,
    minWidth: 0,
  },
  statRecord: {
    flex: 1.4,
  },
  statSeparator: {
    color: colors.foregroundMuted,
    fontWeight: "400",
  },
  statLabel: {
    color: colors.foregroundMuted,
    fontSize: 9,
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  statValue: {
    color: colors.foreground,
    fontSize: 14,
    fontWeight: "700",
  },
  row: {
    gap: 0,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElevated,
  },
  rowCurrent: {
    borderColor: colors.accentSecondary,
    backgroundColor: "rgba(79, 92, 245, 0.22)",
  },
  rowPos: {
    width: 22,
    textAlign: "center",
    color: colors.foregroundMuted,
    fontWeight: "800",
  },
  rowInfo: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  rowName: {
    flex: 1,
    minWidth: 0,
    color: colors.foreground,
    fontWeight: typography.fontWeight.semibold,
  },
  teamNameLink: {
    color: colors.accent,
  },
  rowMeta: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  rowMetaSoft: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
    opacity: 0.85,
  },
  rowPoints: {
    alignItems: "flex-end",
  },
  rowPointsValue: {
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontStyle: "italic",
    fontWeight: "800",
  },
  rowPointsUnit: {
    color: colors.foregroundMuted,
    fontSize: 11,
    letterSpacing: 1,
  },
}));
