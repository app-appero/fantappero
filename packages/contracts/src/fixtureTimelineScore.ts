/**
 * Punteggio progressivo della cronologia di una partita (scheda Partita, sito e app).
 *
 * Il server dà già all'autogol la squadra che ne beneficia (`clubId` della riga): il client NON
 * deve invertirlo una seconda volta. Con la doppia inversione la cronologia sbagliava il punteggio
 * (Juventus–Udinese 4-0 mostrata «3-1», Sevilla–Malaga 6-1 mostrata «7-0»: corsa notturna 8→9/12).
 */
export type TimelineSide = "home" | "away";

export interface TimelineGoalInput {
  /** Lato della squadra della riga (`clubId` confrontato con casa e ospite), `null` se ignoto. */
  side: TimelineSide | null;
  eventType: string;
  scoringKind?: string | null;
  eventDetail?: string | null;
}

/** Lato a cui va il gol nel punteggio progressivo; `null` se la riga non è un gol segnato. */
export function timelineGoalSide(event: TimelineGoalInput): TimelineSide | null {
  if (!event.side) {
    return null;
  }
  const detail = (event.eventDetail ?? "").toLowerCase();
  const isMissed = event.scoringKind === "penalty_missed" || detail.includes("missed");
  if (event.eventType.toLowerCase() !== "goal" || isMissed) {
    return null;
  }
  return event.side;
}

/**
 * Punteggio del marcatore «Fine partita»: il risultato ufficiale della partita, se c'è.
 * I gol della cronologia possono non tornare (10/12: Barcelona–Celta 4-1 con un gol senza
 * marcatore che portava a «5-1»): il marcatore finale non deve contraddire il risultato in
 * testa alla pagina. Senza risultato ufficiale resta il conteggio della cronologia.
 */
export function timelineFinalScore(
  officialHome: number | null | undefined,
  officialAway: number | null | undefined,
  timelineHome: number,
  timelineAway: number,
): string {
  if (officialHome != null && officialAway != null) {
    return `${officialHome}-${officialAway}`;
  }
  return `${timelineHome}-${timelineAway}`;
}
