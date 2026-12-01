/**
 * Colori di «V · N · P» nelle schede della classifica dell'app (29/11): vinte verdi, pareggiate
 * grigio chiaro, perse rosse, solo sui numeri.
 *
 * Tema scuro: gli stessi colori già usati altrove (menta di «successo», grigio-azzurro del testo
 * secondario e il rosa di «Gol subiti»). Tema chiaro: il verde e il rosso di «successo» e
 * «pericolo» del tema si fermavano a 3,2-4,0:1 sulla scheda «tu» (fondo azzurro tenue), quindi qui
 * sono più scuri, almeno 4,5:1 sia sulla scheda normale sia su quella «tu»; il grigio è lo stesso
 * del sito, un poco più scuro del testo secondario del tema chiaro.
 *
 * Solo logica pura (nessun import di React Native): gira nei test `node:test`.
 */

export type StandingRecordScheme = "dark" | "light";

export type StandingRecordColors = {
  won: string;
  drawn: string;
  lost: string;
};

export const STANDING_RECORD_COLORS: Record<StandingRecordScheme, StandingRecordColors> = {
  dark: { won: "#3ddc97", drawn: "#a5b0d6", lost: "#ff8fa8" },
  light: { won: "#06664d", drawn: "#44506a", lost: "#a61e1e" },
};

/** Velo della scheda «tu» (e del podio «tu») sopra lo sfondo della scheda: come in `StandingsScreen`. */
export const STANDING_CURRENT_ROW_OVERLAY = { rgb: [79, 92, 245] as const, alpha: 0.22 };

export function standingRecordColors(scheme: StandingRecordScheme): StandingRecordColors {
  return STANDING_RECORD_COLORS[scheme];
}

/**
 * Numero «1°» del podio (secondo giro dell'agente design, 1/12): l'oro `#ffd23f` va bene sul fondo
 * scuro ma sul tema chiaro faceva circa 1,3:1. Qui: oro scuro (ambra `#8a5a00`, 5,5:1 sul fondo
 * chiaro e sul velo «tu») nel tema chiaro, lo stesso oro di prima nello scuro.
 */
export const STANDING_PODIUM_FIRST_RANK_COLORS: Record<StandingRecordScheme, string> = {
  dark: "#ffd23f",
  light: "#8a5a00",
};

export function standingPodiumFirstRankColor(scheme: StandingRecordScheme): string {
  return STANDING_PODIUM_FIRST_RANK_COLORS[scheme];
}
