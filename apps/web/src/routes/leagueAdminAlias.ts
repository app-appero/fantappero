/**
 * Un link con la lega nel percorso, `/leghe/<id>/amministrazione` (per esempio dalla notifica agli
 * admin «Partite spostate: scegli cosa fare»), apre l'Amministrazione di quella lega: la pagina vera
 * è `/lega/amministrazione`, che la lega la prende da `?lega=<id>`.
 */
const LEAGUE_ADMIN_ALIAS = /^\/leghe\/([^/]+)\/amministrazione\/?$/;

/** L'id della lega se `pathname` è `/leghe/<id>/amministrazione`, altrimenti `null`. */
export function leagueAdminAliasLeagueId(pathname: string): string | null {
  const match = LEAGUE_ADMIN_ALIAS.exec(pathname);
  if (!match?.[1]) {
    return null;
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/** Dove porta il link: la pagina vera con `?lega=<id>` e gli altri parametri (come `vai=`) invariati. */
export function leagueAdminAliasTarget(leagueId: string, search: string): string {
  const params = new URLSearchParams(search);
  params.set("lega", leagueId);
  return `/lega/amministrazione?${params.toString()}`;
}
