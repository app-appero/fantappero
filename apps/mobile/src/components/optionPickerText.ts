/**
 * Testo intero di una voce dei menù a tendina: titolo e parte piccola insieme, come lo legge chi
 * cerca nell'elenco o usa un lettore di schermo («Giornata 2 · Turno europeo 13 · In corso»).
 */
export function optionPickerText(option: { label: string; secondary?: string }): string {
  return option.secondary ? `${option.label} · ${option.secondary}` : option.label;
}
