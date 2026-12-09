/** League configuration contracts (EP03-02). */

import type { AthleteCardMatchup } from "./athleteMatchups.js";
import type { AthleteCareerRow, AthleteMarketFields } from "./athleteValue.js";
import type { RatingVariant } from "./ratingVariants.js";

export type LeagueState =
  | "draft"
  | "configuring"
  | "auction"
  | "active"
  | "concluded"
  | "archived";

/**
 * Sezione del pannello amministrazione a cui la UI può rimandare l'admin per
 * risolvere un blocker (EP03-05-UX). Puramente indicativo lato client.
 */
export type LeagueLifecycleActionHint = "rules" | "members" | "calendar" | "teams";

export interface LeagueLifecycleBlocker {
  code: string;
  message: string;
  actionHint?: LeagueLifecycleActionHint | null;
}

export interface LeagueLifecycle {
  state: LeagueState;
  allowedTransitions: LeagueState[];
  blockers: LeagueLifecycleBlocker[];
}

export interface TransitionLeagueStateRequest {
  targetState: LeagueState;
}

/**
 * Colore associato a ogni stato lega, per un pallino al posto di un badge
 * testuale (occupa troppo spazio in header). Fonte unica per web e mobile:
 * il mobile lo usa come colore di sfondo di un pallino vero, il web come
 * carattere emoji a cerchio pieno (nessun modo affidabile di colorare una
 * `<option>` nativa via CSS su ogni browser — vedi `LEAGUE_STATE_DOT_EMOJI`).
 */
export const LEAGUE_STATE_DOT_COLOR: Record<LeagueState, string> = {
  draft: "#9CA3AF",
  configuring: "#FBBF24",
  auction: "#FB923C",
  active: "#34D399",
  concluded: "#60A5FA",
  archived: "#6B7280",
};

/** Stesso colore di `LEAGUE_STATE_DOT_COLOR`, come emoji a cerchio pieno. */
export const LEAGUE_STATE_DOT_EMOJI: Record<LeagueState, string> = {
  draft: "⚪",
  configuring: "🟡",
  auction: "🟠",
  active: "🟢",
  concluded: "🔵",
  archived: "⚫",
};

/**
 * Percorso "a tappe" mostrato all'admin (fase 1 semplificata):
 * Impostazione (include asta opzionale) → Campionato → Conclusa.
 */
export type LeagueLifecyclePhaseKey = "setup" | "season" | "done";

export interface LeagueLifecyclePhase {
  key: LeagueLifecyclePhaseKey;
  label: string;
  states: LeagueState[];
}

export const LEAGUE_LIFECYCLE_PHASES: readonly LeagueLifecyclePhase[] = [
  { key: "setup", label: "Impostazione", states: ["draft", "configuring", "auction"] },
  { key: "season", label: "Campionato", states: ["active"] },
  { key: "done", label: "Conclusa", states: ["concluded", "archived"] },
];

/** Indice (0-based) della fase corrente nello stepper, -1 se non mappato. */
export function leagueLifecyclePhaseIndex(state: LeagueState): number {
  return LEAGUE_LIFECYCLE_PHASES.findIndex((phase) => phase.states.includes(state));
}

/** Target primario "avanti": da setup si punta al campionato, non più all'asta. */
const FORWARD_TARGET: Partial<Record<LeagueState, LeagueState>> = {
  draft: "configuring",
  configuring: "active",
  auction: "active",
  concluded: "archived",
};

const FORWARD_ACTION_LABEL: Partial<Record<LeagueState, string>> = {
  draft: "Inizia la configurazione",
  configuring: "Avvia stagione",
  auction: "Avvia stagione",
  concluded: "Archivia la lega",
};

/** Asta opzionale durante l'impostazione (secondaria rispetto ad Avvia stagione). */
const OPTIONAL_AUCTION_LABEL = "Avvia l'asta";

const ROLLBACK_TARGET: Partial<Record<LeagueState, LeagueState>> = {
  auction: "configuring",
};

const ROLLBACK_ACTION_LABEL: Partial<Record<LeagueState, string>> = {
  auction: "Torna in configurazione",
};

/** Un solo passo "in avanti" per volta, invece di un elenco di stati grezzi. */
export interface LeagueLifecycleStep {
  forwardTarget: LeagueState | null;
  forwardLabel: string | null;
  /** True quando nessun blocker impedisce la transizione in avanti. */
  forwardEnabled: boolean;
  /** CTA secondaria: asta da configuring, se ancora consentita. */
  optionalAuctionEnabled: boolean;
  optionalAuctionLabel: string | null;
  rollbackTarget: LeagueState | null;
  rollbackLabel: string | null;
}

export function describeLeagueLifecycleStep(lifecycle: LeagueLifecycle): LeagueLifecycleStep {
  const forwardTarget = FORWARD_TARGET[lifecycle.state] ?? null;
  const rollbackTarget = ROLLBACK_TARGET[lifecycle.state] ?? null;
  const optionalAuctionEnabled =
    lifecycle.state === "configuring" && lifecycle.allowedTransitions.includes("auction");
  return {
    forwardTarget,
    forwardLabel: forwardTarget ? (FORWARD_ACTION_LABEL[lifecycle.state] ?? null) : null,
    forwardEnabled:
      forwardTarget !== null && lifecycle.allowedTransitions.includes(forwardTarget),
    optionalAuctionEnabled,
    optionalAuctionLabel: optionalAuctionEnabled ? OPTIONAL_AUCTION_LABEL : null,
    rollbackTarget,
    rollbackLabel: rollbackTarget ? (ROLLBACK_ACTION_LABEL[lifecycle.state] ?? null) : null,
  };
}

