import type {
  FantasyModule,
  FantasyTeamSummary,
  FantasyTurnSummary,
  LineupContext,
  LineupRole,
  LineupRosterPlayer,
  SavedLineup,
} from "@fantappero/contracts";
import {
  APPROVED_MODULES,
  FAQ_HELP,
  blockedModuleCodes,
  playerVoteState,
  BENCH_ACTIVE_SIZE,
  CLEAR_LINEUP_CANCEL_LABEL,
  CLEAR_LINEUP_CONFIRM_BODY,
  CLEAR_LINEUP_CONFIRM_LABEL,
  CLEAR_LINEUP_CONFIRM_POINTS,
  CLEAR_LINEUP_CONFIRM_TITLE,
  CLEAR_LINEUP_DESCRIPTION,
  CLEAR_LINEUP_TITLE,
  MAX_AUTOMATIC_SUBSTITUTIONS,
  MAX_TACTICAL_MOVES,
  approvedModuleCatalog,
  benchAfterStarterPick,
  benchQuotaSwapIds,
  blockingLineupSaveIssue,
  clearLineupKeepingLocked,
  clearLineupSuccessMessage,
  copyPreviousLineup,
  evaluateBenchOrderLock,
  evaluateLineup,
  evaluateProgressiveLock,
  evaluateTacticalMove,
  fantasyBadgesFromBonusMalus,
  formatFantasyPoints,
  formationLineupBench,
  baselineLineupBench,
  athleteLockAt,
  computeCountdown,
  formatCountdown,
  isAthleteKickoffLocked,
  keepStartersForModule,
  layoutFromModule,
  lineupSignature,
  moveBenchToIndex,
  orderBenchForActiveRoles,
  orderedBenchFromRoster,
  PITCH_HALO_LEGEND,
  pitchHaloOf,
  planModuleChange,
  preserveLockedStarters,
  TURN_DISPLAY_LABEL,
  resolveDefaultEuropeanTurn,
  resolveTurnDisplayStates,
  restoreBenchActiveRoles,
  rosterBlockNotice,
  rosterDepartureNotices,
  savedStarterSlotIds,
  slotsFromLineupIds,
  starterTemplate, playerAvatarUrl,
  withoutRoleQuotaExcess,
} from "@fantappero/contracts";
import {
  Button,
  Badge,
  Card,
  CardBody,
  CardHeader,
  FootballPitch,
  LockCountdown,
  Modal,
  PageContainer,
  Select,
  UiStatePanel,
  roleBadgeVariant,
  useToast,
  type PitchPlayer,
  EventBadges,
} from "@fantappero/ui";
import { LeagueBreadcrumb } from "../components/PageBreadcrumbs";
import { useAthleteCard } from "../athletes/AthleteCard";
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fetchFantasyTeams,
  fetchFantasyTurns,
  fetchMyLineup,
  applyBestLineup,
  copyPreviousLineupToDraft,
  discardLineupDraft,
  saveLineupDraft,
  saveMyLineup,
} from "../api/leagues";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { FaqHelpButton } from "../components/FaqHelpButton";
import { MovedFixtureInfo } from "../movedFixtures/MovedFixtureInfo";
import { MovedFixturesMemberNotice } from "../movedFixtures/MovedFixturesMemberNotice";
import { movedFixtureAthleteIds, withMovedFixtureBlocked } from "../movedFixtures/unavailableReasons";
import { athleteCardFooter, doubtNoteText, isProbableDoubt, italianAbsenceText, leagueTurnName } from "@fantappero/contracts";
import { useLockCountdown } from "../matchday/useLockCountdown";
import { useTradeReplacement } from "../market/TradeReplacementContext";
import {
  ReplacementAutoLineupNote,
  RosterShortfallBanner,
} from "../market/TradeShortfallNotice";
import { useLocation } from "../router/simpleRouter";
import { parseWireframeStateFromSearch } from "../wireframes/useWireframeState";
import { MOVES_DOCK_GAP, movesDockTop, stickyChromeBottom } from "./movesDockOffset";

/** Spazio che resta fra la scelta del «Modulo» e la barra delle azioni quando la pagina la porta sopra la barra. */
const MODULE_ROW_BAR_GAP = 16;
// Fondo della radice dell'osservatore della barra delle mosse molto sotto lo schermo: con un salto in cima
// (tasto Home) la riga passa da «sopra la fascia» a «visibile» e la barra sparisce (QA 12/12, voce 6.18).
const MOVES_ROOT_BOTTOM_MARGIN = 100_000;

const ROLE_LABEL: Record<LineupRole, string> = {
  P: "Portiere",
  D: "Difensore",
  C: "Centrocampista",
  A: "Attaccante",
};

