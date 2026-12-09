/**
 * Nomi mostrati all'utente per valori che arrivano dal fornitore dei dati in inglese
 * (verifica grafica del sito, 1/12): la posizione di un calciatore («Midfielder») e il paese di un
 * campionato («Germany»). Solo logica pura, condivisa da sito e app. Un valore che non è nella
 * mappa torna com'è: meglio il nome originale che un nome sbagliato.
 */

const PROVIDER_POSITIONS_IT: Readonly<Record<string, string>> = {
  goalkeeper: "Portiere",
  defender: "Difensore",
  midfielder: "Centrocampista",
  attacker: "Attaccante",
};

/** «Midfielder» → «Centrocampista»; un valore sconosciuto resta com'è. */
export function providerPositionLabel(raw: string | null | undefined): string {
  if (!raw) {
    return "";
  }
  return PROVIDER_POSITIONS_IT[raw.trim().toLowerCase()] ?? raw;
}

/** Paesi dei campionati del progetto (e qualche altro) con il nome in italiano. */
const COUNTRIES_IT: Readonly<Record<string, string>> = {
  england: "Inghilterra",
  spain: "Spagna",
  italy: "Italia",
  germany: "Germania",
  france: "Francia",
  europe: "Europa",
  portugal: "Portogallo",
  netherlands: "Paesi Bassi",
  scotland: "Scozia",
  belgium: "Belgio",
  turkey: "Turchia",
  world: "Mondo",
};

/** «Germany» → «Germania»; un paese non in mappa resta col nome originale. */
export function countryNameIt(country: string | null | undefined): string {
  if (!country) {
    return "";
  }
  return COUNTRIES_IT[country.trim().toLowerCase()] ?? country;
}
