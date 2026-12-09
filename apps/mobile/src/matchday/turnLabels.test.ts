import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  TURN_DISPLAY_LABEL,
  resolveTurnDisplayStates,
} from "../../../../packages/contracts/src/fantasyTurns.ts";
import {
  europeanTurnOption,
  europeanTurnOptionLabel,
  formationTurnOption,
  formationTurnOptionLabel,
  leagueTurnParts,
  turnSkipReason,
} from "./turnLabels.ts";

const REASON = "Soglia non raggiunta: 20 partite eleggibili su 25";

const skipped = { number: 12, status: "skipped", effectiveStatus: "skipped", matchStatus: "scheduled", skipReason: REASON } as const;
const upcoming = { number: 13, status: "scheduled", effectiveStatus: "scheduled", matchStatus: "scheduled", skipReason: null } as const;

const readScreen = (name: string) => readFileSync(new URL(`../screens/${name}`, import.meta.url), "utf8");

describe("Turni europei: motivo del turno saltato (corsa M3, 22/11)", () => {
  it("il turno saltato porta il motivo dell'API", () => {
    const [state] = resolveTurnDisplayStates([skipped]);
    assert.equal(state, "skipped");
    assert.equal(turnSkipReason(skipped, "skipped"), REASON);
  });

  it("nessun motivo per un turno non saltato o senza motivo", () => {
    assert.equal(turnSkipReason(upcoming, "next"), null);
    // Un motivo rimasto su un turno che non è saltato non si mostra.
    assert.equal(turnSkipReason({ skipReason: REASON }, "completed"), null);
    assert.equal(turnSkipReason({ skipReason: "  " }, "skipped"), null);
    assert.equal(turnSkipReason({ skipReason: null }, "skipped"), null);
  });

  it("nel menù dei turni il motivo segue lo stato", () => {
    assert.equal(
      europeanTurnOptionLabel(skipped, "skipped", TURN_DISPLAY_LABEL),
      `Turno europeo 12 — Turno saltato (${REASON})`,
    );
    assert.equal(europeanTurnOptionLabel(upcoming, "next", TURN_DISPLAY_LABEL), "Turno europeo 13 — Prossimo");
  });

  it("la schermata Turni usa il motivo nel menù e nel dettaglio", () => {
    const source = readScreen("MatchdayScreen.tsx");
    assert.match(source, /europeanTurnOption\(turn, turnDisplayStates\[index\] \?\? "upcoming", TURN_DISPLAY_LABEL\)/);
    assert.match(source, /turnSkipReason\(selected, selectedDisplayState\)/);
    assert.match(source, /testID="matchday-turn-skip-reason"/);
  });

  it("un solo «?» per il turno saltato: accanto a «Stato», non accanto al menù (Rosario, 23/11)", () => {
    const source = readScreen("MatchdayScreen.tsx");
    const helpButtons = source.match(/<FaqHelpButton\b[^>]*\/>/g) ?? [];
    assert.equal(helpButtons.length, 1);
    assert.match(helpButtons[0] ?? "", /faqId=\{FAQ_HELP\.skippedTurn\}/);
    assert.match(helpButtons[0] ?? "", /testID="matchday-turn-skipped-help"/);
    // Il «?» segue «Stato: …» nella stessa riga del dettaglio.
    assert.match(
      source,
      /<View style=\{styles\.statusRow\}>\s*<Text style=\{styles\.body\}>Stato: \{TURN_DISPLAY_LABEL\[selectedDisplayState\]\}<\/Text>\s*<FaqHelpButton faqId=\{FAQ_HELP\.skippedTurn\} testID="matchday-turn-skipped-help" \/>/,
    );
    assert.doesNotMatch(source, /matchday-turn-select-help/);
  });
});

