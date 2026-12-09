import { lazyStyles } from "../theme/lazyStyles";
import { FadedScroll } from "../components/FadedScroll";
import { cardShape } from "../theme/cardStyle";
import { GradientFill } from "../components/GradientFill";
import { selectedChipStyle } from "../theme/brandGradient";
import { HScroll } from "../components/HScroll";
import type {
  FantasyTurnDetail,
  FantasyTurnExclusionKind,
  FantasyTurnSummary,
  H2HCalendar,
  PendingFixtureSummary,
} from "@fantappero/contracts";
import {
  FAQ_HELP,
  TURN_DISPLAY_LABEL,
  exclusionProgressMessage,
  isUnplayedFixtureStatus,
  mapFixtureMatchStatus,
  resolveDefaultEuropeanTurn,
  resolveTurnDisplayStates,
  clubCrestUrl,
  leagueBadgeUrl,
} from "@fantappero/contracts";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { liveStringMap } from "../theme/liveColors";
import { useNavigation, type NavigationProp } from "@react-navigation/core";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  excludeFantasyTurnFixture,
  reincludeFantasyTurnFixture,
  excludeUnplayedFantasyTurnFixtures,
  fetchFantasyTurn,
  fetchFantasyTurns,
  fetchH2HCalendar,
  fetchPendingFixtures,
} from "../api/leagues";
import { OptionPicker } from "../components/OptionPicker";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { LockCountdown } from "../components/LockCountdown";
import { MovedFixturesNotice } from "../components/MovedFixturesNotice";
import { useMovedFixturesStatus } from "../leagues/useMovedFixtures";
import { StatusBadge } from "../components/StatusBadge";
import { UiStatePanel } from "../components/UiStatePanel";
import { PageContainer } from "../layout/PageContainer";
import { usePullRefresh } from "../hooks/usePullRefresh";
import { useLiveH2HPolling } from "../matchday/useLiveH2HPolling";
import { useLiveTurnPolling } from "../matchday/useLiveTurnPolling";
import { showsPageLockNote } from "../matchday/pageLockNote";
import { useLockCountdown } from "../matchday/useLockCountdown";
import { europeanTurnOption, leagueTurnParts, turnSkipReason } from "../matchday/turnLabels";
import type { RootStackParamList } from "../navigation/types";
import { MatchdayH2HPanel } from "./matchday/MatchdayH2HPanel";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { AvatarImage } from "../components/AvatarImage";
import { FaqHelpButton } from "../components/FaqHelpButton";
import { HIT_SLOP_CHIP } from "../layout/touchTarget";

const { colors, spacing, typography, radius } = theme;

/** I chip di Turni (padding 8 dp + bordo + una riga di testo) sono alti 35-37 dp: serve a `HScroll` per portare il tocco a 44 dp. */
const MATCHDAY_CHIP_HEIGHT_DP = 34;

function groupFixtures<T extends { competitionName?: string | null }>(fixtures: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const fixture of fixtures) {
    const key = fixture.competitionName ?? "Altre competizioni";
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(fixture);
    } else {
      groups.set(key, [fixture]);
    }
  }
  return groups;
}

const MATCH_STATUS_LABEL: Record<string, string> = {
  scheduled: "In programma",
  live: "In corso",
  finished: "Terminata",
  postponed: "Rinviata",
};

const MATCH_STATUS_COLOR = liveStringMap<string>(() => ({
  scheduled: colors.foregroundMuted,
  live: colors.accent,
  finished: colors.success,
  postponed: colors.warning,
}));

