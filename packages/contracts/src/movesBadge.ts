/**
 * Badge delle mosse tattiche usate da ciascun allenatore (Turni e Scontro diretto).
 * Logica condivisa da sito e app: tono del badge ed etichetta per lo screen reader.
 */
export type MovesBadgeTone = "neutral" | "warning" | "danger";

/** Neutro finché ne restano due o più, ambra a una sola dalla fine, rosso quando sono finite. */
export function movesBadgeTone(used: number, max: number): MovesBadgeTone {
  if (max > 0 && used >= max) {
    return "danger";
  }
  if (max >= 2 && used >= max - 1) {
    return "warning";
  }
  return "neutral";
}

/** «2 mosse usate su 3» (singolare: «1 mossa usata su 3»). */
export function movesBadgeLabel(used: number, max: number): string {
  return used === 1 ? `1 mossa usata su ${max}` : `${used} mosse usate su ${max}`;
}

export const MOVES_BADGE_HELP =
  "Le mosse sono i cambi di formazione che si possono fare dopo il primo blocco del turno. Quando sono finite non si può più cambiare.";

/** Valori validi da mostrare, oppure null (turno non iniziato, riposo, mosse nascoste). */
export function movesBadgeValue(
  used: number | null | undefined,
  max: number | null | undefined,
): { used: number; max: number } | null {
  if (typeof used !== "number" || typeof max !== "number" || max <= 0) {
    return null;
  }
  return { used: Math.max(0, Math.min(used, max)), max };
}
