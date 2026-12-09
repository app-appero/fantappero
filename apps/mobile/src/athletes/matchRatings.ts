/**
 * «Voti per partita» della scheda calciatore (1.6, richiesta di Rosario del 1/12): una riga per
 * ogni partita finita con minuti, dalla più recente, con la data, il voto e il fantavoto. Il
 * server li manda in `seasonStats.matchRatings[]` (`AthleteCardMatchRating`): sono letti con la
 * formula del turno della lega, quindi dopo «Ricalcola turno» una partita può avere una formula
 * diversa dalle altre.
 *
 * Regole (uguali al sito):
 * - titolo «Voti per partita», colonne «Data», «Voto», «Fantavoto»;
 * - se la formula non è quella di partenza (`beta-v0.1`) compare la piccola etichetta
 *   «formula nuova» (mai il nome tecnico della formula);
 * - più di 8 righe: si vedono le ultime 8 e il pulsante «Mostra tutte»;
 * - senza voti (campo assente, vecchio server, o elenco vuoto) la sezione non c'è.
 *
 * Solo logica pura e import di tipo: gira nei test `node:test`.
 */
import type { AthleteCardMatchRating } from "@fantappero/contracts";

export const MATCH_RATINGS_TEXTS = {
  title: "Voti per partita",
  dateHeader: "Data",
  ratingHeader: "Voto",
  fantasyHeader: "Fantavoto",
  newFormulaLabel: "formula nuova",
  showAllLabel: "Mostra tutte",
} as const;

/** Quante righe si vedono prima di toccare «Mostra tutte». */
export const MATCH_RATINGS_COLLAPSED_COUNT = 8;

/** La formula con cui sono calcolati i turni di partenza: tutte le altre sono «formula nuova». */
export const BASE_RATING_FORMULA_VERSION = "beta-v0.1";

/** Dato che manca (partita senza nostro voto, data non nota). */
export const MATCH_RATING_MISSING = "—";

/** Voto o fantavoto con due decimali e la virgola («6,50»), «—» se manca: come le medie della scheda. */
export function formatMatchRatingValue(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(2).replace(".", ",") : MATCH_RATING_MISSING;
}

/** `2026-11-29T19:45:00+00:00` → `29/11/2026` (giorno di Roma, sempre GG/MM/AAAA); «—» se la data manca o non si legge. */
export function formatMatchRatingDate(iso: string | null | undefined): string {
  const time = kickoffTime(iso);
  if (time === null) return MATCH_RATING_MISSING;
  const parts = new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(new Date(time));
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("day")}/${pick("month")}/${pick("year")}`;
}

function kickoffTime(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const time = new Date(iso).getTime();
  return Number.isNaN(time) ? null : time;
}

/** Vero se la partita è letta con una formula diversa da quella di partenza («formula nuova»). */
export function isNewFormula(formulaVersion: string | null | undefined): boolean {
  const version = formulaVersion?.trim();
  return !!version && version !== BASE_RATING_FORMULA_VERSION;
}

/** Dalla più recente; senza data in fondo; a parità resta l'ordine ricevuto. */
export function sortMatchRatings(ratings: readonly AthleteCardMatchRating[]): AthleteCardMatchRating[] {
  return ratings
    .map((rating, index) => ({ rating, index, time: kickoffTime(rating.kickoffAt) }))
    .sort((a, b) => {
      if (a.time === null && b.time === null) return a.index - b.index;
      if (a.time === null) return 1;
      if (b.time === null) return -1;
      return b.time - a.time || a.index - b.index;
    })
    .map(({ rating }) => rating);
}

export type MatchRatingRow = {
  key: string;
  dateText: string;
  ratingText: string;
  fantasyText: string;
  /** Mostra la piccola etichetta «formula nuova». */
  newFormula: boolean;
  /** Frase per il lettore di schermo: «29/11/2026, voto 6,50, fantavoto 7,50, formula nuova». */
  accessibilityLabel: string;
};

export type MatchRatingsModel = {
  /** Righe da mostrare adesso (le ultime 8 oppure tutte). */
  rows: MatchRatingRow[];
  /** Quante partite ha in tutto. */
  total: number;
  /** Quante righe restano nascoste finché non si tocca «Mostra tutte». */
  hiddenCount: number;
  /** Il pulsante «Mostra tutte» compare solo se ci sono righe nascoste. */
  showAllVisible: boolean;
  /** Nome del pulsante per il lettore di schermo: «Mostra tutte le 14 partite». */
  showAllA11yLabel: string;
};

/**
 * Le righe della sezione; `null` (nessuna sezione) senza elenco o con elenco vuoto.
 * `expanded` è vero dopo il tocco su «Mostra tutte».
 */
export function matchRatingsModel(
  ratings: readonly AthleteCardMatchRating[] | null | undefined,
  options: { expanded?: boolean } = {},
): MatchRatingsModel | null {
  if (!ratings || ratings.length === 0) return null;
  const sorted = sortMatchRatings(ratings);
  const collapsed = !options.expanded && sorted.length > MATCH_RATINGS_COLLAPSED_COUNT;
  const visible = collapsed ? sorted.slice(0, MATCH_RATINGS_COLLAPSED_COUNT) : sorted;
  const rows = visible.map((entry, index): MatchRatingRow => {
    const dateText = formatMatchRatingDate(entry.kickoffAt);
    const ratingText = formatMatchRatingValue(entry.rating);
    const fantasyText = formatMatchRatingValue(entry.fantasyScore);
    const newFormula = isNewFormula(entry.formulaVersion);
    const parts = [
      dateText,
      `voto ${ratingText}`,
      `fantavoto ${fantasyText}`,
      newFormula ? MATCH_RATINGS_TEXTS.newFormulaLabel : null,
    ].filter(Boolean);
    return {
      key: `${entry.fixtureId}-${index}`,
      dateText,
      ratingText,
      fantasyText,
      newFormula,
      accessibilityLabel: parts.join(", "),
    };
  });
  return {
    rows,
    total: sorted.length,
    hiddenCount: sorted.length - rows.length,
    showAllVisible: collapsed,
    showAllA11yLabel: `${MATCH_RATINGS_TEXTS.showAllLabel} le ${sorted.length} partite`,
  };
}
