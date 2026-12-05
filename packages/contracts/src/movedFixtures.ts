/**
 * «Partite spostate fuori dal turno» (1.6, caso «Turno 21» del 2/12/2026, richiesta di Rosario):
 * quando il fornitore sposta una partita fuori dalle date del turno a cui era agganciata,
 * l'ADMIN DELLA LEGA sceglie cosa fare con due pulsanti («Salta il turno» ed «Escludi quei
 * giocatori»). Fino alla scelta la partita è «in attesa»: non blocca, non apre e non avvisa il
 * turno. Se l'admin non sceglie prima del calcio d'inizio della prima partita spostata, vale
 * «Escludi quei giocatori» (la scelta sicura). «Schiera subito» (`play_now`) non si usa per ora
 * (decisione di Rosario, 3/12/2026): resta nel tipo ma il server non lo elenca e le schermate
 * non lo mostrano.
 *
 * Patto fra server, sito e app: tipi, percorsi e testi italiani uguali dappertutto.
 * Solo logica pura, nessun import (i test `node:test` dell'app lo caricano dal sorgente).
 *
 * Percorsi (admin della lega, permesso `league:admin`):
 * - `GET  /leagues/{leagueId}/partite-spostate`                         → `MovedFixturesList`
 * - `POST /leagues/{leagueId}/partite-spostate/{roundId}/decisione`     → `MovedFixturesCase` (corpo `MovedFixturesDecisionRequest`)
 * Lettura per i membri (solo per l'avviso in Formazione e Turni):
 * - `GET  /leagues/{leagueId}/partite-spostate/stato`                   → `MovedFixturesStatus`
 */

export type MovedFixturePolicy = "play_now" | "skip_turn" | "exclude_players";

/**
 * Le scelte che si mostrano all'admin, nell'ordine dei pulsanti. `play_now` («Schiera subito») non
 * c'è: non si usa per ora (problema col mercato aperto), né il server né le schermate lo elencano.
 */
export const MOVED_FIXTURE_POLICIES: readonly MovedFixturePolicy[] = [
  "skip_turn",
  "exclude_players",
];

/** Scelta di sicurezza quando l'admin non decide in tempo (e per i membri: i giocatori restano non inseribili). */
export const MOVED_FIXTURE_DEFAULT_POLICY: MovedFixturePolicy = "exclude_players";

export interface MovedFixtureItem {
  fixtureId: string;
  homeName: string;
  awayName: string;
  competitionName: string | null;
  /** Nuovo calcio d'inizio (ISO). */
  kickoffAt: string;
}

export type MovedFixturesCaseStatus = "pending" | "decided";

export interface MovedFixturesOption {
  policy: MovedFixturePolicy;
  /** Falso se il server non può applicarla in questo caso (con il motivo in italiano). */
  available: boolean;
  unavailableReason: string | null;
}

export interface MovedFixturesCase {
  /** Identificatore del caso = id del turno di lega. */
  roundId: string;
  leagueId: string;
  roundNumber: number;
  /** «Giornata» della lega (1 = primo turno disputato dalla lega); assente o `null` se non calcolabile. */
  leagueRoundNumber?: number | null;
  /** Date originali del turno (ISO). */
  windowStart: string;
  windowEnd: string;
  detectedAt: string;
  fixtures: MovedFixtureItem[];
  status: MovedFixturesCaseStatus;
  policy: MovedFixturePolicy | null;
  decidedAt: string | null;
  decidedByName: string | null;
  /** Vero se ha deciso il sistema (scelta di sicurezza) perché l'admin non ha scelto in tempo. */
  autoApplied: boolean;
  /** Entro quando l'admin può scegliere (ISO): primo calcio d'inizio spostato, meno il margine di blocco. */
  deadlineAt: string;
  options: MovedFixturesOption[];
}

export interface MovedFixturesList {
  cases: MovedFixturesCase[];
}

export interface MovedFixturesDecisionRequest {
  policy: MovedFixturePolicy;
}

/** Stato leggero per i membri: ci sono partite spostate «in attesa» o già decise in questa lega? */
export interface MovedFixturesStatus {
  pendingCount: number;
  cases: Array<{
    roundId: string;
    roundNumber: number;
    leagueRoundNumber?: number | null;
    status: MovedFixturesCaseStatus;
    policy: MovedFixturePolicy | null;
    fixturesCount: number;
  }>;
}

/** Motivo di non inseribile in Formazione quando il club ha la partita spostata fuori dal turno (scelta «Escludi»). */
export const MOVED_FIXTURE_UNAVAILABLE_CODE = "fixture_moved";

