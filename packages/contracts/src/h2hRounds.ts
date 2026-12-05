/**
 * Giornate del Calendario fantallenatori (H2H): numerazione da 1, etichette e giornata attuale.
 * Stesse regole dei turni europei (`leagueTurnName`): le giornate prima della creazione della lega
 * non si mostrano e la prima giornata disputata dalla lega è la numero 1.
 */
import type { H2HCalendar, H2HCalendarRound } from "./leagues.js";

/** Nome della giornata nel dettaglio di uno scontro; senza i campi nuovi (backend vecchio) resta «Giornata N». */
export function h2hMatchupRoundName(detail: {
  roundNumber: number;
  leagueRoundNumber?: number | null;
  europeanTurnNumber?: number | null;
}): string {
  if (detail.leagueRoundNumber == null) {
    return `Giornata ${detail.roundNumber}`;
  }
  const turn = detail.europeanTurnNumber ?? detail.roundNumber;
  return `Giornata ${detail.leagueRoundNumber} · Turno europeo ${turn}`;
}

/** Come `STALE_TURN_DAYS` di fantasyTurns.ts (copiato: i test node non risolvono import di valori .js). */
const STALE_TURN_DAYS = 2;

/** Le giornate che la lega ha davvero disputato (niente «lega creata dopo»). */
export function h2hVisibleRounds(calendar: Pick<H2HCalendar, "rounds">): H2HCalendarRound[] {
  return calendar.rounds.filter((round) => !round.beforeLeagueCreation);
}

/** Numero di giornata della lega: numero H2H meno quello della prima giornata disputata, più 1. */
export function h2hLeagueRoundNumber(
  calendar: Pick<H2HCalendar, "rounds">,
  round: Pick<H2HCalendarRound, "roundNumber">,
): number {
  const first = h2hVisibleRounds(calendar)[0];
  return first ? round.roundNumber - first.roundNumber + 1 : round.roundNumber;
}

/** Nome in due pezzi: «Giornata 2» e «Turno europeo 13» (piccolo nell'app). */
export function h2hRoundNameParts(
  calendar: Pick<H2HCalendar, "rounds">,
  round: Pick<H2HCalendarRound, "roundNumber" | "europeanTurnNumber">,
): { primary: string; secondary: string } {
  return {
    primary: `Giornata ${h2hLeagueRoundNumber(calendar, round)}`,
    secondary: `Turno europeo ${round.europeanTurnNumber ?? round.roundNumber}`,
  };
}

/** «Giornata 2 · Turno europeo 13». */
export function h2hRoundName(
  calendar: Pick<H2HCalendar, "rounds">,
  round: Pick<H2HCalendarRound, "roundNumber" | "europeanTurnNumber">,
): string {
  const { primary, secondary } = h2hRoundNameParts(calendar, round);
  return `${primary} · ${secondary}`;
}

export interface H2HRoundOption {
  value: string;
  /** «Giornata 2». */
  label: string;
  /** Parte piccola nell'app: «storico» o «2/3 finali» (vuota se niente da dire). */
  secondary: string;
  /** Tutto su una riga, per i menù nativi del sito: «Giornata 2 · storico». */
  text: string;
}

/** Voci del menù delle giornate: solo quelle disputate dalla lega, numerate da 1. */
export function h2hRoundOptions(calendar: Pick<H2HCalendar, "rounds">): H2HRoundOption[] {
  return h2hVisibleRounds(calendar).map((round) => {
    const played = round.matchups.filter((matchup) => !matchup.isBye);
    const finals = played.filter((matchup) => matchup.result?.resultFinal).length;
    const suffix =
      round.homologationStatus === "homologated"
        ? " · storico"
        : finals > 0
          ? ` · ${finals}/${played.length} finali`
          : "";
    // Nel menù solo la giornata del fantallenatore (Rosario, 5/12): il turno europeo sta nei menù dei
    // turni europei. Dopo il numero resta solo lo stato (storico / N finali).
    const { primary } = h2hRoundNameParts(calendar, round);
    return {
      value: String(round.roundNumber),
      label: primary,
      secondary: suffix.replace(/^ · /, ""),
      text: `${primary}${suffix}`,
    };
  });
}

/** Turno europeo finito da oltre `STALE_TURN_DAYS` giorni e non ancora omologato/chiuso. */
export function isStaleH2HRound(
  round: Pick<H2HCalendarRound, "homologationStatus" | "windowEndAt">,
  now: Date = new Date(),
): boolean {
  if (round.homologationStatus === "homologated" || !round.windowEndAt) {
    return false;
  }
  const endMs = Date.parse(round.windowEndAt);
  return Number.isFinite(endMs) && now.getTime() - endMs > STALE_TURN_DAYS * 24 * 60 * 60 * 1000;
}

/**
 * Giornata preselezionata (il turno attuale): la prima non conclusa, tra quelle disputate dalla
 * lega. Salta le giornate omologate, quelle di un turno saltato e quelle il cui turno europeo è
 * finito da più di 2 giorni senza essere omologato. Se sono tutte concluse, l'ultima.
 */
export function resolveDefaultH2HRound(
  calendar: Pick<H2HCalendar, "rounds">,
  now: Date = new Date(),
): number {
  const visible = h2hVisibleRounds(calendar);
  for (const round of visible) {
    if (
      round.homologationStatus === "homologated" ||
      round.europeanTurnStatus === "skipped" ||
      isStaleH2HRound(round, now)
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
  const last = visible[visible.length - 1] ?? calendar.rounds[calendar.rounds.length - 1];
  return last?.roundNumber ?? 1;
}