const DEMO_ROSTER: LineupRosterPlayer[] = [
  {
    athleteId: "p1",
    athleteName: "Maignan",
    role: "P",
    slotIndex: 0,
    locked: true,
    lockLatched: true,
    kickoffAt: "2026-08-16T16:00:00.000Z",
    fixtureStatus: "PST",
  },
  { athleteId: "p2", athleteName: "Meret", role: "P", slotIndex: 1, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "p3", athleteName: "Donnarumma", role: "P", slotIndex: 2, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "d1", athleteName: "Bastoni", role: "D", slotIndex: 3, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "d2", athleteName: "Di Lorenzo", role: "D", slotIndex: 4, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "d3", athleteName: "Bremer", role: "D", slotIndex: 5, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "d4", athleteName: "Dumfries", role: "D", slotIndex: 6, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  {
    athleteId: "d5",
    athleteName: "Acerbi",
    role: "D",
    slotIndex: 7,
    locked: true,
    kickoffAt: "2026-08-15T14:00:00.000Z",
    fixtureStatus: "1H",
  },
  { athleteId: "c1", athleteName: "Barella", role: "C", slotIndex: 8, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "c2", athleteName: "Koopmeiners", role: "C", slotIndex: 9, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "c3", athleteName: "McTominay", role: "C", slotIndex: 10, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "c4", athleteName: "Tonali", role: "C", slotIndex: 11, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  {
    athleteId: "a1",
    athleteName: "Martinez",
    role: "A",
    slotIndex: 12,
    locked: false,
    kickoffAt: "2026-08-15T18:30:00.000Z",
    probableHint: "starter",
  },
  { athleteId: "a2", athleteName: "Lookman", role: "A", slotIndex: 13, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  { athleteId: "a3", athleteName: "Leao", role: "A", slotIndex: 14, locked: false, kickoffAt: "2026-08-15T18:30:00.000Z" },
  {
    athleteId: "a4",
    athleteName: "Vlahovic",
    role: "A",
    slotIndex: 15,
    locked: false,
    kickoffAt: "2026-08-15T18:30:00.000Z",
    probableHint: "starter",
  },
  {
    athleteId: "c5",
    athleteName: "Locatelli",
    role: "C",
    slotIndex: 16,
    locked: false,
    kickoffAt: "2026-08-15T18:30:00.000Z",
    probableHint: "starter",
  },
];

const DEMO_STARTERS = ["p1", "d1", "d2", "d3", "d4", "c1", "c2", "c3", "a1", "a2", "a3"];

const DEMO_LINEUP: SavedLineup = {
  id: "lineup-demo",
  module: "4-3-3",
  revision: 1,
  submittedAt: "2026-08-14T10:00:00.000Z",
  systemGeneratedAi: false,
  aiAlgorithmVersion: null,
  aiDecidedAt: null,
  starters: DEMO_STARTERS.map((athleteId, index) => {
    const player = DEMO_ROSTER.find((row) => row.athleteId === athleteId);
    return {
      athleteId,
      athleteName: player?.athleteName ?? athleteId,
      role: (player?.role ?? "A") as LineupRole,
      slotKind: "starter" as const,
      sortOrder: index,
    };
  }),
  bench: ["p2", "p3", "d5", "c4", "a4", "c5"].map((athleteId, index) => {
    const player = DEMO_ROSTER.find((row) => row.athleteId === athleteId);
    return {
      athleteId,
      athleteName: player?.athleteName ?? athleteId,
      role: (player?.role ?? "P") as LineupRole,
      slotKind: "bench" as const,
      sortOrder: index,
    };
  }),
};

const DEMO_CONTEXT: LineupContext = {
  leagueId: "lega-demo",
  roundId: "turn-demo-2",
  roundNumber: 2,
  kind: "weekend",
  cutoffAt: "2026-08-15T16:00:00.000Z",
  status: "open",
  effectiveStatus: "open",
  modificationAllowed: true,
  lineupLockMarginMinutes: 15,
  serverNow: "2026-08-15T14:05:00.000Z",
  maxAutomaticSubstitutions: MAX_AUTOMATIC_SUBSTITUTIONS,
  maxTacticalMoves: MAX_TACTICAL_MOVES,
  tacticalMovesUsed: 0,
  tacticalMovesRemaining: MAX_TACTICAL_MOVES,
  tacticalMoves: [],
  modules: approvedModuleCatalog(),
  roster: DEMO_ROSTER,
  lineup: DEMO_LINEUP,
  previousLineup: {
    roundId: "turn-demo-1",
    roundNumber: 1,
    module: "4-3-3",
    starters: DEMO_LINEUP.starters,
    bench: DEMO_LINEUP.bench,
  },
  draft: null,
  copyAvailable: true,
  copyIssues: [],
  issues: [],
};

const DEMO_TURNS: FantasyTurnSummary[] = [
  {
    id: "turn-demo-2",
    leagueId: "lega-demo",
    number: 2,
    kind: "weekend",
    windowStartAt: "2026-08-14T22:00:00.000Z",
    windowEndAt: "2026-08-18T22:00:00.000Z",
    opensAt: null,
    closesAt: null,
    cutoffAt: "2026-08-15T16:00:00.000Z",
    status: "open",
    effectiveStatus: "open",
    skipReason: null,
    fixtureCount: 2,
    generatedAt: "2026-08-12T08:00:00.000Z",
    modificationAllowed: false,
    matchStatus: "scheduled",
  },
];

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

function playerName(roster: LineupRosterPlayer[], athleteId: string): string {
  return roster.find((row) => row.athleteId === athleteId)?.athleteName ?? athleteId;
}

function playerRole(roster: LineupRosterPlayer[], athleteId: string): LineupRole | null {
  return roster.find((row) => row.athleteId === athleteId)?.role ?? null;
}

function playerPhotoUrl(roster: LineupRosterPlayer[], athleteId: string): string | null {
  const row = roster.find((entry) => entry.athleteId === athleteId);
  return row ? playerAvatarUrl(athleteId, row.realTeamName) : null;
}

/** `"7.5"`, `"7.5 LIVE"` mentre la partita reale è in corso, o `null` se non ancora giocata. */
function playerScoreLabel(roster: LineupRosterPlayer[], athleteId: string): string | null {
  const player = roster.find((row) => row.athleteId === athleteId);
  if (!player) {
    return null;
  }
  if (player.fantasyScore == null) {
    return playerIsSv(player) ? "S.V." : null;
  }
  const base = formatFantasyPoints(player.fantasyScore);
  return player.fixtureStatusLabel === "LIVE" ? `${base} LIVE` : base;
}

/** Titolare senza voto a partita finita: grigio neutro fisso (non lampeggia). */
function playerIsSv(player: LineupRosterPlayer): boolean {
  return player.fantasyScore == null && player.fixtureStatusLabel === "Terminata";
}

function probableMark(roster: LineupRosterPlayer[], athleteId: string): string {
  const player = roster.find((row) => row.athleteId === athleteId);
  if (!player) {
    return "";
  }
  if (isProbableDoubt(player)) {
    return " · in dubbio";
  }
  if (player.selectionBlocked || player.probableHint === "unavailable") {
    return " · indisponibile";
  }
  if (player.probableHint === "starter") {
    return " · titolare probabile";
  }
  if (player.probableHint === "bench") {
    return " · panchina probabile";
  }
  return "";
}

type ProbableState = "starter" | "bench" | "expelled" | "unavailable" | "doubt" | null;

function probableState(roster: LineupRosterPlayer[], athleteId: string): ProbableState {
  const player = roster.find((row) => row.athleteId === athleteId);
  if (!player) {
    return null;
  }
  // «In dubbio» (1.5): arancione e selezionabile, prima del grigio che vede l'app 1.4.
  if (isProbableDoubt(player)) {
    return "doubt";
  }
  if (player.probableHint === "unavailable" || player.selectionBlocked) {
    return player.probableAbsence === "suspended" ? "expelled" : "unavailable";
  }
  if (player.probableHint === "starter") {
    return "starter";
  }
  return player.probableHint === "bench" ? "bench" : null;
}

function playerBlocked(roster: LineupRosterPlayer[], athleteId: string): boolean {
  return roster.some(
    (row) =>
      row.athleteId === athleteId &&
      (row.selectionBlocked === true ||
        row.exceedsRoleQuota === true ||
        row.probableAbsence === "suspended"),
  );
}

function playerBadges(roster: LineupRosterPlayer[], athleteId: string) {
  const player = roster.find((row) => row.athleteId === athleteId);
  return fantasyBadgesFromBonusMalus(player?.bonusMalus ?? []);
}

function playerLocked(
  roster: LineupRosterPlayer[],
  athleteId: string,
  now: Date,
  marginMinutes = 0,
): boolean {
  const player = roster.find((row) => row.athleteId === athleteId);
  if (!player) {
    return false;
  }
  return (
    player.locked === true ||
    isAthleteKickoffLocked(now, player.kickoffAt, player.fixtureStatus, player.lockLatched, marginMinutes)
  );
}

const KICKOFF_LOCK_MESSAGE =
  "Uno o più calciatori non sono più modificabili: la loro partita è già iniziata.";

const MODULE_CHANGE_FALLBACK_MESSAGE =
  "Non è stato possibile scegliere i migliori per il nuovo modulo: ho tenuto i giocatori compatibili.";

/**
 * Rifiuti previsti della formazione migliore: rosa insufficiente (o non ancora validata) e turno
 * non modificabile. Non sono guasti: al cambio modulo si tengono i compatibili senza errore.
 * Stesso elenco dell'app (`apps/mobile/src/screens/formation/moduleChange.ts`).
 */
const BEST_LINEUP_EXPECTED_REFUSALS: ReadonlySet<string> = new Set([
  "ai_lineup_incomplete",
  "roster_not_validated",
  "turn_not_open",
  "turn_skipped",
  "turn_modification_closed",
]);

/**
 * Messaggio quando al cambio modulo la formazione migliore non arriva: per un errore vero il
 * messaggio breve; per «mancano disponibili» (`ai_lineup_incomplete`) quello del server, che dice
 * quanti disponibili mancano per ruolo (gli indisponibili non entrano titolari, 28/11); niente
 * per gli altri rifiuti previsti. Stessa regola dell'app (`moduleChange.ts`).
 */
function moduleChangeFallbackNotice(error: unknown): string | null {
  const code =
    error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : null;
  if (code === "ai_lineup_incomplete") {
    return error instanceof Error && error.message ? error.message : null;
  }
  return code && BEST_LINEUP_EXPECTED_REFUSALS.has(code) ? null : MODULE_CHANGE_FALLBACK_MESSAGE;
}

const AUTO_RESOLUTION_MESSAGE: Record<"draft" | "previous_round" | "zero_fallback", string> = {
  draft: "Non avevi confermato una formazione: è stata usata automaticamente la bozza salvata.",
  previous_round:
    "Non avevi schierato una formazione né una bozza: è stata riproposta l'ultima formazione valida.",
  zero_fallback:
    "Nessuna formazione disponibile per questo turno: il punteggio fantasy è stato impostato a 0.",
};

type StarterSlotOption = {
  value: string;
  label: string;
  name?: string;
  tone?: ProbableState;
  locked?: boolean;
  countdown?: string | null;
  note?: string | null;
  /** Non inseribile perché la partita del suo club è stata spostata fuori dal turno: ha la «i». */
  movedFixture?: boolean;
};

function StarterSlotField({
  label,
  role,
  value,
  options,
  disabled,
  hint,
  testId,
  placeholder,
  onSelect,
  name,
  tone,
  countdown,
  locked,
  movedFixture,
  openRequest,
  onOpenRequestHandled,
}: {
  label: string;
  role: LineupRole;
  value: string;
  options: StarterSlotOption[];
  disabled: boolean;
  hint?: string;
  testId: string;
  placeholder: string;
  onSelect: (athleteId: string) => void;
  name?: string;
  tone?: ProbableState;
  countdown?: string | null;
  locked?: boolean;
  /** Il giocatore nello slot ha la partita spostata fuori dal turno: «i» accanto alla riga. */
  movedFixture?: boolean;
  /** «Sostituisci in formazione» dalla scheda del giocatore: apre l'elenco di questo slot. */
  openRequest?: boolean;
  onOpenRequestHandled?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!openRequest) {
      return;
    }
    if (!disabled && !locked) {
      setOpen(true);
      rowRef.current?.scrollIntoView?.({ block: "center" });
    }
    onOpenRequestHandled?.();
  }, [openRequest, disabled, locked, onOpenRequestHandled]);
  const selected = options.find((option) => option.value === value);
  const displayLabel = selected?.label || placeholder;
  const toneClass = tone ? ` fa-starter-row--${tone}` : "";

  return (
    <div className="fa-field fa-starter-field" ref={rowRef}>
      <MovedFixtureInfo show={movedFixture === true} athleteName={name ?? displayLabel} testId={testId}>
        <button
          type="button"
          className={`fa-starter-row${toneClass}${locked ? " fa-starter-row--locked" : ""}`}
          data-testid={testId}
          disabled={disabled || locked}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-label={`${label}: ${displayLabel}`}
          title={locked ? hint : undefined}
          onClick={() => {
            if (!disabled && !locked) {
              setOpen((current) => !current);
            }
          }}
        >
          <Badge variant={roleBadgeVariant(role)}>{role}</Badge>
          <strong className="fa-starter-row__name">{name || placeholder}</strong>
          <span className="fa-starter-row__a11y">{displayLabel}</span>
          {countdown ? <span className="fa-starter-row__count">{countdown}</span> : null}
          {locked ? (
            <span className="fa-starter-row__lock" role="img" aria-label="Bloccato">
              🔒
            </span>
          ) : (
            <span className="fa-starter-row__chev" aria-hidden="true">
              ▾
            </span>
          )}
        </button>
      </MovedFixtureInfo>
      {open && !disabled ? (
        <ul className="fa-starter-slot__list" role="listbox" data-testid={`${testId}-options`}>
          {options.map((option) => (
            <li key={option.value}>
              <MovedFixtureInfo
                show={option.movedFixture === true}
                athleteName={option.name ?? option.label}
                testId={`${testId}-option-${option.value}`}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className={`fa-starter-slot__option fa-starter-row${option.tone ? ` fa-starter-row--${option.tone}` : ""}${option.locked ? " fa-starter-row--locked" : ""}`}
                  data-testid={`${testId}-option-${option.value}`}
                  disabled={option.locked && option.value !== value}
                  onClick={() => {
                    setOpen(false);
                    onSelect(option.value);
                  }}
                >
                  <strong className="fa-starter-row__name">{option.name ?? option.label}</strong>
                  <span className="fa-starter-row__a11y">{option.label}</span>
                  {option.note || option.countdown ? (
                    <span className="fa-starter-row__meta">
                      {option.note ? <span className="fa-starter-row__tag">{option.note}</span> : null}
                      {option.countdown ? <span className="fa-starter-row__count">{option.countdown}</span> : null}
                    </span>
                  ) : null}
                  {option.locked ? (
                    <span className="fa-starter-row__lock" role="img" aria-label="Bloccato">
                      🔒
                    </span>
                  ) : option.value === value ? (
                    <span className="fa-starter-row__chev" aria-hidden="true">
                      ✓
                    </span>
                  ) : null}
                </button>
              </MovedFixtureInfo>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function BenchOrderRow({
  athleteId,
  index,
  canEnter,
  name,
  role,
  locked,
  disabled,
  options,
  onMove,
  choices,
  onAssign,
  scoreLabel,
  probable,
  state,
  lockCountdown,
  badges = [],
  movedFixture = false,
}: {
  athleteId: string;
  index: number;
  canEnter: boolean;
  name: string;
  role: LineupRole | null;
  locked: boolean;
  disabled: boolean;
  options: Array<{ value: string; label: string; disabled: boolean }>;
  onMove: (target: number) => void;
  choices: Array<{
    athleteId: string;
    name: string;
    plainName?: string;
    note?: string;
    tone?: ProbableState;
    countdown?: string | null;
    role: LineupRole | null;
    disabled?: boolean;
    /** Ha la partita spostata fuori dal turno: «i» accanto al nome. */
    movedFixture?: boolean;
  }>;
  onAssign: (athleteId: string) => void;
  scoreLabel?: string | null;
  probable?: boolean;
  state?: ProbableState;
  lockCountdown?: string | null;
  /** Bonus e malus del turno, solo per conoscenza (anche in tribuna). */
  badges?: ReturnType<typeof playerBadges>;
  /** Il giocatore in questo posto ha la partita spostata fuori dal turno: «i» accanto alla riga. */
  movedFixture?: boolean;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const tone: ProbableState = state ?? (probable ? "starter" : null);
  const toneClass = tone ? ` fa-starter-row--${tone}` : "";

  return (
    <li
      key={athleteId}
      className={[
        "fa-bench-order__row",
        canEnter ? "" : "fa-bench-order__row--overflow",
        probable ? "fa-bench-order__row--probable" : "",
        state === "bench" || state === "expelled" || state === "unavailable" || state === "doubt"
          ? `fa-bench-order__row--${state}`
          : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="fa-bench-order__position">
        <Select
          className="fa-bench-order__select"
          aria-label={`Ordine di ingresso di ${name}`}
          value={String(index)}
          disabled={disabled}
          options={options}
          onChange={(event) => onMove(Number(event.target.value))}
          data-testid={`formation-bench-position-${index}`}
        />
      </span>
      <span className="fa-bench-order__number" aria-hidden="true">
        {index + 1}°
      </span>
      <div className="fa-field fa-starter-field fa-bench-order__main">
        <MovedFixtureInfo show={movedFixture} athleteName={name} testId={`formation-bench-${index}`}>
          <button
            type="button"
            className={`fa-starter-row${toneClass}${locked ? " fa-starter-row--locked" : ""}`}
            disabled={disabled || locked}
            aria-expanded={pickerOpen}
            aria-label={`Cambia ${name}, ${index + 1}° in panchina`}
            data-testid={`formation-bench-change-${index}`}
            onClick={() => setPickerOpen((open) => !open)}
          >
            <Badge variant={roleBadgeVariant(role)}>{role ?? "?"}</Badge>
            <strong className="fa-starter-row__name">{name}</strong>
            {lockCountdown ? <span className="fa-starter-row__count fa-bench-order__lock">{lockCountdown}</span> : null}
            {scoreLabel ? (
              <strong className="fa-starter-row__count" data-testid={`formation-bench-score-${athleteId}`}>
                {scoreLabel}
              </strong>
            ) : null}
            <EventBadges badges={badges} size={12} />
            {locked ? (
              <span className="fa-starter-row__lock" role="img" aria-label="Bloccato">
                🔒
              </span>
            ) : (
              <span className="fa-starter-row__chev" aria-hidden="true">
                ▾
              </span>
            )}
          </button>
        </MovedFixtureInfo>
        {pickerOpen && !disabled && !locked ? (
          <ul
            className="fa-starter-slot__list"
            role="listbox"
            data-testid={`formation-bench-picker-${index}`}
          >
            {choices.length === 0 ? (
              <li className="fa-bench-picker__empty">Nessun calciatore dello stesso ruolo disponibile.</li>
            ) : (
              choices.map((choice) => (
                <li key={choice.athleteId}>
                  <MovedFixtureInfo
                    show={choice.movedFixture === true}
                    athleteName={choice.plainName ?? choice.name}
                    testId={`formation-bench-pick-${index}-${choice.athleteId}`}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={choice.athleteId === athleteId}
                      className={`fa-starter-slot__option fa-starter-row${choice.tone ? ` fa-starter-row--${choice.tone}` : ""}`}
                      disabled={choice.disabled && choice.athleteId !== athleteId}
                      data-testid={`formation-bench-pick-${index}-${choice.athleteId}`}
                      onClick={() => {
                        if (choice.disabled && choice.athleteId !== athleteId) {
                          return;
                        }
                        setPickerOpen(false);
                        onAssign(choice.athleteId);
                      }}
                    >
                      <strong className="fa-starter-row__name">{choice.plainName ?? choice.name}</strong>
                      <span className="fa-starter-row__a11y">{choice.name}</span>
                      {choice.note || choice.countdown ? (
                        <span className="fa-starter-row__meta">
                          {choice.note ? <span className="fa-starter-row__tag">{choice.note}</span> : null}
                          {choice.countdown ? <span className="fa-starter-row__count">{choice.countdown}</span> : null}
                        </span>
                      ) : null}
                    </button>
                  </MovedFixtureInfo>
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

/** Formazione: copia precedente, bozza e tre mosse tattiche (EP06-05 / EP06-06). */
export function FormationPage() {
  const { isDemoMode, activeLeagueId, can } = useAuth();
  const athleteCard = useAthleteCard();
  const [replaceSlot, setReplaceSlot] = useState<number | null>(null);
  const clearReplaceSlot = useCallback(() => setReplaceSlot(null), []);
  const { search } = useLocation();
  const demoState = isDemoMode ? parseWireframeStateFromSearch(search) : null;
  const canView = can(["roster:view"]);
  const canEdit = can(["roster:edit"]);
  const isOperator = can(["global:operate"]);
  const { push: pushToast } = useToast();
  // 1.5: sostituto da scegliere dopo uno scambio che ha lasciato la rosa corta.
  const replacement = useTradeReplacement();
  const { countdown, refetch: refetchCountdown } = useLockCountdown(
    !isDemoMode ? activeLeagueId : null,
  );
  const [lockNow, setLockNow] = useState(() =>
    isDemoMode && demoState === "success" ? new Date(DEMO_CONTEXT.serverNow ?? Date.now()) : new Date(),
  );
  useEffect(() => {
    const timer = window.setInterval(() => setLockNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const [turns, setTurns] = useState<FantasyTurnSummary[]>(() =>
    isDemoMode && demoState === "success" ? DEMO_TURNS : [],
  );
  // Menù «Turno» per cambiare turno: lo stato mostrato in Turni, non lo stato interno del ciclo
  // di vita (`effectiveStatus`), che resta «scheduled» per i turni nati dopo le loro partite e
  // li faceva leggere «(Programmato)» anche già giocati. Come «Cambia turno» dell'app (M3, 22/11).
  const turnDisplayStates = useMemo(() => resolveTurnDisplayStates(turns, lockNow), [turns, lockNow]);
  const [teams, setTeams] = useState<FantasyTeamSummary[]>([]);
  /** Vuoto = la propria formazione. Un operatore può schierare al posto di un altro fantallenatore (EP-operatore-test). */
  const [targetTeamId, setTargetTeamId] = useState("");
  const targetTeamIdRef = useRef("");
  /** Le risposte più vecchie (doppio mount in dev, cambio allenatore a caricamento ancora in corso) non devono riscrivere la formazione appena scelta. */
  const lineupRequest = useRef(0);
  const [selectedRoundId, setSelectedRoundId] = useState(() =>
    isDemoMode && demoState === "success" ? DEMO_CONTEXT.roundId : "",
  );
  const [context, setContext] = useState<LineupContext | null>(() =>
    isDemoMode && demoState === "success" ? DEMO_CONTEXT : null,
  );
  const [moduleCode, setModuleCode] = useState<FantasyModule>("4-3-3");
  const [starterIds, setStarterIds] = useState<string[]>(() =>
    isDemoMode && demoState === "success" ? [...DEMO_STARTERS] : starterTemplate("4-3-3").map(() => ""),
  );
  const [benchIds, setBenchIds] = useState<string[]>(() =>
    isDemoMode && demoState === "success" ? DEMO_LINEUP.bench.map((player) => player.athleteId) : [],
  );
  const [loading, setLoading] = useState(() => (isDemoMode ? demoState === "loading" : true));
  const [busy, setBusy] = useState(false);
  /** Quale salvataggio è in corso: mostra il caricamento sul tasto giusto. */
  const [pendingAction, setPendingAction] = useState<"save" | "draft" | "reset" | null>(null);
  const [bestModalOpen, setBestModalOpen] = useState(false);
  const [bestMode, setBestMode] = useState<"keep_module" | "best_module">("keep_module");
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(() =>
    isDemoMode && demoState === "error" ? "Impossibile caricare la formazione (demo)." : null,
  );

  const showForbidden = useMemo(() => {
    if (isDemoMode && demoState === "forbidden") {
      return true;
    }
    return !canView;
  }, [canView, demoState, isDemoMode]);

  // Giocatori non inseribili perché la partita del loro club è stata spostata fuori dal turno (scelta
  // «Escludi quei giocatori»): per la pagina contano come `selectionBlocked` (giocatore spento) e
  // hanno la «i» che spiega perché.
  const movedFixtureIds = movedFixtureAthleteIds(context);
  const roster = withMovedFixtureBlocked(context?.roster ?? [], movedFixtureIds);
  const lockMarginMinutes = context?.lineupLockMarginMinutes ?? 0;
  const template = starterTemplate(moduleCode);
  const clock = context?.serverNow ? new Date(context.serverNow) : new Date();
  // Solo la bozza/stato mostrato a schermo: mai concatenato con
  // `context.lineup.starters` (l'ultima formazione confermata), che può
  // legittimamente differire dalla bozza (es. dopo "Applica formazione
  // migliore") e riservare un bloccato in uno slot diverso da quello già
  // corretto assegnato dal server — duplicando o svuotando uno slot.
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
    isBlocked: (athleteId) => playerBlocked(roster, athleteId),
  });
  const roleQuotaExcessIds = roster
    .filter((row) => row.exceedsRoleQuota === true && !displayStarters.includes(row.athleteId))
    .map((row) => row.athleteId);
  // Chi è in esubero si vede ancora in fondo alla tribuna, ma non si sposta e non si salva.
  const displayBench = [...lineupBench, ...roleQuotaExcessIds];
  const roleByAthleteId: Record<string, string | null | undefined> = Object.fromEntries(
    roster.map((row) => [row.athleteId, row.role]),
  );
  const lockedAthleteIds = roster
    .filter((row) => playerLocked(roster, row.athleteId, clock, lockMarginMinutes))
    .map((row) => row.athleteId);

  // Ruolo con cui il calciatore è stato effettivamente schierato nella
  // formazione confermata. Per chi è già bloccato vale questo, non il ruolo
  // ricalcolato oggi dal listone: una riclassificazione a stagione in corso
  // non deve invalidare a posteriori una formazione legittima che ormai non
  // è più modificabile. Stessa regola applicata dal server
  // (`FantasyLineupService._validation_roles`).
  const fieldedRoleById = new Map<string, LineupRole>(
    [...(context?.lineup?.starters ?? []), ...(context?.lineup?.bench ?? [])].map((player) => [
      player.athleteId,
      player.role,
    ]),
  );
  const lockedSet = new Set(lockedAthleteIds);
  const validationRole = (athleteId: string): LineupRole | null =>
    (lockedSet.has(athleteId) ? fieldedRoleById.get(athleteId) : undefined) ??
    playerRole(roster, athleteId);

  // Sulla panchina che si salva, senza chi è in esubero in fondo alla tribuna: non si può
  // spostare e il server non lo conta nella quota dei primi 10 (prima la pagina chiedeva un
  // attaccante in più che non si poteva schierare). Se fosse titolare (formazione salvata prima),
  // il motivo con il nome lo dà il server.
  const lineupBenchPlayers = lineupBench.map((athleteId) => ({
    athleteId,
    role: validationRole(athleteId),
  }));
  // Chi di sicuro non prende il voto non alza la quota dei primi 10, come sul server (20/11).
  const unfieldableIds = roster.filter((row) => row.selectionBlocked === true).map((row) => row.athleteId);
  const clientEvaluation = evaluateLineup({
    module: moduleCode,
    starters: displayStarters.filter(Boolean).map((athleteId) => ({
      athleteId,
      role: validationRole(athleteId),
    })),
    bench: lineupBenchPlayers,
    rosterAthleteIds: roster
      .map((row) => row.athleteId)
      .filter((athleteId) => !roleQuotaExcessIds.includes(athleteId)),
    unfieldableAthleteIds: unfieldableIds,
  });
  // «Svuota formazione»: che cosa resterebbe (i bloccati) e la panchina nell'ordine della rosa.
  // Se è uguale a quella mostrata non c'è niente da svuotare e il tasto è spento.
  const clearedLineup = clearLineupKeepingLocked({
    starterIds: displayStarters,
    benchIds: lineupBench,
    rosterAthleteIds: withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
    lockedAthleteIds,
    roleByAthleteId: Object.fromEntries(roster.map((row) => [row.athleteId, validationRole(row.athleteId)])),
    unavailableAthleteIds: roster.filter((row) => playerBlocked(roster, row.athleteId)).map((row) => row.athleteId),
    unfieldableAthleteIds: unfieldableIds,
  });
  const nothingToClear =
    lineupSignature({ module: moduleCode, starterIds: clearedLineup.starterIds, benchIds: clearedLineup.benchIds }) ===
    lineupSignature({ module: moduleCode, starterIds: displayStarters, benchIds: lineupBench });
  // Chi non è più in rosa è stato tolto dalla formazione dal server: si dice chi (QA 19/11).
  const rosterNotices = rosterDepartureNotices(context?.issues);
  // Rosa che non può schierare (es. 34/35 dopo uno scambio 2 per 1): il server dice perché.
  const rosterBlock = rosterBlockNotice(context?.issues);
  // La mia squadra (non quella scelta dall'operatore) deve scegliere il sostituto di uno scambio.
  const replacementBanner = !targetTeamId ? replacement.banner : null;
  const maxMoves = context?.maxTacticalMoves ?? MAX_TACTICAL_MOVES;
  const movesUsed = context?.tacticalMovesUsed ?? 0;
  // Mosse finite: ogni altro cambio verrebbe rifiutato, quindi la formazione non si tocca più.
  const movesExhausted = Boolean(context?.lineup) && movesUsed >= maxMoves;
  const canModify = Boolean(context?.modificationAllowed) && canEdit && !movesExhausted;
  // Panchina di partenza per contare le mosse: la formazione CONFERMATA passata dallo stesso percorso di quella
  // mostrata (`baselineLineupBench`, come per «modifiche non salvate»). La panchina salvata «grezza» non ha tutta la
  // rosa nell'ordine mostrato, e un editor intatto sembrava già una mossa («Mossa in bozza → 1/3» senza toccare
  // niente, turno bloccato, verifica del 2/12).
  const confirmedStarterIds = context?.lineup?.starters.map((player) => player.athleteId) ?? [];
  const confirmedBaselineBench = baselineLineupBench({
    rosterAthleteIds: withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
    starterIds: confirmedStarterIds,
    savedBench,
    isBlocked: (athleteId) => playerBlocked(roster, athleteId),
  });
  const tacticalEvaluation = evaluateTacticalMove({
    hasSavedLineup: Boolean(context?.lineup),
    anyAthleteLocked: lockedAthleteIds.length > 0,
    movesUsed,
    proposedModule: moduleCode,
    proposedStarterIds: displayStarters,
    proposedBenchIds: lineupBench,
    previousModule: context?.lineup?.module,
    previousStarterIds: confirmedStarterIds,
    previousBenchIds: confirmedBaselineBench,
    maximum: maxMoves,
  });
  // Mosse *già usate*, non un'anteprima di quante ne resterebbero dopo un
  // salvataggio non ancora avvenuto.
  const movesRemaining = context?.tacticalMovesRemaining ?? maxMoves - movesUsed;

  // La barra delle azioni sta fissa in fondo allo schermo: se ne misura l'altezza e la si passa al CSS
  // (`--fa-formation-bar-h`), che la usa come `scroll-padding-bottom` della pagina. Così il «Modulo» e il
  // resto, quando ci si arriva con Tab o con un link, si fermano sopra la barra invece di restarle sotto (1/12).
  const [actionsBar, setActionsBar] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const bar = actionsBar;
    if (!bar) {
      return;
    }
    const root = document.documentElement;
    const publish = () => root.style.setProperty("--fa-formation-bar-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(bar);
    window.addEventListener("resize", publish);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", publish);
      root.style.removeProperty("--fa-formation-bar-h");
    };
  }, [actionsBar]);

  // «Altre azioni» (Stile n. 11): le azioni meno usate (salva bozza, formazione migliore, svuota, …) stanno in un
  // piccolo menù sopra «Salva formazione», uguale a 390, 768 e 1280 px. Tastiera: Freccia su/giù, Home e Fine
  // scorrono le voci, Esc chiude e rimette il fuoco sul pulsante, Tab chiude; un clic fuori chiude.
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRootRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const moreItems = useCallback(
    () =>
      Array.from(
        moreMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [],
      ),
    [],
  );
  const closeMore = useCallback((restoreFocus = true) => {
    setMoreOpen(false);
    if (restoreFocus) {
      moreTriggerRef.current?.focus({ preventScroll: true });
    }
  }, []);
  useEffect(() => {
    if (!moreOpen) {
      return;
    }
    moreItems()[0]?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent) => {
      if (!moreRootRef.current?.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [moreOpen, moreItems]);
  const onMoreMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMore();
      return;
    }
    if (event.key === "Tab") {
      // Il menù è piccolo: Tab lo chiude e riporta il fuoco sul pulsante, da dove si prosegue.
      event.preventDefault();
      closeMore();
      return;
    }
    const items = moreItems();
    if (items.length === 0) {
      return;
    }
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (event.key === "ArrowDown") {
      next = (current + 1) % items.length;
    } else if (event.key === "ArrowUp") {
      next = (current - 1 + items.length) % items.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = items.length - 1;
    }
    if (next >= 0) {
      event.preventDefault();
      items[next]?.focus({ preventScroll: true });
    }
  };
  const onMoreTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setMoreOpen(true);
    } else if (event.key === "Escape" && moreOpen) {
      event.preventDefault();
      closeMore();
    }
  };

  // Quando la riga delle mosse esce dalla vista, mosse e countdown si uniscono in una barra fissa sotto l'header.
  const movesRowRef = useRef<HTMLDivElement | null>(null);
  const [movesDocked, setMovesDocked] = useState(false);
  const [dockTop, setDockTop] = useState(72);
  useEffect(() => {
    const target = movesRowRef.current;
    if (!target || typeof IntersectionObserver === "undefined") {
      return;
    }
    // Si parte dal fondo di tutta la fascia fissa (intestazione + striscia del blocco su telefono), non
    // dal solo <header>: la striscia nascosta tiene il suo spazio e l'intestazione copriva la barra (QA 30/11).
    const observer = new IntersectionObserver(
      ([entry]) => {
        const top = stickyChromeBottom();
        setDockTop(movesDockTop());
        setMovesDocked(
          entry !== undefined && !entry.isIntersecting && entry.boundingClientRect.bottom < top + MOVES_DOCK_GAP,
        );
      },
      { rootMargin: `-${Math.round(stickyChromeBottom())}px 0px ${MOVES_ROOT_BOTTOM_MARGIN}px 0px`, threshold: [0, 1] },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [context?.roundId]);
  useEffect(() => {
    document.body.classList.toggle("fa-moves-docked", movesDocked);
    if (!movesDocked) {
      return () => document.body.classList.remove("fa-moves-docked");
    }
    // Con la classe applicata la fascia può cambiare altezza: si misura di nuovo, e anche quando lo
    // schermo cambia misura (telefono girato di lato).
    const syncTop = () => setDockTop(movesDockTop());
    syncTop();
    window.addEventListener("resize", syncTop);
    return () => {
      window.removeEventListener("resize", syncTop);
      document.body.classList.remove("fa-moves-docked");
    };
  }, [movesDocked]);
  // «Modulo» coperto dalla barra alla prima apertura (verifica 2/12): la barra sta fissa in fondo allo schermo e,
  // a 768 e 1280 px, la scelta del modulo capitava proprio lì sotto. Se alla prima apertura di un turno la riga è in
  // parte sotto la barra, la pagina scorre quanto basta per lasciarle sotto uno spazio pari a un margine; se è
  // tutta più in basso della barra non si tocca niente (non si trascina chi sta ancora leggendo l'intestazione).
  const scrolledForRound = useRef<string | null>(null);
  useEffect(() => {
    const roundId = context?.roundId;
    const bar = actionsBar;
    const row = movesRowRef.current;
    if (!roundId || !bar || !row || scrolledForRound.current === roundId) {
      return;
    }
    scrolledForRound.current = roundId;
    const barTop = bar.getBoundingClientRect().top;
    const rowRect = row.getBoundingClientRect();
    const covered = rowRect.top < barTop && rowRect.bottom > barTop - MODULE_ROW_BAR_GAP;
    if (covered && typeof window.scrollBy === "function") {
      window.scrollBy({ top: Math.ceil(rowRect.bottom - (barTop - MODULE_ROW_BAR_GAP)) });
    }
  }, [context?.roundId, actionsBar]);
  const tacticalSaveBlocked =
    blockingLineupSaveIssue({
      isPlatformOperator: isOperator && Boolean(targetTeamId),
      lockIssues: [],
      tacticalIssues: tacticalEvaluation.issues,
    }) != null;

  // Modifiche non ancora salvate: confronto con lo stato caricato dal server
  // (bozza se c'è, altrimenti formazione confermata).
  const savedState = savedEditorState(context);
  // Confronto con la formazione salvata passata dallo stesso percorso di quella mostrata (1/12):
  // senza formazione salvata, o con calciatori arrivati dopo, l'editor intatto risultava modificato.
  const baselineBench = baselineLineupBench({
    rosterAthleteIds: withoutRoleQuotaExcess(roster.map((row) => row.athleteId), roster),
    starterIds: savedState.starterIds,
    savedBench: savedState.benchIds,
    isBlocked: (athleteId) => playerBlocked(roster, athleteId),
  });
  const hasUnsavedChanges =
    lineupSignature({
      module: moduleCode,
      starterIds: displayStarters,
      benchIds: lineupBench,
    }) !==
    lineupSignature({
      module: savedState.module,
      starterIds: savedState.starterIds,
      benchIds: baselineBench,
    });

  const load = useCallback(async () => {
    if (isDemoMode) {
      if (demoState === "loading") {
        setLoading(true);
        return;
      }
      if (demoState === "error") {
        setLoading(false);
        setLoadError("Impossibile caricare la formazione (demo).");
        setTurns([]);
        setContext(null);
        return;
      }
      if (demoState === "empty") {
        setLoading(false);
        setLoadError(null);
        setTurns([]);
        setContext(null);
        setSelectedRoundId("");
        return;
      }
      setLoading(false);
      setLoadError(null);
      setTurns(DEMO_TURNS);
      setSelectedRoundId(DEMO_CONTEXT.roundId);
      setContext(DEMO_CONTEXT);
      setModuleCode("4-3-3");
      setStarterIds([...DEMO_STARTERS]);
      setBenchIds(DEMO_LINEUP.bench.map((player) => player.athleteId));
      return;
    }

    if (!activeLeagueId) {
      setLoading(false);
      setTurns([]);
      setContext(null);
      setLoadError(null);
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setLoading(false);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    const requestId = startLineupRequest();
    setLoading(true);
    setLoadError(null);
    try {
      const list = await fetchFantasyTurns(session.accessToken, activeLeagueId);
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      setTurns(list);
      // Stesso turno di default di Turni (EP07-05): il primo non ancora
      // concluso, non un filtro proprio della pagina Formazione — altrimenti
      // le due pagine possono aprirsi su giornate diverse.
      const preferred = resolveDefaultEuropeanTurn(list);
      if (!preferred) {
        setSelectedRoundId("");
        setContext(null);
        return;
      }
      setSelectedRoundId(preferred.id);
      const detail = await fetchMyLineup(
        session.accessToken,
        activeLeagueId,
        preferred.id,
        targetTeamIdRef.current || undefined,
      );
      commitLineup(requestId, detail);
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      setLoadError(getApiErrorMessage(error, "Impossibile caricare la formazione."));
      setTurns([]);
      setContext(null);
    } finally {
      if (isCurrentLineupRequest(requestId)) {
        setLoading(false);
      }
    }
  }, [activeLeagueId, demoState, isDemoMode]);

  useEffect(() => {
    targetTeamIdRef.current = "";
    setTargetTeamId("");
  }, [activeLeagueId]);

  useEffect(() => {
    void load();
  }, [load]);

  // 1.5: sostituto dopo uno scambio sbilanciato. Con la rosa corta per uno scambio il riquadro
  // dice cosa manca e riapre la scelta; dopo l'acquisto la formazione si rilegge (torna schierabile).
  const replacementFilled = replacement.status?.filledSlots;
  const lastReplacementFilled = useRef(replacementFilled);
  useEffect(() => {
    const previous = lastReplacementFilled.current;
    lastReplacementFilled.current = replacementFilled;
    if (previous !== undefined && replacementFilled !== undefined && previous !== replacementFilled) {
      void load();
    }
  }, [load, replacementFilled]);

  useEffect(() => {
    if (isDemoMode || !isOperator || !activeLeagueId) {
      setTeams([]);
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken) {
      return;
    }
    let cancelled = false;
    void fetchFantasyTeams(session.accessToken, activeLeagueId)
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
  }, [activeLeagueId, isDemoMode, isOperator]);

  function startLineupRequest(): number {
    lineupRequest.current += 1;
    return lineupRequest.current;
  }

  function isCurrentLineupRequest(requestId: number): boolean {
    return lineupRequest.current === requestId;
  }

  function commitLineup(requestId: number, detail: LineupContext) {
    if (!isCurrentLineupRequest(requestId)) {
      return;
    }
    setContext(detail);
    applyContext(detail);
  }

  /** Esito della formazione migliore (tasto o cambio modulo): contesto, bozza e panchina ordinata. */
  function commitBestLineup(requestId: number, detail: LineupContext) {
    if (!isCurrentLineupRequest(requestId)) {
      return;
    }
    commitLineup(requestId, detail);
    // Panchina dal portiere all'attaccante (1P·3D·3C·3A nei primi 10).
    setBenchIds(
      orderBenchForActiveRoles(
        (detail.draft?.benchAthleteIds ?? detail.lineup?.bench.map((player) => player.athleteId) ?? []).map(
          (athleteId) => ({ athleteId, role: playerRole(roster, athleteId) }),
        ),
      ).map((player) => player.athleteId),
    );
  }

  /** Stato "come salvato sul server": bozza se c'è, altrimenti formazione confermata. */
  function savedEditorState(detail: LineupContext | null): {
    module: FantasyModule;
    starterIds: string[];
    benchIds: string[];
  } {
    const draft = detail?.draft;
    if (draft) {
      const templateSlots = starterTemplate(draft.module);
      const starters = [...draft.starterAthleteIds];
      while (starters.length < templateSlots.length) {
        starters.push("");
      }
      return {
        module: draft.module,
        starterIds: starters.slice(0, templateSlots.length),
        // Chi è in esubero di ruolo non fa parte della formazione, nemmeno di quella salvata.
        benchIds: withoutRoleQuotaExcess(draft.benchAthleteIds, detail?.roster ?? []),
      };
    }
    if (detail?.lineup) {
      return {
        module: detail.lineup.module,
        // Per `sortOrder`: il posto di chi non è più in rosa (tolto dal server) resta vuoto.
        starterIds: savedStarterSlotIds(
          detail.lineup.starters,
          starterTemplate(detail.lineup.module).length,
        ),
        benchIds: withoutRoleQuotaExcess(
          detail.lineup.bench.map((player) => player.athleteId),
          detail.roster,
        ),
      };
    }
    return {
      module: "4-3-3",
      starterIds: starterTemplate("4-3-3").map(() => ""),
      benchIds: [],
    };
  }

  function applyContext(detail: LineupContext) {
    const saved = savedEditorState(detail);
    setModuleCode(saved.module);
    setStarterIds(saved.starterIds);
    setBenchIds(saved.benchIds);
  }

  async function selectRound(roundId: string) {
    setSelectedRoundId(roundId);
    if (isDemoMode) {
      setContext(DEMO_CONTEXT);
      applyContext(DEMO_CONTEXT);
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken || !activeLeagueId) {
      return;
    }
    const requestId = startLineupRequest();
    setBusy(true);
    try {
      const detail = await fetchMyLineup(
        session.accessToken,
        activeLeagueId,
        roundId,
        targetTeamIdRef.current || undefined,
      );
      commitLineup(requestId, detail);
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      pushToast({
        title: getApiErrorMessage(error, "Formazione del turno non disponibile."),
        variant: "danger",
      });
    } finally {
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  /** Operatore: cambia la squadra per cui schierare, a parità di turno (EP-operatore-test). */
  async function selectTeam(teamId: string) {
    targetTeamIdRef.current = teamId;
    setTargetTeamId(teamId);
    if (isDemoMode) {
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const requestId = startLineupRequest();
    setBusy(true);
    try {
      const detail = await fetchMyLineup(
        session.accessToken,
        activeLeagueId,
        selectedRoundId,
        teamId || undefined,
      );
      commitLineup(requestId, detail);
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      pushToast({
        title: getApiErrorMessage(error, "Formazione della squadra selezionata non disponibile."),
        variant: "danger",
      });
    } finally {
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  function changeModule(next: FantasyModule) {
    if (next === moduleCode) {
      return;
    }
    // Formazione completa e bloccati presenti: i bloccati restano esattamente dove sono.
    if (lockedAthleteIds.length > 0 && displayStarters.every(Boolean)) {
      const plan = planForModule(next);
      if (!plan) {
        pushToast({
          title: "Con i calciatori già bloccati questo modulo non è più possibile.",
          variant: "danger",
        });
        return;
      }
      setModuleCode(next);
      setStarterIds(plan.starterIds);
      setBenchIds(plan.benchIds);
      return;
    }
    const now = context?.serverNow ? new Date(context.serverNow) : new Date();
    // Solo la bozza corrente come fonte, mai concatenata con
    // `context.lineup.starters` — stesso motivo del calcolo di `reservedIds`.
    const lockedIds = displayStarters.filter((id) => id && playerLocked(roster, id, now, lockMarginMinutes));
    // Prima i bloccati, poi i titolari dello stesso ruolo; chi non entra torna in panchina.
    const kept = keepStartersForModule({
      module: next,
      currentStarters: displayStarters,
      benchIds,
      roster,
      now,
      lockMarginMinutes,
    });
    if (lockedIds.some((id) => !kept.starterIds.includes(id))) {
      pushToast({ title: KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    // I compatibili subito: nessuno slot con il ruolo sbagliato mentre si aspetta il server, e
    // sono già il ripiego se la formazione migliore non arriva.
    setModuleCode(next);
    setStarterIds(kept.starterIds);
    setBenchIds(kept.benchIds);
    // Demo, turno non modificabile o sessione assente: la richiesta non può partire.
    if (isDemoMode || !canModify) {
      return;
    }
    void applyBestForModule(next);
  }

  /**
   * Cambio modulo senza bloccati in campo (decisione del 19/11): i migliori per ruolo sul nuovo
   * modulo, con lo stesso criterio di «Applica formazione migliore». Il server salva solo la
   * bozza: niente mosse tattiche consumate, niente conferma. Se la richiesta fallisce restano i
   * compatibili già mostrati; il messaggio compare per un errore vero e quando mancano
   * disponibili (messaggio del server), non per turno chiuso.
   */
  async function applyBestForModule(next: FantasyModule) {
    const session = loadStoredSession();
    if (!session?.accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const requestId = startLineupRequest();
    setBusy(true);
    try {
      const detail = await applyBestLineup(
        session.accessToken,
        activeLeagueId,
        selectedRoundId,
        targetTeamIdRef.current || undefined,
        "keep_module",
        next,
      );
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      commitBestLineup(requestId, detail);
      pushToast({ title: `Modulo ${next}: formazione migliore applicata in bozza.`, variant: "success" });
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      const notice = moduleChangeFallbackNotice(error);
      if (notice) {
        pushToast({ title: notice, variant: "danger" });
      }
    } finally {
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  /**
   * Riporta la panchina alla regola 1P·3D·3C·3A nei primi 10 posti, senza toccare i titolari: per
   * ogni ruolo che manca sale il primo della tribuna con quel ruolo al posto di chi è in più (stessa
   * regola del server). Se non si può (partite già iniziate), lo dice e non cambia niente.
   */
  function fixActiveBench() {
    const repair = restoreBenchActiveRoles(lineupBenchPlayers, {
      lockedAthleteIds,
      unfieldableAthleteIds: unfieldableIds,
    });
    const next = repair.bench.map((player) => player.athleteId);
    const orderIssues =
      repair.moves.length > 0
        ? evaluateBenchOrderLock({ previousBench: previousBenchIds(), proposedBench: next, lockedAthleteIds })
        : [];
    if (orderIssues.length > 0) {
      pushToast({ title: orderIssues[0]?.message ?? KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    if (repair.moves.length > 0) {
      setBenchIds(next);
    }
    if (repair.message) {
      pushToast({ title: repair.message, variant: "danger" });
      return;
    }
    const moved = repair.moves
      .map(({ promoted, demoted }) => `${playerName(roster, promoted.athleteId)} al posto di ${playerName(roster, demoted.athleteId)}`)
      .join(", ");
    pushToast({
      title: `Panchina sistemata: 1 portiere, 3 difensori, 3 centrocampisti, 3 attaccanti${moved ? ` (in panchina ${moved})` : ""}.`,
      variant: "success",
    });
  }

  function assignStarter(index: number, athleteId: string) {
    const currentId = displayStarters[index] ?? "";
    // Chi occupa lo slot ha già la partita iniziata: non si tocca più.
    if (currentId && currentId !== athleteId && playerLocked(roster, currentId, clock, lockMarginMinutes)) {
      pushToast({ title: KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    // …e non si può far entrare ora chi è già sceso in campo altrove.
    if (playerLocked(roster, athleteId, clock, lockMarginMinutes) && athleteId !== currentId) {
      pushToast({ title: KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    if (playerBlocked(roster, athleteId) && athleteId !== currentId) {
      pushToast({ title: "Questo calciatore è indisponibile e non può essere schierato titolare.", variant: "danger" });
      return;
    }
    const nextStarters = [...starterIds];
    nextStarters[index] = athleteId;
    setStarterIds(nextStarters);
    const incomingBenchPos = athleteId ? displayBench.indexOf(athleteId) : -1;
    if (currentId && incomingBenchPos >= 0) {
      // Titolare <-> panchina/tribuna: il vecchio titolare prende il posto esatto di chi sale.
      const swappedBench = [...displayBench];
      swappedBench[incomingBenchPos] = currentId;
      setBenchIds(swappedBench);
      return;
    }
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

  function previousBenchIds() {
    return context?.lineup?.bench.map((player) => player.athleteId) ?? displayBench;
  }

  /**
   * «Cambia»: il calciatore scelto prende questo posto e chi lo occupava prende il suo (scambio).
   * Niente scorrimento degli altri, così nessun calciatore finisce spostato senza volerlo.
   */
  function assignBenchPlayer(slotIndex: number, athleteId: string) {
    const current = displayBench[slotIndex];
    if (current === undefined || current === athleteId) {
      return;
    }
    if (
      playerLocked(roster, current, clock, lockMarginMinutes) ||
      playerLocked(roster, athleteId, clock, lockMarginMinutes)
    ) {
      pushToast({ title: KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    const starterSlot = displayStarters.indexOf(athleteId);
    if (starterSlot >= 0) {
      // Scambio titolare <-> panchina/tribuna: stesso ruolo, ciascuno nel posto dell'altro.
      if (playerBlocked(roster, current)) {
        pushToast({ title: "Questo calciatore è indisponibile e non può essere schierato titolare.", variant: "danger" });
        return;
      }
      const nextStarters = [...displayStarters];
      nextStarters[starterSlot] = current;
      const nextBench = [...displayBench];
      nextBench[slotIndex] = athleteId;
      setStarterIds(nextStarters);
      setBenchIds(nextBench);
      return;
    }
    const fromIndex = displayBench.indexOf(athleteId);
    if (fromIndex < 0 || fromIndex === slotIndex) {
      return;
    }
    const next = [...displayBench];
    next[slotIndex] = athleteId;
    next[fromIndex] = current;
    const orderIssues = evaluateBenchOrderLock({
      previousBench: previousBenchIds(),
      proposedBench: next,
      lockedAthleteIds,
    });
    if (orderIssues.length > 0) {
      pushToast({ title: orderIssues[0]?.message ?? KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    setBenchIds(next);
  }

  function moveBenchTo(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex) {
      return;
    }
    const next = moveBenchToIndex(displayBench, fromIndex, toIndex);
    const orderIssues = evaluateBenchOrderLock({
      previousBench: previousBenchIds(),
      proposedBench: next,
      lockedAthleteIds,
    });
    if (orderIssues.length > 0) {
      pushToast({ title: orderIssues[0]?.message ?? KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    setBenchIds(next);
  }

  function canMoveBenchTo(fromIndex: number, toIndex: number): boolean {
    if (fromIndex === toIndex) {
      return true;
    }
    const next = moveBenchToIndex(displayBench, fromIndex, toIndex);
    if (next.join("\0") === displayBench.join("\0")) {
      return false;
    }
    return (
      evaluateBenchOrderLock({
        previousBench: previousBenchIds(),
        proposedBench: next,
        lockedAthleteIds,
      }).length === 0
    );
  }

  async function save() {
    // Formazione non valida disabilita già il bottone. Lock a partita
    // iniziata e mosse esaurite bloccano il salvataggio solo per chi non è
    // operatore di piattaforma: il server ignora già quei gate per GLOBAL_OPERATE.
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
      pushToast({ title: saveBlock.message || KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    if (isDemoMode) {
      if (!DEMO_CONTEXT.modificationAllowed) {
        pushToast({
          title: "Modifica fuori tempo: il cutoff del turno è già trascorso.",
          variant: "danger",
        });
        return;
      }
      pushToast({
        title: tacticalEvaluation.wouldConsume
          ? `Formazione salvata (demo). Mossa tattica ${movesUsed + 1}/${maxMoves} registrata.`
          : "Formazione salvata (demo).",
        variant: "success",
      });
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const requestId = startLineupRequest();
    const predictedMove = tacticalEvaluation.wouldConsume;
    const movesUsedBefore = movesUsed;
    setBusy(true);
    setPendingAction("save");
    try {
      const detail = await saveMyLineup(
        session.accessToken,
        activeLeagueId,
        selectedRoundId,
        {
          module: moduleCode,
          starterAthleteIds: displayStarters,
          benchAthleteIds: lineupBench,
        },
        targetTeamIdRef.current || undefined,
      );
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      commitLineup(requestId, detail);
      if ((detail.tacticalMovesUsed ?? 0) > movesUsedBefore) {
        pushToast({
          title: `Formazione salvata. Mossa tattica ${detail.tacticalMovesUsed ?? 0}/${detail.maxTacticalMoves ?? 3} registrata.`,
          variant: "success",
        });
      } else if (predictedMove) {
        pushToast({
          title:
            "Formazione salvata, ma il server non ha registrato la mossa che ci aspettavamo. Segnalalo con «Segnala un problema».",
          variant: "warning",
        });
      } else {
        pushToast({ title: "Formazione salvata.", variant: "success" });
      }
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      pushToast({
        title: getApiErrorMessage(error, "Salvataggio formazione non riuscito."),
        variant: "danger",
      });
    } finally {
      setPendingAction(null);
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  async function copyFromPrevious() {
    if (isDemoMode) {
      if (!DEMO_CONTEXT.modificationAllowed) {
        pushToast({
          title: "Modifica fuori tempo: il cutoff del turno è già trascorso.",
          variant: "danger",
        });
        return;
      }
      const previous = DEMO_CONTEXT.previousLineup;
      if (!previous) {
        pushToast({ title: "Non c'è una formazione precedente da copiare.", variant: "danger" });
        return;
      }
      const copied = copyPreviousLineup({
        previousModule: previous.module,
        previousStarterIds: previous.starters.map((player) => player.athleteId),
        previousBenchIds: previous.bench.map((player) => player.athleteId),
        rosterAthleteIds: roster.map((row) => row.athleteId),
        lockedAthleteIds,
        currentConfirmedSlots: slotsFromLineupIds(
          context?.lineup?.starters.map((player) => player.athleteId) ?? [],
          context?.lineup?.bench.map((player) => player.athleteId) ?? [],
        ),
        currentConfirmedBench: context?.lineup?.bench.map((player) => player.athleteId) ?? [],
        roleByAthleteId: Object.fromEntries(roster.map((row) => [row.athleteId, row.role])),
      });
      if (copied.blocked) {
        pushToast({ title: copied.issues[0]?.message ?? KICKOFF_LOCK_MESSAGE, variant: "danger" });
        return;
      }
      setModuleCode(copied.module as FantasyModule);
      setStarterIds(copied.starterIds);
      setBenchIds(copied.benchIds);
      pushToast({
        title:
          copied.issues.length > 0
            ? "Formazione precedente copiata in bozza (demo), rivalidata sulla rosa corrente."
            : "Formazione precedente copiata in bozza (demo).",
        variant: "success",
      });
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const requestId = startLineupRequest();
    setBusy(true);
    try {
      const detail = await copyPreviousLineupToDraft(
        session.accessToken,
        activeLeagueId,
        selectedRoundId,
        targetTeamIdRef.current || undefined,
      );
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      commitLineup(requestId, detail);
      pushToast({
        title:
          detail.copyIssues && detail.copyIssues.length > 0
            ? "Formazione precedente copiata in bozza e rivalidata sulla rosa corrente."
            : "Formazione precedente copiata in bozza.",
        variant: "success",
      });
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      pushToast({
        title: getApiErrorMessage(error, "Copia della formazione precedente non riuscita."),
        variant: "danger",
      });
    } finally {
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  function revertChanges() {
    if (!context) {
      return;
    }
    applyContext(context);
    pushToast({ title: "Modifiche annullate.", variant: "info" });
  }

  /**
   * «Svuota formazione» (Rosario, 20/11): toglie i titolari tranne i bloccati e rimette la panchina
   * nell'ordine della rosa (`clearLineupKeepingLocked`). Solo l'editor, come le altre modifiche:
   * niente chiamate al server, nessuna mossa; «Annulla modifiche» rimette lo stato del server.
   */
  function clearLineup() {
    if (!canModify) {
      return;
    }
    setStarterIds(clearedLineup.starterIds);
    setBenchIds(clearedLineup.benchIds);
    pushToast({ title: clearLineupSuccessMessage(clearedLineup.heldBenchIds.length), variant: "success" });
  }

  /** «Ripristina formazione salvata»: butta la bozza e torna alla formazione confermata del turno. */
  async function resetToSavedLineup() {
    if (!context) {
      return;
    }
    const session = loadStoredSession();
    if (!context.draft || isDemoMode || !session?.accessToken || !activeLeagueId || !selectedRoundId) {
      applyContext(context);
      pushToast({ title: "Formazione salvata ripristinata.", variant: "info" });
      return;
    }
    const requestId = startLineupRequest();
    setBusy(true);
    setPendingAction("reset");
    try {
      const detail = await discardLineupDraft(
        session.accessToken,
        activeLeagueId,
        selectedRoundId,
        targetTeamIdRef.current || undefined,
      );
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      commitLineup(requestId, detail);
      pushToast({
        title: detail.lineup ? "Formazione salvata ripristinata." : "Bozza eliminata.",
        variant: "success",
      });
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      pushToast({ title: getApiErrorMessage(error, "Ripristino non riuscito."), variant: "danger" });
    } finally {
      setPendingAction(null);
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  /** Formazione incompleta: basta che i titolari bloccati entrino nel nuovo modulo. */
  function lockedStartersFit(code: FantasyModule): boolean {
    const now = context?.serverNow ? new Date(context.serverNow) : new Date();
    const lockedIds = starterIds.filter((id) => id && playerLocked(roster, id, now, lockMarginMinutes));
    const preserved = preserveLockedStarters({
      template: starterTemplate(code),
      currentStarters: [...lockedIds, ...starterIds],
      roster,
      now,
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
      unavailableAthleteIds: roster
        .filter((row) => playerBlocked(roster, row.athleteId))
        .map((row) => row.athleteId),
      rosterAthleteIds: roster.map((row) => row.athleteId),
      previousStarterIds: context?.lineup?.starters.map((player) => player.athleteId) ?? [],
      previousBenchIds: context?.lineup?.bench.map((player) => player.athleteId) ?? [],
    });
  }

  async function applyBestFormation(mode: "keep_module" | "best_module" = "keep_module") {
    if (isDemoMode) {
      pushToast({
        title: "Applica formazione migliore non è disponibile in modalità demo.",
        variant: "danger",
      });
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const requestId = startLineupRequest();
    setBusy(true);
    try {
      const detail = await applyBestLineup(
        session.accessToken,
        activeLeagueId,
        selectedRoundId,
        targetTeamIdRef.current || undefined,
        mode,
        moduleCode,
      );
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      commitBestLineup(requestId, detail);
      pushToast({ title: "Formazione migliore applicata in bozza.", variant: "success" });
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      pushToast({
        title: getApiErrorMessage(error, "Applicazione della formazione migliore non riuscita."),
        variant: "danger",
      });
    } finally {
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  async function saveDraft() {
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
      pushToast({ title: lockIssues[0]?.message ?? KICKOFF_LOCK_MESSAGE, variant: "danger" });
      return;
    }
    const draftEvaluation = evaluateLineup({
      module: moduleCode,
      starters: displayStarters.map((athleteId) => ({
        athleteId,
        role: athleteId ? validationRole(athleteId) : null,
      })),
      bench: displayBench.map((athleteId) => ({
        athleteId,
        role: validationRole(athleteId),
      })),
      rosterAthleteIds: roster.map((row) => row.athleteId),
      strict: false,
    });
    if (!draftEvaluation.valid) {
      pushToast({ title: draftEvaluation.issues[0]?.message ?? "Bozza non valida.", variant: "danger" });
      return;
    }
    if (isDemoMode) {
      if (!DEMO_CONTEXT.modificationAllowed) {
        pushToast({
          title: "Modifica fuori tempo: il cutoff del turno è già trascorso.",
          variant: "danger",
        });
        return;
      }
      pushToast({
        title: "Bozza salvata (demo). La conferma non consuma mosse tattiche.",
        variant: "success",
      });
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken || !activeLeagueId || !selectedRoundId) {
      return;
    }
    const requestId = startLineupRequest();
    setBusy(true);
    setPendingAction("draft");
    try {
      const detail = await saveLineupDraft(
        session.accessToken,
        activeLeagueId,
        selectedRoundId,
        {
          module: moduleCode,
          starterAthleteIds: displayStarters,
          benchAthleteIds: lineupBench,
        },
        targetTeamIdRef.current || undefined,
      );
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      commitLineup(requestId, detail);
      pushToast({
        title: "Bozza salvata. Conferma la formazione quando è completa.",
        variant: "success",
      });
    } catch (error) {
      if (!isCurrentLineupRequest(requestId)) {
        return;
      }
      pushToast({
        title: getApiErrorMessage(error, "Salvataggio bozza non riuscito."),
        variant: "danger",
      });
    } finally {
      setPendingAction(null);
      if (isCurrentLineupRequest(requestId)) {
        setBusy(false);
      }
    }
  }

  const lockMargin = context?.lineupLockMarginMinutes ?? 0;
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
  const isProbableStarter = (athleteId: string) =>
    roster.some((row) => row.athleteId === athleteId && row.probableHint === "starter");

  const pitchPlayers: PitchPlayer[] = template.map((role, index) => {
    const athleteId = displayStarters[index] ?? "";
    return {
      id: `starter-${index}`,
      athleteId: athleteId || null,
      name: athleteId ? playerName(roster, athleteId) : "Libero",
      role,
      probableStarter: athleteId ? isProbableStarter(athleteId) : false,
      voteKind: (() => {
        if (!athleteId) return null;
        const row = roster.find((entry) => entry.athleteId === athleteId);
        if (!row) return null;
        if (playerIsSv(row)) return "sv" as const;
        return playerVoteState(row).kind === "voted" ? ("final" as const) : null;
      })(),
      probableState: (() => {
        const row = athleteId ? roster.find((entry) => entry.athleteId === athleteId) : undefined;
        if (!row) return null;
        // Senza dato della formazione probabile: alone neutro («Nessuna informazione», 27/11).
        const halo = pitchHaloOf(row);
        return halo === "starter" ? null : halo;
      })(),
      lockCountdown: athleteId ? lockLabel(athleteId) : null,
      locked: athleteId ? playerLocked(roster, athleteId, clock, lockMarginMinutes) : false,
      live: athleteId ? roster.some((row) => row.athleteId === athleteId && row.fixtureStatusLabel === "LIVE") : false,
      photoUrl: athleteId ? playerPhotoUrl(roster, athleteId) : null,
      scoreLabel: athleteId ? playerScoreLabel(roster, athleteId) : null,
      badges: athleteId ? playerBadges(roster, athleteId) : [],
    };
  });
  const pitchPositions = layoutFromModule(
    template.map((role, index) => ({ role, index })),
    moduleCode,
    (entry) => entry.role,
    (entry) => `starter-${entry.index}`,
    (entry) => entry.index,
  );
  const maxSubs = context?.maxAutomaticSubstitutions ?? MAX_AUTOMATIC_SUBSTITUTIONS;
  // Panchina attiva: i primi 10 posti (1P·3D·3C·3A); oltre è tribuna. I cambi automatici restano `maxSubs`.
  const benchActive = context?.benchActiveSize ?? BENCH_ACTIVE_SIZE;
  const panchinaIds = displayBench.slice(0, benchActive);
  // Per ogni posto di panchina/tribuna: i calciatori dello stesso ruolo, con dove stanno ora. Se i
  // primi 10 sono fuori quota anche chi rimette a posto il ruolo che manca (es. per il portiere
  // salito al 10° posto, gli attaccanti in tribuna).
  const benchChoicesFor = (index: number) => {
    const role = playerRole(roster, displayBench[index] ?? "");
    const quotaSwaps = new Set(
      index < lineupBench.length ? benchQuotaSwapIds(lineupBenchPlayers, index, unfieldableIds) : [],
    );
    return roster
      .filter(
        (row) =>
          (row.role === role || quotaSwaps.has(row.athleteId)) &&
          row.athleteId !== displayBench[index] &&
          !playerLocked(roster, row.athleteId, clock, lockMarginMinutes),
      )
      .map((row) => {
        const pos = displayBench.indexOf(row.athleteId);
        const where = displayStarters.includes(row.athleteId)
          ? "Titolare"
          : pos >= 0 && pos < benchActive
            ? `Panchina ${pos + 1}°`
            : "Tribuna";
        const quotaNote = quotaSwaps.has(row.athleteId)
          ? pos < benchActive
            ? ` · ${row.role} in più nei primi ${benchActive}`
            : ` · ${row.role}, manca nei primi ${benchActive}`
          : "";
        return {
          athleteId: row.athleteId,
          name: `${playerName(roster, row.athleteId)}${probableMark(roster, row.athleteId)} · ${where}${quotaNote}`,
          plainName: playerName(roster, row.athleteId),
          note: `${where}${quotaNote}`,
          tone: probableState(roster, row.athleteId),
          countdown: lockLabel(row.athleteId),
          role: playerRole(roster, row.athleteId),
          // Fuori rosa dopo uno scambio (ruolo o totale al completo): visibile ma non selezionabile (EP08-10).
          disabled: row.exceedsRoleQuota === true,
          movedFixture: movedFixtureIds.has(row.athleteId),
        };
      });
  };
  const tribunaIds = displayBench.slice(benchActive);

  const optionsForSlot = (index: number, role: LineupRole) => {
    const currentId = displayStarters[index] ?? "";
    const selected = new Set(
      displayStarters.filter((id, currentIndex) => currentIndex !== index && id),
    );
    return roster
      .filter((row) => {
        // Chi occupa lo slot compare sempre, anche se il suo ruolo non
        // corrisponde a quello dello slot: altrimenti la casella mostra
        // "Seleziona calciatore" pur avendo un calciatore in campo e non si
        // capisce chi stia rendendo il modulo non valido.
        if (row.athleteId === currentId) {
          return true;
        }
        if (row.role !== role || selected.has(row.athleteId)) {
          return false;
        }
        if ((row.selectionBlocked || row.probableAbsence === "suspended") && row.athleteId !== currentId) {
          return false;
        }
        // Chi ha la partita già iniziata non può entrare: non lo si propone.
        if (playerLocked(roster, row.athleteId, clock, lockMarginMinutes)) {
          return false;
        }
        return true;
      })
      .map((row) => {
        const notes = [
          row.role && row.role !== role ? `ruolo ${row.role}, non compatibile` : null,
          playerLocked(roster, row.athleteId, clock, lockMarginMinutes) ? "bloccato" : null,
          // Scambio accettato col ruolo già al completo: resta visibile in rosa (altrimenti
          // sembra "scomparso") ma non selezionabile finché non si libera uno slot (EP08-10).
          row.exceedsRoleQuota ? "fuori rosa, in esubero" : null,
          displayBench.includes(row.athleteId) && row.athleteId !== currentId
            ? displayBench.indexOf(row.athleteId) < benchActive
              ? `Panchina ${displayBench.indexOf(row.athleteId) + 1}°`
              : "Tribuna"
            : null,
          row.probableHint === "starter" ? "titolare probabile" : null,
          row.probableHint === "bench" ? "panchina probabile" : null,
          isProbableDoubt(row)
            ? doubtNoteText(row.probableNote)
            : row.probableHint === "unavailable"
              ? italianAbsenceText(row.probableNote) ?? "indisponibile"
              : null,
        ].filter(Boolean);
        return {
          value: row.athleteId,
          label: notes.length > 0 ? `${row.athleteName} (${notes.join(", ")})` : row.athleteName,
          name: row.athleteName,
          tone: probableState(roster, row.athleteId),
          locked: playerLocked(roster, row.athleteId, clock, lockMarginMinutes) || row.exceedsRoleQuota === true,
          countdown: lockLabel(row.athleteId),
          movedFixture: movedFixtureIds.has(row.athleteId),
          note:
            displayBench.includes(row.athleteId) && row.athleteId !== currentId
              ? displayBench.indexOf(row.athleteId) < benchActive
                ? `Panchina ${displayBench.indexOf(row.athleteId) + 1}°`
                : "Tribuna"
              : null,
        };
      });
  };

  // Lucchetto sui moduli del menu: se la formazione non è modificabile (tutto bloccato, mosse finite,
  // modifica non consentita) su tutti quelli diversi dal modulo in uso; se è modificabile con alcuni
  // titolari bloccati, solo su quelli non raggiungibili senza spostarli (Rosario, 30/11).
  const blockedModules = blockedModuleCodes<FantasyModule>({
    modules: APPROVED_MODULES,
    current: moduleCode,
    editable: canModify,
    lockedCount: lockedAthleteIds.length,
    isUnreachable: (code) => (displayStarters.every(Boolean) ? planForModule(code) === null : !lockedStartersFit(code)),
  });

  // Barra delle azioni (Stile n. 11): fissa in basso solo «Salva formazione» + «Altre azioni». A turno concluso, con
  // tutti i pulsanti spenti, la barra si nasconde (niente più cinque pulsanti grigi). Durante un salvataggio o con una
  // finestra aperta resta, e resta anche per l'avviso di una sostituzione da scegliere.
  const copyShown = Boolean(context?.copyAvailable);
  const draftShown = displayStarters.some(Boolean);
  const resetShown = Boolean(context?.lineup && (context.draft || hasUnsavedChanges));
  const saveDisabled =
    busy || !canModify || tacticalSaveBlocked || !clientEvaluation.valid || Boolean(replacementBanner);
  const copyDisabled = busy || !canModify;
  const bestDisabled = busy || !canModify;
  const revertDisabled = busy || !canEdit || !hasUnsavedChanges;
  const resetDisabled = busy;
  const clearDisabled = busy || !canModify || nothingToClear;
  const draftDisabled = busy || !canModify;
  const moreAllDisabled =
    (!copyShown || copyDisabled) &&
    bestDisabled &&
    revertDisabled &&
    (!resetShown || resetDisabled) &&
    clearDisabled &&
    (!draftShown || draftDisabled);
  const showActionsBar = !(
    saveDisabled &&
    moreAllDisabled &&
    !busy &&
    pendingAction === null &&
    !bestModalOpen &&
    !clearModalOpen &&
    !replacementBanner
  );

  return (
    <PageContainer
      title="Formazione"
      className="fa-formation-page"
      header={
        <LeagueBreadcrumb trail={[{ label: "Formazione" }]} />
      }
    >
      {showForbidden ? (
        <UiStatePanel
          state="forbidden"
          title="Permessi insufficienti"
          message="Non puoi modificare la formazione di questa squadra."
          testId="formation-forbidden"
        />
      ) : null}

      {!showForbidden && loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento formazione"
          message="Recupero modulo e slot disponibili…"
          testId="formation-loading"
        />
      ) : null}

      {!showForbidden && !loading && loadError ? (
        <div data-testid="formation-error-wrap">
          <UiStatePanel
            state="error"
            title="Formazione non caricata"
            message={loadError}
            testId="formation-error"
          />
          <Button type="button" variant="secondary" onClick={() => void load()}>
            Riprova
          </Button>
        </div>
      ) : null}

      {!showForbidden && !loading && !loadError && !activeLeagueId && !isDemoMode ? (
        <UiStatePanel
          state="empty"
          title="Nessuna lega attiva"
          message="Seleziona una lega per schierare la formazione."
          testId="formation-no-league"
        />
      ) : null}

      {!showForbidden && !loading && !loadError && (activeLeagueId || isDemoMode) && turns.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Formazione non impostata"
          message="Nessun turno disponibile. I turni europei si generano dal calendario della lega."
          testId="formation-empty"
        />
      ) : null}

      {!showForbidden && !loading && !loadError && context ? (
        <div data-testid="wireframe-formation-success" className="fa-formation-layout">
          {movesDocked ? (
            <div className="fa-moves-dock" style={{ top: dockTop }} data-testid="formation-moves-dock">
              <span className="fa-moves-dock__lock" aria-hidden="true">🔒</span>
              {countdown && countdown.roundId === context.roundId ? (
                <LockCountdown
                  state={countdown.state}
                  nextLockAt={countdown.nextLockAt}
                  roundStatus={countdown.roundStatus}
                  onExpire={refetchCountdown}
                />
              ) : (
                <span className="fa-moves-dock__label">Blocco</span>
              )}
              <span className="fa-moves-dock__moves">
                <Badge variant={movesRemaining === 0 ? "danger" : movesRemaining === 1 ? "warning" : "neutral"}>
                  Mosse {movesUsed}/{maxMoves}
                </Badge>
                {tacticalEvaluation.wouldConsume ? (
                  <Badge variant="accent">→ {Math.min(movesUsed + 1, maxMoves)}/{maxMoves}</Badge>
                ) : null}
              </span>
            </div>
          ) : null}
          <aside className="fa-formation-layout__sidebar">
          <Card>
            <CardHeader title={leagueTurnName({ number: context.roundNumber, leagueRoundNumber: turns.find((turn) => turn.number === context.roundNumber)?.leagueRoundNumber })} />
            <CardBody>
              <Select
                label="Turno"
                value={selectedRoundId}
                onChange={(event) => void selectRound(event.target.value)}
                data-testid="formation-round"
                options={turns
                  .map((turn, index) => ({ turn, index }))
                  .filter(({ turn }) => !turn.beforeLeagueCreation)
                  .map(({ turn, index }) => ({
                    value: turn.id,
                    label: `${turn.leagueRoundNumber != null ? `Giornata ${turn.leagueRoundNumber}` : `Turno ${turn.number}`} (${TURN_DISPLAY_LABEL[turnDisplayStates[index] ?? "upcoming"]})`,
                  }))}
              />
              {isOperator && teams.length > 0 ? (
                <Select
                  label="Schiera per"
                  value={targetTeamId}
                  onChange={(event) => void selectTeam(event.target.value)}
                  data-testid="formation-team-selector"
                  options={[
                    { value: "", label: "La mia squadra" },
                    ...teams.map((team) => ({ value: team.id, label: team.name })),
                  ]}
                />
              ) : null}
              {context.lineup?.systemGeneratedAi ? (
                <p data-testid="formation-ai-badge">
                  <Badge variant="accent">Gestita automaticamente</Badge>{" "}
                  Formazione scelta dall&apos;automazione IA
                  {context.lineup.aiDecidedAt
                    ? ` il ${formatDateTime(context.lineup.aiDecidedAt)}`
                    : ""}
                  {context.lineup.aiAlgorithmVersion
                    ? ` · ${context.lineup.aiAlgorithmVersion}`
                    : ""}
                  .
                </p>
              ) : null}
              {context.lineup?.autoResolutionSource ? (
                <p data-testid="formation-auto-resolution-badge">
                  <Badge variant="warning">Formazione applicata automaticamente</Badge>{" "}
                  {AUTO_RESOLUTION_MESSAGE[context.lineup.autoResolutionSource]}
                </p>
              ) : null}
              <p data-testid="formation-cutoff">
                Primo calcio d'inizio: {formatDateTime(context.cutoffAt)}
                {(context.lineupLockMarginMinutes ?? 0) > 0
                  ? ` — ogni giocatore si blocca ${context.lineupLockMarginMinutes} min prima della sua partita`
                  : " — blocco progressivo per giocatore"}{" "}
                {/* Il «?» apre «Quando si blocca la formazione?» (FAQ 1.4). */}
                <FaqHelpButton faqId={FAQ_HELP.lineupLock} data-testid="formation-lock-help" />
              </p>
              {/* «Prossimo blocco»: con il conto alla rovescia in corso c'è una sola riga, la fascia
                  dell'intestazione (AppLayout), e qui non si ripete (Rosario, 28/11). Senza conto
                  («Turno non ancora aperto», «Turno saltato», «Formazione confermata»…) resta il
                  testo di stato: su telefono la fascia lo nasconde e qui si vede; dal computer in su c'è la fascia e
                  qui lo stile lo nasconde (`fa-lock-countdown--page-note`), così è una volta sola. */}
              {countdown && countdown.roundId === context.roundId && countdown.state !== "counting_down" ? (
                <LockCountdown
                  state={countdown.state}
                  nextLockAt={countdown.nextLockAt}
                  roundStatus={countdown.roundStatus}
                  onExpire={refetchCountdown}
                  className="fa-lock-countdown--page-note"
                  data-testid="formation-lock-countdown"
                />
              ) : null}
              <p data-testid="formation-lock-hint">
                {context.modificationAllowed
                  ? "I calciatori la cui partita è già iniziata restano bloccati anche se l'orario viene rinviato; gli altri restano modificabili."
                  : "Nessun calciatore è più modificabile."}
              </p>
              {/* Solo se la copia è davvero possibile: stessa condizione del tasto «Copia formazione precedente». */}
              {context.copyAvailable && context.previousLineup ? (
                <p data-testid="formation-previous-hint">
                  Formazione precedente disponibile: turno {context.previousLineup.roundNumber} (
                  {context.previousLineup.module}). La copia viene rivalidata su rosa e disponibilità
                  correnti.
                </p>
              ) : null}
              {context.draft ? (
                <p data-testid="formation-draft-hint">
                  Bozza salvata
                  {context.draft.copySourceRoundNumber
                    ? ` (copiata dal turno ${context.draft.copySourceRoundNumber})`
                    : ""}
                  . Conferma per schierarla.
                </p>
              ) : null}
              {(context.copyIssues ?? []).length > 0 ? (
                <div data-testid="formation-copy-issues">
                  <p className="fa-formation-layout__issues-title">
                    Se copi la formazione precedente:
                  </p>
                  <ul>
                    {context.copyIssues?.map((issue) => (
                      <li key={`${issue.code}-${issue.message}`}>{issue.message}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardBody>
          </Card>

          {replacementBanner ? (
            <RosterShortfallBanner
              banner={replacementBanner}
              onChoose={replacement.open}
              testId="formation-replacement-banner"
            />
          ) : null}

          {rosterBlock && !replacementBanner ? (
            <div data-testid="formation-roster-blocked" className="fa-formation-layout__issues" role="alert">
              <p className="fa-formation-layout__issues-title">Non puoi ancora schierare la formazione</p>
              <p>{rosterBlock}</p>
            </div>
          ) : null}

          {rosterNotices.length > 0 ? (
            <div data-testid="formation-roster-notices" className="fa-formation-layout__notice" role="status">
              <ul>
                {rosterNotices.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {/* Partite spostate fuori dal turno in attesa della scelta dell'admin (una sola richiesta). */}
          <MovedFixturesMemberNotice />

          {clientEvaluation.issues.length > 0 ? (
            <div data-testid="formation-issues" className="fa-formation-layout__issues" role="alert">
              <p className="fa-formation-layout__issues-title">
                Da correggere prima di salvare:
              </p>
              <ul>
                {clientEvaluation.issues.map((issue) => (
                  <li key={`${issue.code}-${issue.message}`}>{issue.message}</li>
                ))}
              </ul>
              {clientEvaluation.issues.some((issue) => issue.code === "bench_roles_invalid") ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy || !canModify}
                  onClick={() => fixActiveBench()}
                  data-testid="formation-fix-bench"
                >
                  Sistema la panchina
                </Button>
              ) : null}
            </div>
          ) : null}

          {hasUnsavedChanges && !(tacticalEvaluation.wouldConsume) ? (
            <p data-testid="formation-moves-reason" className="fa-formation-layout__moves-hint">
              Questo salvataggio non consuma mosse:{" "}
              {!context.lineup
                  ? "è la prima formazione salvata."
                  : lockedAthleteIds.length === 0
                    ? "nessuna partita della tua rosa è ancora iniziata."
                    : "la formazione risulta uguale a quella salvata."}
            </p>
          ) : null}

          {tacticalEvaluation.wouldConsume ? (
            <p data-testid="formation-moves-hint" className="fa-formation-layout__moves-hint">
              Questo salvataggio consumerà 1 mossa tattica ({movesRemaining} di {maxMoves}{" "}
              disponibili). Le sostituzioni automatiche non consumano mosse.
            </p>
          ) : null}

          {showActionsBar ? (
          <div className="fa-formation-layout__actions" ref={setActionsBar} data-testid="formation-actions">
            <div className="fa-formation-more" ref={moreRootRef}>
              <Button
                ref={moreTriggerRef}
                type="button"
                variant="secondary"
                className="fa-formation-more__trigger"
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                aria-controls="formation-more-menu"
                disabled={moreAllDisabled}
                onClick={() => setMoreOpen((open) => !open)}
                onKeyDown={onMoreTriggerKeyDown}
                data-testid="formation-more"
              >
                Altre azioni
              </Button>
              <div
                id="formation-more-menu"
                ref={moreMenuRef}
                role="menu"
                aria-label="Altre azioni"
                hidden={!moreOpen}
                className="fa-formation-more__menu"
                onKeyDown={onMoreMenuKeyDown}
                data-testid="formation-more-menu"
              >
                {/* Con la formazione tutta vuota non c'è nulla da salvare in bozza. */}
                {draftShown ? (
                  <Button
                    type="button"
                    variant="secondary"
                    role="menuitem"
                    tabIndex={-1}
                    className="fa-formation-more__item"
                    disabled={draftDisabled}
                    onClick={() => {
                      closeMore();
                      void saveDraft();
                    }}
                    loading={pendingAction === "draft"}
                    data-testid="formation-draft"
                  >
                    Salva bozza
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  role="menuitem"
                  tabIndex={-1}
                  className="fa-formation-more__item"
                  disabled={bestDisabled}
                  onClick={() => {
                    closeMore();
                    setBestModalOpen(true);
                  }}
                  data-testid="formation-apply-best"
                >
                  Applica formazione migliore
                </Button>
                {copyShown ? (
                  <Button
                    type="button"
                    variant="secondary"
                    role="menuitem"
                    tabIndex={-1}
                    className="fa-formation-more__item"
                    disabled={copyDisabled}
                    onClick={() => {
                      closeMore();
                      void copyFromPrevious();
                    }}
                    data-testid="formation-copy"
                  >
                    Copia formazione precedente
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  role="menuitem"
                  tabIndex={-1}
                  className="fa-formation-more__item"
                  disabled={revertDisabled}
                  onClick={() => {
                    closeMore();
                    revertChanges();
                  }}
                  data-testid="formation-revert"
                >
                  Annulla modifiche
                </Button>
                {resetShown && context.lineup ? (
                  <Button
                    type="button"
                    variant="secondary"
                    role="menuitem"
                    tabIndex={-1}
                    className="fa-formation-more__item"
                    disabled={resetDisabled}
                    loading={pendingAction === "reset"}
                    onClick={() => {
                      closeMore();
                      void resetToSavedLineup();
                    }}
                    title={`Elimina bozza e modifiche e rimette la formazione confermata di questo turno (${context.lineup.module}).`}
                    data-testid="formation-reset"
                  >
                    Ripristina formazione salvata
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  role="menuitem"
                  tabIndex={-1}
                  className="fa-formation-more__item fa-formation-clear"
                  disabled={clearDisabled}
                  onClick={() => {
                    closeMore();
                    setClearModalOpen(true);
                  }}
                  title={CLEAR_LINEUP_DESCRIPTION}
                  data-testid="formation-clear"
                >
                  {CLEAR_LINEUP_TITLE}
                </Button>
              </div>
            </div>
            <Button
              type="button"
              variant="primary"
              className="fa-formation-save"
              disabled={saveDisabled}
              onClick={() => void save()}
              loading={pendingAction === "save"}
              data-testid="formation-save"
            >
              {pendingAction === "save" ? "Salvataggio…" : "Salva formazione"}
            </Button>
            {replacementBanner ? <ReplacementAutoLineupNote /> : null}
            <Modal
              open={bestModalOpen}
              onClose={() => setBestModalOpen(false)}
              title="Applica la formazione migliore"
              footer={
                <>
                  <Button type="button" variant="secondary" onClick={() => setBestModalOpen(false)} data-testid="formation-best-cancel">
                    Annulla
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      setBestModalOpen(false);
                      void applyBestFormation(bestMode);
                    }}
                    data-testid="formation-best-confirm"
                  >
                    Applica
                  </Button>
                </>
              }
            >
              <p className="fa-field__hint">
                Come vuoi comporla? I calciatori già bloccati restano al loro posto.
              </p>
              <div className="fa-nop-radios" role="radiogroup" aria-label="Modulo">
                <button
                  type="button"
                  role="radio"
                  aria-checked={bestMode === "keep_module"}
                  className={bestMode === "keep_module" ? "fa-nop-radio fa-nop-radio--on" : "fa-nop-radio"}
                  onClick={() => setBestMode("keep_module")}
                  data-testid="formation-best-keep"
                >
                  <span className="fa-nop-radio__dot" aria-hidden="true" />
                  <span>
                    <strong>Mantieni il modulo attuale</strong>
                    <small>{`Cerco i migliori 11 con il tuo ${moduleCode}.`}</small>
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={bestMode === "best_module"}
                  className={bestMode === "best_module" ? "fa-nop-radio fa-nop-radio--on" : "fa-nop-radio"}
                  onClick={() => setBestMode("best_module")}
                  data-testid="formation-best-module"
                >
                  <span className="fa-nop-radio__dot" aria-hidden="true" />
                  <span>
                    <strong>Usa il modulo migliore</strong>
                    <small>Scelgo anche il modulo più forte.</small>
                  </span>
                </button>
              </div>
            </Modal>
            <Modal
              open={clearModalOpen}
              onClose={() => setClearModalOpen(false)}
              title={CLEAR_LINEUP_CONFIRM_TITLE}
              footer={
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setClearModalOpen(false)}
                    data-testid="formation-clear-cancel"
                  >
                    {CLEAR_LINEUP_CANCEL_LABEL}
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    onClick={() => {
                      setClearModalOpen(false);
                      clearLineup();
                    }}
                    data-testid="formation-clear-confirm"
                  >
                    {CLEAR_LINEUP_CONFIRM_LABEL}
                  </Button>
                </>
              }
            >
              <p className="fa-field__hint">{CLEAR_LINEUP_CONFIRM_BODY}</p>
              <ul className="fa-formation-clear__points" data-testid="formation-clear-points">
                {CLEAR_LINEUP_CONFIRM_POINTS.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </Modal>
          </div>
          ) : null}
          </aside>

          <div className="fa-formation-layout__main">
          <div className="fa-formation-layout__module-row" ref={movesRowRef}>
            <Select
              label="Modulo"
              value={moduleCode}
              onChange={(event) => changeModule(event.target.value as FantasyModule)}
              options={APPROVED_MODULES.map((code) => {
                const moduleMeta = context.modules.find((item) => item.code === code);
                const label = moduleMeta
                  ? `${code} (1P–${moduleMeta.defenders}D–${moduleMeta.midfielders}C–${moduleMeta.forwards}A)`
                  : code;
                const blocked = blockedModules.has(code);
                return { value: code, label: blocked ? `🔒 ${label}` : label, disabled: blocked };
              })}
              data-testid="formation-module"
              // Mentre arriva la formazione migliore (o un altro salvataggio) il modulo non cambia.
              disabled={busy || !canModify}
            />
            <Badge
              variant={movesRemaining === 0 ? "danger" : movesRemaining === 1 ? "warning" : "neutral"}
              data-testid="formation-moves-badge"
              title={`Mosse tattiche: ${movesUsed}/${maxMoves} usate`}
            >
              Mosse usate {movesUsed}/{maxMoves}
            </Badge>
            {context.modificationAllowed && movesExhausted ? (
              <span className="fa-formation-layout__moves-hint" data-testid="formation-moves-exhausted">
                🔒 Hai usato tutte e {maxMoves} le mosse: la formazione resta questa fino alla fine del turno.
              </span>
            ) : null}
            {tacticalEvaluation.wouldConsume ? (
              <Badge
                variant="accent"
                data-testid="formation-moves-draft-badge"
                title="Mossa in bozza: si conta solo quando salvi. «Annulla modifiche» la toglie."
              >
                Mossa in bozza → {Math.min(movesUsed + 1, maxMoves)}/{maxMoves}
              </Badge>
            ) : null}
          </div>

          <div className="fa-formation-legend" data-testid="formation-legend" aria-label="Legenda formazioni probabili">
            {PITCH_HALO_LEGEND.map((item) => (
              <span key={item.halo} className="fa-formation-legend__item" data-testid={`formation-legend-${item.halo}`}>
                <span className={`fa-formation-legend__dot fa-formation-legend__dot--${item.halo}`} />
                {item.label}
              </span>
            ))}
          </div>

          <div className="fa-formation-layout__pitch-row">
          <div className="fa-formation-layout__pitch">
            <FootballPitch
              key={context.fantasyTeamId ?? (targetTeamId || "self")}
              title={
                context.teamName ? `Modulo ${moduleCode} — ${context.teamName}` : `Modulo ${moduleCode}`
              }
              pitchAriaLabel={
                context.teamName ? `Formazione di ${context.teamName}` : "Formazione titolare"
              }
              players={pitchPlayers}
              positions={pitchPositions}
              onAthletePress={
                athleteCard
                  ? (athleteId) => {
                      // Un solo tocco, una scheda sola (Canvas 2A): la scheda del giocatore, col
                      // pulsante «Sostituisci in formazione» solo se modificabile e non bloccato.
                      const slot = displayStarters.indexOf(athleteId);
                      const kind = athleteCardFooter({
                        editable: canModify && slot >= 0,
                        locked: playerLocked(roster, athleteId, clock, lockMarginMinutes),
                      });
                      athleteCard.open(athleteId, {
                        roundId: context.roundId,
                        footer:
                          kind === "replace"
                            ? { kind: "replace", onPress: () => setReplaceSlot(slot) }
                            : kind === "locked"
                              ? { kind: "locked" }
                              : null,
                      });
                    }
                  : undefined
              }
            />
          </div>

          <div
            data-testid="formation-starters"
            className="fa-ds-showcase__stack fa-formation-layout__editor"
          >
            <h3 className="fa-formation-layout__section-title">Titolari</h3>
            {template.map((role, index) => {
              const currentId = displayStarters[index] ?? "";
              const lockedSlot = playerLocked(roster, currentId, clock, lockMarginMinutes);
              return (
                <StarterSlotField
                  key={`${moduleCode}-${index}`}
                  label={`${ROLE_LABEL[role]} ${index + 1}${lockedSlot ? " (bloccato)" : ""}`}
                  role={role}
                  value={currentId}
                  placeholder="Seleziona calciatore"
                  options={optionsForSlot(index, role)}
                  testId={`formation-starter-${index}`}
                  name={currentId ? playerName(roster, currentId) : undefined}
                  tone={currentId ? probableState(roster, currentId) : null}
                  countdown={currentId ? lockLabel(currentId) : null}
                  locked={lockedSlot}
                  movedFixture={Boolean(currentId) && movedFixtureIds.has(currentId)}
                  disabled={!canModify}
                  hint={
                    lockedSlot
                      ? "Partita già iniziata: sostituirlo con un altro calciatore viene rifiutato."
                      : undefined
                  }
                  onSelect={(athleteId) => assignStarter(index, athleteId)}
                  openRequest={replaceSlot === index}
                  onOpenRequestHandled={clearReplaceSlot}
                />
              );
            })}
          </div>
          </div>

          <div data-testid="formation-bench-order" className="fa-ds-showcase__stack fa-formation-layout__bench">
            <p data-testid="formation-sub-hint">
              La panchina ha {benchActive} posti: 1 portiere, 3 difensori, 3 centrocampisti e 3
              attaccanti. Entrano al massimo {maxSubs} panchinari, nell&apos;ordine sotto e solo a
              parità di ruolo (P con P, D con D, C con C, A con A). Dal {benchActive + 1}° in poi è
              tribuna.
            </p>
            <p className="fa-bench-touch-hint">
              Tocca un calciatore per scambiarlo con un altro dello stesso ruolo (i bloccati non
              compaiono; se nei primi {benchActive} manca un ruolo, anche con chi manca); il numero
              a sinistra è l&apos;ordine di ingresso.
            </p>
            {displayBench.length === 0 ? (
              <p data-testid="formation-bench-empty">Nessun panchinaro: tutti i calciatori sono titolari.</p>
            ) : (
              <div className="fa-formation-layout__benches">
                <div>
                  <h4 className="fa-formation-layout__section-title">
                    Panchina — {benchActive} posti · massimo {maxSubs} subentri
                  </h4>
                  {panchinaIds.length === 0 ? (
                    <p data-testid="formation-panchina-empty">Nessun panchinaro disponibile.</p>
                  ) : (
                    <ol className="fa-bench-order" data-testid="formation-bench-panchina">
                      {displayBench.map((athleteId, index) =>
                        index < benchActive ? (
                          <BenchOrderRow
                            key={athleteId}
                            athleteId={athleteId}
                            index={index}
                            canEnter
                            name={playerName(roster, athleteId)}
                            role={playerRole(roster, athleteId)}
                            locked={playerLocked(roster, athleteId, clock, lockMarginMinutes)}
                            disabled={!canModify || roleQuotaExcessIds.includes(athleteId)}
                            options={displayBench.map((_, target) => ({
                              value: String(target),
                              label: `${target + 1}°`,
                              disabled: !canMoveBenchTo(index, target),
                            }))}
                            onMove={(target) => moveBenchTo(index, target)}
                            choices={benchChoicesFor(index)}
                            onAssign={(athleteId) => assignBenchPlayer(index, athleteId)}
                            scoreLabel={playerScoreLabel(roster, athleteId)}
                            probable={isProbableStarter(athleteId)}
                            state={probableState(roster, athleteId)}
                            lockCountdown={lockLabel(athleteId)}
                            badges={playerBadges(roster, athleteId)}
                            movedFixture={movedFixtureIds.has(athleteId)}
                          />
                        ) : null,
                      )}
                    </ol>
                  )}
                </div>
                <div>
                  <h4 className="fa-formation-layout__section-title">Tribuna</h4>
                  {tribunaIds.length === 0 ? (
                    <p data-testid="formation-tribuna-empty">
                      Nessuno oltre i {benchActive} posti di panchina: tutta la rosa disponibile è
                      titolare o in panchina.
                    </p>
                  ) : (
                    <ol className="fa-bench-order" data-testid="formation-bench-tribuna">
                      {displayBench.map((athleteId, index) =>
                        index >= benchActive ? (
                          <BenchOrderRow
                            key={athleteId}
                            athleteId={athleteId}
                            index={index}
                            canEnter={false}
                            name={playerName(roster, athleteId)}
                            role={playerRole(roster, athleteId)}
                            locked={playerLocked(roster, athleteId, clock, lockMarginMinutes)}
                            disabled={!canModify || roleQuotaExcessIds.includes(athleteId)}
                            options={displayBench.map((_, target) => ({
                              value: String(target),
                              label: `${target + 1}°`,
                              disabled: !canMoveBenchTo(index, target),
                            }))}
                            onMove={(target) => moveBenchTo(index, target)}
                            choices={benchChoicesFor(index)}
                            onAssign={(athleteId) => assignBenchPlayer(index, athleteId)}
                            scoreLabel={playerScoreLabel(roster, athleteId)}
                            probable={isProbableStarter(athleteId)}
                            state={probableState(roster, athleteId)}
                            lockCountdown={lockLabel(athleteId)}
                            badges={playerBadges(roster, athleteId)}
                            movedFixture={movedFixtureIds.has(athleteId)}
                          />
                        ) : null,
                      )}
                    </ol>
                  )}
                </div>
              </div>
            )}
          </div>
          </div>
        </div>
      ) : null}
    </PageContainer>
  );
}
