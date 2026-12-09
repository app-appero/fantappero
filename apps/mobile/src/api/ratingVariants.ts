import type {
  RatingVariantChange,
  RatingVariantList,
  RatingVariantRecalcProgress,
  UpdateRatingVariantRequest,
} from "@fantappero/contracts";
import { apiRequest } from "./client";

/**
 * Varianti del calcolo voti (1.6): i percorsi sono quelli del patto dei dati in
 * `packages/contracts/src/ratingVariants.ts` (stessi per server, sito e app).
 */

/** Le varianti attive tra cui scegliere (nome, spiegazione e «cosa cambia» dalla tabella). */
export function fetchRatingVariants(accessToken: string): Promise<RatingVariantList> {
  return apiRequest<RatingVariantList>("/leagues/rating-variants", { accessToken });
}

/** Admin della lega: cambia la variante e sceglie se ricalcolare i turni già finiti. */
export function changeLeagueRatingVariant(
  accessToken: string,
  leagueId: string,
  body: UpdateRatingVariantRequest,
): Promise<RatingVariantChange> {
  return apiRequest<RatingVariantChange>(`/leagues/${leagueId}/amministrazione/variante-voti`, {
    method: "PUT",
    accessToken,
    body,
  });
}

/** Admin della lega: a che punto è il ricalcolo avviato dal cambio variante (`jobId` del cambio). */
export function fetchRatingVariantRecalcProgress(
  accessToken: string,
  leagueId: string,
  jobId: string,
): Promise<RatingVariantRecalcProgress> {
  return apiRequest<RatingVariantRecalcProgress>(
    `/leagues/${leagueId}/amministrazione/variante-voti/ricalcolo/${jobId}`,
    { accessToken },
  );
}
