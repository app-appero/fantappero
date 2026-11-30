import type { PitchPosition } from "@fantappero/contracts";

/**
 * Larghezza dello spazio che ogni giocatore ha sul campo, in percentuale della larghezza del campo
 * (30/11, Rosario: nomi lunghi tagliati dal bordo, sul telefono).
 *
 * Il nome sotto il pallino è centrato sul pallino: da ogni lato può occupare al massimo la distanza
 * fra il centro del pallino e il bordo del campo, e per chi ha un vicino nella stessa riga anche solo
 * metà della distanza dal vicino (altrimenti i nomi si sovrappongono). La larghezza è il doppio del
 * più piccolo dei due lati.
 *
 * Esempi (campo 100): tre in riga a 12/50/88 → 24, 38, 24; cinque in riga a 12/31/50/69/88 → 19 ciascuno.
 * Il valore va in `--fa-pitch-w` sullo slot; il CSS toglie il piccolo margine dal bordo.
 */
export function pitchSlotWidths(positions: readonly PitchPosition[]): Map<string, number> {
  // Righe: stessa altezza (a meno di un punto percentuale), ordinate da sinistra a destra.
  const rows: PitchPosition[][] = [];
  for (const position of [...positions].sort((a, b) => a.yPercent - b.yPercent || a.xPercent - b.xPercent)) {
    const row = rows.find((candidate) => Math.abs((candidate[0]?.yPercent ?? 0) - position.yPercent) < 1);
    if (row) {
      row.push(position);
    } else {
      rows.push([position]);
    }
  }

  const widths = new Map<string, number>();
  for (const row of rows) {
    row.sort((a, b) => a.xPercent - b.xPercent);
    row.forEach((position, index) => {
      const x = clampPercent(position.xPercent);
      const previous = row[index - 1];
      const next = row[index + 1];
      const toEdge = Math.min(x, 100 - x);
      const toNeighbour = Math.min(
        previous ? (x - previous.xPercent) / 2 : Number.POSITIVE_INFINITY,
        next ? (next.xPercent - x) / 2 : Number.POSITIVE_INFINITY,
      );
      // Mai oltre il bordo; mai meno di una piccola misura, anche se due giocatori sono quasi sovrapposti.
      const half = Math.min(toEdge, Math.max(toNeighbour, MIN_HALF_WIDTH));
      widths.set(position.id, Math.round(half * 2 * 100) / 100);
    });
  }
  return widths;
}

/** Metà della larghezza minima di uno slot, in % del campo. */
const MIN_HALF_WIDTH = 5;

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}
