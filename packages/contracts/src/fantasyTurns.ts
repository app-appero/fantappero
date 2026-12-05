/** European fantasy turn contracts and shared cutoff rules (EP06-01 / EP06-07). */

export type FantasyTurnStatus = "scheduled" | "open" | "locked" | "skipped";

/** Etichette mostrate all'utente. I valori API restano in inglese. */
export const FANTASY_TURN_STATUS_LABEL: Record<FantasyTurnStatus, string> = {
  scheduled: "Programmato",
  open: "Aperto",
  locked: "Chiuso",
  // Decisione di Rosario del 21/11: un turno sotto la soglia di copertura si legge «Turno saltato».
  skipped: "Turno saltato",
};

export function labelFantasyTurnStatus(status: string | null | undefined): string {
  if (status == null || status === "") {
    return "";
  }
  if (status in FANTASY_TURN_STATUS_LABEL) {
    return FANTASY_TURN_STATUS_LABEL[status as FantasyTurnStatus];
  }
  return status;
}

export type FantasyTurnKind = "weekend" | "midweek";

export type FantasyRoundFixtureReason = "window" | "admin_include";

export type FantasyRoundHomologationStatus = "provisional" | "homologated";

export interface FantasyTurnFixture {
  id: string;
  fixtureId: string;
  includedReason: FantasyRoundFixtureReason;
  excludedAt: string | null;
  kickoffAt: string | null;
  observedKickoffAt: string | null;
  lockLatchedAt: string | null;
  statusShort: string;
  statusElapsed: number | null;
  homeGoals: number | null;
  awayGoals: number | null;
  homeClubName: string;
  awayClubName: string;
  homeClubLogoUrl: string | null;
  awayClubLogoUrl: string | null;
  competitionName: string | null;
  providerId: number;
  /** Ultimo aggiornamento del dato normalizzato (EP13-P04). */
  updatedAt: string | null;
  feedState: ProviderFeedState;
  feedStateLabel: string;
}

/**
 * Quanto ci si può fidare di ciò che si vede (EP13-P04). Derivato dall'ultimo
 * aggiornamento normalizzato: è un'inferenza, non un fatto registrato.
 */
export type ProviderFeedState =
  | "fresh"
  | "delayed"
  | "stale"
  | "degraded"
  | "unavailable";

export interface FixtureTimelineEvent {
  id: string;
  minuteElapsed: number | null;
  minuteExtra: number | null;
  /** Già formattato: `45+2'`, oppure `—` se il minuto non è noto. */
  minuteLabel: string;
  eventType: string;
  eventDetail: string | null;
  scoringKind: string | null;
  clubId: string | null;
  clubName: string | null;
  /** Id interno del calciatore: usare per collegare l'evento alla formazione, mai il nome. */
  athleteId: string | null;
  athleteName: string | null;
  relatedAthleteId: string | null;
  relatedAthleteName: string | null;
  comments: string | null;
}

export interface FixtureLineupPlayer {
  athleteId: string | null;
  name: string;
  shirtNumber: number | null;
  position: string | null;
  grid: string | null;
  photoUrl: string | null;
  /** Ruolo fantacalcistico P/D/C/A, quando il calciatore è abbinato alla rosa. */
  role?: string | null;
  /** Ordine di ingresso previsto in panchina (1 = primo cambio). */
  benchOrder?: number | null;
  substitutedOutMinute?: number | null;
  substitutedInMinute?: number | null;
}

export interface FixtureLineup {
  clubName: string;
  clubLogoUrl: string | null;
  formation: string | null;
  coachName: string | null;
  starters: FixtureLineupPlayer[];
  bench: FixtureLineupPlayer[];
  /** `official` = formazione ufficiale già salvata. `predicted` = probabile, non sostituisce l'ufficiale. */
  lineupKind?: "official" | "predicted" | null;
  lineupNote?: string | null;
}

export interface FixtureUnavailablePlayer {
  athleteId: string | null;
  name: string;
  clubName: string | null;
  side: "home" | "away" | string;
  kind: string | null;
  label: string | null;
  blocksSelection: boolean;
  /** 1.5: assente solo «in dubbio» (può giocare). Assente da un backend più vecchio. */
  probableDoubt?: boolean;
}

