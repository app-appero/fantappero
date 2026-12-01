/**
 * Storico del calciatore, media stagionale e Valore di mercato (release 1.3).
 *
 * Tutto additivo: i campi nuovi sulle risposte esistenti sono opzionali (`?`), così web e
 * mobile compilano anche contro un backend più vecchio. Le regole di prezzo («il prezzo parte
 * dal Valore») restano alla UI; il backend non cambia la validazione delle offerte
 * (partecipante almeno 1 credito, admin anche 0).
 */

/**
 * Media stagionale mostrata in ogni riga del mercato.
 *
 * - `isCurrent: true`: media dei voti FantApperò della stagione in corso (almeno un voto) →
 *   verde;
 * - `isCurrent: false`: media della stagione scorsa (per la 2026/27 quella del fornitore della
 *   2025/26), con l'etichetta `seasonLabel` («25/26») → rossa;
 * - nessuna delle due: il campo è `null`.
 */
export interface AthleteSeasonAverage {
  value: number;
  /** Anno d'inizio della stagione (2025 per la 2025/26). */
  seasonYear: number;
  /** «25/26». */
  seasonLabel: string;
  isCurrent: boolean;
}

/**
 * Campi aggiunti alle righe di calciatore del mercato: listone della Rosa (e quindi
 * Svincolati), offerte di asta a buste e svincoli, lotto dell'asta live, calciatori delle
 * proposte di scambio, scheda calciatore.
 */
export interface AthleteMarketFields {
  /**
   * Valore di mercato in crediti di questa lega (proporzionale al suo budget, almeno 1).
   * Prezzo consigliato, non un minimo. `null` se il calciatore non è nel listone della stagione;
   * assente da un backend più vecchio.
   */
  marketValue?: number | null;
  seasonAverage?: AthleteSeasonAverage | null;
}

/** `provider`: statistiche di stagione del fornitore; `fantappero`: i dati di FantApperò. */
export type AthleteCareerSource = "provider" | "fantappero";

/** Una riga dello storico della scheda calciatore: stagione + club + competizione. */
export interface AthleteCareerRow {
  seasonYear: number;
  seasonLabel: string;
  isCurrent: boolean;
  source: AthleteCareerSource;
  /** Id FantApperò del club, se il club è nel nostro catalogo; altrimenti solo il nome. */
  clubId: string | null;
  clubName: string | null;
  competitionId: string | null;
  competitionName: string | null;
  appearances: number | null;
  minutes: number | null;
  /** Media voto: del fornitore per le stagioni passate, dei voti FantApperò per quella in corso. */
  averageRating: number | null;
  /** Partite con voto FantApperò (`null` per le righe del fornitore). */
  votes: number | null;
  fantasyAverage: number | null;
  goals: number | null;
  assists: number | null;
  goalsConceded: number | null;
  saves: number | null;
  penaltiesSaved: number | null;
  yellowCards: number | null;
  redCards: number | null;
  /** Porte inviolate: solo portieri e solo dalla stagione in corso; `null` dove non note. */
  cleanSheets: number | null;
  /**
   * Riga di una giovanile, di riserve, femminile o di una seconda squadra (es. Everton U21): non
   * conta per la «Media 25/26» di ripiego, come il listone. Assente nelle risposte di un server
   * più vecchio: allora la riga conta come prima.
   */
  isYouthOrReserve?: boolean;
}

/** «25/26» dall'anno d'inizio della stagione (2025). */
export function seasonLabel(seasonYear: number): string {
  const start = ((seasonYear % 100) + 100) % 100;
  const end = (start + 1) % 100;
  return `${String(start).padStart(2, "0")}/${String(end).padStart(2, "0")}`;
}

/** 0: media della stagione in corso, 1: solo quella della scorsa, 2: nessuna media. */
function seasonAverageTier(average: AthleteSeasonAverage | null | undefined): 0 | 1 | 2 {
  if (!average || typeof average.value !== "number" || Number.isNaN(average.value)) return 2;
  return average.isCurrent ? 0 : 1;
}

/**
 * Ordine «Ordina per media» (Rosario 23/11): prima tutti quelli con la media della stagione in
 * corso (`isCurrent: true`, verde), dalla più alta alla più bassa; poi quelli con la sola media
 * della stagione scorsa (`isCurrent: false`, rossa), dalla più alta alla più bassa; in fondo chi
 * non ha media. Prima del 23/11 le due medie erano mescolate: un 6,30 della stagione scorsa
 * passava davanti a un 5,90 di quest'anno.
 * Il listone si ordina in app (il backend lo restituisce intero); a parità resta l'ordine dato.
 */