export const MOVED_FIXTURES_TEXTS = {
  title: "Partite spostate",
  intro: "Il fornitore ha spostato alcune partite fuori dalle date del turno. Scegli cosa fare.",
  pendingBadge: "Da decidere",
  decidedBadge: "Deciso",
  autoNote: "Deciso dal sistema perché nessuno ha scelto in tempo.",
  confirmTitle: "Sei sicuro?",
  confirmLabel: "Conferma",
  cancelLabel: "Annulla",
  memberNotice:
    "Alcune partite di questo turno sono state spostate: l'admin della lega sta decidendo cosa fare.",
  unavailableInfo:
    "La partita del suo club è stata spostata fuori da questo turno: non conta qui e non si può schierare.",
  loadError: "Non riesco a caricare le partite spostate.",
} as const;

export const MOVED_FIXTURE_POLICY_TEXTS: Record<
  MovedFixturePolicy,
  { label: string; description: string }
> = {
  // Non si usa e non si mostra (non è in `MOVED_FIXTURE_POLICIES`): c'è solo perché il tipo lo ha.
  play_now: {
    label: "Schiera subito",
    description:
      "I giocatori delle partite spostate vanno schierati adesso e si bloccano al loro calcio d'inizio. " +
      "Il resto della formazione si decide fino al blocco normale del turno.",
  },
  skip_turn: {
    label: "Salta il turno",
    description:
      "Questo turno non si gioca e non conta per nessuno: diventa «Turno saltato». " +
      "Gli altri turni e le altre giornate del calendario restano come sono.",
  },
  exclude_players: {
    label: "Escludi quei giocatori",
    description:
      "Le partite spostate non contano in questo turno: i loro giocatori non si possono schierare " +
      "(con una «i» che spiega perché) e il turno resta com'è, anche se non copre più il 75%.",
  },
};

/**
 * «Salta il turno» (server, 3/12/2026): motivo che compare sul turno saltato («Turno saltato» con il «?»,
 * come per la soglia partite non raggiunta). Stesso testo del server (`skipReason` del turno).
 * Il turno diventa solo «saltato»: nessuna giornata scala e la numerazione dei turni non cambia.
 */
export const MOVED_FIXTURE_SKIP_TURN_REASON = "Partite spostate: turno saltato dall'admin";

/**
 * Perché «Salta il turno» può non essere disponibile: il server lo dice in
 * `options[].unavailableReason` (e nella risposta 409 `moved_fixtures_policy_unavailable`) con questi testi.
 * Il calendario non c'entra più: finché il caso è «da decidere» e il turno non è iniziato si può.
 */
export const MOVED_FIXTURE_SKIP_UNAVAILABLE_TEXTS = {
  turnStarted: "Il turno è già iniziato: non si può più saltare.",
  alreadySkipped: "Il turno è già saltato.",
  /** Scelta già fatta (non è più cambiabile, salvo «Salta il turno» dopo la scelta automatica del sistema). */
  alreadyDecided: "La scelta è già stata fatta e non si può cambiare.",
} as const;

/**
 * Come si chiama il turno nei testi delle partite spostate: «Giornata 2 · Turno europeo 13» come nel
 * resto di sito e app, o «Turno 13» se il server non manda la giornata.
 */
export function movedFixtureTurnName(input: {
  roundNumber: number;
  leagueRoundNumber?: number | null;
}): string {
  // Stessa frase di `leagueTurnName` (`fantasyTurns.ts`): qui scritta di nuovo perché questo file
  // non importa altri file (un test controlla che le due restino uguali).
  return input.leagueRoundNumber != null
    ? `Giornata ${input.leagueRoundNumber} · Turno europeo ${input.roundNumber}`
    : `Turno ${input.roundNumber}`;
}

/** «Real Sociedad–Real Madrid, Barcellona–Atletico». */
export function movedFixturesSummary(fixtures: readonly MovedFixtureItem[]): string {
  return fixtures.map((fixture) => `${fixture.homeName}–${fixture.awayName}`).join(", ");
}

/** Testo della finestra «Sei sicuro?» prima di applicare la scelta. */
export function movedFixturesConfirmation(input: {
  roundNumber: number;
  leagueRoundNumber?: number | null;
  policy: MovedFixturePolicy;
}): { title: string; message: string; confirmLabel: string } {
  const text = MOVED_FIXTURE_POLICY_TEXTS[input.policy];
  return {
    title: MOVED_FIXTURES_TEXTS.confirmTitle,
    message:
      `${movedFixtureTurnName(input)}: «${text.label}». ${text.description} ` +
      "La scelta vale per questa lega e non si può cambiare dopo.",
    confirmLabel: MOVED_FIXTURES_TEXTS.confirmLabel,
  };
}

/** Quante ore mancano alla scelta (arrotondate per eccesso, minimo 0). */
export function movedFixturesHoursLeft(deadlineAtIso: string, nowMs: number): number {
  const deadline = Date.parse(deadlineAtIso);
  if (Number.isNaN(deadline)) return 0;
  return Math.max(0, Math.ceil((deadline - nowMs) / 3_600_000));
}