/** Dettaglio partita live: risultato, formazioni ufficiali e cronologia. */
export interface FixtureLiveDetail {
  fixtureId: string;
  turnId: string;
  leagueId: string;
  providerId: number;
  competitionName: string | null;
  homeClubId: string;
  awayClubId: string;
  homeClubName: string;
  awayClubName: string;
  homeClubLogoUrl: string | null;
  awayClubLogoUrl: string | null;
  homeGoals: number | null;
  awayGoals: number | null;
  statusShort: string;
  statusElapsed: number | null;
  venueName: string | null;
  venueCity: string | null;
  referee: string | null;
  kickoffAt: string | null;
  updatedAt: string | null;
  feedState: ProviderFeedState;
  feedStateLabel: string;
  /** `null` quando non c'è né la formazione ufficiale né una probabile utilizzabile. */
  homeLineup: FixtureLineup | null;
  awayLineup: FixtureLineup | null;
  unavailablePlayers?: FixtureUnavailablePlayer[];
  events: FixtureTimelineEvent[];
}

export interface PredictedLineupSyncResult {
  fixturesConsidered: number;
  matchesLinked: number;
  snapshotsSaved: number;
  skippedRecent: number;
  skippedUnmatched: number;
  rejected: number;
  warnings: number;
  requestsMade: number;
  message: string | null;
}

export interface FantasyTurnSummary {
  id: string;
  leagueId: string;
  number: number;
  kind: FantasyTurnKind;
  windowStartAt: string;
  windowEndAt: string;
  opensAt: string | null;
  closesAt: string | null;
  cutoffAt: string | null;
  /**
   * Primo blocco reale del turno: primo calcio d'inizio (`cutoffAt`) meno il margine di blocco
   * della lega (decisione del 16/11). Assente nelle risposte dei backend più vecchi.
   */
  firstLockAt?: string | null;
  status: FantasyTurnStatus;
  effectiveStatus: FantasyTurnStatus;
  skipReason: string | null;
  fixtureCount: number;
  generatedAt: string;
  modificationAllowed: boolean;
  /** Stato aggregato dalle fixture reali (§23) — distinto dal ciclo di vita fantasy sopra. */
  matchStatus: FantasyTurnAggregateStatus;
  /** Turno finito prima della creazione della lega: mai disputato dalla lega, non si mostra nei menù. */
  beforeLeagueCreation?: boolean;
  /** «Giornata» della lega (1 = primo turno disputato). Solo etichetta: i dati restano sul turno europeo. */
  leagueRoundNumber?: number | null;
}

export interface FantasyTurnDetail extends FantasyTurnSummary {
  homologationStatus: FantasyRoundHomologationStatus;
  fixtures: FantasyTurnFixture[];
  /** Partite escluse dall'admin, che si possono rimettere nel turno. */
  excludedFixtures?: FantasyTurnFixture[];
}

export interface FantasyTurnPreview {
  kind: FantasyTurnKind;
  windowStartAt: string;
  windowEndAt: string;
  timezone: string;
  eligibleCount: number;
  minRequired: number;
  thresholdOk: boolean;
  skipReason: string | null;
  cutoffAt: string | null;
  fixtures: FantasyTurnFixture[];
}

export interface EnsureFantasyTurnsResponse {
  leagueId: string;
  created: number;
  opened: number;
  upgraded: number;
  duplicates: number;
  waiting: number;
  horizonDays: number;
}

/** Esito del comando unico "Aggiorna calendario" (backfill stagionale). */
export interface FantasyCalendarRefreshResult {
  leagueId: string;
  fixturesCreated: number;
  fixturesUpdated: number;
  fixturesUnchanged: number;
  fixturesNeedingDate: number;
  roundsCreated: number;
  roundsUpdated: number;
  roundsRealigned: number;
  /** Turni "fantasma" (senza nessuna partita reale) rimossi in questo giro. */
  roundsRemoved: number;
  message: string;
}

/** Esito di "Calcola giornata corrente" per singola lega (EP-turni-calcolo). */
export interface RoundCalculationResult {
  roundId: string;
  roundNumber: number;
  fixturesScored: number;
  fallbackResolvedFromDraft: number;
  fallbackResolvedFromPreviousRound: number;
  fallbackResolvedAsZero: number;
  resultFinal: boolean;
  homologated: boolean;
}

export interface FantasyCalendarRefreshJob {
  jobId: string;
  status: string;
  message: string;
}

export interface FantasyCalendarRefreshProgress {
  jobId: string;
  status: "queued" | "running" | "completed" | "failed" | string;
  percent: number;
  stage: string;
  message: string;
  errorCode?: string | null;
  result?: FantasyCalendarRefreshResult | null;
}

