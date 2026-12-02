import type {
  MovedFixturePolicy,
  MovedFixturesCase,
  MovedFixturesDecisionRequest,
  MovedFixturesList,
  MovedFixturesStatus,
} from "@fantappero/contracts";
import { apiRequest } from "./client";

/**
 * «Partite spostate fuori dal turno» (1.6): i percorsi sono quelli del patto dei dati in
 * `packages/contracts/src/movedFixtures.ts` (stessi per server, sito e app).
 */

/** Admin della lega: i casi (partite spostate fuori dalle date di un turno) con le tre scelte. */
export function fetchMovedFixtures(
  accessToken: string,
  leagueId: string,
): Promise<MovedFixturesList> {
  return apiRequest<MovedFixturesList>(`/leagues/${leagueId}/partite-spostate`, { accessToken });
}

/** Admin della lega: applica la scelta a un caso (`roundId` = id del turno di lega). */
export function decideMovedFixtures(
  accessToken: string,
  leagueId: string,
  roundId: string,
  policy: MovedFixturePolicy,
): Promise<MovedFixturesCase> {
  const body: MovedFixturesDecisionRequest = { policy };
  return apiRequest<MovedFixturesCase>(
    `/leagues/${leagueId}/partite-spostate/${roundId}/decisione`,
    { method: "POST", accessToken, body },
  );
}

/** Tutti i membri: stato leggero, serve solo per l'avviso in Formazione e Turni. */
export function fetchMovedFixturesStatus(
  accessToken: string,
  leagueId: string,
): Promise<MovedFixturesStatus> {
  return apiRequest<MovedFixturesStatus>(`/leagues/${leagueId}/partite-spostate/stato`, {
    accessToken,
  });
}
