import { Breadcrumb, type BreadcrumbItem } from "@fantappero/ui";
import { useAuth } from "../auth/AuthContext";

/**
 * Percorso in alto («dove sono», Stile n. 2): uno schema solo in tutto il sito.
 *
 * - Pagine di una lega: «Leghe › nome lega › pagina». «Leghe» porta all'elenco vero delle leghe
 *   dell'utente («Le mie leghe»), il nome della lega alla sua pagina (Home lega, o Amministrazione
 *   per chi la amministra).
 * - Pannello operatore: «Operazioni › pagina».
 */

/** Elenco delle leghe dell'utente («Le mie leghe»). */
export const MY_LEAGUES_PATH = "/leghe/elenco";
/** Pagina della lega attiva (Home lega, o Amministrazione per chi la amministra). */
export const LEAGUE_PAGE_PATH = "/leghe";
/** Prima pagina del pannello operatore. */
export const OPERATIONS_PATH = "/admin";

/** Nome mostrato quando la lega non è ancora nota (caricamento). */
const UNKNOWN_LEAGUE_LABEL = "Lega";

/**
 * Le voci del percorso di una pagina di lega: «Leghe › nome lega › …pagina». Con `trail` vuoto la
 * pagina è la lega stessa e il suo nome è l'ultima voce. Funzione pura: la provano i test.
 */
export function leagueBreadcrumbItems(
  leagueName: string | null | undefined,
  trail: readonly BreadcrumbItem[] = [],
): BreadcrumbItem[] {
  const name = leagueName?.trim() || UNKNOWN_LEAGUE_LABEL;
  const league: BreadcrumbItem = trail.length > 0 ? { label: name, href: LEAGUE_PAGE_PATH } : { label: name };
  return [{ label: "Leghe", href: MY_LEAGUES_PATH }, league, ...trail];
}

/** Le voci del percorso del pannello operatore: «Operazioni › pagina». */
export function adminBreadcrumbItems(page: string, options: { current?: boolean } = {}): BreadcrumbItem[] {
  return [options.current ? { label: "Operazioni" } : { label: "Operazioni", href: OPERATIONS_PATH }, { label: page }];
}

export function LeagueBreadcrumb({
  trail = [],
  leagueName,
}: {
  /** Le voci dopo il nome della lega (l'ultima è la pagina corrente, senza link). */
  trail?: readonly BreadcrumbItem[];
  /** Nome della lega, se la pagina lo conosce meglio della lega attiva. */
  leagueName?: string | null;
}) {
  const auth = useAuth();
  const name = leagueName ?? auth.activeLeague?.name ?? null;
  return <Breadcrumb items={leagueBreadcrumbItems(name, trail)} />;
}

/** Percorso di una pagina che non appartiene a una lega: «Leghe › pagina» (Crea lega, Inviti…). */
export function LeaguesBreadcrumb({ page }: { page: string }) {
  return <Breadcrumb items={[{ label: "Leghe", href: MY_LEAGUES_PATH }, { label: page }]} />;
}

export function AdminBreadcrumb({ page, current = false }: { page: string; current?: boolean }) {
  return <Breadcrumb items={adminBreadcrumbItems(page, { current })} />;
}