/**
 * Dove porta il «Prossimo passo» della home lega. Web e app lo traducono nella loro pagina
 * (link con `?lega=` sul web, schermata sull'app).
 */
export type LeagueNextStepTarget = "admin" | "roster" | "auction" | "formation" | "standings";

export interface LeagueNextStep {
  title: string;
  actionLabel: string;
  target: LeagueNextStepTarget;
}

/**
 * «Prossimo passo» della home lega secondo la fase (QA 19-20/11): mentre la lega è in
 * configurazione «Imposta la formazione» non ha senso, la formazione si imposta solo a
 * stagione avviata.
 */
export function leagueHomeNextStep(
  state: LeagueState,
  options: { isAdmin: boolean },
): LeagueNextStep {
  switch (state) {
    case "draft":
    case "configuring":
      return options.isAdmin
        ? {
            title: "Completa la configurazione",
            actionLabel: "Vai all'amministrazione",
            target: "admin",
          }
        : {
            title: "Attendi l'avvio della stagione",
            actionLabel: "Guarda la tua rosa",
            target: "roster",
          };
    case "auction":
      return { title: "Partecipa all'asta", actionLabel: "Vai all'asta", target: "auction" };
    case "active":
      return {
        title: "Imposta la formazione",
        actionLabel: "Vai alla formazione",
        target: "formation",
      };
    case "concluded":
    case "archived":
      return {
        title: "Guarda la classifica finale",
        actionLabel: "Vai alla classifica",
        target: "standings",
      };
  }
}

/** Etichetta del link "vai a sistemare" mostrato accanto a ogni blocker. */
export const LEAGUE_LIFECYCLE_ACTION_HINT_LABEL: Record<LeagueLifecycleActionHint, string> = {
  rules: "Vai al regolamento",
  members: "Vai ai partecipanti",
  calendar: "Vai al calendario",
  teams: "Vai a squadre e rose",
};

/**
 * Ordine setup stagione (EP13): partecipanti → rose → calendario.
 * I passaggi successivi restano disabilitati finché i precedenti non sono ok.
 */
export const LEAGUE_SETUP_BLOCKER_ORDER: readonly string[] = [
  "rules_invalid",
  "insufficient_competitions",
  "participant_count_mismatch",
  "league_admin_required",
  "fantasy_teams_not_configured",
  "credits_not_configured",
  "calendar_not_configured",
] as const;

function setupBlockerRank(code: string): number {
  const index = LEAGUE_SETUP_BLOCKER_ORDER.indexOf(code);
  return index === -1 ? LEAGUE_SETUP_BLOCKER_ORDER.length : index;
}

/** Ordina i blocker e marca solo il primo come actionable. */
export function orderLeagueSetupBlockers(
  blockers: LeagueLifecycleBlocker[],
): Array<LeagueLifecycleBlocker & { actionable: boolean }> {
  const sorted = [...blockers].sort(
    (left, right) => setupBlockerRank(left.code) - setupBlockerRank(right.code),
  );
  const firstCode = sorted[0]?.code ?? null;
  return sorted.map((blocker) => ({
    ...blocker,
    actionable: blocker.code === firstCode,
  }));
}

/**
 * «Serve ancora 1 iscritto», «Servono ancora 3 iscritti»: quanti partecipanti mancano a
 * «Partecipanti» del regolamento (avviso «Numero partecipanti non allineato», web e app).
 * Senza punto finale: il chiamante aggiunge «.» o «, oppure abbassa…». Prima diceva
 * «Servono ancora 1 iscritti» (QA notturna 23→24/11).
 */
export function missingMembersLabel(missing: number): string {
  return missing === 1 ? "Serve ancora 1 iscritto" : `Servono ancora ${missing} iscritti`;
}

/** Competition available in the MVP catalog. */
export interface CompetitionSummary {
  id: string;
  providerId: number;
  name: string;
  country: string;
  /** Solo da `/leagues/available-competitions`: false se il girone di ritorno è già iniziato. */
  selectable?: boolean;
  secondLegStarted?: boolean;
}

export interface LeagueRosterConfig {
  rosterSize: number;
  goalkeepers: number;
  defenders: number;
  midfielders: number;
  forwards: number;
}

export interface LeagueRulesOptions {
  allowTrades: boolean;
  allowManualInvites: boolean;
  /** Defer trade execution to admin approval instead of executing on accept (EP08-07). */
  requireTradeApproval: boolean;
}

export interface LeagueRules {
  presetName: "standard";
  participantCount: number;
  participantMin: number;
  participantMax: number;
  roster: LeagueRosterConfig;
  totalCredits: number;
  /** Minimum real fixtures required to publish a european turn (10–40, default 25). */
  minFixturesPerRound: number;
  /**
   * Frazione degli 11 titolari che ogni fantallenatore deve poter schierare
   * perché una giornata diventi un Turno Europeo valido (0.50–1.00, default 0.75).
   */
  turnCoverageThreshold: number;
  /**
   * Minuti di preavviso prima del kickoff reale del singolo giocatore oltre
   * cui si blocca in formazione (0–60, default 15). Il lock resta per
   * atleta — formazione a step invariata, il margine anticipa solo
   * l'istante in cui scatta.
   */
  lineupLockMarginMinutes: number;
  /** Minutes required for a statistical vote (1–30, default 15). */
  minutesThreshold: number;
  /**
   * Cambi automatici dalla panchina (0–5, standard 5). Il backend lo manda sempre; facoltativo
   * qui solo per i dati di prova più vecchi. Si legge in «Regolamento» (FAQ 1.4).
   */
  maxAutomaticSubstitutions?: number;
  /** Credit refund percent for a voluntary release (0–100, EP08-04). */
  voluntaryReleaseRefundPercent: number;
  /** Credit refund percent for a release on exit from all five leagues (0–100, EP08-04). */
  leagueExitRefundPercent: number;
  /** Cap on a team's simultaneously active trade proposals (EP08-07). */
  maxActiveTradeProposalsPerTeam: number;
  options: LeagueRulesOptions;
}

