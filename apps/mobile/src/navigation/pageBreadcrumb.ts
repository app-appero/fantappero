/**
 * Percorso in alto («dove sono», scelta di stile 2 di Rosario, 2/12/2026): lo stesso schema del sito
 * (`apps/web/src/components/PageBreadcrumbs.tsx`, commit «Stile n. 2»), con gli stessi nomi.
 *
 * - Pagine di una lega: «Leghe › nome lega › pagina». «Leghe» apre «Le mie leghe» (l'elenco vero
 *   delle leghe dell'utente), il nome della lega apre la Home lega; la pagina corrente (l'ultima voce)
 *   non si tocca.
 * - Pagine senza lega: «Leghe › pagina» (Crea lega, Inviti ricevuti, Invito), «Profilo › Segnala un
 *   problema», e da sole «Profilo», «Aiuto», «Notifiche».
 * - Pannello operatore: «Operazioni › pagina» («Operazioni» riporta al Riepilogo, tranne nel Riepilogo).
 *
 * Solo logica pura (nessun import di React Native): gira nei test `node:test`.
 */

/** Dove porta il tocco su una voce del percorso (la schermata che lo apre lo traduce in navigazione). */
export type BreadcrumbTarget =
  | "my-leagues"
  | "league-home"
  | "operations"
  | "profile"
  | "matchday"
  | "standings"
  | "manager-directory";

/** La schermata a cui porta ogni destinazione (nome nello stack, con i parametri se serve una scheda). */
export function breadcrumbTargetRoute(target: BreadcrumbTarget): { name: string; params?: object } {
  switch (target) {
    case "my-leagues":
      return { name: "MyLeagues" };
    case "league-home":
      // Senza parametri: la Home lega della lega attiva, che è quella della pagina da cui si parte.
      return { name: "LeagueHome" };
    case "operations":
      return { name: "AdminHome" };
    case "profile":
      return { name: "MainTabs", params: { screen: "Profile" } };
    case "matchday":
      return { name: "MainTabs", params: { screen: "Matchday" } };
    case "standings":
      return { name: "MainTabs", params: { screen: "Standings" } };
    case "manager-directory":
      return { name: "ManagerDirectory" };
  }
}

export type PageCrumb = {
  label: string;
  /** Assente: voce non toccabile (la pagina corrente è sempre l'ultima e non si tocca mai). */
  target?: BreadcrumbTarget;
};

/** Primo nome del percorso delle pagine di una lega (porta a «Le mie leghe»). */
export const LEAGUES_CRUMB_LABEL = "Leghe";
/** Titolo della pagina dell'elenco delle leghe dell'utente. */
export const MY_LEAGUES_TITLE = "Le mie leghe";
/** Radice del percorso nel pannello operatore. */
export const OPERATIONS_CRUMB_LABEL = "Operazioni";
/** Nome mostrato quando la lega non è ancora nota (caricamento): lo stesso del sito. */
export const UNKNOWN_LEAGUE_CRUMB_LABEL = "Lega";

/**
 * Le voci del percorso di una pagina di lega: «Leghe › nome lega › …pagina». Con `trail` vuoto la
 * pagina è la lega stessa (Home lega) e il suo nome è l'ultima voce. Stessa funzione del sito.
 */
export function leagueBreadcrumbItems(
  leagueName: string | null | undefined,
  trail: readonly PageCrumb[] = [],
): PageCrumb[] {
  const name = leagueName?.trim() || UNKNOWN_LEAGUE_CRUMB_LABEL;
  const league: PageCrumb = trail.length > 0 ? { label: name, target: "league-home" } : { label: name };
  return [{ label: LEAGUES_CRUMB_LABEL, target: "my-leagues" }, league, ...trail];
}

/** Pagina che non appartiene a una lega: «Leghe › pagina» (Crea lega, Inviti ricevuti, Invito). */
export function leaguesBreadcrumbItems(page: string): PageCrumb[] {
  return [{ label: LEAGUES_CRUMB_LABEL, target: "my-leagues" }, { label: page }];
}

