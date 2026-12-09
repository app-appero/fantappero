import { useEffect, useState } from "react";

/** Telefono: stessa soglia dei CSS (`max-width: 767px`). */
export const PHONE_MEDIA_QUERY = "(max-width: 767px)";

/**
 * Una sola colonna negli Scambi: stessa soglia dei CSS di `.fa-market-cols` (`max-width: 64rem`, 1024px).
 * Sotto questa larghezza (telefono e 768px) le proposte vengono prima del modulo «Nuova proposta»;
 * sopra ci sono due colonne.
 */
export const SINGLE_COLUMN_MEDIA_QUERY = "(max-width: 64rem)";

function matchesNow(query: string): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(query).matches;
}

/**
 * `true` quando la larghezza rispetta la condizione. Serve dove l'ordine delle sezioni cambia davvero
 * (e con lui l'ordine del Tab), non solo l'aspetto. Senza `matchMedia` (prove, pagina generata sul
 * server) vale `false`: si vede la versione da computer.
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => matchesNow(query));

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia(query);
    const onChange = () => setMatches(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

/** `true` quando lo schermo è largo come un telefono. */
export function useIsPhone(): boolean {
  return useMediaQuery(PHONE_MEDIA_QUERY);
}

/** `true` quando gli Scambi stanno su una sola colonna (telefono e 768px, fino a 1024px). */
export function useIsSingleColumn(): boolean {
  return useMediaQuery(SINGLE_COLUMN_MEDIA_QUERY);
}
