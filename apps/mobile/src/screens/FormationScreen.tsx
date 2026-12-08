import { lazyStyles } from "../theme/lazyStyles";
import { disabledButtonStyle, disabledLabelStyle, secondaryButtonStyle, secondaryLabelStyle } from "../theme/buttonStyle";
import { FORMATION_OTHER_ACTIONS_LABEL, FORMATION_SAVE_LABEL, formationActionBarVisible } from "./formation/actionBar";
import { cardShape } from "../theme/cardStyle";
import { GradientFill } from "../components/GradientFill";
import { selectedChipStyle } from "../theme/brandGradient";
import type {
  AiLineupRun,
  FantasyModule,
  FantasyTeamSummary,
  FantasyTurnSummary,
  LineupContext,
  LineupRole,
} from "@fantappero/contracts";
import {
  APPROVED_MODULES,
  athleteCardFooter,
  pitchSlotTapAction,
  BENCH_ACTIVE_SIZE,
  MAX_AUTOMATIC_SUBSTITUTIONS,
  MAX_TACTICAL_MOVES,
  blockedModuleCodes,
  blockingLineupSaveIssue,
  evaluateBenchOrderLock,
  evaluateLineup,
  evaluateProgressiveLock,
  evaluateTacticalMove,
  athleteLockAt,
  computeCountdown,
  formatCountdown,
  formatFantasyPoints,
  isAthleteKickoffLocked,
  keepStartersForModule,
  moveBenchToIndex,
  orderBenchForActiveRoles,
  orderedBenchFromRoster,
  baselineLineupBench,
  preserveLockedStarters,
  TURN_DISPLAY_LABEL,
  resolveDefaultEuropeanTurn,
  resolveTurnDisplayStates,
  slotsFromLineupIds,
  starterTemplate,
  lineupSignature,
  planModuleChange,
  fantasyBadgesFromBonusMalus,
  playerAvatarUrl,
  FAQ_HELP,
  countWithNoun,
  missingStartersLabel,
} from "@fantappero/contracts";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { useIsFocused } from "@react-navigation/core";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AthleteCardRoundScope, AthleteName, useAthleteCard } from "../athletes/AthleteCard";
import {
  fetchFantasyTeams,
  fetchFantasyTurns,
  fetchMyLineup,
  applyBestLineup,
  copyPreviousLineupToDraft,
  runAiLineups,
  discardLineupDraft,
  saveLineupDraft,
  saveMyLineup,
} from "../api/leagues";
import { pitchHalo } from "./formation/pitchHalo";
import { BottomSheet, FormationLegend, FormationPitch, PlayerPickerSheet, TONE_COLOR, probableTone, roleRingColor, type Candidate, type PitchSlot } from "./formation/FormationParts";
import { moduleChangeFallbackNotice, moduleChangeRoute } from "./formation/moduleChange";
import { formationRoundToLoad } from "./formation/roundSelection";
import { rosterBlockNotice, rosterDepartureNotices, savedStarterSlotIds } from "./formation/savedLineup";
import { useTradeReplacement } from "../market/TradeReplacementContext";
import { ReplacementAutoLineupNote, RosterShortfallBanner } from "../market/TradeShortfall";
import { withoutRoleQuotaExcess } from "./formation/roleQuotaExcess";
import {
  benchAfterStarterPick,
  benchQuotaSwapIds,
  clearLineupKeepingLocked,
  formationLineupBench,
  restoreBenchActiveRoles,
} from "./formation/benchQuota";
import {
  CLEAR_LINEUP_CANCEL_LABEL,
  CLEAR_LINEUP_CONFIRM_LABEL,
  CLEAR_LINEUP_CONFIRM_TITLE,
  CLEAR_LINEUP_DESCRIPTION,
  CLEAR_LINEUP_TITLE,
  clearLineupConfirmMessage,
  clearLineupSuccessMessage,
} from "./formation/clearLineup";
import { LockCountdown } from "../components/LockCountdown";
import { MovedFixturesNotice } from "../components/MovedFixturesNotice";
import { useMovedFixturesStatus } from "../leagues/useMovedFixtures";
import { FaqHelpButton } from "../components/FaqHelpButton";
import { EventBadges } from "../components/match/EventBadges";
import { setMovesDock } from "../layout/movesDock";
import { OptionPicker } from "../components/OptionPicker";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { UiStatePanel } from "../components/UiStatePanel";
import { PageContainer } from "../layout/PageContainer";
import { usePullRefresh } from "../hooks/usePullRefresh";
import { formationTurnOption, leagueTurnParts } from "../matchday/turnLabels";
import { showsPageLockNote } from "../matchday/pageLockNote";
import { useLockCountdown } from "../matchday/useLockCountdown";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { AvatarImage } from "../components/AvatarImage";
import { MOVED_FIXTURE_UNAVAILABLE_CODE, doubtNoteText, italianAbsenceText } from "@fantappero/contracts";
import { MovedFixtureInfoButton, MovedFixtureInfoText } from "./formation/MovedFixtureInfo";
import { movedFixtureAthleteIds } from "./formation/movedFixtureReasons";
import { isProbableDoubt } from "./formation/pitchHalo";
import { STARTERS_COUNTER_COLOR_TOKEN, startersCounterTone } from "./formation/startersCounter";
import { BenchRoleDot } from "./formation/BenchRoleDot";
import { HIT_SLOP_CHIP } from "../layout/touchTarget";

const { colors, spacing, typography, radius } = theme;

/** Esito del calcolo automatico per squadra (EP13-P05). */
const AI_OUTCOME_LABEL: Record<string, string> = {
  created: "Creata",
  updated: "Aggiornata",
  preview: "Anteprima",
  skipped_not_ai: "Squadra manuale, ignorata",
  skipped_locked: "Lock progressivo attivo, invariata",
  skipped_manual: "Formazione manuale esistente, non sovrascritta",
  incomplete: "Rosa insufficiente per il modulo",
};

const KICKOFF_LOCK_MESSAGE =
  "Uno o più calciatori non sono più modificabili: la loro partita è già iniziata.";

const AUTO_RESOLUTION_MESSAGE: Record<"draft" | "previous_round" | "zero_fallback", string> = {
  draft: "non avevi confermato una formazione: è stata usata automaticamente la bozza salvata.",
  previous_round:
    "non avevi schierato una formazione né una bozza: è stata riproposta l'ultima formazione valida.",
  zero_fallback:
    "nessuna formazione disponibile per questo turno: il punteggio fantasy è stato impostato a 0.",
};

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

