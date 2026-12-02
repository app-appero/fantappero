import { MOVED_FIXTURES_TEXTS } from "@fantappero/contracts";
import { useEffect, useState } from "react";
import { fetchMovedFixturesStatus } from "../api/movedFixtures";
import { useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";

/**
 * Quante partite spostate della lega aspettano ancora la scelta dell'admin. Una sola richiesta
 * quando si apre la pagina (o si cambia lega), nessun aggiornamento a intervalli. Se la richiesta
 * fallisce l'avviso non compare: la pagina funziona lo stesso.
 */
export function useMovedFixturesPendingCount(leagueId: string | null, enabled: boolean): number {
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    setPendingCount(0);
    if (!enabled || !leagueId) {
      return;
    }
    const accessToken = loadStoredSession()?.accessToken;
    if (!accessToken) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const status = await fetchMovedFixturesStatus(accessToken, leagueId);
        if (!cancelled) {
          setPendingCount(Math.max(0, status.pendingCount));
        }
      } catch {
        // Nessun avviso: la pagina funziona lo stesso (un errore o una risposta strana non la rompono).
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, leagueId]);

  return pendingCount;
}

/**
 * Riga di avviso per i membri, in Formazione e in Turni: «Alcune partite di questo turno sono
 * state spostate: l'admin della lega sta decidendo cosa fare.» Compare solo se c'è almeno un
 * caso ancora da decidere.
 */
export function MovedFixturesMemberNotice({ className }: { className?: string }) {
  const { isDemoMode, activeLeagueId } = useAuth();
  const pendingCount = useMovedFixturesPendingCount(activeLeagueId, !isDemoMode);

  if (pendingCount <= 0) {
    return null;
  }
  return (
    <p
      className={className ? `fa-moved-notice ${className}` : "fa-moved-notice"}
      role="status"
      data-testid="moved-fixtures-notice"
    >
      {MOVED_FIXTURES_TEXTS.memberNotice}
    </p>
  );
}