/** «Operazioni › pagina»; nel Riepilogo (`current`) «Operazioni» è la pagina stessa e non si tocca. */
export function adminBreadcrumbItems(
  page: string | null | undefined,
  options: { current?: boolean } = {},
): PageCrumb[] {
  const name = (page ?? "").trim();
  // Senza il nome della pagina resta solo «Operazioni», che è la pagina corrente.
  if (!name) {
    return [{ label: OPERATIONS_CRUMB_LABEL }];
  }
  return [
    options.current ? { label: OPERATIONS_CRUMB_LABEL } : { label: OPERATIONS_CRUMB_LABEL, target: "operations" },
    { label: name },
  ];
}

/**
 * Nome della pagina nel percorso del pannello operatore: quello della voce di menù, tranne dove il
 * sito dice un'altra cosa nel percorso («Leghe globali» nel menù, «Operazioni › Leghe» nella pagina).
 */
const ADMIN_BREADCRUMB_PAGE_OVERRIDES: Readonly<Record<string, string>> = {
  "admin-leagues": "Leghe",
};

export function adminBreadcrumbPage(navId: string | null | undefined, menuLabel: string | null | undefined): string {
  return (navId ? ADMIN_BREADCRUMB_PAGE_OVERRIDES[navId] : undefined) ?? menuLabel ?? "";
}

/** «Operazioni › Segnalazioni» come testo (lettore di schermo e vecchi punti d'uso). */
export function breadcrumbText(items: readonly PageCrumb[]): string {
  return items.map((item) => item.label).join(" › ");
}

/** Quali voci si possono toccare: tutte tranne l'ultima (la pagina corrente) e quelle senza destinazione. */
export function breadcrumbIsLink(items: readonly PageCrumb[], index: number): boolean {
  return index < items.length - 1 && Boolean(items[index]?.target);
}

/**
 * Quanto si accorcia ogni voce quando manca spazio (a 360 dp il percorso non va a capo): la prima
 * («Leghe», «Operazioni») mai, il nome della lega (la seconda voce di un percorso lungo) per prima
 * e con i puntini, le voci di mezzo un po'; la pagina corrente (ultima di un percorso lungo) mai:
 * non finisce in «Fantallenat…» (360 dp con nome lega lungo).
 */
export function crumbShrink(index: number, count: number): number {
  if (index === 0) return 0;
  if (count >= 3 && index === count - 1) return 0;
  return count >= 3 && index === 1 ? 3 : 1;
}

/** Altezza (dp) della riga del percorso: la riga resta bassa, il tocco si allarga con `hitSlop`. */
export const BREADCRUMB_ROW_HEIGHT_DP = 24;
/** Tocco minimo consigliato (dp) sulle voci del percorso. */
export const BREADCRUMB_MIN_TOUCH_DP = 44;
/** Allargamento laterale del tocco: le voci sono separate da «›» largo almeno 16 dp, quindi 6 + 6 non si sovrappongono. */
export const BREADCRUMB_HIT_SLOP_SIDE_DP = 6;

/** `hitSlop` di una voce toccabile: in alto e in basso quanto serve perché l'area arrivi a 44 dp. */
export function breadcrumbHitSlop(
  rowHeight: number = BREADCRUMB_ROW_HEIGHT_DP,
): { top: number; bottom: number; left: number; right: number } {
  const vertical = Number.isFinite(rowHeight) && rowHeight < BREADCRUMB_MIN_TOUCH_DP
    ? Math.ceil((BREADCRUMB_MIN_TOUCH_DP - rowHeight) / 2)
    : 0;
  return {
    top: vertical,
    bottom: vertical,
    left: BREADCRUMB_HIT_SLOP_SIDE_DP,
    right: BREADCRUMB_HIT_SLOP_SIDE_DP,
  };
}
