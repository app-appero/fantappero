/**
 * Colori dell'interruttore (Switch) acceso/spento (secondo giro dell'agente design, 1/12).
 *
 * Tema chiaro: il fondo «spento» era il colore dei bordi (`#d3dde4`), circa 1,4:1 sul fondo della
 * schermata, quindi un interruttore spento sembrava sparito. Qui un grigio-azzurro più scuro
 * (`#7b8aa0`, 3,5:1 sul bianco, soglia di WCAG 1.4.11 per i componenti dell'interfaccia: 3:1).
 * Tema scuro: invariato (il bordo dei temi scuri si vede già).
 *
 * Solo logica pura (nessun import di React Native): gira nei test `node:test`.
 */

export type SwitchScheme = "dark" | "light";

export const SWITCH_OFF_TRACK_LIGHT = "#7b8aa0";

export function switchTrackColors(
  scheme: SwitchScheme,
  colors: { border: string },
  on: string,
): { true: string; false: string } {
  return { true: on, false: scheme === "light" ? SWITCH_OFF_TRACK_LIGHT : colors.border };
}
