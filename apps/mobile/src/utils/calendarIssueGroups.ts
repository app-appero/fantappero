/**
 * «Genera/Conferma calendario» con rose non in regola: se molte squadre hanno gli stessi problemi
 * (es. tutte con la rosa vuota) si mostra il testo una volta sola con l'elenco delle squadre,
 * invece di ripetere lo stesso blocco per ognuna (ripasso del design 3/12).
 */
export type CalendarIssueTeam = { teamName: string; issues: string[] };

export type CalendarIssueGroup = { issues: string[]; teamNames: string[] };

export function groupCalendarIssueTeams(teams: readonly CalendarIssueTeam[]): CalendarIssueGroup[] {
  const groups = new Map<string, CalendarIssueGroup>();
  for (const team of teams) {
    const key = team.issues.join("\u0001");
    const group = groups.get(key);
    if (group) {
      group.teamNames.push(team.teamName);
    } else {
      groups.set(key, { issues: [...team.issues], teamNames: [team.teamName] });
    }
  }
  return [...groups.values()];
}
