import { useEffect, useState } from "react";

/** Telefono: stessa soglia dei CSS (`max-width: 767px`). */
export const PHONE_MEDIA_QUERY = "(max-width: 767px)";

function phoneNow(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(PHONE_MEDIA_QUERY).matches;
}

/**
 * `true` quando lo schermo è largo come un telefono. Serve dove l'ordine delle sezioni cambia
 * davvero (e con lui l'ordine del Tab), non solo l'aspetto. Senza `matchMedia` (prove, pagina
 * generata sul server) vale `false`: si vede la versione da computer.
 */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(phoneNow);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia(PHONE_MEDIA_QUERY);
    const onChange = () => setPhone(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return phone;
}
