/**
 * Presentazione del risultato dello scontro diretto (EP13-P02).
 *
 * Il backend (EP07-05) persiste due grandezze distinte sullo slot di
 * calendario e la UI deve nominarle entrambe invece di mostrare numeri
 * anonimi tra parentesi:
 *
 * - **Punti** — `homeScore`/`awayScore`: la somma dei fantavoti degli undici
 *   effettivi, con decimali.
 * - **Gol fantasy** — `homeFantasyGoals`/`awayFantasyGoals`: i Punti
 *   convertiti in gol secondo le soglie di `docs/api/league_scoring.md`, cioè
 *   il risultato dello scontro diretto.
 *
 * Questo modulo formatta soltanto: la conversione Punti → Gol fantasy resta
 * del backend e non va mai ricalcolata nel client.
 */

import type { H2HMatchupDetail, H2HMatchupScore, H2HSideLineup } from "./leagues.js";

export const H2H_POINTS_LABEL = "Punti";
export const H2H_GOALS_LABEL = "Gol fantasy";

/** Placeholder per un valore non ancora calcolato: mai sostituito da zero. */
export const H2H_VALUE_UNAVAILABLE = "—";

/** Trattino semilungo spaziato, come negli esempi di prodotto: `72,5 – 68,0`. */
const SEPARATOR = " – ";

