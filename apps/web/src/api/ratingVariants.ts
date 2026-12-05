import type {
  RatingVariantChange,
  RatingVariantList,
  RatingVariantRecalcProgress,
  UpdateRatingVariantRequest,
} from "@fantappero/contracts";
import {
  RATING_VARIANT_PATHS,
  leagueRatingVariantPath,
  leagueRatingVariantRecalcPath,
} from "@fantappero/contracts";
import { apiRequest } from "./client";

/**
 * Varianti del calcolo voti: percorsi e tipi sono quelli del patto in
 * `packages/contracts/src/ratingVariants.ts`, uguali per server, sito e app.
 */

/** Le varianti attive tra cui scegliere (nome, spiegazione e «cosa cambia» dalla tabella). */
export function fetchRatingVariants(accessToken: string): Promise<RatingVariantList> {
  return apiRequest<RatingVariantList>(RATING_VARIANT_PATHS.list, { accessToken });
}

/** Admin della lega: cambia la variante e sceglie se ricalcolare i turni già finiti. */
export function changeLeagueRatingVariant(
  accessToken: string,
  leagueId: string,
  body: UpdateRatingVariantRequest,
): Promise<RatingVariantChange> {
  return apiRequest<RatingVariantChange>(leagueRatingVariantPath(leagueId), {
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
  return apiRequest<RatingVariantRecalcProgress>(leagueRatingVariantRecalcPath(leagueId, jobId), {
    accessToken,
  });
}
