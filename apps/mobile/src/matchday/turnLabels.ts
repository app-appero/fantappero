/**
 * Etichette dei turni europei nelle schermate dell'app.
 *
 * Solo logica pura e import di tipo: le etichette (`TURN_DISPLAY_LABEL` di
 * `@fantappero/contracts`) arrivano dal chiamante, così gira nei test `node:test`.
 */
import type { FantasyTurnSummary, TurnDisplayState } from "@fantappero/contracts";

/**
 * Specchio di `leagueTurnName` (packages/contracts/src/fantasyTurns.ts): qui senza import di valori
 * dal pacchetto, così il file gira nei test `node:test`. «Giornata 2 · Turno europeo 13», oppure
 * «Turno 13» senza numero di giornata (etichetta A scelta da Rosario il 5/12).
 */
/**
 * Menù a tendina: o la giornata del fantallenatore o il turno europeo, mai tutti e due (Rosario,
 * 5/12). Formazione e Calendario fantallenatori: «Giornata 2»; Turni europei: «Turno europeo 13».
 */
function leagueRoundOnlyName(turn: { number: number; leagueRoundNumber?: number | null }): string {
  return turn.leagueRoundNumber != null ? `Giornata ${turn.leagueRoundNumber}` : `Turno ${turn.number}`;
}

function europeanTurnOnlyName(turn: { number: number }): string {
  return `Turno europeo ${turn.number}`;
}

function leagueTurnName(turn: { number: number; leagueRoundNumber?: number | null }): string {
  return turn.leagueRoundNumber != null
    ? `Giornata ${turn.leagueRoundNumber} · Turno europeo ${turn.number}`
    : `Turno ${turn.number}`;
}

/**
 * Il nome del turno in due pezzi per i menù dell'app: «Giornata 2» (normale) e «Turno europeo 13»
 * (carattere piccolo, sulla stessa riga). Senza giornata (backend vecchio): «Turno 13» e nient'altro.
 */
export function leagueTurnParts(turn: { number: number; leagueRoundNumber?: number | null }): {
  primary: string;
  secondary: string;
} {
  return turn.leagueRoundNumber != null
    ? { primary: `Giornata ${turn.leagueRoundNumber}`, secondary: `Turno europeo ${turn.number}` }
    : { primary: `Turno ${turn.number}`, secondary: "" };
}

/** Voce di un menù a tendina: titolo + parte piccola facoltativa (`secondary`, sulla stessa riga). */
export type TurnMenuOption = { label: string; secondary?: string };

function joinSecondary(...parts: string[]): string | undefined {
  const text = parts.filter((part) => part !== "").join(" ");
  return text === "" ? undefined : text;
}

export type TurnDisplayLabels = Readonly<Record<TurnDisplayState, string>>;

/**
 * Motivo di un turno saltato (es. «Soglia non raggiunta: 20 partite eleggibili su 25»), come
 * lo mostra il sito. L'app scriveva solo «Stato: Turno saltato» (corsa M3, 22/11).
 * `null` se il turno non è saltato o l'API non manda il motivo.
 */
export function turnSkipReason(
  turn: Pick<FantasyTurnSummary, "skipReason">,
  state: TurnDisplayState,
): string | null {
  if (state !== "skipped") {
    return null;
  }
  const reason = turn.skipReason?.trim();
  return reason ? reason : null;
}

/**
 * Voce di Formazione › Strumenti › Cambia turno: «Turno 3 (Completato)», con lo stato mostrato
 * in Turni (`resolveTurnDisplayStates`, come la pagina Turni del sito). Lo stato del ciclo di
 * vita (`effectiveStatus`) resta `scheduled` per i turni nati dopo le loro partite (lega creata
 * a stagione in corso) e si leggeva «(Programmato)» anche per i turni 1-10 già giocati, con
 * `matchStatus: completed` (corsa M3, 22/11).
 */
export function formationTurnOptionLabel(
  turn: Pick<FantasyTurnSummary, "number" | "leagueRoundNumber">,
  state: TurnDisplayState,
  labels: TurnDisplayLabels,
): string {
  return `${leagueRoundOnlyName(turn)} (${labels[state]})`;
}

/** Voce del menù di Turni › Turni europei: «Turno 12 — Turno saltato (Soglia non raggiunta: …)». */
export function europeanTurnOptionLabel(
  turn: Pick<FantasyTurnSummary, "number" | "skipReason" | "leagueRoundNumber">,
  state: TurnDisplayState,
  labels: TurnDisplayLabels,
): string {
  const base = `${europeanTurnOnlyName(turn)} — ${labels[state]}`;
  const reason = turnSkipReason(turn, state);
  return reason ? `${base} (${reason})` : base;
}

/** Come `formationTurnOptionLabel`, ma in due pezzi: «Giornata 2» + piccolo «Turno europeo 13 (In corso)». */
export function formationTurnOption(
  turn: Pick<FantasyTurnSummary, "number" | "leagueRoundNumber">,
  state: TurnDisplayState,
  labels: TurnDisplayLabels,
): TurnMenuOption {
  return { label: leagueRoundOnlyName(turn), secondary: `(${labels[state]})` };
}

/** Come `europeanTurnOptionLabel`, ma in due pezzi: «Giornata 2» + piccolo «Turno europeo 13 — In corso». */
export function europeanTurnOption(
  turn: Pick<FantasyTurnSummary, "number" | "skipReason" | "leagueRoundNumber">,
  state: TurnDisplayState,
  labels: TurnDisplayLabels,
): TurnMenuOption {
  const reason = turnSkipReason(turn, state);
  const status = reason ? `${labels[state]} (${reason})` : labels[state];
  return { label: europeanTurnOnlyName(turn), secondary: `— ${status}` };
}
