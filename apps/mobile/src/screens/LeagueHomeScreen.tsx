import { lazyStyles } from "../theme/lazyStyles";
import { FadedScroll } from "../components/FadedScroll";
import { cardShape } from "../theme/cardStyle";
import {
  leagueHomeNextStep,
  type LeagueCalendar,
  type LeagueDetail,
  type LeagueMember,
  type LeagueNextStepTarget,
} from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { HIT_SLOP_CHIP } from "../layout/touchTarget";
import {
  fetchLeague,
  fetchLeagueCalendar,
  fetchLeagueMembersPublic,
} from "../api/leagues";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { HScroll } from "../components/HScroll";
import { PagedStrip } from "../components/PagedStrip";
import { ScreenTabs } from "../components/ScreenTabs";
import { TeamAvatar } from "../components/TeamAvatar";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { PageContainer } from "../layout/PageContainer";
import { leagueHomeCompetitionsHint, leagueHomeStatHintLines } from "../leagues/leagueHomeStats";
import { LEAGUE_STATE_LABELS } from "../leagues/leagueLabels";
import { leagueNextStepRoute } from "../leagues/leagueNextStep";
import { pendingInvitesLabel } from "../market/marketGateNotice";
import type { RootStackParamList } from "../navigation/types";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";

const { colors, spacing, typography, radius } = theme;

