import type {
  AdminBlocklist,
  AdminDeleteUserResult,
  AdminTesterRequestList,
  AdminTestMode,
  AdminAiLineupsSyncResult,
  AdminCalendarSyncJob,
  AdminCalendarSyncProgress,
  AdminCalendarSyncResult,
  AdminHistoricalRepairJob,
  AdminHistoricalRepairProgress,
  AdminHistoricalRepairResult,
  AdminImpersonateResult,
  AdminLeagueTurnStatus,
  AdminListoneEntry,
  AdminListoneProviderRolesRequest,
  AdminListoneProviderRolesResult,
  AdminListoneRefreshJob,
  AdminListoneRefreshProgress,
  AdminListoneRoleRestoreRequest,
  AdminListoneRoleRestoreResult,
  AdminMarketValueDetail,
  AdminMarketValuesRefreshResult,
  AdminOverview,
  AdminResultRecoveryJob,
  AdminResultRecoveryProgress,
  AdminResultRecoveryResult,
  AdminRoundCalculationResult,
  AdminSeasonImportJob,
  AdminSeasonImportProgress,
  AdminSeasonImportResult,
  AdminSeasonHistoryImportResponse,
  AdminSeasonHistoryProgress,
  AdminTurniSyncResult,
  PredictedLineupSyncResult,
  SystemJob,
  SystemJobRunAllResult,
  SystemJobRunResult,
  SystemJobUpdate,
  TurniBatch,
  AdminUser,
  PaginatedAdminLeagues,
  PaginatedAdminUsers,
  RatingFormulaList,
  RecalcRoundList,
  RoundRecalcJob,
  RoundRecalcLog,
  RoundRecalcProgress,
  RoundRecalcRequest,
  RoundRecalcResult,
} from "@fantappero/contracts";
import { ROUND_RECALC_PATHS, roundRecalcProgressPath } from "@fantappero/contracts";
import { pollRoundRecalc } from "../admin/roundRecalcJob";
import { ROUND_RECALC_LOG_LIMIT, appendQuery } from "../admin/roundRecalcSelection";
import { pollTurniBatch } from "../admin/turniBatch";
import { apiRequest } from "./client";

/** Mobile port of `apps/web/src/api/admin.ts` — global operator panel (EP11-04a/b). */

export function fetchSystemJobs(accessToken: string): Promise<SystemJob[]> {
  return apiRequest<SystemJob[]>("/admin/job", { accessToken });
}

export function updateSystemJob(
  accessToken: string,
  jobKey: string,
  body: SystemJobUpdate,
): Promise<SystemJob> {
  return apiRequest<SystemJob>(`/admin/job/${jobKey}`, {
    accessToken,
    method: "PATCH",
    body,
  });
}

/** «Esegui» su un job (1.5): lo manda al worker subito, anche se è spento. 409 se già in corso. */
export function runSystemJob(accessToken: string, jobKey: string): Promise<SystemJobRunResult> {
  return apiRequest<SystemJobRunResult>(`/admin/job/${encodeURIComponent(jobKey)}/esegui`, {
    accessToken,
    method: "POST",
  });
}

/** «Esegui tutti» nei Job (1.5): lancia i job accesi, esito per job. */
export function runAllSystemJobs(accessToken: string): Promise<SystemJobRunAllResult> {
  return apiRequest<SystemJobRunAllResult>("/admin/job/esegui-tutti", {
    accessToken,
    method: "POST",
  });
}

export function fetchAdminOverview(accessToken: string): Promise<AdminOverview> {
  return apiRequest<AdminOverview>("/admin/overview", { accessToken });
}

export function fetchAdminUsers(
  accessToken: string,
  options: { query?: string; page?: number } = {},
): Promise<PaginatedAdminUsers> {
  const params = new URLSearchParams();
  if (options.query) {
    params.set("query", options.query);
  }
  if (options.page) {
    params.set("page", String(options.page));
  }
  const qs = params.toString();
  return apiRequest<PaginatedAdminUsers>(`/admin/users${qs ? `?${qs}` : ""}`, { accessToken });
}

