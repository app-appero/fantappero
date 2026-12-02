import type {
  MovedFixturePolicy,
  MovedFixturesCase,
  MovedFixturesDecisionRequest,
  MovedFixturesList,
  MovedFixturesStatus,
} from "@fantappero/contracts";
import { apiRequest } from "./client";

/**
 * «Partite spostate fuori dal turno»: percorsi e tipi sono quelli del patto in
 * `packages/contracts/src/movedFixtures.ts`, uguali per server, sito e app.
 */

/** Admin della lega: i casi di partite spostate (da decidere e già decisi). */
export function fetchMovedFixtures(
  accessToken: string,
  leagueId: string,
): Promise<MovedFixturesList> {
  return apiRequest<MovedFixturesList>(`/leagues/${leagueId}/partite-spostate`, { accessToken });
}

/** Admin della lega: sceglie cosa fare per il turno `roundId`. Risponde col caso aggiornato. */
export function decideMovedFixtures(
  accessToken: string,
  leagueId: string,
  roundId: string,
  policy: MovedFixturePolicy,
): Promise<MovedFixturesCase> {
  const body: MovedFixturesDecisionRequest = { policy };
  return apiRequest<MovedFixturesCase>(`/leagues/${leagueId}/partite-spostate/${roundId}/decisione`, {
    method: "POST",
    accessToken,
    body,
  });
}

/** Tutti i membri: quante partite spostate aspettano ancora una scelta (per l'avviso). */
export function fetchMovedFixturesStatus(
  accessToken: string,
  leagueId: string,
): Promise<MovedFixturesStatus> {
  return apiRequest<MovedFixturesStatus>(`/leagues/${leagueId}/partite-spostate/stato`, {
    accessToken,
  });
}