/** Home lega minima M1 read-only (EP03-UX-02). */
export function LeagueHomeScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, "LeagueHome">>();
  const { accessToken, activeLeagueId, can, setActiveLeagueId } = useAuthSession();

  const leagueId = route.params?.leagueId ?? activeLeagueId;

  useEffect(() => {
    if (route.params?.leagueId) {
      setActiveLeagueId(route.params.leagueId);
    }
  }, [route.params?.leagueId, setActiveLeagueId]);

  const [league, setLeague] = useState<LeagueDetail | null>(null);
  const [members, setMembers] = useState<LeagueMember[]>([]);
  const [calendar, setCalendar] = useState<LeagueCalendar | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Scelta di stile 12a: il regolamento è chiuso di serie («Regolamento ▸»), si apre con un tocco.
  const [rulesOpen, setRulesOpen] = useState(false);

  const loadHome = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!leagueId) {
        setLoading(false);
        setLeague(null);
        setMembers([]);
        setCalendar(null);
        setLoadError(null);
        return;
      }

      if (!accessToken) {
        setLoading(false);
        setLoadError("Sessione non disponibile. Accedi di nuovo.");
        return;
      }

      if (!options?.silent) {
        setLoading(true);
      }
      setLoadError(null);
      try {
        const [detail, roster, cal] = await Promise.all([
          fetchLeague(accessToken, leagueId),
          fetchLeagueMembersPublic(accessToken, leagueId),
          fetchLeagueCalendar(accessToken, leagueId),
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
    },
    [accessToken, leagueId],
  );

  const { refreshing, onRefresh } = useScreenData(loadHome);

  const isAdmin = league?.viewerRole === "league_admin" || can(["league:admin"]);
  // Come la home lega del web: in configurazione non si propone la formazione.
  const nextStep = league ? leagueHomeNextStep(league.state, { isAdmin }) : null;

  const openNextStep = useCallback(
    (targetLeagueId: string, target: LeagueNextStepTarget) => {
      // Le schede lavorano sulla lega attiva: prima si rende attiva questa (sul web `?lega=`).
      setActiveLeagueId(targetLeagueId);
      const route = leagueNextStepRoute(target);
      if (route.kind === "admin") {
        navigation.navigate("LeagueAdmin", { leagueId: targetLeagueId });
      } else {
        navigation.navigate("MainTabs", { screen: route.screen });
      }
    },
    [navigation, setActiveLeagueId],
  );
  const leagueTabs = isAdmin
    ? [
        { id: "league-home", label: "Home lega" },
        { id: "league-admin", label: "Amministrazione lega" },
      ]
    : [{ id: "league-home", label: "Home lega" }];

  return (
    <PageContainer
      title={league?.name ?? "Home lega"}
      titleFit
      header={<LeagueBreadcrumb leagueName={league?.name} />}
      testID="screen-league-home"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      <ScreenTabs
        items={leagueTabs}
        activeId="league-home"
        onSelect={(id) => {
          if (id === "league-admin" && leagueId) {
            navigation.replace("LeagueAdmin", { leagueId });
          }
        }}
        testID="league-hub-tabs"
      />
      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento home lega"
          message="Recupero contesto, regolamento e partecipanti…"
          testID="league-home-loading"
        />
      ) : null}

      {!loading && loadError ? (
        <View style={styles.section}>
          <UiStatePanel
            state="error"
            title="Home non disponibile"
            message={loadError}
            testID="league-home-error"
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => void loadHome()}
            style={styles.ghostButton}
          >
            <Text style={styles.ghostLabel}>Riprova</Text>
          </Pressable>
        </View>
      ) : null}

      {!loading && !loadError && !league ? (
        <View style={styles.content}>
          <UiStatePanel
            state="empty"
            title="Nessuna lega selezionata"
            message="Scegli una lega dal selettore in alto, creane una o unisciti con un codice invito."
            testID="league-home-empty"
          />
        </View>
      ) : null}

      {!loading && !loadError && league ? (
        <View style={styles.content} testID="league-home-content">
          <View style={styles.hero}>
            <View style={styles.chips}>
              <Text style={[styles.chip, styles.chipState]}>{LEAGUE_STATE_LABELS[league.state]}</Text>
              <Text style={styles.chip}>Stagione {league.seasonYear}</Text>
              <Text style={styles.chip}>
                {league.viewerRole === "league_admin" ? "Amministratore" : "Partecipante"}
              </Text>
            </View>
            {/* 1/12: a 360 dp «QA-PREP-PARI» andava a capo lasciando la «I» da sola: una riga, il carattere si riduce. */}
            <Text style={styles.heroName} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.55}>
              {league.name}
            </Text>
            {nextStep ? (
              <View style={styles.nextStep} testID="league-home-next-step">
                <Text style={styles.nextLabel}>Prossimo passo</Text>
                <Text style={styles.nextTitle}>{nextStep.title}</Text>
                <Pressable
                  accessibilityRole="button"
                  style={styles.primaryButton}
                  testID="league-home-next-step-link"
                  onPress={() => openNextStep(league.id, nextStep.target)}
                >
                  <Text style={styles.primaryLabel}>{nextStep.actionLabel}</Text>
                </Pressable>
              </View>
            ) : null}
            {isAdmin ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => navigation.navigate("LeagueAdmin", { leagueId: league.id })}
                style={styles.secondaryButton}
                testID="league-home-admin-link"
              >
                <Text style={styles.secondaryLabel}>Amministrazione lega</Text>
              </Pressable>
            ) : null}
          </View>

          {league.rules ? (
            <View style={styles.stats}>
              {[
                // Inviti nominativi in attesa: tengono un posto, sotto il conto (Rosario, 20/11).
                ["Partecipanti", `${members.length}/${league.rules.participantCount}`, `${league.rules.participantMin}–${league.rules.participantMax} consentiti`, (league.pendingInviteCount ?? 0) > 0 ? pendingInvitesLabel(league.pendingInviteCount ?? 0) : null],
                ["Crediti", `${league.rules.totalCredits}`, "per squadra", null],
                ["Rosa", `${league.rules.roster.rosterSize}`, `${league.rules.roster.goalkeepers}P·${league.rules.roster.defenders}D·${league.rules.roster.midfielders}C·${league.rules.roster.forwards}A`, null],
                // Un campionato per riga, senza taglio (QA notte 21→22/11: «La Liga · Premier Leagu…»).
                ["Campionati", `${league.competitions.length}`, leagueHomeCompetitionsHint(league.competitions), null],
              ].map(([label, value, hint, extra]) => (
                <View key={label} style={styles.stat}>
                  <Text style={styles.statLabel}>{label}</Text>
                  <Text style={styles.statValue}>{value}</Text>
                  {extra ? (
                    <Text style={styles.statHint} numberOfLines={1} testID="league-home-pending-invites">
                      {extra}
                    </Text>
                  ) : null}
                  <Text
                    style={styles.statHint}
                    numberOfLines={leagueHomeStatHintLines(label ?? "")}
                    testID={label === "Campionati" ? "league-home-competitions" : undefined}
                  >
                    {hint}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          <Text style={styles.heading}>Partecipanti</Text>
          {members.length === 0 ? (
            <UiStatePanel
              state="empty"
              title="Nessun partecipante"
              message="Non risultano iscritti in questa lega."
              testID="league-home-members-empty"
            />
          ) : (
            // Scelta di stile 12a: i partecipanti in una fila di avatar che scorre di lato, non più una colonna lunga.
            <FadedScroll
              contentContainerStyle={styles.memberStrip}
              fadeColor={colors.background}
              testID="league-home-members-list"
            >
              {members.map((member) => (
                <View key={member.userId} style={styles.memberItem} testID={`league-home-member-${member.userId}`}>
                  <TeamAvatar name={member.displayName} size={56} avatarUrl={member.avatarUrl} />
                  <Text style={styles.memberItemName}>{member.displayName}</Text>
                  <Text style={styles.memberItemRole}>
                    {member.role === "league_admin" ? "Amministratore" : "Partecipante"}
                  </Text>
                </View>
              ))}
            </FadedScroll>
          )}

          <PagedStrip testID="league-home-sections">
            <View style={styles.sectionPage}>
          <Text style={styles.heading}>Regolamento</Text>
          {league.rules ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: rulesOpen }}
              accessibilityLabel={rulesOpen ? "Regolamento, aperto" : "Regolamento, chiuso"}
              onPress={() => setRulesOpen((open) => !open)}
              style={styles.rulesToggle}
              testID="league-home-rules-toggle"
            >
              <Text style={styles.rulesToggleLabel}>{rulesOpen ? "Regolamento ▾" : "Regolamento ▸"}</Text>
            </Pressable>
          ) : (
            <Text style={styles.heading}>Regolamento</Text>
          )}
          {league.rules ? rulesOpen ? (
            <View style={styles.card} testID="league-home-rules">
              {[
                ["Preset", league.rules.presetName],
                ["Crediti iniziali", `${league.rules.totalCredits}`],
                ["Soglia minuti per il voto", `${league.rules.minutesThreshold} min`],
                ["Lock formazione", `${league.rules.lineupLockMarginMinutes} min`],
                // Le «Domande frequenti» (1.4) rimandano qui per il minimo di partite del turno.
                ["Partite minime per turno", `${league.rules.minFixturesPerRound}`],
                ["Titolari minimi per il turno", `${Math.round(league.rules.turnCoverageThreshold * 100)}%`],
                // Le «Domande frequenti» (1.4) rimandano qui per il numero di cambi della lega.
                ...(league.rules.maxAutomaticSubstitutions != null
                  ? [["Cambi automatici (max)", `${league.rules.maxAutomaticSubstitutions}`]]
                  : []),
                ["Scambi", league.rules.options.allowTrades ? "Attivi" : "Disattivati"],
                ["Inviti manuali", league.rules.options.allowManualInvites ? "Attivi" : "Disattivati"],
                ["Approvazione scambi", league.rules.options.requireTradeApproval ? "Richiesta" : "Non richiesta"],
                ["Rimborso svincolo volontario", `${league.rules.voluntaryReleaseRefundPercent}%`],
                ["Rimborso uscita dai cinque campionati", `${league.rules.leagueExitRefundPercent}%`],
                ["Proposte di scambio attive (max)", `${league.rules.maxActiveTradeProposalsPerTeam}`],
              ].map(([label, value]) => (
                <View key={label} style={styles.ruleRow}>
                  <Text style={styles.body}>{label}</Text>
                  <Text style={styles.ruleValue}>{value}</Text>
                </View>
              ))}
            </View>
          ) : null : (
            <UiStatePanel
              state="empty"
              title="Regolamento non impostato"
              message="L'amministratore deve ancora completare la configurazione."
              testID="league-home-rules-empty"
            />
          )}

            </View>
            <View style={styles.sectionPage}>
          <Text style={styles.heading}>Calendario</Text>
          {calendar ? (
            <UiStatePanel
              state="success"
              title="Calendario confermato"
              message={`${calendar.roundCount} giornate · ${calendar.matchupCount} scontri · formato a girone unico.`}
              testID="league-home-calendar"
            />
          ) : (
            <UiStatePanel
              state="empty"
              title="Calendario non disponibile"
              message="Il calendario scontri diretti non è ancora stato generato o confermato."
              testID="league-home-calendar-empty"
            />
          )}

            </View>
          </PagedStrip>

          <Text style={styles.heading}>Prossime fasi</Text>
          <Text style={styles.body}>Funzioni di gioco disponibili dalla prossima fase.</Text>
          <HScroll>
          <Pressable
            accessibilityRole="button"
            hitSlop={HIT_SLOP_CHIP}
            style={styles.ghostButton}
            testID="league-home-roster-link"
            onPress={() => navigation.navigate("MainTabs", { screen: "Roster" })}
          >
            <Text style={styles.ghostLabel}>Vai alla rosa</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            hitSlop={HIT_SLOP_CHIP}
            style={styles.ghostButton}
            testID="league-home-matchday-link"
            onPress={() => navigation.navigate("MainTabs", { screen: "Matchday" })}
          >
            <Text style={styles.ghostLabel}>Vai ai turni</Text>
          </Pressable>
          </HScroll>
        </View>
      ) : null}
    </PageContainer>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  content: {
    gap: spacing.sm,
  },
  section: {
    gap: spacing.sm,
  },
  heading: {
    marginTop: spacing.md,
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontWeight: typography.fontWeight.semibold,
  },
  body: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  hero: {
    gap: spacing.md,
    padding: spacing.lg,
    ...cardShape(),
    borderWidth: 1,
    borderColor: colors.accentSecondary,
    backgroundColor: colors.backgroundElevated,
  },
  chips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  chip: {
    overflow: "hidden",
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
    fontWeight: typography.fontWeight.semibold,
  },
  chipState: {
    color: colors.warning,
  },
  heroName: {
    color: colors.foreground,
    fontSize: 40,
    fontStyle: "italic",
    fontWeight: "800",
    textTransform: "uppercase",
    lineHeight: 42,
  },
  nextStep: {
    gap: spacing.xs,
  },
  nextLabel: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
    letterSpacing: 1.4,
    textTransform: "uppercase",
  },
  nextTitle: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.semibold,
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryLabel: {
    color: colors.onBrand,
    fontWeight: typography.fontWeight.semibold,
    fontSize: typography.fontSize.md,
  },
  stats: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  stat: {
    flexBasis: "47%",
    flexGrow: 1,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElevated,
  },
  statLabel: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
    letterSpacing: 1.4,
    textTransform: "uppercase",
  },
  statValue: {
    color: colors.foreground,
    fontSize: 30,
    fontStyle: "italic",
    fontWeight: "800",
  },
  statHint: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
  },
  sectionPage: { gap: spacing.sm },
  linksRow: { gap: spacing.sm, paddingRight: spacing.md },
  // Scelta di stile 12a: fila di avatar che scorre di lato; il nome va a capo, mai tagliato.
  memberStrip: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
    paddingRight: spacing.md,
    paddingVertical: spacing.xs,
  },
  memberItem: {
    width: 88,
    alignItems: "center",
    gap: spacing.xs,
  },
  memberItemName: {
    color: colors.foreground,
    fontWeight: typography.fontWeight.semibold,
    fontSize: typography.fontSize.sm,
    textAlign: "center",
  },
  memberItemRole: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
    textAlign: "center",
  },
  rulesToggle: {
    marginTop: spacing.md,
    minHeight: 44,
    justifyContent: "center",
  },
  rulesToggleLabel: {
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontWeight: typography.fontWeight.semibold,
  },
  ruleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: spacing.xs,
  },
  ruleValue: {
    color: colors.foreground,
    fontWeight: typography.fontWeight.semibold,
  },
  card: {
    gap: spacing.xs,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    ...cardShape(),
    backgroundColor: colors.backgroundElevated,
  },
  cardTitle: {
    color: colors.foreground,
    fontWeight: typography.fontWeight.semibold,
  },
  list: {
    gap: spacing.xs,
  },
  secondaryButton: {
    marginTop: spacing.sm,
    minHeight: 44,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryLabel: {
    color: colors.accent,
    fontWeight: typography.fontWeight.semibold,
  },
  ghostButton: {
    minHeight: 44,
    paddingVertical: spacing.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  ghostLabel: {
    color: colors.accent,
    fontWeight: typography.fontWeight.semibold,
  },
  disabled: {
    opacity: 0.5,
  },
}));