/** Fixture nota (competizione/squadre/round) ma senza data/ora dal provider. */
export interface PendingFixtureSummary {
  fixtureId: string;
  competitionName: string | null;
  roundLabel: string | null;
  homeClubName: string;
  awayClubName: string;
  statusShort: string;
}

export interface GenerateFantasyTurnRequest {
  kind: FantasyTurnKind;
  /** ISO date (YYYY-MM-DD) used to resolve the weekend/midweek window. */
  anchorDate: string;
}

export interface ExcludeFantasyTurnFixtureRequest {
  fixtureId: string;
}

/** Esito di un'esclusione (singola o massiva) seguita dal ricalcolo della giornata. */
export interface FantasyTurnExclusionResult {
  turn: FantasyTurnDetail;
  excludedCount: number;
  recalculated: boolean;
  resultFinal: boolean;
  homologated: boolean;
  /**
   * `true` quando non c'era niente da ricalcolare: la lega non ha ancora un calendario H2H.
   * Assente nelle risposte dei backend più vecchi.
   */
  recalculationSkipped?: boolean;
  message: string;
}

/** Azioni dell'admin sulle partite di un turno (Escludi, Rimetti nel turno, Escludi non disputate). */
export type FantasyTurnExclusionKind = "exclude" | "reinclude" | "exclude_unplayed";

/**
 * Testo mostrato mentre l'esclusione (o la reinclusione) è in corso. Il ricalcolo della
 * giornata si annuncia solo se la lega ha un calendario H2H: senza calendario non c'è niente
 * da ricalcolare (QA 20-21/11).
 */
export function exclusionProgressMessage(
  kind: FantasyTurnExclusionKind,
  hasCalendar: boolean,
): string {
  const action = kind === "reinclude" ? "Reinclusione in corso" : "Esclusione in corso";
  return hasCalendar ? `${action}. Poi ricalcolo la giornata.` : `${action}.`;
}

/**
 * Colore dell'avviso con l'esito: «attenzione» solo se il ricalcolo è stato tentato e non è
 * riuscito, non quando non c'era niente da ricalcolare.
 */
export function exclusionResultTone(
  result: Pick<
    FantasyTurnExclusionResult,
    "recalculated" | "resultFinal" | "homologated" | "recalculationSkipped"
  >,
): "success" | "info" | "warning" {
  if (result.homologated || result.resultFinal || result.recalculationSkipped) {
    return "success";
  }
  return result.recalculated ? "info" : "warning";
}

export type FantasyFixtureMatchStatus =
  | "scheduled"
  | "live"
  | "finished"
  | "postponed"
  | "needs_update";

const STARTED_FIXTURE_STATUSES = new Set([
  "1H",
  "HT",
  "2H",
  "ET",
  "BT",
  "P",
  "LIVE",
  "INT",
  "SUSP",
  "FT",
  "AET",
  "PEN",
]);

const CUTOFF_EXCLUDED_STATUSES = new Set(["CANC", "ABD", "AWD", "WO"]);
const POSTPONED_FIXTURE_STATUSES = new Set(["PST"]);
const INACTIVE_FIXTURE_STATUSES = new Set(["PST", "CANC", "ABD", "AWD", "WO"]);

function ensureUtcMs(value: string | Date): number {
  const date = typeof value === "string" ? new Date(value) : value;
  return date.getTime();
}

function optionalUtcMs(value: string | Date | null | undefined): number | null {
  if (value == null) {
    return null;
  }
  const ms = ensureUtcMs(value);
  return Number.isNaN(ms) ? null : ms;
}

/** Earliest kickoff among included fixtures; simultaneous kickoffs share the same cutoff. */
export function computeCutoff(kickoffs: ReadonlyArray<string | Date>): string | null {
  if (kickoffs.length === 0) {
    return null;
  }
  let minMs = Number.POSITIVE_INFINITY;
  for (const kickoff of kickoffs) {
    const ms = ensureUtcMs(kickoff);
    if (Number.isNaN(ms)) {
      continue;
    }
    if (ms < minMs) {
      minMs = ms;
    }
  }
  if (!Number.isFinite(minMs)) {
    return null;
  }
  return new Date(minMs).toISOString();
}