export function promoteOperator(accessToken: string, userId: string): Promise<AdminUser> {
  return apiRequest<AdminUser>(`/admin/users/${userId}/promote`, {
    accessToken,
    method: "POST",
  });
}

export function revokeOperator(accessToken: string, userId: string): Promise<AdminUser> {
  return apiRequest<AdminUser>(`/admin/users/${userId}/revoke`, {
    accessToken,
    method: "POST",
  });
}

export function impersonateUser(
  accessToken: string,
  userId: string,
): Promise<AdminImpersonateResult> {
  return apiRequest<AdminImpersonateResult>(`/admin/users/${userId}/impersonate`, {
    accessToken,
    method: "POST",
  });
}

export function fetchAdminLeagues(
  accessToken: string,
  options: { query?: string; page?: number } = {},
): Promise<PaginatedAdminLeagues> {
  const params = new URLSearchParams();
  if (options.query) {
    params.set("query", options.query);
  }
  if (options.page) {
    params.set("page", String(options.page));
  }
  const qs = params.toString();
  return apiRequest<PaginatedAdminLeagues>(`/admin/leagues${qs ? `?${qs}` : ""}`, { accessToken });
}

/** Elimina una lega in qualsiasi stato; il backend avvisa i partecipanti (risposta 204). */
export function deleteAdminLeague(accessToken: string, leagueId: string): Promise<void> {
  return apiRequest<void>(`/admin/leagues/${leagueId}`, { accessToken, method: "DELETE" });
}

export function fetchAdminListone(
  accessToken: string,
  seasonYear: number,
): Promise<AdminListoneEntry[]> {
  const params = new URLSearchParams({ seasonYear: String(seasonYear) });
  return apiRequest<AdminListoneEntry[]>(`/admin/listone?${params}`, { accessToken });
}

export function startAdminListoneRefresh(
  accessToken: string,
  seasonYear: number,
  options: { updateRoles?: boolean } = {},
): Promise<AdminListoneRefreshJob> {
  const params = new URLSearchParams({ seasonYear: String(seasonYear) });
  if (options.updateRoles) {
    // Anche l'anteprima dei ruoli che cambierebbero; si applicano solo dopo la conferma.
    params.set("updateRoles", "true");
  }
  return apiRequest<AdminListoneRefreshJob>(`/admin/listone/aggiorna?${params}`, {
    accessToken,
    method: "POST",
  });
}

/** «Aggiorna anche i ruoli dal fornitore»: anteprima (`dryRun`) o conferma dei nuovi ruoli. */
export function updateAdminListoneRolesFromProvider(
  accessToken: string,
  body: AdminListoneProviderRolesRequest,
): Promise<AdminListoneProviderRolesResult> {
  return apiRequest<AdminListoneProviderRolesResult>("/admin/listone/ruoli-dal-fornitore", {
    accessToken,
    method: "POST",
    body,
  });
}

/** «Ripristina i ruoli cambiati da un aggiornamento»: anteprima (`dryRun`) o ripristino. */
export function restoreAdminListoneRoles(
  accessToken: string,
  body: AdminListoneRoleRestoreRequest,
): Promise<AdminListoneRoleRestoreResult> {
  return apiRequest<AdminListoneRoleRestoreResult>("/admin/listone/ripristina-ruoli", {
    accessToken,
    method: "POST",
    body,
  });
}

export function fetchAdminListoneRefreshProgress(
  accessToken: string,
  jobId: string,
): Promise<AdminListoneRefreshProgress> {
  return apiRequest<AdminListoneRefreshProgress>(`/admin/listone/aggiorna/${jobId}`, {
    accessToken,
  });
}

/** Lets any operator discover a refresh already in progress, not just the one who started it. */
export function fetchActiveAdminListoneRefresh(
  accessToken: string,
): Promise<AdminListoneRefreshProgress | null> {
  return apiRequest<AdminListoneRefreshProgress | null>(`/admin/listone/aggiorna`, {
    accessToken,
  });
}

// --- Storico stagioni dal fornitore, medie e Valore (1.3) -------------------------------------

