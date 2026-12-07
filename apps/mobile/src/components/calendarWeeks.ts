/**
 * Giorni del mese (0 = cella vuota) in righe da 7, lunedì-domenica: l'ultima riga si completa con celle vuote.
 * Ogni settimana è una riga sua (`flexDirection: row`, celle `flex: 1`): con `width: 100/7 %` e `flexWrap`
 * l'arrotondamento dei pixel mandava a capo la «D» e il calendario aveva 6 colonne (QA emulatore 7/12).
 */
export function monthWeeks(days: readonly number[]): number[][] {
  const weeks: number[][] = [];
  for (let start = 0; start < days.length; start += 7) {
    const week = days.slice(start, start + 7);
    while (week.length < 7) week.push(0);
    weeks.push(week);
  }
  return weeks;
}
