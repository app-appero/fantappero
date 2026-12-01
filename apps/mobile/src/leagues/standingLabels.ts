/**
 * Etichette delle statistiche della scheda in classifica sui telefoni stretti (verifica grafica del
 * 1/12, 390 dp): «FANTAPUNTI» diventava «FANTAPU…» perché le quattro colonne dividono lo spazio.
 * Sotto 400 dp l'etichetta lunga si abbrevia («Fantap.»); lo screen reader legge sempre quella intera.
 *
 * Solo logica pura: gira nei test `node:test`.
 */
export const STAT_LABEL_SHORT_BELOW_DP = 400;

const SHORT_LABELS: Record<string, string> = {
  Fantapunti: "Fantap.",
};

export function statLabelForWidth(label: string, windowWidthDp: number): string {
  if (windowWidthDp > 0 && windowWidthDp < STAT_LABEL_SHORT_BELOW_DP) {
    return SHORT_LABELS[label] ?? label;
  }
  return label;
}