/** «Calcola chiamate»: conto delle chiamate, nessuna chiamata al fornitore (`dryRun`). */
export function estimateSeasonHistoryImport(
  accessToken: string,
  seasonYear: number,
): Promise<AdminSeasonHistoryImportResponse> {
  return apiRequest<AdminSeasonHistoryImportResponse>("/admin/listone/storico", {
    accessToken,
    method: "POST",
    body: { seasonYear, dryRun: true },
  });
}

/** «Avvia import»: parte il job (o torna quello già in corso). */
export function startSeasonHistoryImport(
  accessToken: string,
  seasonYear: number,
): Promise<AdminSeasonHistoryImportResponse> {
  return apiRequest<AdminSeasonHistoryImportResponse>("/admin/listone/storico", {
    accessToken,
    method: "POST",
    body: { seasonYear, dryRun: false },
  });
}

/** L'import in corso, anche se l'ha avviato un altro operatore; `null` se non ce n'è. */
export function fetchActiveSeasonHistoryImport(
  accessToken: string,
): Promise<AdminSeasonHistoryProgress | null> {
  return apiRequest<AdminSeasonHistoryProgress | null>("/admin/listone/storico", { accessToken });
}

export function fetchSeasonHistoryImportProgress(
  accessToken: string,
  jobId: string,
): Promise<AdminSeasonHistoryProgress> {
  return apiRequest<AdminSeasonHistoryProgress>(`/admin/listone/storico/${jobId}`, { accessToken });
}

/** «Ricalcola valori»: storico della stagione in corso, medie e Valore del listone. */
export function refreshMarketValues(
  accessToken: string,
  seasonYear: number,
): Promise<AdminMarketValuesRefreshResult> {
  return apiRequest<AdminMarketValuesRefreshResult>("/admin/listone/valori/ricalcola", {
    accessToken,
    method: "POST",
    body: { seasonYear },
  });
}

/** «Dettaglio del Valore» (1.4): ogni passaggio del Valore di un calciatore, dall'ultimo ricalcolo. */
export function fetchMarketValueDetail(
  accessToken: string,
  athleteId: string,
  seasonYear: number,
): Promise<AdminMarketValueDetail> {
  return apiRequest<AdminMarketValueDetail>(
    `/admin/listone/valori/${encodeURIComponent(athleteId)}?seasonYear=${seasonYear}`,
    { accessToken },
  );
}

// --- Pannello operatore: turni, calendario, formazioni IA (EP-turni-automazione/calcolo) ---

export function fetchAdminLeagueTurnStatus(
  accessToken: string,
): Promise<AdminLeagueTurnStatus[]> {
  return apiRequest<AdminLeagueTurnStatus[]>("/admin/turni/leghe", { accessToken });
}

export function syncAllLeagueTurns(accessToken: string): Promise<AdminTurniSyncResult> {
  return apiRequest<AdminTurniSyncResult>("/admin/turni/sincronizza", {
    accessToken,
    method: "POST",
  });
}

export function refreshPredictedLineups(
  accessToken: string,
): Promise<PredictedLineupSyncResult> {
  return apiRequest<PredictedLineupSyncResult>("/admin/turni/probabili-formazioni", {
    accessToken,
    method: "POST",
  });
}

export function generateAllAiLineups(accessToken: string): Promise<AdminAiLineupsSyncResult> {
  return apiRequest<AdminAiLineupsSyncResult>("/admin/formazioni-ia/genera", {
    accessToken,
    method: "POST",
  });
}

export function startCalendarSyncAllLeagues(accessToken: string): Promise<AdminCalendarSyncJob> {
  return apiRequest<AdminCalendarSyncJob>("/admin/calendario/sincronizza", {
    accessToken,
    method: "POST",
  });
}

export function fetchCalendarSyncAllLeaguesProgress(
  accessToken: string,
  jobId: string,
): Promise<AdminCalendarSyncProgress> {
  return apiRequest<AdminCalendarSyncProgress>(`/admin/calendario/sincronizza/${jobId}`, {
    accessToken,
  });
}