/** Detailed league view including selected competitions. */
export interface LeagueDetail {
  id: string;
  name: string;
  seasonYear: number;
  state: LeagueState;
  viewerRole: "member" | "league_admin" | null;
  marketOpen: boolean;
  /** Iscritti alla lega (decisione del 20/11: il mercato si apre solo a lega al completo). */
  memberCount?: number;
  /** Partecipanti previsti dal regolamento. */
  participantCount?: number | null;
  leagueFull?: boolean;
  marketBlockedReason?: import("./market.js").MarketBlockedReason | null;
  /** Inviti nominativi in attesa e non scaduti: tengono un posto, «3/4 · 1 invito in attesa». */
  pendingInviteCount?: number;
  competitions: CompetitionSummary[];
  rules: LeagueRules | null;
  /** Variante del calcolo voti scelta dalla lega, con i dettagli letti dalla tabella. */
  ratingVariant?: RatingVariant | null;
}

export interface CreateLeagueRequest {
  name: string;
  seasonYear: number;
  competitionIds: string[];
  /** Variante del calcolo voti; se manca vale quella di partenza (variante C). */
  ratingVariantCode?: string;
}

export interface UpdateLeagueRulesRequest {
  presetName: "standard";
  participantCount: number;
  roster: LeagueRosterConfig;
  totalCredits: number;
  minFixturesPerRound?: number;
  turnCoverageThreshold?: number;
  lineupLockMarginMinutes?: number;
  minutesThreshold?: number;
  voluntaryReleaseRefundPercent?: number;
  leagueExitRefundPercent?: number;
  maxActiveTradeProposalsPerTeam?: number;
  options: LeagueRulesOptions;
}

export interface LeagueAdminPanel {
  leagueId: string;
  message: string;
  rules: LeagueRules;
  lifecycle: LeagueLifecycle;
  /** True dopo almeno un salvataggio esplicito del regolamento, o a lega avviata (attiva o oltre). */
  configurationSaved: boolean;
  /** Variante del calcolo voti scelta dalla lega. */
  ratingVariant?: RatingVariant | null;
}

export interface LeagueMember {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  userType: import("./profile.js").UserType;
  role: "member" | "league_admin";
  joinedAt: string;
  /** Solo sulla lista amministrativa: distingue omonimi. Assente sul roster pubblico. */
  email?: string | null;
}

/** Classifica lega persistita (EP07-06 / FR-CLS-01). */
export interface LeagueStanding {
  fantasyTeamId: string;
  teamName: string;
  /** Fantallenatore proprietario della squadra; già esposto da /leagues/{id}/membri. */
  managerUserId: string;
  managerDisplayName?: string | null;
  managerNickname?: string | null;
  managerAvatarUrl?: string | null;
  position: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  fantasyGoalsFor: number;
  fantasyGoalsAgainst: number;
  /**
   * Fantapunti aggregati (EP13-P02): somma dei punti di formazione fatti e
   * subiti. Distinti sia dai gol fantasy sia da `points`, che sono i punti di
   * classifica (3/1/0).
   */
  fantasyPointsFor: number;
  fantasyPointsAgainst: number;
  points: number;
  computedAt: string;
}

export type LeagueInviteStatus = "active" | "expired" | "revoked";

export interface CreateLeagueInviteRequest {
  expiresInDays: number;
}