export function compareBySeasonAverageDesc(
  left: AthleteMarketFields,
  right: AthleteMarketFields,
): number {
  const leftTier = seasonAverageTier(left.seasonAverage);
  const rightTier = seasonAverageTier(right.seasonAverage);
  if (leftTier !== rightTier) return leftTier - rightTier;
  if (leftTier === 2) return 0;
  // Stesso gruppo e media presente in entrambi (tier 0 o 1).
  return (right.seasonAverage?.value ?? 0) - (left.seasonAverage?.value ?? 0);
}

/** Copia ordinata con `compareBySeasonAverageDesc` (stabile: a parità resta l'ordine dato). */
export function sortBySeasonAverageDesc<T extends AthleteMarketFields>(items: readonly T[]): T[] {
  return [...items].sort(compareBySeasonAverageDesc);
}

/** Frase al posto di un trattino muto quando il calciatore non ha nessun voto. */
export const NO_VOTES_YET = "Nessun voto ancora";

/**
 * Cosa mostra la scheda del calciatore alla voce «Media voto» (Rosario 29/11, 1.5).
 *
 * - `current`: voti di quest'anno → «Media voto 7,88»;
 * - `previous`: quest'anno nessun voto, ma l'ultima stagione con voti sì → «Media 25/26 6,12»
 *   (la stagione è nell'etichetta, come nelle righe del listone);
 * - `none`: nessun voto mai → «Media voto —» con la frase «Nessun voto ancora».
 */
export interface AthleteAverageView {
  kind: "current" | "previous" | "none";
  /** «Media voto» oppure «Media 25/26». */
  label: string;
  /** Due decimali e virgola («7,88»), oppure «—». */
  value: string;
  /** Frase breve sotto il trattino; `null` quando c'è una media. */
  note: string | null;
  /** Spiegazione per il tooltip e per lo screen reader. */
  hint: string;
}

function isUsableAverage(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Media con la virgola e due decimali: 6.5 → «6,50». */
function formatAverageText(value: number): string {
  return value.toFixed(2).replace(".", ",");
}

/**
 * Ultima stagione passata con voti dello storico: media pesata sulle partite se la stagione ha
 * più righe (cambio di squadra). Una riga senza media, o con zero presenze, non conta.
 */
function lastPastSeasonAverage(
  career: readonly AthleteCareerRow[] | null | undefined,
): { value: number; label: string } | null {
  const rows = (career ?? []).filter(
    (row) =>
      !row.isCurrent &&
      !row.isYouthOrReserve &&
      isUsableAverage(row.averageRating) &&
      (row.appearances == null || row.appearances > 0),
  );
  if (rows.length === 0) {
    return null;
  }
  const lastYear = Math.max(...rows.map((row) => row.seasonYear));
  const season = rows.filter((row) => row.seasonYear === lastYear);
  let weighted = 0;
  let weights = 0;
  for (const row of season) {
    const weight = row.votes ?? row.appearances ?? 0;
    const used = weight > 0 ? weight : 1;
    weighted += (row.averageRating as number) * used;
    weights += used;
  }
  const first = season[0] as AthleteCareerRow;
  return { value: weighted / weights, label: first.seasonLabel || seasonLabel(lastYear) };
}

/**
 * Sceglie la media da mostrare nella scheda. `current` è la media dei voti di quest'anno che la
 * scheda ha già (griglia del campionato o stagione in corso della carriera); gli altri dati sono
 * quelli della stessa risposta: `seasonAverage` (quella del listone, che per chi non ha voti di
 * quest'anno è la stagione scorsa) e `career`.
 */
export function athleteAverageView(input: {
  current: number | null | undefined;
  seasonAverage?: AthleteSeasonAverage | null;
  career?: readonly AthleteCareerRow[] | null;
}): AthleteAverageView {
  const current = isUsableAverage(input.current)
    ? input.current
    : input.seasonAverage?.isCurrent && isUsableAverage(input.seasonAverage.value)
      ? input.seasonAverage.value
      : null;
  if (current !== null) {
    return {
      kind: "current",
      label: "Media voto",
      value: formatAverageText(current),
      note: null,
      hint: "Media voto della stagione in corso",
    };
  }
  const previous =
    input.seasonAverage && !input.seasonAverage.isCurrent && isUsableAverage(input.seasonAverage.value)
      ? { value: input.seasonAverage.value, label: input.seasonAverage.seasonLabel }
      : lastPastSeasonAverage(input.career);
  if (previous) {
    return {
      kind: "previous",
      label: `Media ${previous.label}`,
      value: formatAverageText(previous.value),
      note: null,
      hint: `Media voto della stagione ${previous.label}: quest'anno non ha ancora voti`,
    };
  }
  return { kind: "none", label: "Media voto", value: "—", note: NO_VOTES_YET, hint: NO_VOTES_YET };
}