export async function syncCalendarForAllLeagues(
  accessToken: string,
  options?: {
    onProgress?: (progress: AdminCalendarSyncProgress) => void;
    pollIntervalMs?: number;
  },
): Promise<AdminCalendarSyncResult> {
  const started = await startCalendarSyncAllLeagues(accessToken);
  if (!started.jobId) {
    throw new Error("Aggiornamento avviato ma senza jobId. Ricarica la schermata e riprova.");
  }
  const pollIntervalMs = options?.pollIntervalMs ?? 800;
  for (;;) {
    const progress = await fetchCalendarSyncAllLeaguesProgress(accessToken, started.jobId);
    options?.onProgress?.(progress);
    if (progress.status === "completed") {
      if (!progress.result) {
        throw new Error("Aggiornamento completato senza risultato.");
      }
      return progress.result;
    }
    if (progress.status === "failed") {
      throw new Error(
        progress.message ||
          "Aggiornamento calendario massivo non riuscito (controlla quota API-Football / worker).",
      );
    }
    await new Promise((resolve) => {
      setTimeout(resolve, pollIntervalMs);
    });
  }
}

/** «Esegui tutti» nei Turni (1.5): avvia il blocco di operazioni sul server (409 se già in corso). */
export function startTurniBatch(accessToken: string): Promise<TurniBatch> {
  return apiRequest<TurniBatch>("/admin/turni/esegui-tutti", {
    accessToken,
    method: "POST",
  });
}

export function fetchTurniBatch(accessToken: string, batchId: string): Promise<TurniBatch> {
  return apiRequest<TurniBatch>(`/admin/turni/esegui-tutti/${encodeURIComponent(batchId)}`, {
    accessToken,
  });
}

/**
 * Avvia «Esegui tutti» nei Turni e rilegge l'avanzamento finché le operazioni non sono finite
 * (bene o male): `onProgress` riceve ogni stato, il risultato è l'ultimo.
 */
export function runTurniBatch(
  accessToken: string,
  options?: {
    onProgress?: (batch: TurniBatch) => void;
    pollIntervalMs?: number;
  },
): Promise<TurniBatch> {
  return pollTurniBatch(
    {
      start: () => startTurniBatch(accessToken),
      fetch: (batchId) => fetchTurniBatch(accessToken, batchId),
    },
    options,
  );
}

export function startSeasonImport(accessToken: string): Promise<AdminSeasonImportJob> {
  return apiRequest<AdminSeasonImportJob>("/admin/calendario/importa-stagione", {
    accessToken,
    method: "POST",
  });
}

export function fetchSeasonImportProgress(
  accessToken: string,
  jobId: string,
): Promise<AdminSeasonImportProgress> {
  return apiRequest<AdminSeasonImportProgress>(`/admin/calendario/importa-stagione/${jobId}`, {
    accessToken,
  });
}

export async function importSeasonCalendar(
  accessToken: string,
  options?: {
    onProgress?: (progress: AdminSeasonImportProgress) => void;
    pollIntervalMs?: number;
  },
): Promise<AdminSeasonImportResult> {
  const started = await startSeasonImport(accessToken);
  if (!started.jobId) {
    throw new Error("Importazione avviata ma senza jobId. Ricarica la schermata e riprova.");
  }
  const pollIntervalMs = options?.pollIntervalMs ?? 800;
  for (;;) {
    const progress = await fetchSeasonImportProgress(accessToken, started.jobId);
    options?.onProgress?.(progress);
    if (progress.status === "completed") {
      if (!progress.result) {
        throw new Error("Importazione completata senza risultato.");
      }
      return progress.result;
    }
    if (progress.status === "failed") {
      throw new Error(
        progress.message ||
          "Importazione calendario stagione non riuscita (controlla quota API-Football / worker).",
      );
    }
    await new Promise((resolve) => {
      setTimeout(resolve, pollIntervalMs);
    });
  }
}

export function startResultRecovery(accessToken: string): Promise<AdminResultRecoveryJob> {
  return apiRequest<AdminResultRecoveryJob>("/admin/turni/recupera-risultati", {
    accessToken,
    method: "POST",
  });
}

