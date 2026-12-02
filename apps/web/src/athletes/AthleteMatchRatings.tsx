import type { AthleteCardMatchRating } from "@fantappero/contracts";
import { formatRecalcDate } from "@fantappero/contracts";
import { useId, useState } from "react";
import { formatAverageValue } from "../market/athleteValue";

/**
 * «Voti per partita» della scheda calciatore (1.6, «Ricalcola turno»): una riga per ogni partita
 * finita con minuti, dalla più recente, con la data, il voto e il fantavoto. I numeri arrivano già
 * nella formula del turno della lega: se non è quella di sempre (`beta-v0.1`) accanto alla riga
 * c'è «formula nuova» (chi gioca non conosce i nomi tecnici delle formule).
 *
 * Mostra le ultime 8 partite, con «Mostra tutte» per le altre. Senza voti per partita nessuna sezione.
 */

/** Formula di sempre: le sue righe non hanno etichetta. */
const STANDARD_FORMULA_VERSION = "beta-v0.1";

/** Quante partite si vedono prima di «Mostra tutte». */
export const MATCH_RATINGS_VISIBLE = 8;

export const MATCH_RATINGS_TEXTS = {
  heading: "Voti per partita",
  dateColumn: "Data",
  ratingColumn: "Voto",
  fantasyColumn: "Fantavoto",
  newFormulaTag: "formula nuova",
  showAll: "Mostra tutte",
  showLess: "Mostra meno",
} as const;

const MISSING = "—";

function formatDate(iso: string | null | undefined): string {
  const date = formatRecalcDate(iso);
  return date === "–" ? MISSING : date;
}

function formatScore(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value) ? MISSING : formatAverageValue(value);
}

/** Dalla partita più recente; senza data in fondo; a parità resta l'ordine del server. */
export function sortMatchRatings(rows: readonly AthleteCardMatchRating[]): AthleteCardMatchRating[] {
  const time = (row: AthleteCardMatchRating): number => {
    if (!row.kickoffAt) {
      return Number.NEGATIVE_INFINITY;
    }
    const parsed = Date.parse(row.kickoffAt);
    return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
  };
  return rows
    .map((row, index) => ({ row, index, at: time(row) }))
    .sort((left, right) => (right.at === left.at ? left.index - right.index : right.at > left.at ? 1 : -1))
    .map((item) => item.row);
}

/** Vero se i voti di questa partita non sono della formula di sempre (manca = server vecchio = di sempre). */
export function isNewFormula(version: string | null | undefined): boolean {
  return !!version && version !== STANDARD_FORMULA_VERSION;
}

export function AthleteMatchRatings({ ratings }: { ratings: readonly AthleteCardMatchRating[] | null | undefined }) {
  const headingId = useId();
  const [showAll, setShowAll] = useState(false);
  if (!ratings || ratings.length === 0) {
    return null;
  }
  const sorted = sortMatchRatings(ratings);
  const hasMore = sorted.length > MATCH_RATINGS_VISIBLE;
  const visible = hasMore && !showAll ? sorted.slice(0, MATCH_RATINGS_VISIBLE) : sorted;
  const T = MATCH_RATINGS_TEXTS;
  return (
    <section
      className="fa-athlete-card__section fa-athlete-ratings"
      aria-labelledby={headingId}
      data-testid="athlete-match-ratings"
    >
      <h3 id={headingId}>{T.heading}</h3>
      <table className="fa-athlete-ratings__table" data-testid="athlete-match-ratings-table">
        <thead>
          <tr>
            <th scope="col">{T.dateColumn}</th>
            <th scope="col" className="fa-athlete-ratings__num">
              {T.ratingColumn}
            </th>
            <th scope="col" className="fa-athlete-ratings__num">
              {T.fantasyColumn}
            </th>
          </tr>
        </thead>
        <tbody>
          {visible.map((row) => (
            <tr key={row.fixtureId} data-testid={`athlete-match-rating-${row.fixtureId}`}>
              <td>
                {formatDate(row.kickoffAt)}
                {isNewFormula(row.formulaVersion) ? (
                  <span className="fa-athlete-ratings__tag" data-testid="athlete-match-rating-new-formula">
                    {T.newFormulaTag}
                  </span>
                ) : null}
              </td>
              <td className="fa-athlete-ratings__num">{formatScore(row.rating)}</td>
              <td className="fa-athlete-ratings__num">{formatScore(row.fantasyScore)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {hasMore ? (
        <button
          type="button"
          className="fa-athlete-ratings__toggle"
          aria-expanded={showAll}
          onClick={() => setShowAll((current) => !current)}
          data-testid="athlete-match-ratings-toggle"
        >
          {showAll ? T.showLess : T.showAll}
        </button>
      ) : null}
    </section>
  );
}
