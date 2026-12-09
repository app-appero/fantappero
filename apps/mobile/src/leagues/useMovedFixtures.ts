import { MOVED_FIXTURES_TEXTS } from "@fantappero/contracts";
import type { MovedFixturePolicy, MovedFixturesCase, MovedFixturesStatus } from "@fantappero/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, getApiErrorMessage } from "../api/client";
import {
  decideMovedFixtures,
  fetchMovedFixtures,
  fetchMovedFixturesStatus,
} from "../api/movedFixtures";
import {
  MOVED_FIXTURES_DECISION_ERROR,
  movedFixturesNoticeVisible,
  replaceMovedFixturesCase,
} from "./movedFixtures";

/**
 * Scheda «Partite spostate» dell'admin della lega: i casi, la scelta e l'errore in italiano.
 * Non carica da sola: la schermata chiama `reload` insieme agli altri dati (apertura, tira per
 * aggiornare), così non ci sono richieste doppie. Dopo la scelta la scheda si aggiorna col caso
 * che il server rimanda; se la scelta non passa (es. un altro admin ha già deciso) si rilegge.
 */
export function useMovedFixturesAdmin(accessToken: string | null, leagueId: string | null) {
  const [cases, setCases] = useState<MovedFixturesCase[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decideError, setDecideError] = useState<string | null>(null);
  const [busyRoundId, setBusyRoundId] = useState<string | null>(null);
  const requestRef = useRef(0);

  const reload = useCallback(async () => {
    const requestId = (requestRef.current += 1);
    if (!accessToken || !leagueId) {
      setCases([]);
      setLoadError(null);
      return;
    }
    try {
      const list = await fetchMovedFixtures(accessToken, leagueId);
      if (requestRef.current !== requestId) {
        return;
      }
      setCases(list.cases);
      setLoadError(null);
    } catch (error) {
      if (requestRef.current !== requestId) {
        return;
      }
      // Un server che non conosce ancora il percorso = nessun caso, non un errore per l'admin.
      if (error instanceof ApiError && error.status === 404) {
        setCases([]);
        setLoadError(null);
        return;
      }
      setLoadError(MOVED_FIXTURES_TEXTS.loadError);
    }
  }, [accessToken, leagueId]);

  const decide = useCallback(
    async (roundId: string, policy: MovedFixturePolicy): Promise<boolean> => {
      if (!accessToken || !leagueId) {
        return false;
      }
      setDecideError(null);
      setBusyRoundId(roundId);
      try {
        const updated = await decideMovedFixtures(accessToken, leagueId, roundId, policy);
        setCases((current) => replaceMovedFixturesCase(current, updated));
        return true;
      } catch (error) {
        setDecideError(getApiErrorMessage(error, MOVED_FIXTURES_DECISION_ERROR));
        void reload();
        return false;
      } finally {
        setBusyRoundId(null);
      }
    },
    [accessToken, leagueId, reload],
  );

  return { cases, loadError, decideError, busyRoundId, reload, decide };
}

/**
 * Avviso ai membri (Formazione e Turni): UNA richiesta quando si apre la schermata (o cambia
 * lega), nessun polling. `reload` serve solo al «tira per aggiornare». Se la richiesta non
 * riesce l'avviso semplicemente non c'è: è un'informazione in più, non deve disturbare.
 */
export function useMovedFixturesStatus(accessToken: string | null, leagueId: string | null) {
  const [status, setStatus] = useState<MovedFixturesStatus | null>(null);
  const requestRef = useRef(0);
  // Il gettone si rinnova di tanto in tanto: leggerlo da un ref evita di rifare la richiesta a
  // ogni rinnovo (una sola richiesta per apertura della schermata).
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const signedIn = Boolean(accessToken);

  const reload = useCallback(async () => {
    const requestId = (requestRef.current += 1);
    const token = tokenRef.current;
    if (!token || !leagueId) {
      setStatus(null);
      return;
    }
    try {
      const next = await fetchMovedFixturesStatus(token, leagueId);
      if (requestRef.current === requestId) {
        setStatus(next);
      }
    } catch {
      if (requestRef.current === requestId) {
        setStatus(null);
      }
    }
  }, [leagueId, signedIn]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { status, showNotice: movedFixturesNoticeVisible(status), reload };
}