export function fetchResultRecoveryProgress(
  accessToken: string,
  jobId: string,
): Promise<AdminResultRecoveryProgress> {
  return apiRequest<AdminResultRecoveryProgress>(`/admin/turni/recupera-risultati/${jobId}`, {
    accessToken,
  });
}

export async function recoverStaleResults(
  accessToken: string,
  options?: {
    onProgress?: (progress: AdminResultRecoveryProgress) => void;
    pollIntervalMs?: number;
  },
): Promise<AdminResultRecoveryResult> {
  const started = await startResultRecovery(accessToken);
  if (!started.jobId) {
    throw new Error("Recupero avviato ma senza jobId. Ricarica la pagina e riprova.");
  }
  const pollIntervalMs = options?.pollIntervalMs ?? 800;
  for (;;) {
    const progress = await fetchResultRecoveryProgress(accessToken, started.jobId);
    options?.onProgress?.(progress);
    if (progress.status === "completed") {
      if (!progress.result) {
        throw new Error("Recupero completato senza risultato.");
      }
      return progress.result;
    }
    if (progress.status === "failed") {
      throw new Error(progress.message || "Recupero risultati non riuscito.");
    }
    await new Promise((resolve) => {
      setTimeout(resolve, pollIntervalMs);
    });
  }
}

export function calculateCurrentRoundsAllLeagues(
  accessToken: string,
): Promise<AdminRoundCalculationResult> {
  return apiRequest<AdminRoundCalculationResult>("/admin/turni/calcola-giornata", {
    accessToken,
    method: "POST",
  });
}

export function startHistoricalRepair(
  accessToken: string,
  reason: string,
): Promise<AdminHistoricalRepairJob> {
  return apiRequest<AdminHistoricalRepairJob>("/admin/turni/ricalcola-storico", {
    accessToken,
    method: "POST",
    body: { reason },
  });
}

export function fetchHistoricalRepairProgress(
  accessToken: string,
  jobId: string,
): Promise<AdminHistoricalRepairProgress> {
  return apiRequest<AdminHistoricalRepairProgress>(`/admin/turni/ricalcola-storico/${jobId}`, {
    accessToken,
  });
}

export async function repairHistoricalRounds(
  accessToken: string,
  reason: string,
  options?: {
    onProgress?: (progress: AdminHistoricalRepairProgress) => void;
    pollIntervalMs?: number;
  },
): Promise<AdminHistoricalRepairResult> {
  const started = await startHistoricalRepair(accessToken, reason);
  if (!started.jobId) {
    throw new Error("Ricalcolo avviato ma senza jobId. Ricarica la schermata e riprova.");
  }
  const pollIntervalMs = options?.pollIntervalMs ?? 800;
  for (;;) {
    const progress = await fetchHistoricalRepairProgress(accessToken, started.jobId);
    options?.onProgress?.(progress);
    if (progress.status === "completed") {
      if (!progress.result) {
        throw new Error("Ricalcolo completato senza risultato.");
      }
      return progress.result;
    }
    if (progress.status === "failed") {
      throw new Error(progress.message || "Ricalcolo storico non riuscito.");
    }
    await new Promise((resolve) => {
      setTimeout(resolve, pollIntervalMs);
    });
  }
}

// --- «Ricalcola turno» con una formula a scelta (1.6): patto in `@fantappero/contracts` (`roundRecalc.ts`) ---

/** Le formule dei voti disponibili (nessuna si cancella; una sola è quella dei turni nuovi). */
export function fetchRatingFormulas(accessToken: string): Promise<RatingFormulaList> {
  return apiRequest<RatingFormulaList>(ROUND_RECALC_PATHS.formulas, { accessToken });
}

/** I turni da scegliere: con `leagueId` quelli di una lega, senza i turni di tutte le leghe attive. */
export function fetchRecalcRounds(
  accessToken: string,
  leagueId?: string | null,
): Promise<RecalcRoundList> {
  return apiRequest<RecalcRoundList>(appendQuery(ROUND_RECALC_PATHS.rounds, { leagueId }), {
    accessToken,
  });
}