const pointsFormatter = new Intl.NumberFormat("it-IT", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const goalsFormatter = new Intl.NumberFormat("it-IT", {
  maximumFractionDigits: 0,
});

function isMissing(value: number | null | undefined): value is null | undefined {
  return value === null || value === undefined || Number.isNaN(value);
}

/** Punti con una cifra decimale in formato italiano (`72,5`). */
export function formatFantasyPoints(value: number | null | undefined): string {
  return isMissing(value) ? H2H_VALUE_UNAVAILABLE : pointsFormatter.format(value);
}

/** Gol fantasy come intero (`2`). */
export function formatFantasyGoals(value: number | null | undefined): string {
  return isMissing(value) ? H2H_VALUE_UNAVAILABLE : goalsFormatter.format(value);
}

/** Nomi dal provider con entità HTML (`N&apos;Diaye`): li riporta a testo normale. */
export function cleanDisplayName(name: string): string {
  return name
    .replace(/&apos;|&#0?39;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/**
 * Nota della sostituzione automatica a turno concluso: «Entrato per Rossi» sul
 * panchinaro subentrato, «Uscito (S.V.) · entra Bianchi» sul titolare sostituito;
 * `null` se il giocatore non è coinvolto (o il turno è ancora in corso).
 */
export function autoSubstitutionNote(player: {
  replacedByAthleteId?: string | null;
  replacedByName?: string | null;
  enteredForAthleteId?: string | null;
  enteredForName?: string | null;
}): string | null {
  if (player.enteredForAthleteId != null) {
    return `Entrato per ${cleanDisplayName(player.enteredForName ?? "un titolare")}`;
  }
  if (player.replacedByAthleteId != null) {
    return `Uscito (S.V.) · entra ${cleanDisplayName(player.replacedByName ?? "un panchinaro")}`;
  }
  return null;
}

/** Panchinari entrati al posto di un titolare, nell'ordine della panchina. */
export function enteredFromBench<T extends { enteredForAthleteId?: string | null }>(
  bench: readonly T[],
): T[] {
  return bench.filter((player) => player.enteredForAthleteId != null);
}

/** Turno dello scontro concluso: tutte le partite finite oppure già omologato. */
export function isMatchupRoundConcluded(
  detail: Pick<H2HMatchupDetail, "roundConcluded" | "homologationStatus">,
): boolean {
  return detail.roundConcluded === true || detail.homologationStatus === "homologated";
}

/** Modulo accanto al nome della squadra: solo se ha titolari schierati (mai un «4-3-3» vuoto). */
export function sideModuleLabel(side: Pick<H2HSideLineup, "module" | "starters">): string | null {
  return side.starters.length > 0 && side.module ? side.module : null;
}

/** Testo per la squadra senza formazione nello scontro. */
export function emptyLineupMessage(roundConcluded: boolean): string {
  return roundConcluded
    ? "Nessuna formazione schierata: 0 punti."
    : "Questa squadra non ha ancora una formazione per il turno.";
}

/** Voto provvisorio mostrato mentre il provider non ha ancora un voto per chi sta giocando. */
export const PROVISIONAL_LIVE_SCORE = 6;

export type PlayerVoteKind = "voted" | "live" | "provisional" | "sv" | "pending";

export interface PlayerVoteState {
  kind: PlayerVoteKind;
  /** Testo del bollino: `7,5`, `6,5 LIVE`, `6 LIVE`, `S.V.` oppure `null` se non ancora giocato. */
  label: string | null;
  /** Partita in corso: alone blu lampeggiante. */
  live: boolean;
}

/**
 * Stato del voto di un giocatore nello scontro:
 * - voto presente → `voted` (o `live` se la sua partita è in corso);
 * - partita in corso senza voto del provider → `provisional` (6 LIVE);
 * - partita terminata senza voto (minutaggio insufficiente) → `sv`;
 * - altrimenti `pending`.
 */
export function playerVoteState(player: {
  fantasyScore?: number | null;
  fixtureStatusLabel?: string | null;
  scoreFinal?: boolean;
}): PlayerVoteState {
  const isLive = player.fixtureStatusLabel === "LIVE";
  if (player.fantasyScore != null) {
    const base = formatFantasyPoints(player.fantasyScore);
    return { kind: isLive ? "live" : "voted", label: isLive ? `${base} LIVE` : base, live: isLive };
  }
  if (isLive) {
    return {
      kind: "provisional",
      label: `${formatFantasyPoints(PROVISIONAL_LIVE_SCORE)} LIVE`.replace(",0", ""),
      live: true,
    };
  }
  if (player.fixtureStatusLabel === "Terminata" || player.scoreFinal === true) {
    return { kind: "sv", label: "S.V.", live: false };
  }
  return { kind: "pending", label: null, live: false };
}

/**
 * L'alone delle formazioni probabili (verde titolare, giallo panchina, arancione in dubbio, ecc.)
 * serve PRIMA della partita. Appena il giocatore ha un voto (finale o LIVE), un voto provvisorio
 * o S.V., non ha più senso e confonde: resta solo per chi non ha ancora né voto né S.V., cioè per
 * chi mostra il conto alla rovescia o niente (Rosario, 30/11). Stessa regola su sito e app.
 */
export function showsProbableHalo(player: {
  fantasyScore?: number | null;
  fixtureStatusLabel?: string | null;
  scoreFinal?: boolean;
}): boolean {
  return playerVoteState(player).kind === "pending";
}

export type H2HResultStatus = "pending" | "provisional" | "final";

export interface H2HResultDisplay {
  status: H2HResultStatus;
  statusLabel: string;
  /** True solo se entrambi i lati hanno i Punti calcolati. */
  pointsAvailable: boolean;
  pointsLine: string;
  /** True solo se entrambi i lati hanno i Gol fantasy calcolati. */
  goalsAvailable: boolean;
  goalsLine: string;
  /** Spiegazione da mostrare quando una grandezza non è disponibile. */
  unavailableHint: string | null;
}

const STATUS_LABELS: Record<H2HResultStatus, string> = {
  pending: "In attesa",
  provisional: "Provvisorio",
  final: "Finale",
};

/**
 * Deriva la resa delle due grandezze senza inventare valori: un lato non
 * calcolato resta `—` e non diventa `0`.
 */
export function describeH2HResult(
  result: H2HMatchupScore | null | undefined,
): H2HResultDisplay {
  const homePoints = result?.homeScore ?? null;
  const awayPoints = result?.awayScore ?? null;
  const homeGoals = result?.homeFantasyGoals ?? null;
  const awayGoals = result?.awayFantasyGoals ?? null;

  const pointsAvailable = !isMissing(homePoints) && !isMissing(awayPoints);
  const goalsAvailable = !isMissing(homeGoals) && !isMissing(awayGoals);

  const status: H2HResultStatus = !result
    ? "pending"
    : result.resultFinal
      ? "final"
      : "provisional";

  let unavailableHint: string | null = null;
  if (status === "pending") {
    unavailableHint = "Risultato non ancora calcolato.";
  } else if (!pointsAvailable || !goalsAvailable) {
    unavailableHint = "Alcuni valori non sono ancora disponibili per questo scontro.";
  }

  return {
    status,
    statusLabel: STATUS_LABELS[status],
    pointsAvailable,
    pointsLine: `${formatFantasyPoints(homePoints)}${SEPARATOR}${formatFantasyPoints(awayPoints)}`,
    goalsAvailable,
    goalsLine: `${formatFantasyGoals(homeGoals)}${SEPARATOR}${formatFantasyGoals(awayGoals)}`,
    unavailableHint,
  };
}

/**
 * Riga leggibile da screen reader per l'insieme del risultato, così il
 * significato non dipende dal solo accostamento visivo dei numeri.
 */
export function h2hResultAriaLabel(
  display: H2HResultDisplay,
  homeName: string,
  awayName: string,
): string {
  return [
    `${homeName} contro ${awayName}`,
    `${H2H_GOALS_LABEL} ${display.goalsLine}`,
    `${H2H_POINTS_LABEL} ${display.pointsLine}`,
    display.statusLabel,
  ].join(". ");
}
