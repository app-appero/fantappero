/**
 * Intestazione dell'app sui telefoni stretti (verifica grafica del 1/12, 360 e 390 dp): il nome
 * della lega nel selettore restava con lo spazio avanzato accanto a menu, logo, profilo e campanella
 * e diventava «QA-P…». Sotto questa larghezza il selettore va su una seconda riga, a tutta
 * larghezza; da qui in su resta accanto alle icone (a 411 dp il nome sta già per intero).
 *
 * Solo logica pura: gira nei test `node:test`.
 */
export const HEADER_STACK_LEAGUE_BELOW_DP = 400;

/** `true` se il selettore della lega va sotto le icone dell'intestazione. */
export function shouldStackLeagueSelector(windowWidthDp: number): boolean {
  return windowWidthDp > 0 && windowWidthDp < HEADER_STACK_LEAGUE_BELOW_DP;
}