export function deriveEffectiveStatus(
  stored: FantasyTurnStatus,
  now: string | Date,
  cutoffAt: string | Date | null | undefined,
): FantasyTurnStatus {
  if (stored === "skipped" || stored === "locked" || stored === "scheduled") {
    return stored;
  }
  if (stored === "open" && cutoffAt) {
    if (ensureUtcMs(now) >= ensureUtcMs(cutoffAt)) {
      return "locked";
    }
  }
  return stored;
}

export function isModificationAllowed(
  stored: FantasyTurnStatus,
  now: string | Date,
  cutoffAt: string | Date | null | undefined,
): boolean {
  return deriveEffectiveStatus(stored, now, cutoffAt) === "scheduled";
}

export function kickoffCountsForCutoff(
  kickoffAt: string | Date | null | undefined,
  statusShort: string | null | undefined,
  now: string | Date,
): boolean {
  const kickoffMs = optionalUtcMs(kickoffAt);
  if (kickoffMs == null) {
    return false;
  }
  const status = (statusShort ?? "").trim().toUpperCase();
  if (CUTOFF_EXCLUDED_STATUSES.has(status)) {
    return false;
  }
  if (POSTPONED_FIXTURE_STATUSES.has(status)) {
    return kickoffMs > ensureUtcMs(now);
  }
  return true;
}

/**
 * Recalculate cutoff from current live kickoffs without moving it later after
 * the previously published instant has elapsed (no retroactive unlock).
 */
export function applyCutoffRecalculation(
  previousCutoff: string | Date | null | undefined,
  candidateCutoff: string | Date | null | undefined,
  now: string | Date,
): string | null {
  const previousMs = optionalUtcMs(previousCutoff);
  const candidateMs = optionalUtcMs(candidateCutoff);
  const nowMs = ensureUtcMs(now);
  if (previousMs != null && nowMs >= previousMs) {
    if (candidateMs == null || candidateMs > previousMs) {
      return new Date(previousMs).toISOString();
    }
    return new Date(candidateMs).toISOString();
  }
  return candidateMs == null ? null : new Date(candidateMs).toISOString();
}

export interface KickoffLockState {
  observedKickoffAt: string | null;
  lockLatchedAt: string | null;
  justLatched: boolean;
}

/** Latch lock when a published kickoff elapses; later PST/time shifts cannot unlock. */
export function reconcileFixtureKickoffLock(input: {
  now: string | Date;
  currentKickoffAt: string | Date | null | undefined;
  statusShort?: string | null;
  observedKickoffAt: string | Date | null | undefined;
  lockLatchedAt: string | Date | null | undefined;
}): KickoffLockState {
  const nowMs = ensureUtcMs(input.now);
  const observedMs = optionalUtcMs(input.observedKickoffAt);
  const currentMs = optionalUtcMs(input.currentKickoffAt);
  let latchedMs = optionalUtcMs(input.lockLatchedAt);
  const status = (input.statusShort ?? "").trim().toUpperCase();
  let justLatched = false;

  if (latchedMs == null) {
    const publishedElapsed = observedMs != null && nowMs >= observedMs;
    const currentElapsed =
      currentMs != null && !INACTIVE_FIXTURE_STATUSES.has(status) && nowMs >= currentMs;
    const started = STARTED_FIXTURE_STATUSES.has(status);
    if (publishedElapsed || currentElapsed || started) {
      latchedMs = observedMs ?? currentMs ?? nowMs;
      justLatched = true;
    }
  }

  const newObservedMs = currentMs ?? observedMs;
  return {
    observedKickoffAt: newObservedMs == null ? null : new Date(newObservedMs).toISOString(),
    lockLatchedAt: latchedMs == null ? null : new Date(latchedMs).toISOString(),
    justLatched,
  };
}

/**
 * Partite che in questo turno non producono un risultato: rinviate (PST) o
 * non disputate (cancellate, abbandonate, a tavolino). Le «in programma» (NS)
 * restano fuori: sono ancora da giocare e non vanno escluse in blocco.
 */
export function isUnplayedFixtureStatus(statusShort: string | null | undefined): boolean {
  const status = (statusShort ?? "").trim().toUpperCase();
  return INACTIVE_FIXTURE_STATUSES.has(status);
}