export interface LeagueInvite {
  id: string;
  leagueId: string;
  status: LeagueInviteStatus;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

export interface CreatedLeagueInvite extends LeagueInvite {
  token: string;
  code: string;
  inviteUrl: string;
}

export type AcceptLeagueInviteRequest =
  | { token: string; code?: never }
  | { code: string; token?: never };

export interface AcceptedLeagueInvite {
  leagueId: string;
  leagueName: string;
  alreadyMember: boolean;
}

export type NamedLeagueInviteStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "revoked"
  | "expired";

export interface FantasyCoachDirectoryItem {
  userId: string;
  displayName: string;
  nickname?: string | null;
  /**
   * Per l'operatore sempre; per l'admin della lega solo se il fantallenatore
   * è iscritto o ha un invito nominativo della lega in corso o con risposta;
   * `null` negli altri casi (decisione del 20/11). Assente sulle fixture demo
   * e sui backend precedenti.
   */
  email?: string | null;
  avatarUrl: string | null;
  userType: import("./profile.js").UserType;
  availableForInvites: boolean;
  /** Iscritto a questa lega: resta in elenco, l'invito è disabilitato. */
  inLeague?: boolean;
  /** Assente sulle fixture demo: in API è sempre presente. */
  emailVerified?: boolean;
  isSelf?: boolean;
  namedInviteStatus: NamedLeagueInviteStatus | null;
  /**
   * Id dell'invito a cui si riferisce `namedInviteStatus`, `null` quando lo
   * stato è `null`. Con stato `pending` serve a «Annulla invito». Facoltativo:
   * assente sulle fixture demo e sui backend precedenti.
   */
  namedInviteId?: string | null;
  /** Anzianità in forma `MM/AAAA`; `null` se sconosciuta (EP13-P06). */
  memberSince: string | null;
  concludedLeagues: number;
  /** `null` quando non ci sono leghe concluse: non è uno zero. */
  bestPosition: number | null;
  historySummary: string;
}

/** Piazzamento in una lega conclusa, senza identificare la lega (EP13-P06). */
export interface CoachPlacement {
  seasonYear: number;
  position: number;
  participantCount: number;
  played: number;
  points: number;
  fantasyPoints: number;
}

/** Profilo storico limitato, visibile solo alla directory amministrativa. */
export interface FantasyCoachProfile {
  userId: string;
  displayName: string;
  nickname?: string | null;
  /** Stessa regola di `FantasyCoachDirectoryItem.email` (EP13-P06bis); `null` per gli altri. */
  email?: string | null;
  avatarUrl: string | null;
  userType: import("./profile.js").UserType;
  availableForInvites: boolean;
  namedInviteStatus: NamedLeagueInviteStatus | null;
  memberSince: string | null;
  concludedLeagues: number;
  bestPosition: number | null;
  historySummary: string;
  placements: CoachPlacement[];
  placementsPage: number;
  placementsPageSize: number;
  placementsTotal: number;
}

export interface PaginatedFantasyCoachDirectory {
  items: FantasyCoachDirectoryItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Inviti nominativi realmente pendenti, per il badge rosso (EP13-P07).
 *
 * Distinto dalle notifiche non lette della campanella: leggere la notifica
 * non chiude l'invito, quindi i due conteggi possono differire.
 */
export interface PendingInviteCount {
  pendingInviteCount: number;
}

export interface CreateNamedLeagueInviteRequest {
  recipientUserId: string;
  expiresInDays?: number;
}

export interface NamedLeagueInvite {
  id: string;
  leagueId: string;
  leagueName: string;
  recipientUserId: string;
  recipientDisplayName: string;
  recipientUserType: import("./profile.js").UserType;
  status: NamedLeagueInviteStatus;
  expiresAt: string;
  respondedAt: string | null;
  createdAt: string;
  autoAccepted: boolean;
}

export interface RespondedNamedLeagueInvite extends NamedLeagueInvite {
  alreadyProcessed: boolean;
}

export type LeagueCalendarStatus = "draft" | "confirmed";
export type LeagueCalendarFormat = "single_round_robin";

/** Finestra europea con verdetto di eleggibilità e motivo (EP13-P03). */
export interface CalendarWindow {
  startAt: string;
  endAt: string;
  kind: string;
  timezone: string;
  fixtureCount: number;
  minRequired: number;
  eligible: boolean;
  reason: string | null;
}

export interface CalendarPlannedRound {
  roundNumber: number;
  cycleNumber: number;
  cycleRoundNumber: number;
  windowStartAt: string;
  windowEndAt: string;
  windowKind: string;
}

/** Diagnostica amministrativa del calendario adattivo (EP13-P03). */
export interface LeagueCalendarPlan {
  algorithmVersion: string;
  participantCount: number;
  cycleLength: number;
  cycleCount: number;
  roundCount: number;
  matchupCount: number;
  byeCount: number;
  eligibleWindowCount: number;
  windowsFingerprint: string;
  /** False quando non entra nemmeno un ciclo completo. */
  generatable: boolean;
  /** True quando le finestre sono cambiate dopo la generazione. */
  stale: boolean;
  rounds: CalendarPlannedRound[];
  windowsUsed: CalendarWindow[];
  windowsDiscarded: CalendarWindow[];
  summary: string;
}

export interface LeagueCalendarMatchup {
  slotIndex: number;
  isBye: boolean;
  homeUserId: string;
  homeDisplayName: string;
  awayUserId: string | null;
  awayDisplayName: string | null;
}

export interface LeagueCalendarRound {
  roundNumber: number;
  matchups: LeagueCalendarMatchup[];
}

export interface LeagueCalendar {
  id: string;
  leagueId: string;
  status: LeagueCalendarStatus;
  format: LeagueCalendarFormat;
  algorithmVersion: string;
  participantCount: number;
  roundCount: number;
  matchupCount: number;
  byeCount: number;
  generatedAt: string;
  confirmedAt: string | null;
  rounds: LeagueCalendarRound[];
  summary: { message: string };
}

/** Una squadra con la rosa non in regola per il calendario H2H (es. «Attaccanti 11 su 10»). */
export interface CalendarRosterTeamIssues {
  teamId: string | null;
  teamName: string;
  issues: string[];
  /**
   * La squadra non può schierare la formazione finché la rosa non è sistemata (slot vuoti,
   * meno di 3 campionati, squadra mancante). Con i soli esuberi di ruolo è `false`: si
   * schiera senza di loro.
   */
  lineupBlocked: boolean;
}

/** `GET /leagues/{id}/amministrazione/calendario/rose`: rose da sistemare prima del calendario. */
export interface LeagueCalendarRosterCheck {
  valid: boolean;
  teams: CalendarRosterTeamIssues[];
}

/**
 * Codice d'errore di «Genera/Conferma calendario» con rose non in regola. Il corpo dell'errore
 * ha anche `teams: CalendarRosterTeamIssues[]`; si può ripetere con `{ force: true }`.
 */
export const CALENDAR_ROSTERS_INVALID_CODE = "league_rosters_invalid";

export type FantasyRole = "P" | "D" | "C" | "A";

/** Risultato H2H persistito sullo slot (EP07-05), lettura matchday. */
export interface H2HMatchupScore {
  homeScore: number | null;
  awayScore: number | null;
  homeFantasyGoals: number | null;
  awayFantasyGoals: number | null;
  outcome: "home" | "away" | "draw" | null;
  resultFinal: boolean;
  computedAt: string | null;
}

export interface H2HCalendarMatchup {
  slotId: string;
  slotIndex: number;
  isBye: boolean;
  homeUserId: string;
  homeDisplayName: string;
  homeNickname?: string | null;
  homeTeamName: string | null;
  homeAvatarUrl?: string | null;
  awayUserId: string | null;
  awayDisplayName: string | null;
  awayNickname?: string | null;
  awayTeamName: string | null;
  awayAvatarUrl?: string | null;
  /** True solo se una fixture reale di almeno un titolare dello scontro è in corso. */
  live?: boolean;
  /** Mosse tattiche usate (assenti prima dell'inizio del turno e per i riposi). */
  homeMovesUsed?: number | null;
  awayMovesUsed?: number | null;
  maxMoves?: number | null;
  result: H2HMatchupScore | null;
}

export interface H2HCalendarRound {
  roundNumber: number;
  /** Allineato a FantasyRound.number sulla stessa lega. */
  fantasyRoundId: string | null;
  homologationStatus: "provisional" | "homologated" | null;
  europeanTurnStatus: "scheduled" | "open" | "locked" | "skipped" | null;
  /** Turno europeo antecedente alla creazione della lega: nessuno scontro. */
  beforeLeagueCreation: boolean;
  /** Numero vero del turno europeo che ospita la giornata (assente nei backend più vecchi). */
  europeanTurnNumber?: number | null;
  /** Fine della finestra del turno europeo (ISO): serve a scartare i turni vecchi non chiusi. */
  windowEndAt?: string | null;
  matchups: H2HCalendarMatchup[];
}

export interface H2HCalendar {
  id: string;
  leagueId: string;
  status: "draft" | "confirmed";
  format: LeagueCalendarFormat;
  algorithmVersion: string;
  participantCount: number;
  roundCount: number;
  matchupCount: number;
  byeCount: number;
  generatedAt: string;
  confirmedAt: string | null;
  /** True se almeno uno scontro ha una fixture reale rilevante in corso. */
  live: boolean;
  rounds: H2HCalendarRound[];
  summary: { message: string };
}

export interface H2HPlayerScore {
  athleteId: string;
  name: string;
  photoUrl?: string | null;
  role: FantasyRole;
  fantasyScore: number | null;
  /** Voto statistico prima dei bonus/malus. */
  baseScore?: number | null;
  bonusTotal?: number;
  malusTotal?: number;
  bonusMalus?: Array<{
    id: string;
    count: number;
    unit_value: number;
    contribution: number;
  }>;
  realTeamName?: string | null;
  fixtureStatus?: string | null;
  fixtureStatusLabel?: string;
  scoreFinal?: boolean;
  /** Calcio d'inizio della partita reale del giocatore (per il countdown). */
  kickoffAt?: string | null;
  isEffectiveStarter: boolean;
  isBench: boolean;
  /**
   * Sostituzione automatica a turno concluso (tutte le partite finite): sul titolare
   * S.V. uscito chi è entrato al suo posto, sul panchinaro entrato il titolare che
   * sostituisce. Assenti finché il turno è in corso o da un backend più vecchio.
   */
  replacedByAthleteId?: string | null;
  replacedByName?: string | null;
  enteredForAthleteId?: string | null;
  enteredForName?: string | null;
  /** Minuto in cui il calciatore è uscito / entrato nella partita reale. */
  substitutedOutMinute?: number | null;
  substitutedInMinute?: number | null;
  /** Indizio di formazione probabile, stessa fonte usata in Formazione. */
  probableHint?: "starter" | "bench" | "unavailable" | null;
  probableNote?: string | null;
  probableAbsence?: "suspended" | "injured" | "other" | null;
  /** 1.5: assente «in dubbio» (può giocare), come in Formazione. */
  probableDoubt?: boolean;
  selectionBlocked?: boolean;
}

export interface H2HSideLineup {
  fantasyTeamId: string | null;
  teamName: string | null;
  displayName: string;
  nickname?: string | null;
  module: string | null;
  lineupSource: "effective" | "submitted" | "none";
  totalScore: number | null;
  fantasyGoals: number | null;
  starters: H2HPlayerScore[];
  bench: H2HPlayerScore[];
  /** Mosse tattiche usate (assenti prima dell'inizio del turno). */
  movesUsed?: number | null;
  maxMoves?: number | null;
}

export interface H2HMatchupDetail {
  slotId: string;
  leagueId: string;
  roundNumber: number;
  fantasyRoundId: string | null;
  homologationStatus: "provisional" | "homologated" | null;
  europeanTurnStatus: "scheduled" | "open" | "locked" | "skipped" | null;
  /** «Giornata» della lega (1 = prima giornata del calendario); assente da un backend più vecchio. */
  leagueRoundNumber?: number | null;
  /** Numero vero del turno europeo che ospita la giornata. */
  europeanTurnNumber?: number | null;
  live: boolean;
  isBye: boolean;
  /**
   * Tutte le partite del turno finite (sostituzioni automatiche applicate); assente da
   * un backend più vecchio.
   */
  roundConcluded?: boolean;
  home: H2HSideLineup;
  away: H2HSideLineup | null;
  result: H2HMatchupScore | null;
}

export interface LeagueListoneOverride {
  role: FantasyRole;
  effectiveFromRound: number | null;
  pending: boolean;
  reason: string | null;
}

/** `marketValue` e `seasonAverage` (1.3): vedi `AthleteMarketFields`. */
export interface LeagueListoneEntry extends AthleteMarketFields {
  athleteId: string;
  canonicalName: string;
  photoUrl: string | null;
  seasonYear: number;
  officialRole: FantasyRole;
  effectiveRole: FantasyRole;
  providerPositionRaw: string | null;
  mappingVersion: string;
  clubId: string | null;
  clubName: string | null;
  /**
   * Campionato del club nella stagione della lega, fra quelli scelti dalla lega (filtri
   * «Campionato» e «Squadra» della ricerca in Rosa, 21/11). `null` senza club o fuori dai
   * campionati della lega; assente da un backend più vecchio.
   */
  competitionId?: string | null;
  competitionName?: string | null;
  override: LeagueListoneOverride | null;
}

/** Stagione di rosa reale già salvata dal provider. */
export interface AthleteCardSeason {
  clubName: string;
  seasonYear: number;
  shirtNumber: number | null;
  positionRaw: string | null;
  isActive: boolean;
}

/** Trasferimento già salvato dal provider. */
export interface AthleteCardTransfer {
  transferDate: string;
  fromClubName: string | null;
  toClubName: string | null;
  transferType: string;
}

/** Chi ha il calciatore in rosa nella lega corrente. */
export interface AthleteCardAssignment {
  fantasyTeamId: string;
  teamName: string;
  slotIndex: number;
  purchaseCredits: number | null;
}

/** Scheda calciatore: anagrafica provider e associazione di lega. */
export interface AthleteCard extends AthleteMarketFields {
  athleteId: string;
  providerId: number;
  canonicalName: string;
  firstName: string | null;
  lastName: string | null;
  nationality: string | null;
  birthDate: string | null;
  age: number | null;
  height: string | null;
  weight: string | null;
  injured: boolean | null;
  photoUrl: string | null;
  clubName: string | null;
  shirtNumber: number | null;
  role: string | null;
  effectiveRole: string | null;
  providerPositionRaw: string | null;
  assignment: AthleteCardAssignment | null;
  seasons: AthleteCardSeason[];
  transfers: AthleteCardTransfer[];
  /** Gol, assist e medie del campionato corrente. */
  seasonStats?: AthleteCardSeasonStats | null;
  /** Voto attuale, solo se la partita del calciatore è in corso. */
  live?: AthleteCardLive | null;
  /**
   * «Contro chi gioca» (1.7): le partite del turno chiesto con `?roundId=` per il club del
   * calciatore. `[]` = squadra a riposo; `null`/assente = turno non chiesto o non noto.
   */
  matchups?: AthleteCardMatchup[] | null;
  /**
   * Storico (1.3): le due stagioni passate e quella in corso, dalla più recente; una riga per
   * club + competizione (un trasferimento a metà stagione dà due righe). Assente da un backend
   * più vecchio.
   */
  career?: AthleteCareerRow[];
}

export interface AthleteCardSeasonStats {
  matches: number;
  goals: number;
  assists: number;
  averageRating: number | null;
  fantasyAverage: number | null;
  /**
   * Una voce per ogni partita finita con minuti (le stesse di `matches`), dalla più recente: il
   * voto e il fantavoto di quella partita e la formula con cui sono letti (1.6, «Ricalcola
   * turno»). Le due medie sopra sono fatte con questi stessi voti. Assente da un backend più
   * vecchio.
   */
  matchRatings?: AthleteCardMatchRating[];
}

/** Voto di una partita nella scheda calciatore, nella formula del turno della lega (1.6). */
export interface AthleteCardMatchRating {
  fixtureId: string;
  kickoffAt: string | null;
  /** Voto FantApperò; `null` se la partita non ha un nostro voto. */
  rating: number | null;
  fantasyScore: number | null;
  /** Formula con cui sono letti voto e fantavoto, es. `beta-v0.2`. Assente da un backend più vecchio. */
  formulaVersion?: string;
}

export interface AthleteCardLive {
  score: number | null;
  isFantasy: boolean;
}

export interface LeagueListoneRefreshCounters {
  athletesCreated: number;
  athletesUpdated: number;
  membershipsCreated: number;
  membershipsUpdated: number;
  transfersCreated: number;
  listoneCreated: number;
  listoneUpdated: number;
  listoneUnchanged: number;
  listoneSkippedUnmapped: number;
  /** Ruoli che il fornitore cambierebbe ma che restano quelli del listone (congelati). */
  roleChangesSkipped: number;
  /** Calciatori tolti dal listone (release 1.4; assente dai server più vecchi). */
  listoneRemoved?: number;
  catalogSynced: boolean;
}

export interface LeagueListoneRefreshResult {
  seasonYear: number;
  mappingVersion: string;
  refreshedAt: string;
  message: string;
  counters: LeagueListoneRefreshCounters;
}

export interface LeagueListoneRefreshJob {
  jobId: string;
  status: string;
  message: string;
}

export interface LeagueListoneRefreshProgress {
  jobId: string;
  leagueId: string;
  status: "queued" | "running" | "completed" | "failed" | string;
  percent: number;
  stage: string;
  message: string;
  errorCode?: string | null;
  result?: LeagueListoneRefreshResult | null;
}

/** Fantasy team and roster slots (EP05-01 / EP05-03 / EP05-05). */
export type RosterCompositionStatus = "incomplete" | "invalid" | "validated";

export interface RosterCompositionLimits {
  rosterSize: number;
  goalkeepers: number;
  defenders: number;
  midfielders: number;
  forwards: number;
}

export interface RosterCompositionCounts {
  P: number;
  D: number;
  C: number;
  A: number;
}

export interface RosterCompositionIssue {
  code: string;
  message: string;
}

/** Un ruolo sotto la quota della lega: quanti calciatori ci sono e quanti ne prevede (1.5). */
export interface RosterUnderQuotaRole {
  role: FantasyRole;
  count: number;
  quota: number;
}

export interface RosterComposition {
  status: RosterCompositionStatus | string;
  filledSlots: number;
  competitionCount: number;
  requireComplete: boolean;
  validatedAt: string | null;
  limits: RosterCompositionLimits;
  counts: RosterCompositionCounts;
  issues: RosterCompositionIssue[];
  /**
   * Ruoli sotto la quota della lega (es. 9 Centrocampisti su 11), anche a rosa alla misura: solo
   * un avviso in Rosa. Assente sui server più vecchi.
   */
  underQuotaRoles?: RosterUnderQuotaRole[];
}

export interface FantasyRosterSlot {
  id: string;
  slotIndex: number;
  athleteId: string | null;
  athleteName: string | null;
  photoUrl: string | null;
  clubName: string | null;
  role: string | null;
  purchaseCredits: number | null;
  /** EP08-10: in rosa ma oltre la quota di ruolo, in attesa che l'allenatore svincoli qualcuno. */
  exceedsRoleQuota: boolean;
}

export interface FantasyTeam {
  id: string;
  leagueId: string;
  membershipId: string;
  userId: string;
  userType: import("./profile.js").UserType;
  name: string;
  rosterSize: number;
  filledSlots: number;
  compositionStatus: RosterCompositionStatus | string;
  composition?: RosterComposition | null;
  slots: FantasyRosterSlot[];
}

export interface FantasyTeamSummary {
  id: string;
  leagueId: string;
  membershipId: string;
  userId: string;
  userType: import("./profile.js").UserType;
  name: string;
  rosterSize: number;
  filledSlots: number;
  compositionStatus: RosterCompositionStatus | string;
}

export interface EnsureFantasyTeamsResult {
  created: number;
  existing: number;
  teams: FantasyTeamSummary[];
}

export interface AssignRosterSlotRequest {
  athleteId: string;
  purchaseCredits: number;
}

export interface RosterOccupancyEntry {
  athleteId: string;
  fantasyTeamId: string;
  teamName: string;
  athleteName?: string | null;
  slotIndex: number;
  purchaseCredits: number | null;
}

/** Giocatori in rosa di una squadra, per proposte di scambio. */
export interface TeamRosterPlayer {
  athleteId: string;
  athleteName: string;
  slotIndex: number;
  purchaseCredits: number | null;
  /** EP08-10: in rosa ma oltre la quota di ruolo, in attesa che l'allenatore svincoli qualcuno. */
  exceedsRoleQuota: boolean;
}

/** Credit ledger (EP05-02 / EP05-03). */
export type CreditLedgerReason =
  | "initial_allocation"
  | "admin_adjustment"
  | "roster_purchase"
  | "roster_release_refund"
  | "market_auction_win"
  | "market_waiver_acquisition"
  | "market_release_refund"
  | "market_trade_credits_sent"
  | "market_trade_credits_received";

export interface CreditAccount {
  fantasyTeamId: string;
  balance: number;
  version: number;
  reconstructedBalance: number;
}

export interface CreditLedgerEntry {
  id: string;
  amount: number;
  reason: CreditLedgerReason | string;
  transactionId: string;
  balanceAfter: number;
  note: string | null;
  actorId: string | null;
  createdAt: string;
}

export interface CreditLedgerList {
  fantasyTeamId: string;
  balance: number;
  version: number;
  entries: CreditLedgerEntry[];
}

export interface AdminCreditMovementRequest {
  fantasyTeamId: string;
  amount: number;
  transactionId: string;
  note?: string | null;
}

/** CSV roster import with preview (EP05-04 / FR-ROS-03). */
export type RosterImportStatus = "draft" | "confirmed";

export type RosterImportRowStatus = "ok" | "error" | "ambiguous" | "skipped";

export interface RosterImportIssue {
  code: string;
  message: string;
  severity: "error" | "warning" | string;
}

export interface RosterImportAthleteCandidate {
  athleteId: string;
  providerId: number;
  canonicalName: string;
  /** Ruolo nella lega (P/D/C/A): con squadra e campionato distingue gli omonimi. */
  role?: FantasyRole | string | null;
  clubName?: string | null;
  competitionName?: string | null;
}

export interface RosterImportRow {
  rowNumber: number;
  squadra: string;
  providerId: number | null;
  nome: string;
  crediti: number | null;
  status: RosterImportRowStatus | string;
  fantasyTeamId: string | null;
  fantasyTeamName: string | null;
  athleteId: string | null;
  athleteName: string | null;
  slotIndex: number | null;
  issues: RosterImportIssue[];
  candidates: RosterImportAthleteCandidate[];
}

export interface RosterImportPreview {
  importId: string;
  status: RosterImportStatus | string;
  fileSha256: string;
  originalFilename: string | null;
  canConfirm: boolean;
  rowCount: number;
  /** Righe con errori bloccanti. I nomi ambigui non sono errori: stanno in `ambiguousCount`. */
  errorCount: number;
  /**
   * Righe con un nome di più calciatori, da risolvere scegliendo il candidato in conferma.
   * Assente nelle risposte dei server precedenti: si ricava dalle righe.
   */
  ambiguousCount?: number;
  warningCount: number;
  rows: RosterImportRow[];
  confirmedAt: string | null;
  /** Solo import massivo: fogli senza allenatore corrispondente, ignorati. */
  skippedSheets?: string[];
}

export interface RosterImportResolution {
  rowNumber: number;
  athleteId: string;
}

const ROSTER_IMPORT_ROLE_LABEL: Record<FantasyRole, string> = {
  P: "Portiere",
  D: "Difensore",
  C: "Centrocampista",
  A: "Attaccante",
};

/** Righe ancora da risolvere (nome di più calciatori). */
export function rosterImportAmbiguousRows(preview: RosterImportPreview): RosterImportRow[] {
  return preview.rows.filter((row) => row.status === "ambiguous");
}

/** Numero di nomi ambigui: dal server, oppure contati sulle righe. */
export function rosterImportAmbiguousCount(preview: RosterImportPreview): number {
  return typeof preview.ambiguousCount === "number"
    ? preview.ambiguousCount
    : rosterImportAmbiguousRows(preview).length;
}

/**
 * Ruolo, squadra e campionato di un candidato, per scegliere fra omonimi
 * (QA 19-20/11: "toni fernandez" finiva in silenzio su uno dei due Toni Fernández).
 * Es. "Centrocampista · Barcelona · La Liga".
 */
export function describeRosterImportCandidate(candidate: RosterImportAthleteCandidate): string {
  const role = candidate.role
    ? (ROSTER_IMPORT_ROLE_LABEL[candidate.role as FantasyRole] ?? candidate.role)
    : null;
  const parts = [role, candidate.clubName, candidate.competitionName]
    .map((part) => (part ?? "").trim())
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts.join(" · ") : `#${candidate.providerId}`;
}

/**
 * Si può confermare se c'è almeno una riga da importare e nessun errore, e ogni
 * nome ambiguo ha il suo calciatore scelto. Le righe ignorate non bloccano.
 */
export function canConfirmRosterImport(
  preview: RosterImportPreview | null,
  resolutions: Readonly<Record<number, string>>,
): boolean {
  if (!preview || preview.status !== "draft") {
    return false;
  }
  const resolved = (row: RosterImportRow) =>
    row.status === "ambiguous" &&
    row.candidates.some((candidate) => candidate.athleteId === resolutions[row.rowNumber]);
  const importable = preview.rows.some((row) => row.status === "ok" || resolved(row));
  if (!importable || preview.errorCount > 0) {
    return false;
  }
  return preview.rows.every(
    (row) => row.status === "ok" || row.status === "skipped" || resolved(row),
  );
}

export interface RosterImportConfirmRequest {
  resolutions?: RosterImportResolution[];
}

export interface RosterImportConfirmResult {
  importId: string;
  status: RosterImportStatus | string;
  assignedCount: number;
  teamsTouched: number;
  confirmedAt: string;
  preview: RosterImportPreview;
}

/** Roster ownership history and turn snapshots (EP05-06). */

/** Origine del possesso, come `RosterOwnershipSource` del backend: `market` copre aste, buste e scambi. */
export type RosterOwnershipSource = "manual" | "csv_import" | "admin" | "market";

export interface RosterOwnershipInterval {
  id: string;
  fantasyTeamId: string;
  athleteId: string;
  athleteName: string | null;
  slotIndex: number;
  purchaseCredits: number;
  acquiredAt: string;
  releasedAt: string | null;
  source: RosterOwnershipSource | string;
  active: boolean;
}

export interface RosterOwnershipHistory {
  fantasyTeamId: string;
  intervals: RosterOwnershipInterval[];
}

export interface RosterAsOfSlot {
  slotIndex: number;
  athleteId: string;
  athleteName: string | null;
  purchaseCredits: number;
  acquiredAt: string;
  role: string | null;
}

export interface RosterAsOf {
  fantasyTeamId: string;
  asOf: string;
  filledSlots: number;
  slots: RosterAsOfSlot[];
}

export interface CreateRosterTurnSnapshotRequest {
  roundNumber: number;
}

export interface RosterTurnSnapshotSummary {
  id: string;
  leagueId: string;
  roundNumber: number;
  capturedAt: string;
  entryCount: number;
  actorId: string | null;
}

export interface RosterTurnSnapshotEntry {
  fantasyTeamId: string;
  teamName: string;
  slotIndex: number;
  athleteId: string;
  athleteName: string | null;
  purchaseCredits: number;
  role: string | null;
  /** Collocazione nella formazione di quel turno; null = non schierato / formazione non inviata. */
  lineupSection?: "starter" | "bench" | "tribuna" | null;
}

export type SnapshotSectionId = "starter" | "bench" | "tribuna" | "unused";

export const SNAPSHOT_SECTIONS: ReadonlyArray<{ id: SnapshotSectionId; label: string }> = [
  { id: "starter", label: "Titolari" },
  { id: "bench", label: "Panchina" },
  { id: "tribuna", label: "Tribuna" },
  { id: "unused", label: "Non schierati" },
];

export interface SnapshotTeamGroup {
  fantasyTeamId: string;
  teamName: string;
  sections: Record<SnapshotSectionId, RosterTurnSnapshotEntry[]>;
}

/** Raggruppa le voci di uno snapshot per squadra e, dentro ogni squadra, per titolari/panchina/tribuna. */
export function groupSnapshotByTeam(entries: readonly RosterTurnSnapshotEntry[]): SnapshotTeamGroup[] {
  const byTeam = new Map<string, SnapshotTeamGroup>();
  for (const entry of entries) {
    let group = byTeam.get(entry.fantasyTeamId);
    if (!group) {
      group = {
        fantasyTeamId: entry.fantasyTeamId,
        teamName: entry.teamName,
        sections: { starter: [], bench: [], tribuna: [], unused: [] },
      };
      byTeam.set(entry.fantasyTeamId, group);
    }
    group.sections[entry.lineupSection ?? "unused"].push(entry);
  }
  const groups = [...byTeam.values()];
  groups.sort((a, b) => a.teamName.localeCompare(b.teamName, "it"));
  for (const group of groups) {
    for (const id of Object.keys(group.sections) as SnapshotSectionId[]) {
      group.sections[id].sort((a, b) => a.slotIndex - b.slotIndex);
    }
  }
  return groups;
}

export interface RosterTurnSnapshotDetail {
  id: string;
  leagueId: string;
  roundNumber: number;
  capturedAt: string;
  entryCount: number;
  actorId: string | null;
  created: boolean;
  entries: RosterTurnSnapshotEntry[];
}