/** Formazione: copia precedente, bozza e tre mosse tattiche (EP06-05 / EP06-06). */
export function FormationScreen() {
  const { accessToken, activeLeagueId, can } = useAuthSession();
  const athleteCard = useAthleteCard();
  const canView = can(["roster:view"]);
  const canEdit = can(["roster:edit"]);
  const isAdmin = can(["league:admin"]);
  const isOperator = can(["global:operate"]);
  const canChangeTurn = isAdmin || isOperator;
  const { countdown, refetch: refetchCountdown } = useLockCountdown(accessToken, activeLeagueId);
  const [lockNow, setLockNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setLockNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const [turns, setTurns] = useState<FantasyTurnSummary[]>([]);
  const [selectedRoundId, setSelectedRoundId] = useState("");
  /** Turno scelto a mano da «Strumenti › Cambia turno» (vuoto = turno di default di Turni). */
  const pickedRoundIdRef = useRef("");
  const [teams, setTeams] = useState<FantasyTeamSummary[]>([]);
  /** Vuoto = la propria formazione. Un operatore può schierare al posto di un altro fantallenatore (EP-operatore-test). */
  const [targetTeamId, setTargetTeamId] = useState("");
  const targetTeamIdRef = useRef("");
  // 1.5: sostituto da scegliere dopo uno scambio che ha lasciato la rosa corta.
  const replacement = useTradeReplacement();
  const lineupRequest = useRef(0);
  const [context, setContext] = useState<LineupContext | null>(null);
  const [moduleCode, setModuleCode] = useState<FantasyModule>("4-3-3");
  const [starterIds, setStarterIds] = useState<string[]>(starterTemplate("4-3-3").map(() => ""));
  const [benchIds, setBenchIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  /** Quale salvataggio è in corso: serve a mostrare il caricamento sul tasto giusto. */
  const [pendingAction, setPendingAction] = useState<"save" | "draft" | "reset" | null>(null);
  const [bestModalOpen, setBestModalOpen] = useState(false);
  const [bestSheetOpen, setBestSheetOpen] = useState(false);
  const [bestMode, setBestMode] = useState<"keep_module" | "best_module">("keep_module");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [aiLineupRun, setAiLineupRun] = useState<AiLineupRun | null>(null);
  const [aiLineupBusy, setAiLineupBusy] = useState(false);
  const [aiLineupError, setAiLineupError] = useState<string | null>(null);
  const [pickerIndex, setPickerIndex] = useState<number | null>(null);
  const [benchPickerIndex, setBenchPickerIndex] = useState<number | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showAllBench, setShowAllBench] = useState(false);
  /** Panchinaro o tribuna della cui «i» (partita spostata, 1.6) è aperto il testo. */
  const [movedInfoId, setMovedInfoId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!canView) {
      setLoading(false);
      return;
    }
    if (!activeLeagueId) {
      setLoading(false);
      setTurns([]);
      setContext(null);
      return;
    }
    if (!accessToken) {
      setLoading(false);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    const requestId = (lineupRequest.current += 1);
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchFantasyTurns(accessToken, activeLeagueId);
      if (lineupRequest.current !== requestId) {
        return;
      }
      setTurns(list);
      // Stesso turno di default di Turni (EP07-05): il primo non ancora
      // concluso, non una scelta propria di questa schermata — altrimenti le
      // due schermate possono aprirsi su giornate diverse. Un turno scelto da
      // «Cambia turno» resta anche tirando per aggiornare (corsa M3, 22/11).
      const preferred = formationRoundToLoad(
        list,
        pickedRoundIdRef.current,
        resolveDefaultEuropeanTurn(list),
      );
      if (!preferred) {
        setSelectedRoundId("");
        setContext(null);
        return;
      }
      setSelectedRoundId(preferred.id);
      const detail = await fetchMyLineup(
        accessToken,
        activeLeagueId,
        preferred.id,
        targetTeamIdRef.current || undefined,
      );
      if (lineupRequest.current !== requestId) {
        return;
      }
      setContext(detail);
      applyEditor(detail);
    } catch (error) {
      if (lineupRequest.current !== requestId) {
        return;
      }
      setLoadError(getApiErrorMessage(error, "Impossibile caricare la formazione."));
      setTurns([]);
      setContext(null);
    } finally {
      if (lineupRequest.current === requestId) {
        setLoading(false);
      }
    }
  }, [accessToken, activeLeagueId, canView]);

  useEffect(() => {
    targetTeamIdRef.current = "";
    setTargetTeamId("");
    // Un'altra lega riparte dal suo turno di default.
    pickedRoundIdRef.current = "";
  }, [activeLeagueId]);

  useEffect(() => {
    void load();
  }, [load]);
  // Partite spostate (1.6): una richiesta all'apertura per l'avviso ai membri, nessun polling.
  const movedFixturesStatus = useMovedFixturesStatus(accessToken, activeLeagueId);
  const pull = usePullRefresh(load, movedFixturesStatus.reload);

  useEffect(() => {
    if (!isOperator || !activeLeagueId || !accessToken) {
      setTeams([]);
      return;
    }
    let cancelled = false;
    void fetchFantasyTeams(accessToken, activeLeagueId)
      .then((list) => {
        if (!cancelled) {
          setTeams(list);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTeams([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, activeLeagueId, isOperator]);

  /** Admin e operatore: cambiano il turno dalla scheda Strumenti. */
  async function selectRound(roundId: string) {
    pickedRoundIdRef.current = roundId;
    if (!accessToken || !activeLeagueId || roundId === selectedRoundId) {
      setSelectedRoundId(roundId);
      return;
    }
    const requestId = (lineupRequest.current += 1);
    setSelectedRoundId(roundId);
    setBusy(true);
    setLoadError(null);
    try {
      const detail = await fetchMyLineup(
        accessToken,
        activeLeagueId,
        roundId,
        targetTeamIdRef.current || undefined,
      );
      if (lineupRequest.current !== requestId) {
        return;
      }
      setContext(detail);
      applyEditor(detail);
      setBenchPickerIndex(null);
      setPickerIndex(null);
    } catch (error) {
      if (lineupRequest.current !== requestId) {
        return;
      }
      setLoadError(getApiErrorMessage(error, "Formazione del turno non disponibile."));
    } finally {
      if (lineupRequest.current === requestId) {
        setBusy(false);
      }
    }
  }

  /** Operatore: cambia la squadra per cui schierare, a parità di turno (EP-operatore-test). */
  async function selectTeam(teamId: string) {
    targetTeamIdRef.current = teamId;
    setTargetTeamId(teamId);
    if (!accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const requestId = (lineupRequest.current += 1);
    setBusy(true);
    try {
      const detail = await fetchMyLineup(
        accessToken,
        activeLeagueId,
        selectedRoundId,
        teamId || undefined,
      );
      if (lineupRequest.current !== requestId) {
        return;
      }
      setContext(detail);
      applyEditor(detail);
    } catch (error) {
      if (lineupRequest.current !== requestId) {
        return;
      }
      setLoadError(
        getApiErrorMessage(error, "Formazione della squadra selezionata non disponibile."),
      );
    } finally {
      if (lineupRequest.current === requestId) {
        setBusy(false);
      }
    }
  }

  function revertChanges() {
    if (!context) {
      return;
    }
    applyEditor(context);
    setActionMessage("Modifiche annullate.");
  }

  function applyEditor(detail: LineupContext) {
    const draft = detail.draft;
    if (draft) {
      const templateSlots = starterTemplate(draft.module);
      const starters = [...draft.starterAthleteIds];
      while (starters.length < templateSlots.length) {
        starters.push("");
      }
      setModuleCode(draft.module);
      setStarterIds(starters.slice(0, templateSlots.length));
      setBenchIds(draft.benchAthleteIds);
      return;
    }
    if (detail.lineup) {
      setModuleCode(detail.lineup.module);
      // Per `sortOrder`: il posto di chi non è più in rosa (tolto dal server) resta vuoto.
      setStarterIds(
        savedStarterSlotIds(detail.lineup.starters, starterTemplate(detail.lineup.module).length),
      );
      setBenchIds(detail.lineup.bench.map((player) => player.athleteId));
      return;
    }
    setModuleCode("4-3-3");
    setStarterIds(starterTemplate("4-3-3").map(() => ""));
    setBenchIds([]);
  }

  /** Preview o ricalcolo delle formazioni delle sole squadre IA (EP13-P05). */
  async function runAiLineupsAction(dryRun: boolean) {
    setAiLineupError(null);
    if (!accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    setAiLineupBusy(true);
    try {
      const run = await runAiLineups(accessToken, activeLeagueId, selectedRoundId, dryRun);
      setAiLineupRun(run);
    } catch (error) {
      setAiLineupError(
        getApiErrorMessage(
          error,
          dryRun ? "Anteprima non disponibile." : "Rigenerazione non riuscita.",
        ),
      );
    } finally {
      setAiLineupBusy(false);
    }
  }

  const roster = context?.roster ?? [];
  const template = starterTemplate(moduleCode);
  const clock = context?.serverNow ? new Date(context.serverNow) : new Date();
  const lockMarginMinutes = context?.lineupLockMarginMinutes ?? 0;
  const playerLocked = (athleteId: string) => {
    const player = roster.find((row) => row.athleteId === athleteId);
    if (!player) {
      return false;
    }
    return (
      player.locked === true ||
      isAthleteKickoffLocked(clock, player.kickoffAt, player.fixtureStatus, player.lockLatched, lockMarginMinutes)
    );
  };
  // Partite spostate fuori dal turno (1.6): chi ha il club con la partita spostata non si può
  // schierare e ha accanto la «i». Il motivo lo manda il server; si legge in `movedFixtureReasons.ts`.
  const movedFixtureIds = movedFixtureAthleteIds(context, MOVED_FIXTURE_UNAVAILABLE_CODE);
  const playerBlocked = (athleteId: string) =>
    movedFixtureIds.has(athleteId) ||
    roster.some(
      (row) =>
        row.athleteId === athleteId &&
        (row.selectionBlocked === true ||
          row.exceedsRoleQuota === true ||
          row.probableAbsence === "suspended"),
    );
  const playerScoreLabel = (athleteId: string): string | null => {
    const player = roster.find((row) => row.athleteId === athleteId);
    if (!player) {
      return null;
    }
    if (player.fantasyScore == null) {
      // Titolare senza voto a partita finita: S.V. grigio neutro (`SV_COLORS`).
      return player.fixtureStatusLabel === "Terminata" ? "S.V." : null;
    }
    const base = formatFantasyPoints(player.fantasyScore);
    return player.fixtureStatusLabel === "LIVE" ? `${base} LIVE` : base;
  };
  // `preserveLockedStarters` **ri-colloca** i bloccati nel primo slot libero
  // del loro ruolo: è ciò che serve quando cambia il modulo, ma a template
  // invariato sposterebbe un bloccato in uno slot precedente lasciandolo
  // anche in quello originale — duplicandolo in campo. Qui la formazione
  // mostrata è semplicemente la bozza, senza ri-collocazioni.
  const displayStarters = template.map((_, index) => starterIds[index] ?? "");
  const savedBench = context?.lineup?.bench.map((player) => player.athleteId) ?? [];
  // Chi è in esubero di ruolo resta fuori dalla formazione (QA 19/11): con lui in coda alla
  // panchina ogni salvataggio era rifiutato e la formazione appena aperta risultava modificata.
  const orderedBench = orderedBenchFromRoster(
    withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
    displayStarters,
    benchIds,
  );
  /** Panchina e tribuna della formazione: quella che si salva e si confronta con il server. */
  const lineupBench = formationLineupBench({
    orderedBench,
    savedBench,
    // Chi è già stato messo in un posto (anche da «Sistema la panchina») resta lì.
    placedBench: benchIds,
    isBlocked: playerBlocked,
  });
  const roleQuotaExcessIds = roster
    .filter((row) => row.exceedsRoleQuota === true && !displayStarters.includes(row.athleteId))
    .map((row) => row.athleteId);
  // Chi è in esubero si vede ancora in fondo alla tribuna, ma non si sposta e non si salva.
  const displayBench = [...lineupBench, ...roleQuotaExcessIds];
  const roleByAthleteId: Record<string, string | null | undefined> = Object.fromEntries(
    roster.map((row) => [row.athleteId, row.role]),
  );
  const lockedAthleteIds = roster.filter((row) => playerLocked(row.athleteId)).map((row) => row.athleteId);
  // Modifiche non salvate: confronto con ciò che il server ha (bozza se c'è, altrimenti formazione).
  const savedEditor = (() => {
    const draft = context?.draft;
    if (draft) {
      return {
        module: draft.module,
        starters: draft.starterAthleteIds,
        bench: withoutRoleQuotaExcess(draft.benchAthleteIds, roster),
      };
    }
    if (context?.lineup) {
      return {
        module: context.lineup.module,
        starters: savedStarterSlotIds(
          context.lineup.starters,
          starterTemplate(context.lineup.module).length,
        ),
        bench: withoutRoleQuotaExcess(savedBench, roster),
      };
    }
    return { module: "4-3-3" as FantasyModule, starters: [] as string[], bench: [] as string[] };
  })();
  const unsavedChangeCount = (() => {
    const template = starterTemplate(savedEditor.module);
    const savedStarters = template.map((_, index) => savedEditor.starters[index] ?? "");
    // Il confronto è con la formazione salvata passata dallo stesso percorso di quella mostrata
    // (1/12): senza formazione salvata, o con calciatori arrivati dopo, l'editor intatto contava
    // «1 modifica non salvata» perché la formazione mostrata ha tutta la rosa in panchina.
    const baselineBench = baselineLineupBench({
      rosterAthleteIds: withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
      starterIds: savedStarters,
      savedBench: savedEditor.bench,
      isBlocked: playerBlocked,
    });
    if (
      lineupSignature({ module: moduleCode, starterIds: displayStarters, benchIds: lineupBench }) ===
      lineupSignature({ module: savedEditor.module, starterIds: savedStarters, benchIds: baselineBench })
    ) {
      return 0;
    }
    let count = moduleCode !== savedEditor.module ? 1 : 0;
    displayStarters.forEach((id, index) => {
      if (id !== (savedStarters[index] ?? "")) count += 1;
    });
    return Math.max(count, 1);
  })();
  const previousBenchIds =
    context?.lineup?.bench.map((player) => player.athleteId) ?? displayBench;

  function moveBenchTo(fromIndex: number, toIndex: number): boolean {
    if (fromIndex === toIndex) {
      return true;
    }
    const next = moveBenchToIndex(displayBench, fromIndex, toIndex);
    const orderIssues = evaluateBenchOrderLock({
      previousBench: previousBenchIds,
      proposedBench: next,
      lockedAthleteIds,
    });
    if (orderIssues.length > 0) {
      setActionError(orderIssues[0]?.message ?? "Modifica fuori tempo.");
      return false;
    }
    setBenchIds(next);
    setActionError(null);
    setActionMessage(null);
    return true;
  }

  /** Scambio per ruolo: chi è toccato e chi viene scelto si scambiano di posto. */
  function assignBenchPlayer(slotIndex: number, athleteId: string) {
    const currentId = displayBench[slotIndex];
    if (!currentId || currentId === athleteId) {
      setBenchPickerIndex(null);
      return;
    }
    if (playerLocked(currentId) || playerLocked(athleteId)) {
      setActionError(KICKOFF_LOCK_MESSAGE);
      setBenchPickerIndex(null);
      return;
    }
    const starterSlot = displayStarters.indexOf(athleteId);
    if (starterSlot >= 0) {
      if (playerBlocked(currentId)) {
        setActionError("Questo calciatore è indisponibile e non può essere schierato titolare.");
        setBenchPickerIndex(null);
        return;
      }
      const nextStarters = [...displayStarters];
      nextStarters[starterSlot] = currentId;
      const nextBench = [...displayBench];
      nextBench[slotIndex] = athleteId;
      setStarterIds(nextStarters);
      setBenchIds(nextBench);
    } else {
      const otherIndex = displayBench.indexOf(athleteId);
      if (otherIndex < 0) {
        setBenchPickerIndex(null);
        return;
      }
      const nextBench = [...displayBench];
      nextBench[slotIndex] = athleteId;
      nextBench[otherIndex] = currentId;
      const orderIssues = evaluateBenchOrderLock({
        previousBench: previousBenchIds,
        proposedBench: nextBench,
        lockedAthleteIds,
      });
      if (orderIssues.length > 0) {
        setActionError(orderIssues[0]?.message ?? "Modifica fuori tempo.");
        setBenchPickerIndex(null);
        return;
      }
      setBenchIds(nextBench);
    }
    setActionError(null);
    setActionMessage(null);
    setBenchPickerIndex(null);
  }
  // Sulla panchina che si salva, senza chi è in esubero in fondo alla tribuna: non si può
  // spostare e il server non lo conta nella quota dei primi 10 (prima l'app chiedeva un
  // attaccante in più che non si poteva schierare). Se fosse titolare (formazione salvata prima),
  // il motivo con il nome lo dà il server.
  const lineupBenchPlayers = lineupBench.map((athleteId) => ({
    athleteId,
    role: roster.find((row) => row.athleteId === athleteId)?.role ?? null,
  }));
  // Chi di sicuro non prende il voto non alza la quota dei primi 10, come sul server (20/11).
  const unfieldableIds = roster.filter((row) => row.selectionBlocked === true).map((row) => row.athleteId);
  const evaluation = evaluateLineup({
    module: moduleCode,
    starters: displayStarters.filter(Boolean).map((athleteId) => ({
      athleteId,
      role: roster.find((row) => row.athleteId === athleteId)?.role ?? null,
    })),
    bench: lineupBenchPlayers,
    unfieldableAthleteIds: unfieldableIds,
    rosterAthleteIds: roster
      .map((row) => row.athleteId)
      .filter((athleteId) => !roleQuotaExcessIds.includes(athleteId)),
  });
  /**
   * «Sistema la panchina»: per ogni ruolo che manca nei primi 10 sale il primo della tribuna con
   * quel ruolo al posto di chi è in più (stessa regola del server). Se non si può (partite già
   * iniziate), lo dice e non cambia niente.
   */
  function fixActiveBench() {
    const repair = restoreBenchActiveRoles(lineupBenchPlayers, lockedAthleteIds, unfieldableIds);
    const next = repair.bench.map((player) => player.athleteId);
    const orderIssues =
      repair.moves.length > 0
        ? evaluateBenchOrderLock({ previousBench: previousBenchIds, proposedBench: next, lockedAthleteIds })
        : [];
    if (orderIssues.length > 0) {
      setActionMessage(null);
      setActionError(orderIssues[0]?.message ?? KICKOFF_LOCK_MESSAGE);
      return;
    }
    if (repair.moves.length > 0) {
      setBenchIds(next);
    }
    if (repair.message) {
      setActionMessage(null);
      setActionError(repair.message);
      return;
    }
    const nameOf = (athleteId: string) => roster.find((row) => row.athleteId === athleteId)?.athleteName ?? athleteId;
    const moved = repair.moves
      .map(({ promoted, demoted }) => `${nameOf(promoted.athleteId)} al posto di ${nameOf(demoted.athleteId)}`)
      .join(", ");
    setActionError(null);
    setActionMessage(
      `Panchina sistemata: 1 portiere, 3 difensori, 3 centrocampisti, 3 attaccanti${moved ? ` (in panchina ${moved})` : ""}.`,
    );
  }
  // «Svuota formazione»: che cosa resterebbe (i bloccati) e la panchina nell'ordine della rosa.
  // Se è uguale a quella mostrata non c'è niente da svuotare e la voce è spenta.
  const clearedLineup = clearLineupKeepingLocked({
    starterIds: displayStarters,
    benchIds: lineupBench,
    rosterAthleteIds: withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
    lockedAthleteIds,
    roleByAthleteId,
    unavailableAthleteIds: roster.filter((row) => playerBlocked(row.athleteId)).map((row) => row.athleteId),
    unfieldableAthleteIds: unfieldableIds,
  });
  const nothingToClear =
    lineupSignature({ module: moduleCode, starterIds: clearedLineup.starterIds, benchIds: clearedLineup.benchIds }) ===
    lineupSignature({ module: moduleCode, starterIds: displayStarters, benchIds: lineupBench });
  /**
   * «Svuota formazione» (Rosario, 20/11): toglie i titolari tranne i bloccati e rimette la panchina
   * nell'ordine della rosa. Solo l'editor, come le altre modifiche: niente chiamate al server,
   * nessuna mossa; «Annulla modifiche» rimette lo stato del server.
   */
  function clearLineup() {
    setStarterIds(clearedLineup.starterIds);
    setBenchIds(clearedLineup.benchIds);
    setBenchPickerIndex(null);
    setPickerIndex(null);
    setActionError(null);
    setActionMessage(clearLineupSuccessMessage(clearedLineup.heldBenchIds.length));
  }
  /** Conferma sopra la scheda «Altre azioni»: «Indietro» torna alla scheda, «Svuota» la chiude e svuota. */
  function confirmClearLineup() {
    Alert.alert(CLEAR_LINEUP_CONFIRM_TITLE, clearLineupConfirmMessage(), [
      { text: CLEAR_LINEUP_CANCEL_LABEL, style: "cancel" },
      {
        text: CLEAR_LINEUP_CONFIRM_LABEL,
        style: "destructive",
        onPress: () => {
          setToolsOpen(false);
          clearLineup();
        },
      },
    ]);
  }
  // Chi non è più in rosa è stato tolto dalla formazione dal server: si dice chi (QA 19/11).
  const rosterNotices = rosterDepartureNotices(context?.issues);
  // Rosa che non può schierare (es. 34/35 dopo uno scambio 2 per 1): il server dice perché.
  // Dopo l'acquisto del sostituto la formazione si rilegge: torna schierabile.
  const lastPurchaseCount = useRef(replacement.purchaseCount);
  useEffect(() => {
    if (lastPurchaseCount.current !== replacement.purchaseCount) {
      lastPurchaseCount.current = replacement.purchaseCount;
      void load();
    }
  }, [load, replacement.purchaseCount]);
  const rosterBlock = rosterBlockNotice(context?.issues);
  // 1.5: la mia squadra (non quella scelta dall'operatore) deve scegliere il sostituto di uno scambio.
  const replacementBanner = !targetTeamId ? replacement.banner : null;
  const maxMoves = context?.maxTacticalMoves ?? MAX_TACTICAL_MOVES;
  const movesUsed = context?.tacticalMovesUsed ?? 0;
  // La formazione già salvata (NON la bozza) è il punto di partenza delle mosse tattiche. Titolari e
  // panchina passano dallo stesso percorso di quelli mostrati (come per «modifiche non salvate»):
  // con la panchina salvata così com'è, un turno bloccato con la rosa incompleta (es. 34/35) o con
  // calciatori arrivati dopo il salvataggio mostrava «Mossa in bozza → 1/3» senza aver toccato niente.
  const savedLineupBaseline = (() => {
    const lineup = context?.lineup;
    if (!lineup) {
      return null;
    }
    const starters = savedStarterSlotIds(lineup.starters, starterTemplate(lineup.module).length);
    return {
      module: lineup.module,
      starters,
      bench: baselineLineupBench({
        rosterAthleteIds: withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
        starterIds: starters,
        savedBench: withoutRoleQuotaExcess(savedBench, roster),
        isBlocked: playerBlocked,
      }),
    };
  })();
  const tacticalEvaluation = evaluateTacticalMove({
    hasSavedLineup: Boolean(context?.lineup),
    anyAthleteLocked: lockedAthleteIds.length > 0,
    movesUsed,
    proposedModule: moduleCode,
    proposedStarterIds: displayStarters,
    proposedBenchIds: lineupBench,
    previousModule: savedLineupBaseline?.module,
    previousStarterIds: savedLineupBaseline?.starters ?? [],
    previousBenchIds: savedLineupBaseline?.bench ?? [],
    maximum: maxMoves,
  });
  // Mosse *già usate*, non un'anteprima di quante ne resterebbero dopo un
  // salvataggio non ancora avvenuto — quella previsione resta nel solo
  // messaggio "consumerà 1 mossa tattica" mostrato altrove.
  const movesRemaining = context?.tacticalMovesRemaining ?? maxMoves - movesUsed;
  const tacticalSaveBlocked =
    blockingLineupSaveIssue({
      isPlatformOperator: isOperator && Boolean(targetTeamId),
      lockIssues: [],
      tacticalIssues: tacticalEvaluation.issues,
    }) != null;

  const optionsForSlot = useMemo(() => {
    return (index: number, role: LineupRole) => {
      const selected = new Set(displayStarters.filter((id, current) => current !== index && id));
      return roster.filter((row) => {
        if (row.role !== role || selected.has(row.athleteId)) {
          return false;
        }
        return true;
      });
    };
  }, [displayStarters, roster]);

  async function save() {
    setActionError(null);
    setActionMessage(null);
    if (!evaluation.valid) {
      setActionError(evaluation.issues[0]?.message ?? "Formazione non valida.");
      return;
    }
    // Lock a partita iniziata e mosse esaurite bloccano il salvataggio solo
    // per chi non è operatore di piattaforma.
    const previousSlots = slotsFromLineupIds(
      context?.lineup?.starters.map((player) => player.athleteId) ?? [],
      context?.lineup?.bench.map((player) => player.athleteId) ?? [],
    );
    const saveBlock = blockingLineupSaveIssue({
      isPlatformOperator: isOperator && Boolean(targetTeamId),
      lockIssues: [
        ...evaluateProgressiveLock({
          previousSlots,
          proposedSlots: slotsFromLineupIds(displayStarters, lineupBench),
          lockedAthleteIds,
        }),
        ...evaluateBenchOrderLock({
          previousBench: context?.lineup?.bench.map((player) => player.athleteId) ?? [],
          proposedBench: lineupBench,
          lockedAthleteIds,
          roleByAthleteId,
        }),
      ],
      tacticalIssues: tacticalEvaluation.issues,
    });
    if (saveBlock) {
      setActionError(saveBlock.message || "Modifica fuori tempo.");
      return;
    }
    if (!accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const predictedMove = tacticalEvaluation.wouldConsume;
    const movesUsedBefore = movesUsed;
    setBusy(true);
    setPendingAction("save");
    try {
      const detail = await saveMyLineup(
        accessToken,
        activeLeagueId,
        selectedRoundId,
        {
          module: moduleCode,
          starterAthleteIds: displayStarters,
          benchAthleteIds: lineupBench,
        },
        targetTeamId || undefined,
      );
      setContext(detail);
      applyEditor(detail);
      setActionMessage(
        (detail.tacticalMovesUsed ?? 0) > movesUsedBefore
          ? `Formazione salvata. Mossa tattica ${detail.tacticalMovesUsed ?? 0}/${detail.maxTacticalMoves ?? 3} registrata.`
          : predictedMove
            ? "Formazione salvata, ma il server non ha registrato la mossa che ci aspettavamo. Segnalalo da «Segnala un problema»."
            : "Formazione salvata.",
      );
    } catch (error) {
      setActionError(getApiErrorMessage(error, "Salvataggio formazione non riuscito."));
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  }

  async function copyFromPrevious() {
    setActionError(null);
    setActionMessage(null);
    if (!accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    setBusy(true);
    try {
      const detail = await copyPreviousLineupToDraft(
        accessToken,
        activeLeagueId,
        selectedRoundId,
        targetTeamId || undefined,
      );
      setContext(detail);
      applyEditor(detail);
      setActionMessage(
        detail.copyIssues && detail.copyIssues.length > 0
          ? "Formazione precedente copiata in bozza e rivalidata sulla rosa corrente."
          : "Formazione precedente copiata in bozza.",
      );
    } catch (error) {
      setActionError(getApiErrorMessage(error, "Copia della formazione precedente non riuscita."));
    } finally {
      setBusy(false);
    }
  }

  async function applyBestFormation(mode: "keep_module" | "best_module" = "keep_module") {
    setActionError(null);
    setActionMessage(null);
    if (!accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    setBusy(true);
    try {
      const detail = await applyBestLineup(
        accessToken,
        activeLeagueId,
        selectedRoundId,
        targetTeamId || undefined,
        mode,
        moduleCode,
      );
      commitBestLineup(detail);
      setActionMessage("Formazione migliore applicata in bozza.");
    } catch (error) {
      setActionError(getApiErrorMessage(error, "Applicazione della formazione migliore non riuscita."));
    } finally {
      setBusy(false);
    }
  }

  /** Esito della formazione migliore (tasto o cambio modulo): contesto, bozza e panchina ordinata. */
  function commitBestLineup(detail: LineupContext) {
    setContext(detail);
    applyEditor(detail);
    // Panchina dal portiere all'attaccante (1P·3D·3C·3A nei primi 10).
    setBenchIds(
      orderBenchForActiveRoles(
        (detail.draft?.benchAthleteIds ?? detail.lineup?.bench.map((player) => player.athleteId) ?? []).map(
          (athleteId) => ({
            athleteId,
            role: roster.find((row) => row.athleteId === athleteId)?.role ?? null,
          }),
        ),
      ).map((player) => player.athleteId),
    );
  }

  /**
   * Cambio modulo senza bloccati in campo (decisione del 19/11): i migliori per ruolo sul nuovo
   * modulo, con lo stesso criterio di «Formazione migliore». Il server salva solo la bozza: niente
   * mosse tattiche consumate, niente conferma. Se la richiesta fallisce restano i compatibili già
   * mostrati; il messaggio compare per un errore vero e quando mancano disponibili (messaggio del
   * server), non per turno chiuso.
   */
  async function applyBestForModule(code: FantasyModule) {
    if (!accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    // Un cambio modulo successivo, o un cambio di turno/squadra, rende vecchia questa risposta.
    const requestId = (lineupRequest.current += 1);
    setBusy(true);
    try {
      const detail = await applyBestLineup(
        accessToken,
        activeLeagueId,
        selectedRoundId,
        targetTeamId || undefined,
        "keep_module",
        code,
      );
      if (lineupRequest.current !== requestId) {
        return;
      }
      commitBestLineup(detail);
      setActionMessage(`Modulo ${code}: formazione migliore applicata in bozza.`);
    } catch (error) {
      if (lineupRequest.current !== requestId) {
        return;
      }
      const notice = moduleChangeFallbackNotice(error);
      if (notice) {
        setActionError(notice);
      }
    } finally {
      if (lineupRequest.current === requestId) {
        setBusy(false);
      }
    }
  }

  async function saveDraft() {
    setActionError(null);
    setActionMessage(null);
    const previousSlots = slotsFromLineupIds(
      context?.lineup?.starters.map((player) => player.athleteId) ?? [],
      context?.lineup?.bench.map((player) => player.athleteId) ?? [],
    );
    const lockIssues = [
      ...evaluateProgressiveLock({
        previousSlots,
        proposedSlots: slotsFromLineupIds(displayStarters, lineupBench),
        lockedAthleteIds,
      }),
      ...evaluateBenchOrderLock({
        previousBench: context?.lineup?.bench.map((player) => player.athleteId) ?? [],
        proposedBench: lineupBench,
        lockedAthleteIds,
        roleByAthleteId,
      }),
    ];
    if (lockIssues.length > 0) {
      setActionError(lockIssues[0]?.message ?? "Modifica fuori tempo.");
      return;
    }
    const draftEvaluation = evaluateLineup({
      module: moduleCode,
      starters: displayStarters.map((athleteId) => ({
        athleteId,
        role: athleteId ? (roster.find((row) => row.athleteId === athleteId)?.role ?? null) : null,
      })),
      bench: displayBench.map((athleteId) => ({
        athleteId,
        role: roster.find((row) => row.athleteId === athleteId)?.role ?? null,
      })),
      rosterAthleteIds: roster.map((row) => row.athleteId),
      strict: false,
    });
    if (!draftEvaluation.valid) {
      setActionError(draftEvaluation.issues[0]?.message ?? "Bozza non valida.");
      return;
    }
    if (!accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    setBusy(true);
    setPendingAction("draft");
    try {
      const detail = await saveLineupDraft(
        accessToken,
        activeLeagueId,
        selectedRoundId,
        {
          module: moduleCode,
          starterAthleteIds: displayStarters,
          benchAthleteIds: lineupBench,
        },
        targetTeamId || undefined,
      );
      setContext(detail);
      applyEditor(detail);
      setActionMessage("Bozza salvata. Conferma la formazione quando è completa.");
    } catch (error) {
      setActionError(getApiErrorMessage(error, "Salvataggio bozza non riuscito."));
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  }

  /** «Ripristina formazione salvata»: butta la bozza e torna alla formazione confermata del turno. */
  async function resetToSavedLineup() {
    setActionError(null);
    setActionMessage(null);
    if (!accessToken || !activeLeagueId || !selectedRoundId || !context) {
      return;
    }
    if (!context.draft) {
      applyEditor(context);
      setActionMessage("Formazione salvata ripristinata.");
      return;
    }
    setBusy(true);
    setPendingAction("reset");
    try {
      const detail = await discardLineupDraft(accessToken, activeLeagueId, selectedRoundId, targetTeamId || undefined);
      setContext(detail);
      applyEditor(detail);
      setActionMessage(detail.lineup ? "Formazione salvata ripristinata." : "Bozza eliminata.");
    } catch (error) {
      setActionError(getApiErrorMessage(error, "Ripristino non riuscito."));
    } finally {
      setBusy(false);
      setPendingAction(null);
    }
  }

  /** Formazione incompleta: basta che i titolari bloccati entrino nel nuovo modulo. */
  function lockedStartersFit(code: FantasyModule): boolean {
    const lockedIds = starterIds.filter((id) => id && playerLocked(id));
    const preserved = preserveLockedStarters({
      template: starterTemplate(code),
      currentStarters: [...lockedIds, ...starterIds],
      roster,
      now: clock,
    });
    return !lockedIds.some((id) => id && !preserved.includes(id));
  }

  /** Cambio modulo con i bloccati fermi al loro posto (null = modulo non più raggiungibile). */
  function planForModule(code: FantasyModule) {
    return planModuleChange({
      module: code,
      starterIds: displayStarters,
      benchIds: displayBench,
      roleByAthleteId,
      lockedAthleteIds,
      unavailableAthleteIds: roster.filter((row) => playerBlocked(row.athleteId)).map((row) => row.athleteId),
      rosterAthleteIds: roster.map((row) => row.athleteId),
      previousStarterIds: context?.lineup?.starters.map((player) => player.athleteId) ?? [],
      previousBenchIds: context?.lineup?.bench.map((player) => player.athleteId) ?? [],
    });
  }

  // Hook prima di ogni `return` anticipato (caricamento, errore, vuoto): altrimenti, quando
  // arrivano i dati, React vede più hook del render precedente e l'app va in crash.
  // Quando la riga delle mosse esce dalla vista, mosse e countdown si uniscono nella barra fissa in alto.
  const isFocused = useIsFocused();
  const [statusBottom, setStatusBottom] = useState<number | null>(null);
  const [scrolledPast, setScrolledPast] = useState(false);
  const draftMove = tacticalEvaluation.wouldConsume ? Math.min(movesUsed + 1, maxMoves) : null;
  useEffect(() => {
    setMovesDock(scrolledPast && isFocused ? { used: movesUsed, max: maxMoves, draft: draftMove } : null);
  }, [scrolledPast, isFocused, movesUsed, maxMoves, draftMove]);
  useEffect(() => () => setMovesDock(null), []);

  if (!canView) {
    return (
      <PageContainer title="Formazione" header={<LeagueBreadcrumb trail={[{ label: "Formazione" }]} />}>
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non puoi modificare la formazione di questa squadra."
          testID="formation-forbidden"
        />
      </PageContainer>
    );
  }

  if (loading) {
    return (
      <PageContainer title="Formazione" header={<LeagueBreadcrumb trail={[{ label: "Formazione" }]} />}>
        <UiStatePanel
          state="loading"
          title="Caricamento formazione"
          message="Recupero modulo e slot disponibili…"
          testID="formation-loading"
        />
      </PageContainer>
    );
  }

  if (loadError) {
    return (
      <PageContainer title="Formazione" header={<LeagueBreadcrumb trail={[{ label: "Formazione" }]} />}>
        <UiStatePanel
          state="error"
          title="Formazione non caricata"
          message={loadError}
          testID="formation-error"
        />
        <Pressable style={styles.button} onPress={() => void load()} testID="formation-retry">
          <Text style={styles.buttonLabel}>Riprova</Text>
        </Pressable>
      </PageContainer>
    );
  }

  if (!activeLeagueId) {
    return (
      <PageContainer title="Formazione" header={<LeagueBreadcrumb trail={[{ label: "Formazione" }]} />}>
        <UiStatePanel
          state="empty"
          title="Nessuna lega attiva"
          message="Seleziona una lega per schierare la formazione."
          testID="formation-no-league"
        />
      </PageContainer>
    );
  }

  if (turns.length === 0 || !context) {
    return (
      <PageContainer title="Formazione" header={<LeagueBreadcrumb trail={[{ label: "Formazione" }]} />}>
        <UiStatePanel
          state="empty"
          title="Formazione non impostata"
          message="Nessun turno disponibile. I turni europei si generano dal calendario della lega."
          testID="formation-empty"
        />
      </PageContainer>
    );
  }

  const filledCount = displayStarters.filter(Boolean).length;
  const totalSlots = template.length;
  const missing = totalSlots - filledCount;
  // Mosse finite: ogni altro cambio verrebbe rifiutato, quindi la formazione non si tocca più.
  const movesExhausted = Boolean(context.lineup) && movesUsed >= maxMoves;
  const editable = context.modificationAllowed && canEdit && !movesExhausted;
  // Lucchetto sui moduli: se la formazione non è modificabile (tutto bloccato, mosse finite, modifica
  // non consentita) su tutti quelli diversi dal modulo in uso; se è modificabile con alcuni titolari
  // bloccati, solo su quelli non raggiungibili senza spostarli (Rosario, 30/11).
  const blockedModules = blockedModuleCodes<FantasyModule>({
    modules: APPROVED_MODULES,
    current: moduleCode,
    editable,
    lockedCount: lockedAthleteIds.length,
    isUnreachable: (code) => (displayStarters.every(Boolean) ? planForModule(code) === null : !lockedStartersFit(code)),
  });
  const maxSubs = context.maxAutomaticSubstitutions ?? MAX_AUTOMATIC_SUBSTITUTIONS;
  // Panchina attiva: i primi 10 posti (1P·3D·3C·3A); oltre è tribuna. I cambi automatici restano `maxSubs`.
  const benchActive = context.benchActiveSize ?? BENCH_ACTIVE_SIZE;

  const lockMargin = context.lineupLockMarginMinutes ?? 0;
  const lockLabel = (athleteId: string): string | null => {
    const player = roster.find((row) => row.athleteId === athleteId);
    if (!player) {
      return null;
    }
    const own = athleteLockAt(
      lockNow,
      player.kickoffAt,
      player.fixtureStatus,
      player.lockLatched,
      lockMargin,
    );
    if (!own) {
      return null;
    }
    return formatCountdown(computeCountdown(own, lockNow)) || null;
  };

  const pitchSlots: PitchSlot[] = template.map((role, index) => {
    const athleteId = displayStarters[index] ?? "";
    const row = roster.find((r) => r.athleteId === athleteId);
    return {
      index,
      role,
      athleteId,
      name: row ? row.athleteName : null,
      locked: athleteId ? playerLocked(athleteId) : false,
      probable: row?.probableHint === "starter",
      sv: row ? row.fantasyScore == null && row.fixtureStatusLabel === "Terminata" : false,
      final: row ? row.fantasyScore != null && row.fixtureStatusLabel !== "LIVE" : false,
      probableState: row ? (() => {
        const tone = probableTone(row);
        return tone === "starter" ? null : tone;
      })() : null,
      // Nessun dato dalla formazione probabile: alone neutro, voce «Nessuna informazione» (27/11).
      noInfo: row ? pitchHalo(probableTone(row)) === "none" : false,
      photoUrl: row ? playerAvatarUrl(row.athleteId, row.realTeamName) : null,
      lockCountdown: athleteId ? lockLabel(athleteId) : null,
      scoreLabel: athleteId ? playerScoreLabel(athleteId) : null,
    };
  });

  function changeModule(code: FantasyModule) {
    if (code === moduleCode) {
      return;
    }
    const route = moduleChangeRoute({
      lockedCount: lockedAthleteIds.length,
      lineupComplete: displayStarters.every(Boolean),
      editable,
      hasSession: Boolean(accessToken && activeLeagueId && selectedRoundId),
    });
    // Formazione completa e bloccati presenti: i bloccati restano esattamente dove sono.
    if (route === "planned") {
      const plan = planForModule(code);
      if (!plan) {
        setActionError("Con i calciatori già bloccati questo modulo non è più possibile.");
        return;
      }
      setModuleCode(code);
      setStarterIds(plan.starterIds);
      setBenchIds(plan.benchIds);
      setActionError(null);
      setActionMessage(null);
      return;
    }
    // Solo la bozza corrente come fonte, mai concatenata con
    // `context.lineup.starters` — stesso motivo del calcolo di
    // `reservedIds` più sopra.
    const lockedIds = displayStarters.filter((id) => id && playerLocked(id));
    // Prima i bloccati, poi i titolari dello stesso ruolo; chi non entra torna in panchina.
    const kept = keepStartersForModule({
      module: code,
      currentStarters: displayStarters,
      benchIds,
      roster,
      now: clock,
      lockMarginMinutes,
    });
    if (lockedIds.some((id) => !kept.starterIds.includes(id))) {
      setActionError(KICKOFF_LOCK_MESSAGE);
      return;
    }
    // I compatibili subito: nessuno slot con il ruolo sbagliato mentre si aspetta il server, e
    // sono già il ripiego se la formazione migliore non arriva.
    setModuleCode(code);
    setStarterIds(kept.starterIds);
    setBenchIds(kept.benchIds);
    setActionError(null);
    setActionMessage(null);
    if (route === "best") {
      void applyBestForModule(code);
    }
  }

  function pickPlayer(index: number, athleteId: string) {
    const currentId = displayStarters[index] ?? "";
    if (athleteId === currentId) {
      setPickerIndex(null);
      return;
    }
    // Chi occupa lo slot ha già la partita iniziata: non si tocca più.
    if (currentId && playerLocked(currentId)) {
      setActionError(KICKOFF_LOCK_MESSAGE);
      setPickerIndex(null);
      return;
    }
    if (athleteId && playerLocked(athleteId)) {
      setActionError(KICKOFF_LOCK_MESSAGE);
      setPickerIndex(null);
      return;
    }
    if (athleteId && playerBlocked(athleteId)) {
      setActionError("Questo calciatore è indisponibile e non può essere schierato titolare.");
      setPickerIndex(null);
      return;
    }
    const nextStarters = [...starterIds];
    while (nextStarters.length < totalSlots) {
      nextStarters.push("");
    }
    const otherSlot = athleteId ? nextStarters.findIndex((id, i) => id === athleteId && i !== index) : -1;
    if (otherSlot >= 0) {
      // Già titolare altrove (stesso ruolo): i due si scambiano di posto.
      nextStarters[otherSlot] = currentId;
    }
    nextStarters[index] = athleteId;
    setStarterIds(nextStarters);
    const incomingBenchPos = athleteId ? displayBench.indexOf(athleteId) : -1;
    if (currentId && incomingBenchPos >= 0) {
      // Titolare <-> panchina/tribuna: il vecchio titolare prende il posto esatto di chi sale.
      const swappedBench = [...displayBench];
      swappedBench[incomingBenchPos] = currentId;
      setBenchIds(swappedBench);
    } else {
      // Slot vuoto (es. dopo «Svuota formazione»): se dopo chi sale c'è un bloccato, il suo posto in
      // panchina lo prende un pari ruolo tolto dai titolari, così il bloccato non scorre.
      const filledBench =
        !currentId && incomingBenchPos >= 0
          ? benchAfterStarterPick({ bench: lineupBench, athleteId, savedBench, lockedAthleteIds, roleByAthleteId })
          : null;
      setBenchIds(
        filledBench ??
          orderedBenchFromRoster(
            withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
            nextStarters,
            benchIds,
          ),
      );
    }
    setActionError(null);
    setActionMessage(null);
    setPickerIndex(null);
  }

  const pickerRole = pickerIndex != null ? template[pickerIndex] : null;
  const candidates: Candidate[] =
    pickerIndex != null && pickerRole
      ? roster
          .filter(
            (row) =>
              row.role === pickerRole &&
              // I bloccati (partita iniziata) non si propongono, tranne chi occupa lo slot.
              (row.athleteId === (displayStarters[pickerIndex] ?? "") || !playerLocked(row.athleteId)),
          )
          .map((row) => {
            const currentId = displayStarters[pickerIndex] ?? "";
            const slotOf = displayStarters.indexOf(row.athleteId);
            const benchPos = displayBench.indexOf(row.athleteId);
            const isCurrent = row.athleteId === currentId;
            let state: Candidate["state"] = "libero";
            let stateLabel = "Libero";
            if (isCurrent) {
              state = "titolare";
              stateLabel = "Schierato qui";
            } else if (row.exceedsRoleQuota) {
              state = "bloccato";
              stateLabel = "Fuori rosa, in esubero";
            } else if (
              row.selectionBlocked ||
              row.probableAbsence === "suspended" ||
              movedFixtureIds.has(row.athleteId)
            ) {
              state = "bloccato";
              stateLabel = italianAbsenceText(row.probableNote) ?? "Indisponibile";
            } else if (playerLocked(row.athleteId)) {
              state = "bloccato";
              stateLabel = "Bloccato · partita iniziata";
            } else if (slotOf >= 0) {
              state = "titolare";
              stateLabel = "Titolare";
            } else if (benchPos >= 0) {
              state = "panchina";
              stateLabel = benchPos < benchActive ? `Panchina ${benchPos + 1}°` : "Tribuna";
            } else if (row.probableHint === "starter") {
              stateLabel = "Titolare probabile";
            } else if (row.probableHint === "bench") {
              stateLabel = "Panchina probabile";
            }
            // «In dubbio» (1.5): resta selezionabile, la nota dice «Dubbio» con lo stato tradotto.
            if (!isCurrent && state !== "bloccato" && isProbableDoubt(row)) {
              const doubt = doubtNoteText(row.probableNote);
              stateLabel = state === "libero" ? doubt : `${stateLabel} · ${doubt}`;
            }
            return {
              athleteId: row.athleteId,
              name: row.athleteName,
              state,
              stateLabel,
              scoreLabel: playerScoreLabel(row.athleteId),
              current: isCurrent,
              tone: probableTone(row),
              movedFixture: movedFixtureIds.has(row.athleteId),
            };
          })
      : [];

  const panchinaIds = displayBench.slice(0, benchActive);
  const tribunaIds = displayBench.slice(benchActive);
  const benchPickerRole =
    benchPickerIndex != null
      ? (roster.find((row) => row.athleteId === displayBench[benchPickerIndex])?.role ?? null)
      : null;
  // Con i primi 10 fuori quota «Cambia» propone anche chi rimette a posto il ruolo che manca (es.
  // per il portiere salito al 10° posto, gli attaccanti in tribuna), non solo lo stesso ruolo.
  const benchQuotaSwaps = new Set(
    benchPickerIndex != null && benchPickerIndex < lineupBench.length
      ? benchQuotaSwapIds(lineupBenchPlayers, benchPickerIndex, unfieldableIds)
      : [],
  );
  const benchCandidates: Candidate[] =
    benchPickerIndex != null && benchPickerRole
      ? roster
          .filter(
            (row) =>
              (row.role === benchPickerRole || benchQuotaSwaps.has(row.athleteId)) &&
              (row.athleteId === displayBench[benchPickerIndex] || !playerLocked(row.athleteId)),
          )
          .map((row) => {
            const benchPos = displayBench.indexOf(row.athleteId);
            const isCurrent = benchPos === benchPickerIndex;
            let state: Candidate["state"] = "libero";
            let stateLabel = "Tribuna";
            if (isCurrent) {
              state = "panchina";
              stateLabel = "Schierato qui";
            } else if (playerLocked(row.athleteId)) {
              state = "bloccato";
              stateLabel = "Bloccato · partita iniziata";
            } else if (displayStarters.includes(row.athleteId)) {
              state = "titolare";
              stateLabel = "Titolare";
            } else if (row.exceedsRoleQuota) {
              state = "bloccato";
              stateLabel = "Fuori rosa, in esubero";
            } else {
              // Chi non prende il voto non può entrare tra i titolari, ma in panchina e in tribuna
              // sì (come sul web e sul server): prima non si poteva sceglierlo, e se era l'unico
              // attaccante della tribuna i primi 10 restavano fuori quota.
              if (benchPos >= 0 && benchPos < benchActive) {
                state = "panchina";
                stateLabel = `Panchina ${benchPos + 1}°`;
              }
              if (
                row.selectionBlocked ||
                row.probableAbsence === "suspended" ||
                movedFixtureIds.has(row.athleteId)
              ) {
                stateLabel = `${stateLabel} · ${italianAbsenceText(row.probableNote) ?? "Indisponibile"}`;
              } else if (isProbableDoubt(row)) {
                stateLabel = `${stateLabel} · ${doubtNoteText(row.probableNote)}`;
              }
            }
            if (!isCurrent && benchQuotaSwaps.has(row.athleteId)) {
              stateLabel =
                benchPos < benchActive
                  ? `${stateLabel} · ${row.role} in più nei primi ${benchActive}`
                  : `${stateLabel} · ${row.role}, manca nei primi ${benchActive}`;
            }
            return {
              athleteId: row.athleteId,
              name: row.athleteName,
              role: row.role,
              state,
              stateLabel,
              tone: probableTone(row),
              scoreLabel: playerScoreLabel(row.athleteId),
              current: isCurrent,
              movedFixture: movedFixtureIds.has(row.athleteId),
            };
          })
      : [];
  const toolDisabled = busy || !editable;
  // «Salva formazione» spento (mancano titolari, salvataggio in corso…): fondo e testo leggibili.
  const saveDisabledNow = toolDisabled || missing > 0 || tacticalSaveBlocked || Boolean(replacementBanner);
  const actionBarVisible = formationActionBarVisible({
    editable,
    canChangeTurn,
    turnCount: turns.length,
    isOperator,
    teamCount: teams.length,
    resetAvailable: Boolean(context?.lineup && (context.draft || unsavedChangeCount > 0)),
    aiAdminTool: isAdmin && Boolean(context?.leagueHasAiManager),
  });
  // «Cambia turno»: stesso stato mostrato in Turni, non lo stato interno «Programmato» (M3, 22/11).
  const turnDisplayStates = resolveTurnDisplayStates(turns, lockNow);
  // «Giornata 2 · Turno europeo 13» (o «Turno 13» se il server non manda la giornata).
  const turnPartsOf = (number: number) =>
    leagueTurnParts({
      number,
      leagueRoundNumber: turns.find((turn) => turn.number === number)?.leagueRoundNumber,
    });
  const turnNameOf = (number: number): string => {
    const parts = turnPartsOf(number);
    return parts.secondary ? `${parts.primary} · ${parts.secondary}` : parts.primary;
  };
  const benchToneStyle = (row: (typeof roster)[number] | undefined) => {
    const tone = row ? probableTone(row) : null;
    if (!tone || tone === "starter") {
      return null;
    }
    return {
      opacity: 1,
      borderColor: TONE_COLOR[tone],
      borderWidth: 2,
      backgroundColor:
        tone === "bench"
          ? "rgba(250, 204, 21, 0.16)"
          : tone === "expelled"
            ? "rgba(239, 68, 68, 0.16)"
            : tone === "doubt"
              ? "rgba(234, 88, 12, 0.16)"
              : "rgba(156, 163, 175, 0.16)",
    } as const;
  };

  return (
    <AthleteCardRoundScope roundId={context.roundId}>
    <PageContainer title="Formazione" header={<LeagueBreadcrumb trail={[{ label: "Formazione" }]} />} refreshing={pull.refreshing} onRefresh={pull.onRefresh}
      onScroll={(event) => {
        const past = statusBottom != null && event.nativeEvent.contentOffset.y > statusBottom;
        setScrolledPast((current) => (current === past ? current : past));
      }}
    >
      <View style={styles.content}>
        <View
          style={styles.statusRow}
          onLayout={(event) => setStatusBottom(event.nativeEvent.layout.y + event.nativeEvent.layout.height + 80)}
        >
          <View style={styles.turnTitleRow}>
            <Text style={[styles.turnTitle, styles.turnTitleText]} testID="formation-cutoff">
              {/* Prima diceva "cutoff" accanto al conto alla rovescia del blocco: due orari
                  diversi (calcio d'inizio e blocco) senza spiegazione (QA emulatore 18/11). */}
              {turnNameOf(context.roundNumber)} · primo calcio d'inizio {formatDateTime(context.cutoffAt)}
              {(context.lineupLockMarginMinutes ?? 0) > 0
                ? ` · ogni giocatore si blocca ${context.lineupLockMarginMinutes} min prima della sua partita`
                : ""}
            </Text>
            {/* Il «?» apre «Quando si blocca la formazione?» (FAQ 1.4). */}
            <FaqHelpButton faqId={FAQ_HELP.lineupLock} style={styles.turnTitleHelp} testID="formation-lock-help" />
          </View>
          <View style={styles.movesRow}>
            <View style={styles.movesChip}>
              <Text style={styles.movesText} testID="formation-moves">
                Mosse usate {movesUsed}/{maxMoves}
              </Text>
            </View>
            {tacticalEvaluation.wouldConsume ? (
              <View style={[styles.movesChip, styles.movesChipDraft]} testID="formation-moves-draft">
                <Text style={styles.movesText}>
                  Mossa in bozza → {Math.min(movesUsed + 1, maxMoves)}/{maxMoves}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
        {/* Partite spostate fuori dal turno (1.6): finché l'admin decide, lo si dice a tutti i membri. */}
        {movedFixturesStatus.showNotice ? <MovedFixturesNotice testID="formation-moved-fixtures-notice" /> : null}
        {/* «Prossimo blocco»: con il conto alla rovescia in corso c'è una sola riga, la fascia sotto
            l'intestazione (LockCountdownBar), e qui non si ripete (Rosario, 28/11). Senza conto («Turno
            non ancora aperto», «Turno saltato», «Formazione confermata»…) resta il testo di stato. */}
        {countdown && showsPageLockNote(countdown, context.roundId) ? (
          <LockCountdown
            state={countdown.state}
            nextLockAt={countdown.nextLockAt}
            roundStatus={countdown.roundStatus}
            onExpire={refetchCountdown}
            testID="formation-lock-countdown"
          />
        ) : null}
        {!context.modificationAllowed ? (
          <Text style={styles.meta} testID="formation-lock-hint">
            Nessun calciatore è più modificabile.
          </Text>
        ) : null}
        {context.modificationAllowed && movesExhausted ? (
          <Text style={styles.meta} testID="formation-moves-exhausted">
            🔒 Hai usato tutte e {maxMoves} le mosse: la formazione resta questa fino alla fine del turno.
          </Text>
        ) : null}
        {context.lineup?.systemGeneratedAi ? (
          <Text style={styles.meta} testID="formation-ai-badge">
            Gestita automaticamente — formazione scelta dall'automazione IA
            {context.lineup.aiDecidedAt ? ` il ${formatDateTime(context.lineup.aiDecidedAt)}` : ""}
            {context.lineup.aiAlgorithmVersion ? ` · ${context.lineup.aiAlgorithmVersion}` : ""}.
          </Text>
        ) : null}
        {context.lineup?.autoResolutionSource ? (
          <Text style={styles.meta} testID="formation-auto-resolution-badge">
            Formazione applicata automaticamente —{" "}
            {AUTO_RESOLUTION_MESSAGE[context.lineup.autoResolutionSource]}
          </Text>
        ) : null}
        {context.draft ? (
          <Text style={styles.meta} testID="formation-draft-hint">
            Bozza salvata
            {context.draft.copySourceRoundNumber
              ? ` (copiata dal turno ${context.draft.copySourceRoundNumber})`
              : ""}
            .
          </Text>
        ) : null}
        {context.teamName ? (
          <Text style={styles.teamName} testID="formation-team-name">
            {context.teamName}
          </Text>
        ) : null}

        <View style={styles.modules} testID="formation-module">
          {APPROVED_MODULES.map((code) => (
            <Pressable
              hitSlop={HIT_SLOP_CHIP}
              key={code}
              accessibilityRole="button"
              accessibilityLabel={blockedModules.has(code) ? `${code}, bloccato` : code}
              // Mentre arriva la formazione migliore (o un altro salvataggio) il modulo non cambia.
              disabled={busy || !editable || blockedModules.has(code)}
              onPress={() => changeModule(code)}
              style={[
                styles.pill,
                moduleCode === code ? styles.pillActive : null,
                blockedModules.has(code) ? styles.pillLocked : null,
              ]}
              testID={`formation-module-${code}`}
            >
              {moduleCode === code ? <GradientFill /> : null}
              <Text
                style={[styles.pillText, moduleCode === code ? styles.pillTextActive : null]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.7}
              >
                {blockedModules.has(code) ? `🔒${code}` : code}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.progressHead}>
          <View style={styles.progressTitle}>
            <Text style={styles.progressLabel}>Titolari</Text>
            <Text
              style={[
                styles.progressCount,
                startersCounterTone(filledCount, totalSlots) === "complete"
                  ? styles.progressOk
                  : styles.progressPending,
              ]}
              testID="formation-starters-count"
            >
              {filledCount}/{totalSlots}
            </Text>
          </View>
          <Text style={styles.progressHint} numberOfLines={2}>
            {missing === 0 ? "Formazione completa" : "Tocca un cerchio per scegliere"}
          </Text>
        </View>
        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              missing === 0 ? styles.progressFillOk : null,
              { width: `${Math.round((filledCount / Math.max(totalSlots, 1)) * 100)}%` as `${number}%` },
            ]}
          />
        </View>

        {filledCount === 0 && editable ? (
          <View style={styles.startCard} testID="formation-start-card">
            <Text style={styles.startTitle}>Parti da una base</Text>
            <Text style={styles.meta}>
              Compila la formazione in un tocco, poi ritocca gli slot che vuoi cambiare.
            </Text>
            <View style={styles.startRow}>
              <Pressable
                accessibilityRole="button"
                disabled={toolDisabled}
                onPress={() => setBestSheetOpen(true)}
                style={[styles.startButton, styles.startButtonPrimary, toolDisabled ? styles.disabled : null]}
                testID="formation-apply-best"
              >
                <Text style={styles.startButtonLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
                  Formazione migliore
                </Text>
              </Pressable>
              {context.copyAvailable ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={toolDisabled || !context.copyAvailable}
                  onPress={() => void copyFromPrevious()}
                  style={[
                    styles.startButton,
                    toolDisabled || !context.copyAvailable ? styles.disabled : null,
                  ]}
                  testID="formation-copy"
                >
                  <Text
                    style={styles.startButtonLabelSecondary}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {context.previousLineup ? `Copia ${turnPartsOf(context.previousLineup.roundNumber).primary}` : "Copia precedente"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        <FormationLegend />
        <FormationPitch
          slots={pitchSlots}
          selectedIndex={pickerIndex}
          disabled={!editable && filledCount === 0}
          onSlotPress={(index) => {
            // Un solo tocco, una scheda sola (Canvas 2A): slot pieno apre la scheda del giocatore
            // (col pulsante «Sostituisci in formazione» solo se modificabile e non bloccato);
            // slot vuoto apre la scelta come prima.
            const id = displayStarters[index];
            const action = pitchSlotTapAction({ filled: Boolean(id), editable });
            if (action === "card" && id && athleteCard) {
              setActionError(null);
              const footer = athleteCardFooter({ editable, locked: playerLocked(id) });
              athleteCard.open(id, {
                // Questo componente sta fuori da AthleteCardRoundScope: il turno va passato qui.
                roundId: context.roundId,
                footer:
                  footer === "replace"
                    ? { kind: "replace", onPress: () => setPickerIndex(index) }
                    : footer === "locked"
                      ? { kind: "locked" }
                      : null,
              });
              return;
            }
            if (action === "picker" || (action === "card" && editable && !playerLocked(id ?? ""))) {
              setPickerIndex(index);
            }
          }}
        />

        <View style={styles.benchHead}>
          <Text style={styles.sectionTitle}>Panchina</Text>
          <Text style={styles.meta} testID="formation-sub-hint">
            {benchActive} posti: 1 portiere, 3 difensori, 3 centrocampisti e 3 attaccanti. Entrano al
            massimo {maxSubs} panchinari, nell'ordine e solo a parità di ruolo. Tocca Cambia per
            scambiarlo con un altro dello stesso ruolo (o, se nei primi 10 manca un ruolo, con chi
            manca). Il nome apre la scheda.
          </Text>
        </View>
        {displayBench.length === 0 ? (
          <Text style={styles.meta} testID="formation-bench-empty">
            Nessun panchinaro: tutti i calciatori sono titolari.
          </Text>
        ) : (
          <View style={styles.benchList} testID="formation-bench-order">
            {panchinaIds.map((id, index) => {
              const row = roster.find((r) => r.athleteId === id);
              const name = row?.athleteName ?? id;
              const role = row?.role ?? "?";
              const locked = playerLocked(id);
              return (
                <View
                  key={id}
                  style={[
                    styles.benchRow,
                    row?.probableHint === "starter" ? styles.benchProbable : null,
                    benchToneStyle(row),
                    benchPickerIndex === index ? styles.benchRowSelected : null,
                  ]}
                  testID={`formation-bench-${index}`}
                >
                  <Text style={styles.benchOrder} numberOfLines={1}>{index + 1}°</Text>
                  {row ? (
                    <View style={[styles.benchPhoto, { borderColor: roleRingColor(role), overflow: "hidden" }]}>
                      <AvatarImage uri={playerAvatarUrl(row.athleteId, row.realTeamName)} style={styles.benchPhoto} size={32} />
                    </View>
                  ) : (
                    <View style={[styles.benchRole, { backgroundColor: roleRingColor(role) }]}>
                      <Text style={styles.benchRoleText}>{role}</Text>
                    </View>
                  )}
                  <View style={styles.benchBody}>
                    <View style={styles.benchNameRow}>
                      <View style={styles.benchNameGroup}>
                        {row ? <BenchRoleDot role={role} testID={`formation-bench-role-${index}`} /> : null}
                        <AthleteName plain athleteId={id} style={styles.benchName} containerStyle={styles.benchNameBox} numberOfLines={1}>
                          {name}
                        </AthleteName>
                      </View>
                      {lockLabel(id) ? <Text style={styles.benchLock}>{lockLabel(id)}</Text> : null}
                      {movedFixtureIds.has(id) ? (
                        <MovedFixtureInfoButton
                          athleteName={name}
                          open={movedInfoId === id}
                          onPress={() => setMovedInfoId(movedInfoId === id ? null : id)}
                          testID={`formation-bench-info-${index}`}
                        />
                      ) : null}
                    </View>
                    <View style={styles.benchMetaRow}>
                      <Text style={styles.meta}>
                        {locked ? "🔒 " : ""}
                        {playerScoreLabel(id) ?? ""}
                      </Text>
                      <EventBadges badges={fantasyBadgesFromBonusMalus(row?.bonusMalus ?? [])} size={11} />
                    </View>
                    {movedFixtureIds.has(id) && movedInfoId === id ? (
                      <MovedFixtureInfoText testID={`formation-bench-info-text-${index}`} />
                    ) : null}
                  </View>
                  {editable && !locked ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Cambia ${name}, ${index + 1}° in panchina`}
                      onPress={() => setBenchPickerIndex(index)}
                      style={styles.benchChange}
                      testID={`formation-bench-change-${index}`}
                    >
                      <Text style={styles.benchChangeLabel}>Cambia</Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
            {tribunaIds.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setShowAllBench((v) => !v)}
                style={styles.moreBench}
                testID="formation-bench-toggle"
              >
                <Text style={styles.meta}>
                  {showAllBench
                    ? "Nascondi la tribuna"
                    : `Altri ${tribunaIds.length} in tribuna: restano fuori`}
                </Text>
                <Text style={styles.link}>{showAllBench ? "Nascondi" : "Mostra"}</Text>
              </Pressable>
            ) : null}
            {showAllBench
              ? tribunaIds.map((id, offset) => {
                  const index = benchActive + offset;
                  const row = roster.find((r) => r.athleteId === id);
                  const name = row?.athleteName ?? id;
                  const role = row?.role ?? "?";
                  return (
                    <View
                      key={id}
                      style={[
                        styles.benchRow,
                        styles.benchOverflow,
                        row?.probableHint === "starter" ? styles.benchProbable : null,
                        benchToneStyle(row),
                      ]}
                      testID={`formation-bench-${index}`}
                    >
                      <Text style={styles.benchOrder} numberOfLines={1}>{index + 1}°</Text>
                      {row ? (
                        <View style={[styles.benchPhoto, { borderColor: roleRingColor(role), overflow: "hidden" }]}>
                          <AvatarImage uri={playerAvatarUrl(row.athleteId, row.realTeamName)} style={styles.benchPhoto} size={32} />
                        </View>
                      ) : (
                        <View style={[styles.benchRole, { backgroundColor: roleRingColor(role) }]}>
                          <Text style={styles.benchRoleText}>{role}</Text>
                        </View>
                      )}
                      <View style={styles.benchBody}>
                        <View style={styles.benchNameRow}>
                          <View style={styles.benchNameGroup}>
                            {row ? <BenchRoleDot role={role} testID={`formation-bench-role-${index}`} /> : null}
                            <AthleteName plain athleteId={id} style={styles.benchName} containerStyle={styles.benchNameBox} numberOfLines={1}>
                              {name}
                            </AthleteName>
                          </View>
                          {lockLabel(id) ? <Text style={styles.benchLock}>{lockLabel(id)}</Text> : null}
                          {movedFixtureIds.has(id) ? (
                            <MovedFixtureInfoButton
                              athleteName={name}
                              open={movedInfoId === id}
                              onPress={() => setMovedInfoId(movedInfoId === id ? null : id)}
                              testID={`formation-bench-info-${index}`}
                            />
                          ) : null}
                        </View>
                        {/* Solo per conoscenza: chi è in tribuna non entra mai nei cambi automatici. */}
                        <View style={styles.benchMetaRow}>
                          <Text style={styles.meta}>
                            tribuna{playerLocked(id) ? " · 🔒" : ""}
                            {playerScoreLabel(id) ? ` · ${playerScoreLabel(id)}` : ""}
                          </Text>
                          <EventBadges badges={fantasyBadgesFromBonusMalus(row?.bonusMalus ?? [])} size={11} />
                        </View>
                        {movedFixtureIds.has(id) && movedInfoId === id ? (
                          <MovedFixtureInfoText testID={`formation-bench-info-text-${index}`} />
                        ) : null}
                      </View>
                      {editable && !playerLocked(id) && !roleQuotaExcessIds.includes(id) ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Cambia ${name}, in tribuna`}
                          onPress={() => setBenchPickerIndex(index)}
                          style={styles.benchChange}
                          testID={`formation-bench-change-${index}`}
                        >
                          <Text style={styles.benchChangeLabel}>Cambia</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })
              : null}
          </View>
        )}

        {actionError ? (
          <Text style={[styles.error, styles.banner]} testID="formation-action-error">
            {actionError}
          </Text>
        ) : null}
        {replacementBanner ? (
          <RosterShortfallBanner
            banner={replacementBanner}
            onChoose={replacement.open}
            testID="formation-replacement-banner"
          />
        ) : null}
        {rosterBlock && !replacementBanner ? (
          <View style={styles.banner} testID="formation-roster-blocked" accessibilityRole="alert">
            <Text style={styles.error}>Non puoi ancora schierare la formazione</Text>
            <Text style={styles.notice}>{rosterBlock}</Text>
          </View>
        ) : null}
        {rosterNotices.length > 0 ? (
          <View style={styles.bannerNotice} testID="formation-roster-notices">
            {rosterNotices.map((message) => (
              <Text key={message} style={styles.notice}>
                • {message}
              </Text>
            ))}
          </View>
        ) : null}
        {evaluation.issues.length > 0 ? (
          <View style={styles.banner}>
            {evaluation.issues.map((issue) => (
              <Text key={`${issue.code}-${issue.message}`} style={styles.error}>
                • {issue.message}
              </Text>
            ))}
            {evaluation.issues.some((issue) => issue.code === "bench_roles_invalid") ? (
              <Pressable
                accessibilityRole="button"
                disabled={busy || !editable}
                onPress={fixActiveBench}
                style={styles.startButton}
                testID="formation-fix-bench"
              >
                <Text style={styles.bestButtonLabel}>Sistema la panchina</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        {actionMessage ? (
          <Text style={[styles.ok, styles.bannerOk]} testID="formation-success">
            {actionMessage}
          </Text>
        ) : null}

        {unsavedChangeCount > 0 ? (
          <View style={styles.unsavedBar} testID="formation-unsaved-bar">
            <Text style={styles.unsavedText}>
              {unsavedChangeCount === 1 ? "1 modifica non salvata" : `${unsavedChangeCount} modifiche non salvate`}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => revertChanges()}
              style={styles.unsavedButton}
              testID="formation-revert"
            >
              <Text style={styles.unsavedButtonLabel}>Annulla modifiche</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Scelta di stile 11: in basso solo «Salva formazione»; le altre azioni (bozza, formazione migliore,
            svuota…) stanno dietro «Altre azioni». A turno concluso, con tutto spento, la barra non si vede. */}
        {actionBarVisible ? (
        <View style={styles.actionBar} testID="formation-action-bar">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={FORMATION_OTHER_ACTIONS_LABEL}
            accessibilityHint="Apre salva bozza, formazione migliore e le altre azioni"
            onPress={() => setToolsOpen(true)}
            style={styles.moreButton}
            testID="formation-tools"
          >
            {pendingAction === "draft" ? (
              <ActivityIndicator size="small" color={colors.foreground} testID="formation-draft-loading" />
            ) : null}
            <Text style={styles.moreText}>{FORMATION_OTHER_ACTIONS_LABEL}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: saveDisabledNow }}
            disabled={saveDisabledNow}
            onPress={() => void save()}
            style={[styles.saveButton, saveDisabledNow ? styles.saveDisabled : null]}
            testID="formation-save"
          >
            {pendingAction === "save" ? (
              <View style={styles.savingRow} testID="formation-save-loading">
                <ActivityIndicator size="small" color={colors.foregroundMuted} />
                <Text style={styles.saveLabelDisabled}>Salvataggio…</Text>
              </View>
            ) : (
              <Text style={saveDisabledNow ? styles.saveLabelDisabled : styles.buttonLabel}>
                {missing > 0 ? missingStartersLabel(missing) : FORMATION_SAVE_LABEL}
              </Text>
            )}
          </Pressable>
        </View>
        ) : null}
        {replacementBanner ? <ReplacementAutoLineupNote /> : null}
      </View>

      <PlayerPickerSheet
        key={pickerIndex ?? "closed"}
        visible={pickerIndex != null && pickerRole != null}
        role={pickerRole ?? "P"}
        slotNumber={(pickerIndex ?? 0) + 1}
        moduleCode={moduleCode}
        candidates={candidates}
        hasCurrent={pickerIndex != null && Boolean(displayStarters[pickerIndex])}
        onPick={(athleteId) => pickerIndex != null && pickPlayer(pickerIndex, athleteId)}
        onClear={() => pickerIndex != null && pickPlayer(pickerIndex, "")}
        onClose={() => setPickerIndex(null)}
      />

      <PlayerPickerSheet
        key={benchPickerIndex ?? "bench-closed"}
        visible={benchPickerIndex != null}
        role={benchPickerRole ?? "C"}
        slotNumber={(benchPickerIndex ?? 0) + 1}
        moduleCode={moduleCode}
        title={
          (benchPickerIndex ?? 0) < benchActive
            ? `Panchina ${(benchPickerIndex ?? 0) + 1}°`
            : "Tribuna"
        }
        subtitle={
          benchQuotaSwaps.size > 0
            ? "Scegli con chi scambiarlo: i primi 10 sono fuori quota, puoi anche far salire chi manca"
            : "Scegli con chi scambiarlo"
        }
        candidates={benchCandidates}
        hasCurrent={false}
        onPick={(athleteId) => benchPickerIndex != null && assignBenchPlayer(benchPickerIndex, athleteId)}
        onClear={() => setBenchPickerIndex(null)}
        onClose={() => setBenchPickerIndex(null)}
      />

      <BottomSheet
        visible={bestSheetOpen}
        title="Applica la formazione migliore"
        onClose={() => setBestSheetOpen(false)}
        testID="formation-best-sheet"
      >
        <View style={styles.toolsBody}>
          <Text style={styles.meta}>Come vuoi comporla? I calciatori già bloccati restano al loro posto.</Text>
          {(
            [
              ["keep_module", "Mantieni il modulo attuale", `Cerco i migliori 11 con il tuo ${moduleCode}.`],
              ["best_module", "Usa il modulo migliore", "Scelgo anche il modulo più forte."],
            ] as const
          ).map(([value, label, hint]) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ selected: bestMode === value }}
              onPress={() => setBestMode(value)}
              style={[styles.tool, bestMode === value ? styles.bestOptionOn : null]}
              testID={`formation-sheet-best-${value}`}
            >
              <Text style={styles.toolTitle}>{label}</Text>
              <Text style={styles.meta}>{hint}</Text>
            </Pressable>
          ))}
          <View style={styles.row}>
            <Pressable style={styles.startButton} onPress={() => setBestSheetOpen(false)} testID="formation-sheet-best-cancel">
              <Text style={styles.bestButtonLabel}>Annulla</Text>
            </Pressable>
            <Pressable
              style={styles.startButton}
              onPress={() => {
                setBestSheetOpen(false);
                void applyBestFormation(bestMode);
              }}
              testID="formation-sheet-best-confirm"
            >
              <Text style={styles.bestButtonLabel}>Applica</Text>
            </Pressable>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={toolsOpen}
        title={FORMATION_OTHER_ACTIONS_LABEL}
        onClose={() => setToolsOpen(false)}
        testID="formation-tools-sheet"
      >
        <ScrollView contentContainerStyle={styles.toolsBody}>
          {canChangeTurn && turns.length > 0 ? (
            <View style={styles.tool} testID="formation-round-tool">
              <Text style={styles.toolTitle}>Cambia turno</Text>
              <OptionPicker
                label="Turno"
                options={turns
                  .map((turn, index) => ({ turn, index }))
                  .filter(({ turn }) => !turn.beforeLeagueCreation)
                  .map(({ turn, index }) => ({
                    value: turn.id,
                    ...formationTurnOption(turn, turnDisplayStates[index] ?? "upcoming", TURN_DISPLAY_LABEL),
                  }))}
                value={selectedRoundId}
                onChange={(roundId) => {
                  setToolsOpen(false);
                  void selectRound(roundId);
                }}
                testID="formation-round"
              />
            </View>
          ) : null}
          {isOperator && teams.length > 0 ? (
            <View style={styles.tool}>
              <Text style={styles.toolTitle}>Schiera per un altro fantallenatore</Text>
              <View style={styles.row}>
                <Pressable
                  hitSlop={HIT_SLOP_CHIP}
                  accessibilityRole="button"
                  disabled={busy || loading}
                  onPress={() => void selectTeam("")}
                  style={[styles.chip, targetTeamId === "" ? styles.chipActive : null]}
                  testID="formation-team-self"
                >
                  {targetTeamId === "" ? <GradientFill /> : null}
                  <Text style={[styles.chipLabel, targetTeamId === "" ? styles.chipLabelActive : null]}>La mia squadra</Text>
                </Pressable>
                {teams.map((team) => (
                  <Pressable
                    hitSlop={HIT_SLOP_CHIP}
                    key={team.id}
                    accessibilityRole="button"
                    disabled={busy || loading}
                    onPress={() => void selectTeam(team.id)}
                    style={[styles.chip, targetTeamId === team.id ? styles.chipActive : null]}
                    testID={`formation-team-${team.id}`}
                  >
                    {targetTeamId === team.id ? <GradientFill /> : null}
                    <Text style={[styles.chipLabel, targetTeamId === team.id ? styles.chipLabelActive : null]}>{team.name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          {context.copyAvailable ? (
            <Pressable
              accessibilityRole="button"
              disabled={toolDisabled || !context.copyAvailable}
              onPress={() => {
                setToolsOpen(false);
                void copyFromPrevious();
              }}
              style={[styles.tool, toolDisabled || !context.copyAvailable ? styles.disabled : null]}
              testID="formation-copy-tool"
            >
              <Text style={styles.toolTitle}>Copia formazione precedente</Text>
              <Text style={styles.meta} testID="formation-previous-hint">
                {context.previousLineup
                  ? `${turnNameOf(context.previousLineup.roundNumber)} · ${context.previousLineup.module}. Viene rivalidata su rosa e disponibilità correnti.`
                  : "Nessuna formazione precedente da copiare."}
              </Text>
            </Pressable>
          ) : null}
          {context.lineup && (context.draft || unsavedChangeCount > 0) ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                setToolsOpen(false);
                void resetToSavedLineup();
              }}
              style={[styles.tool, busy ? styles.disabled : null]}
              testID="formation-reset-tool"
            >
              <Text style={styles.toolTitle}>Ripristina formazione salvata</Text>
              <Text style={styles.meta}>
                Elimina bozza e modifiche e rimette la formazione confermata di questo turno (modulo{" "}
                {context.lineup.module}).
              </Text>
            </Pressable>
          ) : null}
          {/* Con la formazione tutta vuota non c'è nulla da salvare in bozza. */}
          {filledCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              disabled={toolDisabled}
              onPress={() => {
                setToolsOpen(false);
                void saveDraft();
              }}
              style={[styles.tool, toolDisabled ? styles.disabled : null]}
              testID="formation-draft"
            >
              <Text style={styles.toolTitle}>Salva bozza</Text>
              <Text style={styles.meta}>Tiene da parte la formazione senza confermarla: la riprendi quando vuoi.</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            disabled={toolDisabled}
            onPress={() => setBestModalOpen((open) => !open)}
            style={[styles.tool, toolDisabled ? styles.disabled : null]}
            testID="formation-apply-best-tool"
          >
            <Text style={styles.toolTitle}>Applica formazione migliore</Text>
            <Text style={styles.meta}>Sceglie i titolari con il punteggio atteso più alto.</Text>
          </Pressable>
          {bestModalOpen ? (
            <View style={styles.tool} testID="formation-best-choice">
              <Text style={styles.toolTitle}>Come vuoi comporla?</Text>
              <Text style={styles.meta}>I calciatori già bloccati restano al loro posto.</Text>
              {(
                [
                  ["keep_module", "Mantieni il modulo attuale", `Cerco i migliori 11 con il tuo ${moduleCode}.`],
                  ["best_module", "Usa il modulo migliore", "Scelgo anche il modulo più forte."],
                ] as const
              ).map(([value, label, hint]) => (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: bestMode === value }}
                  onPress={() => setBestMode(value)}
                  style={[styles.tool, bestMode === value ? styles.bestOptionOn : null]}
                  testID={`formation-best-${value}`}
                >
                  <Text style={styles.toolTitle}>{label}</Text>
                  <Text style={styles.meta}>{hint}</Text>
                </Pressable>
              ))}
              <View style={styles.row}>
                <Pressable style={styles.startButton} onPress={() => setBestModalOpen(false)} testID="formation-best-cancel">
                  <Text style={styles.bestButtonLabel}>Annulla</Text>
                </Pressable>
                <Pressable
                  style={styles.startButton}
                  onPress={() => {
                    setBestModalOpen(false);
                    setToolsOpen(false);
                    void applyBestFormation(bestMode);
                  }}
                  testID="formation-best-confirm"
                >
                  <Text style={styles.bestButtonLabel}>Applica</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityHint={CLEAR_LINEUP_DESCRIPTION}
            disabled={toolDisabled || nothingToClear}
            onPress={confirmClearLineup}
            style={[styles.tool, styles.toolDanger, toolDisabled || nothingToClear ? styles.disabled : null]}
            testID="formation-clear-tool"
          >
            <Text style={[styles.toolTitle, styles.toolTitleDanger]}>{CLEAR_LINEUP_TITLE}</Text>
            <Text style={styles.meta}>{CLEAR_LINEUP_DESCRIPTION}</Text>
          </Pressable>
          {isAdmin && context.leagueHasAiManager ? (
            <View style={styles.tool} testID="formation-ai-admin">
              <Text style={styles.toolTitle}>Formazioni IA</Text>
              <Text style={styles.meta}>
                Genera automaticamente la formazione delle sole squadre controllate da un fantallenatore IA
                per questo turno. Non tocca mai le formazioni schierate a mano da un umano.
              </Text>
              <View style={styles.row}>
                <Pressable
                  style={[styles.startButton, aiLineupBusy ? styles.disabled : null]}
                  disabled={aiLineupBusy}
                  onPress={() => void runAiLineupsAction(true)}
                  testID="formation-ai-preview"
                >
                  <Text style={styles.buttonSecondaryLabel}>Anteprima</Text>
                </Pressable>
                <Pressable
                  style={[styles.startButton, styles.startButtonPrimary, aiLineupBusy ? styles.disabled : null]}
                  disabled={aiLineupBusy}
                  onPress={() => void runAiLineupsAction(false)}
                  testID="formation-ai-regenerate"
                >
                  <Text style={styles.buttonLabel}>Rigenera</Text>
                </Pressable>
              </View>
              {aiLineupRun ? (
                <View testID="formation-ai-result">
                  <Text style={styles.meta} testID="formation-ai-summary">
                    {aiLineupRun.summary} · {aiLineupRun.algorithmVersion}
                    {aiLineupRun.dryRun ? " (anteprima, non salvata)" : ""}
                  </Text>
                  {aiLineupRun.teams.map((team) => (
                    <Text
                      key={team.fantasyTeamId}
                      style={styles.body}
                      testID={`formation-ai-team-${team.fantasyTeamId}`}
                    >
                      {team.fantasyTeamName || team.fantasyTeamId} —{" "}
                      {AI_OUTCOME_LABEL[team.outcome] ?? team.outcome}
                      {team.starters > 0 ? ` · ${countWithNoun(team.starters, "titolare", "titolari")}` : ""}
                      {team.usedFallback ? " · fallback locale" : ""}
                      {team.message ? ` · ${team.message}` : ""}
                    </Text>
                  ))}
                </View>
              ) : null}
              {aiLineupError ? (
                <Text style={styles.error} testID="formation-ai-error">
                  {aiLineupError}
                </Text>
              ) : null}
            </View>
          ) : null}
          <Text style={styles.meta} testID="formation-moves-hint">
            {tacticalEvaluation.wouldConsume
              ? "Questo salvataggio consumerà 1 mossa tattica."
              : `Questo salvataggio non consuma mosse${
                  unsavedChangeCount === 0
                    ? ""
                    : !context.lineup
                        ? " (è la prima formazione salvata)"
                        : lockedAthleteIds.length === 0
                          ? " (nessuna partita della tua rosa è ancora iniziata)"
                          : ""
                }.`}{" "}
            Le sostituzioni automatiche non consumano mosse. Mosse tattiche: {movesUsed}/{maxMoves} usate — ne
            restano {movesRemaining}.
          </Text>
          <Text style={styles.meta}>
            I calciatori la cui partita è già iniziata restano bloccati anche se l'orario viene rinviato; gli
            altri restano modificabili.
          </Text>
        </ScrollView>
      </BottomSheet>
    </PageContainer>
    </AthleteCardRoundScope>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  content: {
    gap: spacing.sm,
    paddingBottom: spacing.xl,
  },
  statusRow: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: spacing.xs,
  },
  movesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.xs,
  },
  turnTitle: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: "700",
  },
  // Orario del blocco e il «?» delle Domande frequenti accanto (1.4): il testo va a capo, il
  // «?» resta in cima a destra con l'area di tocco di 44px.
  turnTitleRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.xs,
  },
  turnTitleText: {
    flex: 1,
    minWidth: 0,
  },
  turnTitleHelp: {
    marginTop: -spacing.sm,
    marginRight: -spacing.sm,
  },
  movesChip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.brand,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  movesChipDraft: { backgroundColor: colors.brand },
  movesText: { color: colors.foreground, fontSize: typography.fontSize.sm, fontWeight: "600" },
  meta: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  teamName: { color: colors.foregroundMuted, fontWeight: "600" },
  body: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  modules: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  pill: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: 2,
    paddingVertical: 8,
    minHeight: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  pillActive: selectedChipStyle(getActiveColorScheme()),
  pillLocked: { opacity: 0.45 },
  pillText: {
    color: colors.foreground,
    fontWeight: "700",
    fontSize: typography.fontSize.xs,
    textAlign: "center",
  },
  pillTextActive: { color: colors.onBrand },
  progressHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  progressTitle: {
    flexDirection: "row",
    alignItems: "baseline",
    flexShrink: 0,
    gap: 6,
  },
  progressLabel: { color: colors.foreground, fontWeight: "600" },
  progressCount: {
    fontSize: typography.fontSize.xl,
    fontStyle: "italic",
    fontWeight: "800",
    paddingRight: 6,
  },
  progressHint: {
    flex: 1,
    flexShrink: 1,
    textAlign: "right",
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  progressOk: { color: colors[STARTERS_COUNTER_COLOR_TOKEN.complete] },
  // Sotto gli 11 titolari: colore del testo del tema (prima nessun colore, nero sul fondo scuro).
  progressPending: { color: colors[STARTERS_COUNTER_COLOR_TOKEN.incomplete] },
  progressTrack: {
    height: 6,
    borderRadius: 999,
    backgroundColor: colors.border,
    overflow: "hidden",
  },
  progressFill: { height: 6, borderRadius: 999, backgroundColor: colors.brand },
  progressFillOk: { backgroundColor: colors.success },
  startCard: {
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.brand,
    ...cardShape(),
    backgroundColor: colors.backgroundElevated,
    padding: spacing.md,
  },
  startTitle: { color: colors.foreground, fontWeight: "700", fontSize: typography.fontSize.md },
  startRow: {
    flexDirection: "row",
    flexWrap: "nowrap",
    alignItems: "center",
    gap: spacing.xs,
  },
  startButton: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.xs,
  },
  startButtonLabel: {
    color: colors.onBrand,
    fontWeight: "600",
    fontSize: typography.fontSize.sm,
    textAlign: "center",
  },
  startButtonLabelSecondary: {
    color: colors.foreground,
    fontWeight: "600",
    fontSize: typography.fontSize.sm,
    textAlign: "center",
  },
  startButtonPrimary: { backgroundColor: colors.brand, borderColor: colors.brand },
  benchHead: { gap: 2, marginTop: spacing.sm },
  sectionTitle: {
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontStyle: "italic",
    fontWeight: "800",
    textTransform: "uppercase",
  },
  benchList: { gap: spacing.xs },
  benchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.backgroundElevated,
    padding: spacing.sm,
  },
  benchOverflow: { opacity: 0.65 },
  benchProbable: {
    opacity: 1,
    borderColor: colors.success,
    backgroundColor: "rgba(61, 220, 151, 0.16)",
  },
  benchPhoto: { width: 38, height: 38, borderRadius: 19, borderWidth: 3 },
  // Cerchio del ruolo e nome stanno sempre insieme (6.12) e il nome si restringe (una riga); è il tempo al blocco
  // («6g 16:08:12») a scendere sotto, senza restringersi (a 360 dp finiva a un carattere per riga, QA 8/12).
  benchNameRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: spacing.xs, rowGap: 2 },
  benchNameGroup: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 1, minWidth: 0 },
  benchNameBox: { flexShrink: 1, minWidth: 0 },
  benchLock: {
    flexShrink: 0,
    color: colors.foreground,
    fontSize: 11,
    fontWeight: "700",
    backgroundColor: colors.backgroundSubtle,
    borderRadius: 999,
    paddingHorizontal: 6,
    overflow: "hidden",
  },
  benchRowSelected: { borderColor: colors.accent },
  benchOrder: {
    width: 38,
    color: colors.accent,
    fontSize: 15,
    fontStyle: "italic",
    fontWeight: "800",
  },
  benchRole: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  // Come RoleBadge: il fondo è il colore del ruolo del tema, la lettera il suo contrasto
  // (scura nel tema scuro, bianca nel chiaro, dove fondi blu, rosso e ambra sono scuri).
  benchRoleText: { color: colors.accentContrast, fontWeight: "800", fontStyle: "italic" },
  benchBody: { flex: 1, minWidth: 0 },
  benchName: { color: colors.foreground, fontSize: typography.fontSize.md, fontWeight: "700", flexShrink: 1 },
  benchChange: {
    minHeight: 36,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.accent,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  benchChangeLabel: {
    color: colors.onBrand,
    fontWeight: "800",
    fontSize: typography.fontSize.sm,
  },
  moreBench: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  link: { color: colors.accent, fontWeight: "600" },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  chipActive: selectedChipStyle(getActiveColorScheme()),
  chipLabel: { color: colors.foreground, fontSize: typography.fontSize.sm },
  chipLabelActive: { color: colors.onBrand, fontWeight: "600" },
  button: {
    justifyContent: "center",
    minHeight: 44,
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    padding: spacing.sm,
    alignItems: "center",
    marginTop: spacing.sm,
  },
  buttonLabel: { color: colors.onBrand, fontWeight: "600" },
  buttonSecondaryLabel: { color: colors.foreground, fontWeight: "600" },
  disabled: { opacity: 0.5 },
  error: { color: colors.danger },
  ok: { color: colors.success },
  banner: {
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 4,
    overflow: "hidden",
  },
  bannerNotice: {
    borderWidth: 1,
    borderColor: colors.warning,
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: 4,
    overflow: "hidden",
  },
  notice: { color: colors.foreground },
  bannerOk: {
    borderWidth: 1,
    borderColor: colors.success,
    borderRadius: radius.md,
    padding: spacing.sm,
    overflow: "hidden",
  },
  unsavedBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    backgroundColor: colors.backgroundElevated,
    borderWidth: 1,
    borderColor: colors.brand,
    marginTop: spacing.sm,
  },
  unsavedText: { flex: 1, color: colors.foreground, fontSize: 14 },
  unsavedButton: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  unsavedButtonLabel: { color: colors.foreground, fontWeight: "700", fontSize: 14 },
  benchMetaRow: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  savingRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  actionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElevated,
    marginTop: spacing.sm,
  },
  // «Altre azioni»: pulsante secondario con il suo nome (scelta di stile 3 e 11), alto almeno 44 dp.
  moreButton: {
    ...secondaryButtonStyle(),
    minHeight: 48,
    flexDirection: "row",
    gap: spacing.xs,
  },
  moreText: secondaryLabelStyle(),
  saveButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.brand,
    alignItems: "center",
    justifyContent: "center",
  },
  // Spento: testo scuro su fondo chiaro del tema (≥ 4,5:1 in tutti e due i temi), non più bianco su grigio.
  saveDisabled: { ...disabledButtonStyle() },
  saveLabelDisabled: disabledLabelStyle(),
  toolsBody: { gap: spacing.sm, paddingBottom: spacing.md },
  bestButtonLabel: { color: colors.foreground, fontWeight: "700" },
  bestOptionOn: { borderColor: colors.brand, borderWidth: 1.5 },
  tool: {
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
  },
  toolTitle: { color: colors.foreground, fontWeight: "700", fontSize: typography.fontSize.md },
  // «Svuota formazione»: testo rosso su scheda rosso scuro (Rosario, 20/11).
  toolDanger: { borderColor: "rgba(224, 49, 49, 0.55)", backgroundColor: "rgba(224, 49, 49, 0.12)" },
  toolTitleDanger: { color: colors.danger },
}));