export function mapFixtureMatchStatus(
  statusShort: string | null | undefined,
  kickoffAt?: string | Date | null,
): FantasyFixtureMatchStatus {
  const status = (statusShort ?? "").trim().toUpperCase();
  if (POSTPONED_FIXTURE_STATUSES.has(status) || CUTOFF_EXCLUDED_STATUSES.has(status)) {
    return "postponed";
  }
  if (status === "FT" || status === "AET" || status === "PEN") {
    return "finished";
  }
  if (STARTED_FIXTURE_STATUSES.has(status)) {
    return "live";
  }
  // Nota fin qui dal provider (competizione/squadre/round) ma senza data/ora
  // definitiva: non può ancora appartenere a nessuna finestra di turno.
  if (kickoffAt === null || (kickoffAt === undefined && status === "TBD")) {
    return "needs_update";
  }
  return "scheduled";
}

/** Aggregato di stato per un turno con più partite (§23 numerazione turni). */
export type FantasyTurnAggregateStatus = "completed" | "live" | "scheduled" | "needs_update";

export function aggregateTurnStatus(
  fixtures: ReadonlyArray<{ statusShort: string | null | undefined; kickoffAt: string | null }>,
): FantasyTurnAggregateStatus {
  if (fixtures.length === 0) {
    return "needs_update";
  }
  const statuses = fixtures.map((fixture) =>
    mapFixtureMatchStatus(fixture.statusShort, fixture.kickoffAt),
  );
  if (statuses.some((status) => status === "live")) {
    return "live";
  }
  if (statuses.some((status) => status === "needs_update")) {
    return "needs_update";
  }
  if (statuses.every((status) => status === "finished" || status === "postponed")) {
    return "completed";
  }
  return "scheduled";
}

/**
 * Stato mostrato all'utente per un turno. Deliberatamente ridotto a quattro
 * voci: gli stati interni (`scheduled`/`open`/`locked`/`skipped`,
 * `provisional`/`homologated`) servono al backend per il ciclo di vita delle
 * formazioni, ma esporli produceva un elenco incomprensibile in cui turni
 * futuri identici fra loro apparivano "Programmato" o "Aperto" a seconda del
 * momento in cui erano stati generati.
 */
export type TurnDisplayState = "completed" | "live" | "next" | "upcoming" | "skipped";

export const TURN_DISPLAY_LABEL: Record<TurnDisplayState, string> = {
  completed: "Completato",
  live: "In corso",
  next: "Prossimo",
  upcoming: "Da disputare",
  // Decisione di Rosario del 21/11: non «Da disputare» per un turno sotto la soglia.
  skipped: "Turno saltato",
};

/** Ciò che serve per collocare un turno rispetto ad adesso (i campi di stato sono facoltativi). */
export type TurnDisplayInput = {
  matchStatus: FantasyTurnAggregateStatus;
  status?: FantasyTurnStatus;
  effectiveStatus?: FantasyTurnStatus;
  cutoffAt?: string | null;
  firstLockAt?: string | null;
  /** Fine della finestra del turno: serve a scartare i turni rimasti «non conclusi» da giorni. */
  windowEndAt?: string | null;
  closesAt?: string | null;
  beforeLeagueCreation?: boolean;
  leagueRoundNumber?: number | null;
};

/** Turni da mostrare nei menù: quelli già finiti prima della creazione della lega non contano. */
export function leagueVisibleTurns<T extends { beforeLeagueCreation?: boolean }>(
  turns: readonly T[],
): T[] {
  return turns.filter((turn) => !turn.beforeLeagueCreation);
}

/**
 * Nome del turno nei menù e nelle intestazioni (etichetta A scelta da Rosario il 5/12):
 * «Giornata 2 · Turno europeo 13». Senza `leagueRoundNumber` (backend vecchio) resta «Turno 13».
 */
export function leagueTurnName(turn: {
  number: number;
  leagueRoundNumber?: number | null;
}): string {
  return turn.leagueRoundNumber != null
    ? `Giornata ${turn.leagueRoundNumber} · Turno europeo ${turn.number}`
    : `Turno ${turn.number}`;
}

/** Un turno la cui finestra è finita da oltre questi giorni non è più «il turno attuale». */
export const STALE_TURN_DAYS = 2;

/**
 * Turno vecchio rimasto «non concluso» (es. una partita di ottobre bloccata in stato live o
 * sospeso, bug pilota 4/12): la sua finestra è finita da più di `STALE_TURN_DAYS` giorni.
 */
export function isStaleTurn(turn: TurnDisplayInput, now: Date = new Date()): boolean {
  const end = turn.windowEndAt ?? turn.closesAt ?? null;
  if (!end) {
    return false;
  }
  const endMs = Date.parse(end);
  return Number.isFinite(endMs) && now.getTime() - endMs > STALE_TURN_DAYS * 24 * 60 * 60 * 1000;
}

