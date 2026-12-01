/**
 * Intestazione dell'app sui telefoni stretti (verifica grafica del 1/12, 360 dp; la misura «390 dp»
 * del primo rapporto era in realtà circa 325 dp, corretta poi dall'agente): il nome della lega nel
 * selettore restava con lo spazio avanzato accanto a menu, logo, profilo e campanella e diventava
 * «QA-P…». Sotto 380 dp (360, 375) il selettore va su una seconda riga, a tutta larghezza; da 380 dp
 * in su (390, 393, 411…) resta accanto alle icone, dove il nome normale sta per intero.
 *
 * Solo logica pura: gira nei test `node:test`.
 */
export const HEADER_STACK_LEAGUE_BELOW_DP = 380;

/** `true` se il selettore della lega va sotto le icone dell'intestazione. */
export function shouldStackLeagueSelector(windowWidthDp: number): boolean {
  return windowWidthDp > 0 && windowWidthDp < HEADER_STACK_LEAGUE_BELOW_DP;
}