export function startRoundRecalc(
  accessToken: string,
  body: RoundRecalcRequest,
): Promise<RoundRecalcJob> {
  return apiRequest<RoundRecalcJob>(ROUND_RECALC_PATHS.start, {
    accessToken,
    method: "POST",
    body,
  });
}

export function fetchRoundRecalcProgress(
  accessToken: string,
  jobId: string,
): Promise<RoundRecalcProgress> {
  return apiRequest<RoundRecalcProgress>(roundRecalcProgressPath(jobId), { accessToken });
}

/** Ultimi ricalcoli, dal più recente; con `leagueId` solo quelli della lega. */
export function fetchRoundRecalcLog(
  accessToken: string,
  options: { leagueId?: string | null; limit?: number } = {},
): Promise<RoundRecalcLog> {
  return apiRequest<RoundRecalcLog>(
    appendQuery(ROUND_RECALC_PATHS.log, {
      leagueId: options.leagueId,
      limit: options.limit ?? ROUND_RECALC_LOG_LIMIT,
    }),
    { accessToken },
  );
}

/** Avvia il ricalcolo e lo segue fino alla fine (vedi `pollRoundRecalc`). */
export function recalculateRounds(
  accessToken: string,
  body: RoundRecalcRequest,
  options?: {
    onProgress?: (progress: RoundRecalcProgress) => void;
    pollIntervalMs?: number;
  },
): Promise<RoundRecalcResult> {
  return pollRoundRecalc(
    {
      start: (request) => startRoundRecalc(accessToken, request),
      fetch: (jobId) => fetchRoundRecalcProgress(accessToken, jobId),
    },
    body,
    options,
  );
}

export function fetchTestMode(accessToken: string): Promise<AdminTestMode> {
  return apiRequest<AdminTestMode>("/admin/test-mode", { accessToken });
}

export function setTestMode(accessToken: string, enabled: boolean): Promise<AdminTestMode> {
  return apiRequest<AdminTestMode>("/admin/test-mode", {
    accessToken,
    method: "PUT",
    body: { enabled },
  });
}

export function addTester(accessToken: string, email: string): Promise<AdminTestMode> {
  return apiRequest<AdminTestMode>("/admin/test-mode/testers", {
    accessToken,
    method: "POST",
    body: { email },
  });
}

export function removeTester(accessToken: string, testerId: string): Promise<AdminTestMode> {
  return apiRequest<AdminTestMode>(`/admin/test-mode/testers/${testerId}`, {
    accessToken,
    method: "DELETE",
  });
}

export function fetchBlocklist(accessToken: string): Promise<AdminBlocklist> {
  return apiRequest<AdminBlocklist>("/admin/blocklist", { accessToken });
}

export function addBlocked(
  accessToken: string,
  email: string,
  reason?: string,
): Promise<AdminBlocklist> {
  return apiRequest<AdminBlocklist>("/admin/blocklist", {
    accessToken,
    method: "POST",
    body: { email, reason: reason || null },
  });
}

export function removeBlocked(accessToken: string, entryId: string): Promise<AdminBlocklist> {
  return apiRequest<AdminBlocklist>(`/admin/blocklist/${entryId}`, {
    accessToken,
    method: "DELETE",
  });
}

export function deleteUser(
  accessToken: string,
  userId: string,
  block: boolean,
): Promise<AdminDeleteUserResult> {
  return apiRequest<AdminDeleteUserResult>(`/admin/users/${userId}/delete`, {
    accessToken,
    method: "POST",
    body: { block },
  });
}

export function fetchTesterRequests(
  accessToken: string,
  status?: "pending" | "approved" | "rejected",
): Promise<AdminTesterRequestList> {
  const query = status ? `?status=${status}` : "";
  return apiRequest<AdminTesterRequestList>(`/admin/tester-requests${query}`, { accessToken });
}

export function decideTesterRequests(
  accessToken: string,
  body: { ids: string[]; action: "approve" | "reject"; note?: string },
): Promise<AdminTesterRequestList> {
  return apiRequest<AdminTesterRequestList>("/admin/tester-requests/decisione", {
    method: "POST",
    accessToken,
    body,
  });
}
