import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { groupCalendarIssueTeams } from "./calendarIssueGroups.ts";

describe("rose non in regola: squadre raggruppate per problemi uguali", () => {
  it("8 squadre con la rosa vuota diventano un solo blocco con 8 nomi", () => {
    const issues = ["Rosa incompleta: 0 su 35", "Portieri 0 su 3"];
    const teams = Array.from({ length: 8 }, (_, i) => ({ teamName: `Squadra ${i + 1}`, issues }));
    const groups = groupCalendarIssueTeams(teams);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0]?.issues, issues);
    assert.equal(groups[0]?.teamNames.length, 8);
  });

  it("problemi diversi restano blocchi separati, nell'ordine di comparsa", () => {
    const groups = groupCalendarIssueTeams([
      { teamName: "A", issues: ["x"] },
      { teamName: "B", issues: ["y"] },
      { teamName: "C", issues: ["x"] },
    ]);
    assert.deepEqual(
      groups.map((g) => [g.issues, g.teamNames]),
      [
        [["x"], ["A", "C"]],
        [["y"], ["B"]],
      ],
    );
  });

  it("la finestra usa i gruppi e il testo resta quello dei contratti", () => {
    const source = readFileSync(new URL("../components/CalendarActionDialog.tsx", import.meta.url), "utf8");
    assert.match(source, /groupCalendarIssueTeams\(state\.teams\)/);
    assert.match(source, /league-calendar-modal-issues/);
  });
});