describe("Formazione › Strumenti › Cambia turno (corsa M3, 22/11)", () => {
  // Come l'API sui turni 1-10 della lega di prova: ciclo di vita ancora `scheduled`
  // (turni nati dopo le loro partite), ma partite tutte finite.
  const played = (number: number) =>
    ({ number, status: "scheduled", effectiveStatus: "scheduled", matchStatus: "completed", skipReason: null }) as const;
  const turns = [played(1), played(2), played(10), { ...upcoming, number: 11 }, { ...upcoming, number: 12 }];

  it("i turni già giocati si leggono «Completato», non «Programmato»", () => {
    const states = resolveTurnDisplayStates(turns, new Date("2026-11-22T12:00:00Z"));
    const labels = turns.map((turn, index) =>
      formationTurnOptionLabel(turn, states[index] ?? "upcoming", TURN_DISPLAY_LABEL),
    );
    assert.deepEqual(labels, [
      "Turno 1 (Completato)",
      "Turno 2 (Completato)",
      "Turno 10 (Completato)",
      "Turno 11 (Prossimo)",
      "Turno 12 (Da disputare)",
    ]);
    assert.ok(labels.every((label) => !label.includes("Programmato")));
  });

  it("la Formazione usa lo stato mostrato in Turni, non effectiveStatus", () => {
    const source = readScreen("FormationScreen.tsx");
    assert.match(source, /formationTurnOption\(turn, turnDisplayStates\[index\] \?\? "upcoming", TURN_DISPLAY_LABEL\)/);
    assert.match(source, /resolveTurnDisplayStates\(turns, lockNow\)/);
    assert.doesNotMatch(source, /labelFantasyTurnStatus\(turn\.effectiveStatus\)/);
  });
});

describe("menù dell'app: parte piccola sulla stessa riga (5/12)", () => {
  const labels = { completed: "Completato", live: "In corso", next: "Prossimo", upcoming: "Da disputare", skipped: "Turno saltato" } as never;

  it("leagueTurnParts divide «Giornata 2» e «Turno europeo 13»", () => {
    assert.deepEqual(leagueTurnParts({ number: 13, leagueRoundNumber: 2 }), {
      primary: "Giornata 2",
      secondary: "Turno europeo 13",
    });
    assert.deepEqual(leagueTurnParts({ number: 13 }), { primary: "Turno 13", secondary: "" });
  });

  it("Formazione: titolo + parte piccola con lo stato tra parentesi", () => {
    assert.deepEqual(formationTurnOption({ number: 13, leagueRoundNumber: 2 }, "live", labels), {
      label: "Giornata 2",
      secondary: "(In corso)",
    });
    assert.deepEqual(formationTurnOption({ number: 3 }, "completed", labels), {
      label: "Turno 3",
      secondary: "(Completato)",
    });
  });

  it("Turni europei: titolo + parte piccola con lo stato e il motivo", () => {
    assert.deepEqual(
      europeanTurnOption({ number: 12, skipReason: REASON, leagueRoundNumber: 1 }, "skipped", labels),
      { label: "Turno europeo 12", secondary: `— Turno saltato (${REASON})` },
    );
  });

  it("Formazione e Turni usano l'intestazione con la giornata", () => {
    assert.match(readScreen("FormationScreen.tsx"), /turnNameOf\(context\.roundNumber\)/);
    assert.match(readScreen("MatchdayScreen.tsx"), /leagueTurnParts\(selected\)/);
    assert.doesNotMatch(readScreen("MatchdayScreen.tsx"), /Turno \{selected\.number\}/);
    // Sotto Turni europei, senza giornata, il titolo è «Turno europeo 13», non «Turno 13».
    assert.match(readScreen("MatchdayScreen.tsx"), /`Turno europeo \$\{selected\.number\}`/);
  });

  it("Calendario: il turno europeo del titolo non va a capo da solo", () => {
    const panel = readFileSync(new URL("../screens/matchday/MatchdayH2HPanel.tsx", import.meta.url), "utf8");
    assert.match(panel, /h2hRoundNameParts\(calendar, activeRound\)/);
    assert.match(panel, /replace\(\/ \/g, "\\u00a0"\)/);
  });
});

describe("Amministrazione lega: sintesi della variante una volta sola", () => {
  it("la riga «Variante in uso» non ripete la sintesi se l'elenco è mostrato", () => {
    const card = readFileSync(new URL("../components/LeagueRatingVariantCard.tsx", import.meta.url), "utf8");
    assert.match(card, /current && variants\.length === 0 \? ` · \$\{current\.summary\}`/);
  });
});

describe("etichetta A: Giornata N · Turno europeo M (5/12)", () => {
  it("formationTurnOptionLabel e europeanTurnOptionLabel usano la giornata della lega", () => {
    const labels = { completed: "Completato", live: "In corso", next: "Prossimo", upcoming: "Da disputare", skipped: "Turno saltato" } as never;
    assert.equal(
      formationTurnOptionLabel({ number: 13, leagueRoundNumber: 2 }, "live", labels),
      "Giornata 2 (In corso)",
    );
    assert.equal(
      europeanTurnOptionLabel({ number: 14, skipReason: null, leagueRoundNumber: 3 }, "upcoming", labels),
      "Turno europeo 14 — Da disputare",
    );
    assert.equal(formationTurnOptionLabel({ number: 3 }, "completed", labels), "Turno 3 (Completato)");
  });
});
