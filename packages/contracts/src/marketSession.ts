import type { MarketSession } from "./market.js";

/**
 * Sessione di mercato da mostrare: quella aperta; altrimenti la più recente tra chiuse e risolte
 * (così l'esito di una busta appena risolta non resta nascosto da una vecchia sessione chiusa mai
 * risolta, difetto 12.13 dell'8/12); altrimenti la prima in elenco (programmate).
 */
export function pickCurrentMarketSession<T extends Pick<MarketSession, "status" | "opensAt">>(
  sessions: readonly T[],
): T | null {
  const byNewest = [...sessions].sort(
    (a, b) => Date.parse(b.opensAt) - Date.parse(a.opensAt),
  );
  return (
    byNewest.find((row) => row.status === "open") ??
    byNewest.find((row) => row.status === "closed" || row.status === "resolved") ??
    sessions[0] ??
    null
  );
}
