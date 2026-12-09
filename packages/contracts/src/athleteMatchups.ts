/** «Contro chi gioca» e pulsante di cambio nella scheda calciatore (1.7). Logica pura, senza orari. */

/** Una partita del turno per il club del calciatore (campo `matchups` della scheda). */
export interface AthleteCardMatchup {
  fixtureId: string;
  opponentName: string;
  homeAway: "home" | "away";
  status: "scheduled" | "live" | "finished";
  ownGoals: number | null;
  opponentGoals: number | null;
  minute: number | null;
}

export const NO_MATCH_IN_ROUND_LABEL = "Non gioca in questo turno";
export const LOCKED_CARD_LABEL = "Bloccato: la partita è iniziata";
export const REPLACE_IN_LINEUP_LABEL = "Sostituisci in formazione";

export interface MatchupLine {
  key: string;
  /** «Casa» o «Trasferta». */
  venue: string;
  /** «vs Napoli». */
  opponent: string;
  /** «1-0» (gol del club per primo), solo a partita in corso o finita. */
  score: string | null;
  /** «63'», solo a partita in corso e se noto. */
  minute: string | null;
  /** Riga intera, es. «Casa · vs Napoli · 1-0». */
  text: string;
}

export type MatchupSummary =
  | { kind: "hidden" }
  | { kind: "rest"; text: string }
  | { kind: "lines"; lines: MatchupLine[] };

export function matchupLine(matchup: AthleteCardMatchup): MatchupLine {
  const started = matchup.status !== "scheduled";
  const score =
    started && matchup.ownGoals != null && matchup.opponentGoals != null
      ? `${matchup.ownGoals}-${matchup.opponentGoals}`
      : null;
  const minute = matchup.status === "live" && matchup.minute != null ? `${matchup.minute}'` : null;
  const venue = matchup.homeAway === "home" ? "Casa" : "Trasferta";
  const opponent = `vs ${matchup.opponentName}`;
  return {
    key: matchup.fixtureId,
    venue,
    opponent,
    score,
    minute,
    text: [venue, opponent, score, minute].filter(Boolean).join(" · "),
  };
}

/** `null`/assente = turno non noto: niente riga. Lista vuota = squadra a riposo. */
export function matchupSummary(matchups: AthleteCardMatchup[] | null | undefined): MatchupSummary {
  if (matchups == null) {
    return { kind: "hidden" };
  }
  if (matchups.length === 0) {
    return { kind: "rest", text: NO_MATCH_IN_ROUND_LABEL };
  }
  return { kind: "lines", lines: matchups.map(matchupLine) };
}

export type AthleteCardFooter = "replace" | "locked" | "none";

/**
 * Che cosa mostra in fondo la scheda aperta toccando un titolare nel campo: in sola lettura
 * niente; bloccato (partita iniziata) solo la dicitura; altrimenti «Sostituisci in formazione».
 */
export function athleteCardFooter(input: { editable: boolean; locked: boolean }): AthleteCardFooter {
  if (!input.editable) {
    return "none";
  }
  return input.locked ? "locked" : "replace";
}

/** Cosa fa il tocco su un titolare nel campo: slot vuoto → scelta; pieno → scheda. */
export function pitchSlotTapAction(input: {
  filled: boolean;
  editable: boolean;
}): "picker" | "card" | "none" {
  if (input.filled) {
    return "card";
  }
  return input.editable ? "picker" : "none";
}