/** Etichetta di stato per la riga lista: include il minuto quando la partita è live. */
function matchRowStatusLabel(statusShort: string, statusElapsed: number | null): string {
  const mapped = mapFixtureMatchStatus(statusShort);
  const base = MATCH_STATUS_LABEL[mapped] ?? statusShort;
  return mapped === "live" && statusElapsed !== null ? `${base} · ${statusElapsed}'` : base;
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

/** Turni — calendario H2H fantallenatori (con dettaglio scontro) + turni europei. */
export function MatchdayScreen() {
  const { accessToken, activeLeagueId, can } = useAuthSession();
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const isAdmin = can(["league:admin"]);
  const canView = can(["matchday:view"]);

  const [tab, setTab] = useState<"calendario" | "europei">("calendario");
  const [h2h, setH2h] = useState<H2HCalendar | null>(null);
  const [h2hLoading, setH2hLoading] = useState(true);
  const [h2hError, setH2hError] = useState<string | null>(null);
  const [turns, setTurns] = useState<FantasyTurnSummary[]>([]);
  const [selected, setSelected] = useState<FantasyTurnDetail | null>(null);

  // Stato mostrato all'utente: posizione del turno rispetto ad adesso, non
  // stato interno del ciclo di vita formazioni. L'orologio va avanti da solo: al
  // primo blocco il turno passa da «Prossimo» a «In corso» (QA 20-21/11).
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const turnDisplayStates = useMemo(() => resolveTurnDisplayStates(turns, now), [turns, now]);
  const selectedDisplayState = useMemo(() => {
    const index = turns.findIndex((turn) => turn.id === selected?.id);
    return index >= 0 ? (turnDisplayStates[index] ?? "upcoming") : "upcoming";
  }, [turns, turnDisplayStates, selected?.id]);
  const selectedSkipReason = selected ? turnSkipReason(selected, selectedDisplayState) : null;
  // «Turno saltato»: accanto c'è il «?» che apre la risposta delle Domande frequenti (1.4).
  const selectedSkipped = selectedDisplayState === "skipped";
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [fixtureFilter, setFixtureFilter] = useState<"all" | "unplayed">("all");
  const [competitionTab, setCompetitionTab] = useState("");
  const [excluding, setExcluding] = useState(false);
  const [pendingFixtures, setPendingFixtures] = useState<PendingFixtureSummary[]>([]);
  const { countdown, refetch: refetchCountdown } = useLockCountdown(accessToken, activeLeagueId);

  const loadH2H = useCallback(async () => {
    if (!canView || !accessToken || !activeLeagueId) {
      setH2hLoading(false);
      setH2h(null);
      setH2hError(null);
      return;
    }
    setH2hLoading(true);
    try {
      setH2h(await fetchH2HCalendar(accessToken, activeLeagueId));
      setH2hError(null);
    } catch (error) {
      setH2h(null);
      setH2hError(getApiErrorMessage(error, "Calendario H2H non disponibile."));
    } finally {
      setH2hLoading(false);
    }
  }, [accessToken, activeLeagueId, canView]);

  const { degraded: h2hLiveDegraded } = useLiveH2HPolling(
    accessToken,
    activeLeagueId,
    h2h,
    setH2h,
    tab === "calendario",
  );

  useLiveTurnPolling(accessToken, activeLeagueId, selected, setSelected, tab === "europei");

  const loadTurns = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    if (!activeLeagueId) {
      setLoading(false);
      setTurns([]);
      setSelected(null);
      return;
    }
    if (!accessToken) {
      setLoading(false);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchFantasyTurns(accessToken, activeLeagueId);
      setTurns(list);
      const defaultTurn = resolveDefaultEuropeanTurn(list);
      if (!defaultTurn) {
        setSelected(null);
      } else {
        const detail = await fetchFantasyTurn(accessToken, activeLeagueId, defaultTurn.id);
        setSelected(detail);
      }
    } catch (error) {
      setLoadError(getApiErrorMessage(error, "Impossibile caricare i turni."));
      setTurns([]);
      setSelected(null);
    } finally {
      setLoading(false);
    }
  }, [accessToken, activeLeagueId, canView]);

  const loadPendingFixtures = useCallback(async () => {
    if (!accessToken || !activeLeagueId) {
      setPendingFixtures([]);
      return;
    }
    try {
      setPendingFixtures(await fetchPendingFixtures(accessToken, activeLeagueId));
    } catch {
      setPendingFixtures([]);
    }
  }, [accessToken, activeLeagueId]);

  // Partite spostate (1.6): una richiesta all'apertura per l'avviso ai membri, nessun polling.
  const movedFixturesStatus = useMovedFixturesStatus(accessToken, activeLeagueId);
  const pull = usePullRefresh(loadH2H, loadTurns, loadPendingFixtures, movedFixturesStatus.reload);

  useEffect(() => {
    void loadH2H();
    void loadTurns();
    void loadPendingFixtures();
  }, [loadH2H, loadTurns, loadPendingFixtures]);

  async function excludeAndRecalculate(
    request: () => ReturnType<typeof excludeFantasyTurnFixture>,
    kind: FantasyTurnExclusionKind = "exclude",
  ) {
    if (!accessToken || !activeLeagueId || !selected) {
      return;
    }
    setExcluding(true);
    setActionError(null);
    // Senza calendario H2H non c'è nessuna giornata da ricalcolare: non la si annuncia.
    // L'esito del server sostituisce poi questo testo.
    setActionMessage(exclusionProgressMessage(kind, h2h !== null));
    try {
      const result = await request();
      setSelected(result.turn);
      setActionMessage(result.message);
      await loadTurns();
    } catch (error) {
      setActionError(getApiErrorMessage(error, "Esclusione non consentita."));
    } finally {
      setExcluding(false);
    }
  }

  if (!canView) {
    return (
      <PageContainer title="Turni" header={<LeagueBreadcrumb trail={[{ label: "Turni" }]} />} testID="screen-matchday">
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non hai accesso alla consultazione dei turni."
          testID="matchday-forbidden"
        />
      </PageContainer>
    );
  }

  if (loading) {
    return (
      <PageContainer title="Turni" header={<LeagueBreadcrumb trail={[{ label: "Turni" }]} />} testID="screen-matchday">
        <UiStatePanel
          state="loading"
          title="Caricamento turni"
          message="Recupero del calendario europeo in corso…"
          testID="matchday-loading"
        />
      </PageContainer>
    );
  }

  if (loadError) {
    return (
      <PageContainer title="Turni" header={<LeagueBreadcrumb trail={[{ label: "Turni" }]} />} testID="screen-matchday">
        <UiStatePanel
          state="error"
          title="Turni non disponibili"
          message={loadError}
          testID="matchday-error"
        />
        <Pressable style={styles.button} onPress={() => void loadTurns()} testID="matchday-reload">
          <Text style={styles.buttonLabel}>Ricarica</Text>
        </Pressable>
      </PageContainer>
    );
  }

  if (!activeLeagueId) {
    return (
      <PageContainer title="Turni" header={<LeagueBreadcrumb trail={[{ label: "Turni" }]} />} testID="screen-matchday">
        <UiStatePanel
          state="empty"
          title="Nessuna lega attiva"
          message="Seleziona una lega per consultare i turni europei."
          testID="matchday-no-league"
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer
      title="Turni"
      header={<LeagueBreadcrumb trail={[{ label: "Turni" }]} />}
      testID="screen-matchday"
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
    >
      <View style={styles.stack}>
        <HScroll testID="matchday-tabs" chipHeight={MATCHDAY_CHIP_HEIGHT_DP}>
          <Pressable
            hitSlop={HIT_SLOP_CHIP}
            style={[styles.chip, tab === "calendario" ? styles.chipActive : null]}
            onPress={() => setTab("calendario")}
            testID="matchday-tab-calendario"
          >
            {tab === "calendario" ? <GradientFill /> : null}
            <Text style={[styles.chipLabel, tab === "calendario" ? styles.chipLabelActive : null]}>Calendario fantallenatori</Text>
          </Pressable>
          <Pressable
            hitSlop={HIT_SLOP_CHIP}
            style={[styles.chip, tab === "europei" ? styles.chipActive : null]}
            onPress={() => setTab("europei")}
            testID="matchday-tab-europei"
          >
            {tab === "europei" ? <GradientFill /> : null}
            <Text style={[styles.chipLabel, tab === "europei" ? styles.chipLabelActive : null]}>Turni europei</Text>
          </Pressable>
        </HScroll>

        {/* Partite spostate fuori dal turno (1.6): finché l'admin decide, lo si dice a tutti i membri. */}
        {movedFixturesStatus.showNotice ? <MovedFixturesNotice testID="matchday-moved-fixtures-notice" /> : null}

        {tab === "calendario" ? (
          <View testID="matchday-h2h">
            <MatchdayH2HPanel
              calendar={h2h}
              loading={h2hLoading}
              error={h2hError}
              liveDegraded={h2hLiveDegraded}
              canAdmin={isAdmin}
              onRetry={() => void loadH2H()}
              onOpenAdmin={() =>
                navigation.navigate("LeagueAdmin", { leagueId: activeLeagueId ?? undefined })
              }
              onOpenMatchup={(slotId) => navigation.navigate("MatchupDetail", { slotId })}
            />
          </View>
        ) : null}

        {tab === "europei" ? (
          <>

        {turns.length === 0 ? (
          <UiStatePanel
            state="empty"
            title="Nessun turno ancora"
            message="I Turni Europei seguono le finestre del calendario multi-campionato. La copertura formazione resta obbligatoria quando le rose sono assegnate: completa le rose in Partecipanti per sbloccare il calendario fantallenatori."
            testID="matchday-empty"
          />
        ) : (
          // Il «?» di un turno saltato sta solo accanto a «Stato: Turno saltato», non accanto al
          // menù dei turni (Rosario, 23/11).
          <View style={styles.section} testID="matchday-turn-list">
            <OptionPicker
              label="Turno europeo"
              value={selected?.id ?? ""}
              options={turns
                .map((turn, index) => ({ turn, index }))
                .filter(({ turn }) => !turn.beforeLeagueCreation)
                .map(({ turn, index }) => ({
                  value: turn.id,
                  // Turno saltato: con il motivo, come sul sito (corsa M3, 22/11).
                  ...europeanTurnOption(turn, turnDisplayStates[index] ?? "upcoming", TURN_DISPLAY_LABEL),
                }))}
              onChange={(turnId) => {
                if (!accessToken || !activeLeagueId) {
                  return;
                }
                setBusy(true);
                void fetchFantasyTurn(accessToken, activeLeagueId, turnId)
                  .then(setSelected)
                  .catch((error) =>
                    setActionError(getApiErrorMessage(error, "Dettaglio non disponibile.")),
                  )
                  .finally(() => setBusy(false));
              }}
              scrollToValue={resolveDefaultEuropeanTurn(turns)?.id}
              testID="matchday-turn-select"
            />
          </View>
        )}

        {selected ? (
          <View style={styles.section} testID="matchday-turn-detail">
            <Text style={styles.heading}>
              {selected.leagueRoundNumber != null
                ? `${leagueTurnParts(selected).primary} · ${leagueTurnParts(selected).secondary}`
                : `Turno europeo ${selected.number}`}
            </Text>
            {selectedSkipped ? (
              <View style={styles.statusRow}>
                <Text style={styles.body}>Stato: {TURN_DISPLAY_LABEL[selectedDisplayState]}</Text>
                <FaqHelpButton faqId={FAQ_HELP.skippedTurn} testID="matchday-turn-skipped-help" />
              </View>
            ) : (
              <Text style={styles.body}>Stato: {TURN_DISPLAY_LABEL[selectedDisplayState]}</Text>
            )}
            {selectedSkipReason ? (
              <Text style={styles.skipReason} testID="matchday-turn-skip-reason">
                {selectedSkipReason}
              </Text>
            ) : null}
            <Text style={styles.body}>Cutoff: {formatDateTime(selected.cutoffAt)}</Text>
            {/* «Prossimo blocco»: con il conto alla rovescia in corso c'è una sola riga, la fascia sotto
                l'intestazione (LockCountdownBar), e qui non si ripete (Rosario, 28/11). Senza conto («Turno
                non ancora aperto», «Turno saltato», «Formazione confermata»…) resta il testo di stato. */}
            {countdown && showsPageLockNote(countdown, selected.id) ? (
              <LockCountdown
                state={countdown.state}
                nextLockAt={countdown.nextLockAt}
                roundStatus={countdown.roundStatus}
                onExpire={refetchCountdown}
              />
            ) : null}
            {selected.fixtures.some((fixture) => fixture.lockLatchedAt) ? (
              <Text style={styles.body} testID="matchday-cutoff-latch">
                Un rinvio non sblocca le partite il cui kickoff originale è già trascorso. Le mosse
                già usate restano consumate.
              </Text>
            ) : null}
            <HScroll testID="matchday-fixture-filters" chipHeight={MATCHDAY_CHIP_HEIGHT_DP}>
              <Pressable
                hitSlop={HIT_SLOP_CHIP}
                style={[styles.chip, fixtureFilter === "all" ? styles.chipActive : null]}
                onPress={() => setFixtureFilter("all")}
                testID="matchday-filter-all"
              >
                {fixtureFilter === "all" ? <GradientFill /> : null}
                <Text style={[styles.chipLabel, fixtureFilter === "all" ? styles.chipLabelActive : null]}>Tutte</Text>
              </Pressable>
              <Pressable
                hitSlop={HIT_SLOP_CHIP}
                style={[styles.chip, fixtureFilter === "unplayed" ? styles.chipActive : null]}
                onPress={() => setFixtureFilter("unplayed")}
                testID="matchday-filter-unplayed"
              >
                {fixtureFilter === "unplayed" ? <GradientFill /> : null}
                <Text style={[styles.chipLabel, fixtureFilter === "unplayed" ? styles.chipLabelActive : null]}>
                  Non disputate e rinviate ({selected.fixtures.filter((fixture) => isUnplayedFixtureStatus(fixture.statusShort)).length})
                </Text>
              </Pressable>
            </HScroll>
            {isAdmin && selected.modificationAllowed ? (
              <Pressable
                style={[
                  styles.button,
                  selected.fixtures.every((fixture) => !isUnplayedFixtureStatus(fixture.statusShort)) || excluding
                    ? styles.disabled
                    : null,
                ]}
                disabled={
                  excluding ||
                  busy ||
                  selected.fixtures.every((fixture) => !isUnplayedFixtureStatus(fixture.statusShort))
                }
                onPress={() =>
                  void excludeAndRecalculate(
                    () =>
                      excludeUnplayedFantasyTurnFixtures(accessToken as string, activeLeagueId as string, selected.id),
                    "exclude_unplayed",
                  )
                }
                testID="matchday-exclude-unplayed"
              >
                <Text style={styles.buttonLabel}>
                  {excluding
                    ? h2h !== null
                      ? "Esclusione e ricalcolo in corso…"
                      : "Esclusione in corso…"
                    : "Escludi non disputate e rinviate"}
                </Text>
              </Pressable>
            ) : null}
            {fixtureFilter === "all" ? (
              <FadedScroll
                contentContainerStyle={styles.chipScroll}
                testID="matchday-competition-tabs"
              >
                {[...groupFixtures(selected.fixtures).keys()].map((competition) => {
                  const competitionActive = (competitionTab || [...groupFixtures(selected.fixtures).keys()][0]) === competition;
                  return (
                    <Pressable
                      hitSlop={HIT_SLOP_CHIP}
                      key={competition}
                      style={[styles.chip, competitionActive ? styles.chipActive : null]}
                      onPress={() => setCompetitionTab(competition)}
                      testID={`matchday-competition-tab-${competition}`}
                    >
                      {competitionActive ? <GradientFill /> : null}
                      <AvatarImage uri={leagueBadgeUrl(competition)} size={18} />
                      <Text style={[styles.chipLabel, competitionActive ? styles.chipLabelActive : null]}>{competition}</Text>
                    </Pressable>
                  );
                })}
              </FadedScroll>
            ) : null}
            {(fixtureFilter === "unplayed"
              ? selected.fixtures.filter((fixture) => isUnplayedFixtureStatus(fixture.statusShort))
              : groupFixtures(selected.fixtures).get(
                  competitionTab && groupFixtures(selected.fixtures).has(competitionTab)
                    ? competitionTab
                    : ([...groupFixtures(selected.fixtures).keys()][0] ?? ""),
                ) ?? []
            ).map((fixture) => {
              const played = fixture.homeGoals !== null && fixture.awayGoals !== null;
              const mapped = mapFixtureMatchStatus(fixture.statusShort);
              return (
                <View key={fixture.id} style={styles.fixtureCard}>
                  {fixtureFilter === "unplayed" ? (
                    <Text style={styles.hint}>{fixture.competitionName ?? "Altre competizioni"}</Text>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${fixture.homeClubName} contro ${fixture.awayClubName}, dettaglio partita`}
                    onPress={() =>
                      navigation.navigate("FixtureDetail", {
                        turnId: selected.id,
                        fixtureId: fixture.fixtureId,
                      })
                    }
                    testID={`matchday-fixture-link-${fixture.fixtureId}`}
                  >
                    <View style={styles.fixtureTeams}>
                      <View style={styles.fixtureTeamWrap}>
                        <AvatarImage uri={clubCrestUrl(fixture.homeClubName)} size={26} />
                        <Text style={styles.fixtureTeam} numberOfLines={2}>
                          {fixture.homeClubName}
                        </Text>
                      </View>
                      <Text style={styles.fixtureScore}>
                        {played ? `${fixture.homeGoals} - ${fixture.awayGoals}` : "vs"}
                      </Text>
                      <View style={[styles.fixtureTeamWrap, styles.fixtureTeamWrapAway]}>
                        <Text style={[styles.fixtureTeam, styles.fixtureTeamAway]} numberOfLines={2}>
                          {fixture.awayClubName}
                        </Text>
                        <AvatarImage uri={clubCrestUrl(fixture.awayClubName)} size={26} />
                      </View>
                    </View>
                    <View style={styles.fixtureMeta}>
                      <Text style={styles.hint}>
                        {formatDateTime(fixture.kickoffAt)}
                        {fixture.lockLatchedAt ? " · bloccata" : ""}
                      </Text>
                      <StatusBadge
                        label={matchRowStatusLabel(fixture.statusShort, fixture.statusElapsed)}
                        color={MATCH_STATUS_COLOR[mapped] ?? colors.foregroundMuted}
                        textColor={colors.accentContrast}
                        testID={`matchday-fixture-status-${fixture.fixtureId}`}
                      />
                    </View>
                  </Pressable>
                  <Text style={styles.hint} testID={`matchday-fixture-feed-${fixture.fixtureId}`}>
                    {fixture.feedStateLabel}
                    {fixture.updatedAt ? ` · aggiornata ${formatDateTime(fixture.updatedAt)}` : ""}
                  </Text>
                  {isAdmin && selected.modificationAllowed ? (
                    <Pressable
                      style={styles.ghostButton}
                      disabled={busy || excluding}
                      onPress={() =>
                        void excludeAndRecalculate(() =>
                          excludeFantasyTurnFixture(accessToken as string, activeLeagueId as string, selected.id, {
                            fixtureId: fixture.fixtureId,
                          }),
                        )
                      }
                      testID={`matchday-exclude-${fixture.fixtureId}`}
                    >
                      <Text style={styles.ghostLabel}>Escludi</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
            {isAdmin && (selected.excludedFixtures ?? []).length > 0 ? (
              <View testID="matchday-excluded-fixtures">
                <Text style={styles.hint}>Partite escluse dal turno</Text>
                {(selected.excludedFixtures ?? []).map((fixture) => (
                  <View key={fixture.id}>
                    <Text style={styles.hint}>
                      {fixture.homeClubName} – {fixture.awayClubName} · {formatDateTime(fixture.kickoffAt)}
                    </Text>
                    {selected.modificationAllowed ? (
                      <Pressable
                        style={styles.ghostButton}
                        disabled={busy || excluding}
                        onPress={() =>
                          void excludeAndRecalculate(
                            () =>
                              reincludeFantasyTurnFixture(accessToken as string, activeLeagueId as string, selected.id, {
                                fixtureId: fixture.fixtureId,
                              }),
                            "reinclude",
                          )
                        }
                        testID={`matchday-reinclude-${fixture.fixtureId}`}
                      >
                        <Text style={styles.ghostLabel}>Rimetti nel turno</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}
            {fixtureFilter === "unplayed" &&
            selected.fixtures.every((fixture) => !isUnplayedFixtureStatus(fixture.statusShort)) ? (
              <Text style={styles.hint} testID="matchday-unplayed-empty">
                Nessuna partita non disputata o rinviata in questo turno.
              </Text>
            ) : null}
          </View>
        ) : null}

        {pendingFixtures.length > 0 ? (
          <View style={styles.section} testID="matchday-pending-fixtures">
            <Text style={styles.heading}>Partite da aggiornare</Text>
            <Text style={styles.body}>
              Il provider conosce già competizione e squadre di queste partite, ma non ancora
              data e ora definitive: verranno inserite automaticamente in un turno non appena
              pubblicate.
            </Text>
            {pendingFixtures.map((fixture) => (
              <Text
                key={fixture.fixtureId}
                style={styles.body}
                testID={`pending-fixture-${fixture.fixtureId}`}
              >
                {fixture.homeClubName} – {fixture.awayClubName}
                {fixture.competitionName ? ` · ${fixture.competitionName}` : ""}
                {fixture.roundLabel ? ` · ${fixture.roundLabel}` : ""}
              </Text>
            ))}
          </View>
        ) : null}

        {actionMessage ? <Text style={styles.success} testID="matchday-success">{actionMessage}</Text> : null}
        {actionError ? (
          <UiStatePanel
            state="error"
            title="Operazione non riuscita"
            message={actionError}
            testID="matchday-action-error"
          />
        ) : null}
          </>
        ) : null}
      </View>
    </PageContainer>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  stack: {
    gap: spacing.md,
  },
  section: {
    gap: spacing.sm,
  },
  // «Stato: Turno saltato» e il «?» sulla stessa riga; il «?» va a capo con il testo grande.
  statusRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 2,
    marginVertical: -spacing.sm,
  },
  heading: {
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontWeight: "700",
  },
  body: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
  },
  hint: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  // Come `.fa-matchday-skip-reason` del sito: il motivo del turno saltato in un riquadro.
  skipReason: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderWidth: 1,
    borderLeftWidth: 4,
    borderColor: colors.warning,
    borderRadius: radius.md,
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.semibold,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    padding: spacing.sm,
  },
  chipScroll: {
    flexDirection: "row",
    gap: spacing.sm,
    paddingVertical: spacing.xs,
    paddingRight: spacing.md,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  // Scelta di stile 4: filtro/scheda selezionata con la sfumatura indaco → viola (`GradientFill`).
  chipActive: selectedChipStyle(getActiveColorScheme()),
  chipLabel: {
    color: colors.foreground,
  },
  chipLabelActive: {
    color: colors.onBrand,
    fontWeight: "600",
  },
  button: {
    justifyContent: "center",
    minHeight: 44,
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    padding: spacing.sm,
    alignItems: "center",
  },
  buttonLabel: {
    color: colors.onBrand,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.6,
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
  competition: {
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  competitionTitle: {
    color: colors.foreground,
    fontSize: typography.fontSize.lg,
    fontStyle: "italic",
    fontWeight: "800",
    textTransform: "uppercase",
  },
  fixtureCard: {
    gap: spacing.xs,
    padding: spacing.md,
    ...cardShape(),
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElevated,
  },
  fixtureTeams: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  fixtureTeamWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
  },
  fixtureTeamWrapAway: {
    justifyContent: "flex-end",
  },
  fixtureTeam: {
    flex: 1,
    minWidth: 0,
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
  },
  fixtureTeamAway: {
    textAlign: "right",
  },
  fixtureScore: {
    minWidth: 72,
    flexShrink: 0,
    textAlign: "center",
    color: colors.foreground,
    fontSize: typography.fontSize.lg,
    fontStyle: "italic",
    fontWeight: "800",
  },
  fixtureMeta: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  ghostButton: {
    justifyContent: "center",
    minHeight: 44,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  ghostLabel: {
    color: colors.danger,
    fontWeight: "600",
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.sm,
    color: colors.foreground,
  },
  success: {
    color: colors.foreground,
  },
}));