function turnLifecycleStatus(turn: TurnDisplayInput): FantasyTurnStatus | undefined {
  return turn.effectiveStatus ?? turn.status;
}

/** Turno sotto la soglia di copertura (`skipped`): non si gioca. */
export function isSkippedTurn(turn: TurnDisplayInput): boolean {
  return turnLifecycleStatus(turn) === "skipped";
}

/**
 * Il turno è già iniziato: è chiuso (`locked`), oppure è aperto e il primo blocco reale
 * (primo calcio d'inizio meno il margine di lega, `firstLockAt`) è passato. Senza
 * `firstLockAt` (backend più vecchio) vale il primo calcio d'inizio.
 */
export function turnHasStarted(turn: TurnDisplayInput, now: Date = new Date()): boolean {
  const status = turnLifecycleStatus(turn);
  if (status === "locked") {
    return true;
  }
  if (status !== "open") {
    return false;
  }
  const lockAt = turn.firstLockAt ?? turn.cutoffAt ?? null;
  if (!lockAt) {
    return false;
  }
  const lockMs = Date.parse(lockAt);
  return Number.isFinite(lockMs) && now.getTime() >= lockMs;
}

/**
 * Colloca ogni turno rispetto ad *adesso*, non rispetto al suo stato interno:
 * saltato, concluso, in corso, il primo ancora da giocare, tutti gli altri.
 * `turns` deve essere ordinato per numero crescente.
 *
 * «In corso» non è solo una partita live: anche un turno aperto il cui primo blocco è
 * passato (le formazioni sono già bloccate) è in corso, non «Prossimo» (QA 20-21/11).
 * Un turno saltato non prende il posto del prossimo.
 */
export function resolveTurnDisplayStates<T extends TurnDisplayInput>(
  turns: readonly T[],
  now: Date = new Date(),
): TurnDisplayState[] {
  let nextAssigned = false;
  return turns.map((turn) => {
    if (isSkippedTurn(turn)) {
      return "skipped";
    }
    if (turn.matchStatus === "live") {
      // Un turno in corso è già "adesso": non c'è un prossimo prima di lui.
      nextAssigned = true;
      return "live";
    }
    if (turn.matchStatus === "completed") {
      return "completed";
    }
    if (turnHasStarted(turn, now)) {
      // Primo blocco passato: le formazioni sono bloccate anche se nessuna partita è live.
      nextAssigned = true;
      return "live";
    }
    if (!nextAssigned) {
      nextAssigned = true;
      return "next";
    }
    return "upcoming";
  });
}

/**
 * Turno di default da mostrare all'apertura di Turni Europei: il primo non
 * ancora concluso (i turni arrivano già ordinati per numero/cronologia); se
 * sono tutti conclusi, l'ultimo. Il backfill copre l'intera stagione, quindi
 * "il primo della lista" sarebbe sempre l'inizio stagione — questo riporta
 * la vista di default a "adesso", come già fa `resolveDefaultH2HRound`.
 *
 * Un turno saltato (sotto la soglia partite, non si gioca) non prende il
 * posto di quello giocabile che viene dopo: se esiste un turno non concluso
 * e non saltato, vince quello. Se i turni saltati non conclusi sono gli
 * unici rimasti, vale la scelta di prima (il primo non concluso). Specchio
 * di `resolve_default_turn` in `backend/src/fantasy_turns/rules.py`.
 *
 * I turni con la finestra finita da oltre 2 giorni e ancora «non conclusi» sono ignorati (bug
 * pilota 4/12: il turno 6 di ottobre, con una partita bloccata, vinceva sul 13).
 */
export function resolveDefaultEuropeanTurn<T extends TurnDisplayInput>(
  turns: readonly T[],
  now: Date = new Date(),
): T | null {
  // Un turno vecchio rimasto «non concluso» (finestra finita da giorni) non è il turno attuale.
  const unfinished = turns.filter(
    (turn) =>
      turn.matchStatus !== "completed" && !isStaleTurn(turn, now) && !turn.beforeLeagueCreation,
  );
  const playable = unfinished.find((turn) => !isSkippedTurn(turn));
  if (playable) {
    return playable;
  }
  return unfinished[0] ?? turns[turns.length - 1] ?? null;
}
