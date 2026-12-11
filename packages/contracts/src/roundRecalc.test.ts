import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ROUND_RECALC_PATHS,
  ROUND_RECALC_TEXTS,
  canSubmitRoundRecalc,
  formatFormulaDate,
  formatRecalcDate,
  formulaChoiceTitle,
  isFormulaInUseForNewRounds,
  recalcRoundFormulaText,
  recalcRoundLine,
  recalcRoundStatusLabel,
  roundRecalcConfirmation,
  recalcBlockedToggleLabel,
  roundRecalcErrorLine,
  visibleRecalcRounds,
  roundRecalcProgressPath,
  roundRecalcSubmitLabel,
  type RatingFormulaInfo,
} from "./roundRecalc.ts";

const formulas: RatingFormulaInfo[] = [
  { version: "beta-v0.1", label: "Formula attuale", description: "x", introducedOn: "2026-11-12", isDefault: true },
  { version: "beta-v0.2", label: "Nuova formula (variante C)", description: "y", introducedOn: "2026-12-01", isDefault: false },
];

describe("Ricalcola turno: testi e regole condivise (sito e app)", () => {
  it("percorsi e percorso del lavoro", () => {
    assert.equal(ROUND_RECALC_PATHS.start, "/admin/turni/ricalcolo");
    assert.equal(roundRecalcProgressPath("abc"), "/admin/turni/ricalcolo/abc");
  });

  it("la data della formula si legge GG/MM/AAAA, senza fusi orari", () => {
    assert.equal(formatFormulaDate("2026-11-12"), "12/11/2026");
    assert.equal(formatFormulaDate("2026-12-01T00:00:00Z"), "01/12/2026");
    assert.equal(formatFormulaDate(null), "–");
    assert.equal(formatFormulaDate("boh"), "–");
  });

  it("scheda della scelta: nome, versione e data di creazione", () => {
    assert.equal(formulaChoiceTitle(formulas[0]!), "Formula attuale · beta-v0.1 · creata il 12/11/2026");
    assert.equal(formulaChoiceTitle(formulas[1]!), "Nuova formula (variante C) · beta-v0.2 · creata il 01/12/2026");
  });

  it("«in uso per i turni nuovi» è la formula della lega, non la predefinita globale (QA 11/12)", () => {
    // Lega con la variante C: i turni nuovi usano beta-v0.2, anche se la predefinita globale è beta-v0.1.
    assert.equal(isFormulaInUseForNewRounds(formulas[1]!, "beta-v0.2"), true);
    assert.equal(isFormulaInUseForNewRounds(formulas[0]!, "beta-v0.2"), false);
    // Lega con la formula classica.
    assert.equal(isFormulaInUseForNewRounds(formulas[0]!, "beta-v0.1"), true);
    assert.equal(isFormulaInUseForNewRounds(formulas[1]!, "beta-v0.1"), false);
    // Tutte le leghe attive (o server che non lo dice): nessuna formula è «in uso», nemmeno la predefinita.
    for (const formula of formulas) {
      assert.equal(isFormulaInUseForNewRounds(formula, null), false);
      assert.equal(isFormulaInUseForNewRounds(formula, undefined), false);
    }
  });

  it("formula usata da un turno: nome, «mai calcolato», «formule diverse», versione sconosciuta", () => {
    assert.equal(recalcRoundFormulaText("beta-v0.1", formulas), "Formula attuale (beta-v0.1)");
    assert.equal(recalcRoundFormulaText(null, formulas), "mai calcolato");
    assert.equal(recalcRoundFormulaText("mixed", formulas), "formule diverse");
    assert.equal(recalcRoundFormulaText("beta-v9", formulas), "beta-v9");
  });

  it("data di un ricalcolo in ora di Roma (anche a cavallo della mezzanotte UTC)", () => {
    assert.equal(formatRecalcDate("2026-11-29T22:30:00Z"), "29/11/2026");
    assert.equal(formatRecalcDate("2026-11-29T23:30:00Z"), "30/11/2026");
    assert.equal(formatRecalcDate(undefined), "–");
  });

  it("riga della lista: con la formula e la data, e con il numero di leghe solo se serve", () => {
    const row = { label: "Turno 13", formulaVersion: "beta-v0.1", calculatedAt: "2026-11-29T20:00:00Z", leaguesCount: 3 };
    assert.equal(recalcRoundLine(row, formulas), "Turno 13 · calcolato con Formula attuale (beta-v0.1) il 29/11/2026");
    assert.equal(
      recalcRoundLine(row, formulas, { showLeagues: true }),
      "Turno 13 · calcolato con Formula attuale (beta-v0.1) il 29/11/2026 · 3 leghe",
    );
    assert.equal(
      recalcRoundLine({ ...row, formulaVersion: null, calculatedAt: null, leaguesCount: 1 }, formulas, { showLeagues: true }),
      "Turno 13 · mai calcolato",
    );
  });

  it("il pulsante serve almeno un turno, una formula e un motivo", () => {
    assert.equal(canSubmitRoundRecalc({ roundIds: ["a"], formulaVersion: "beta-v0.2", reason: "Nuova formula" }), true);
    assert.equal(canSubmitRoundRecalc({ roundIds: [], formulaVersion: "beta-v0.2", reason: "x" }), false);
    assert.equal(canSubmitRoundRecalc({ roundIds: ["a"], formulaVersion: null, reason: "x" }), false);
    assert.equal(canSubmitRoundRecalc({ roundIds: ["a"], formulaVersion: "beta-v0.2", reason: "   " }), false);
  });

  it("conferma: dice quanti turni, quale formula e che si può tornare indietro; nessuna notifica", () => {
    const one = roundRecalcConfirmation({ roundsCount: 1, formulaLabel: "Nuova formula (variante C)", leagueName: "QA-Lega" });
    assert.equal(one.title, "Sei sicuro?");
    assert.ok(one.message.includes("1 turno della lega «QA-Lega»"));
    assert.ok(one.message.includes("Nessuna notifica parte"));
    assert.ok(one.message.includes("tornare indietro"));
    assert.equal(one.confirmLabel, "Ricalcola");
    const many = roundRecalcConfirmation({ roundsCount: 3, formulaLabel: "Formula attuale" });
    assert.ok(many.message.includes("3 turni di tutte le leghe scelte"));
  });

  it("stati del turno in italiano", () => {
    assert.equal(recalcRoundStatusLabel("homologated"), "Omologato");
    assert.equal(recalcRoundStatusLabel("in_progress"), "Partite in corso");
  });

  it("testi condivisi: pulsante dell'azione e riga di errore", () => {
    assert.equal(roundRecalcSubmitLabel(formulas[1]!), "Ricalcola con Nuova formula (variante C)");
    assert.equal(roundRecalcSubmitLabel(null), "Ricalcola turno");
    assert.equal(ROUND_RECALC_TEXTS.revertLabel, "Torna alla formula precedente");
    assert.equal(
      roundRecalcErrorLine({ leagueName: "QA", roundNumber: "13", message: "Turno non finito" }),
      "Lega QA · turno 13 · Turno non finito",
    );
    assert.equal(roundRecalcErrorLine({ leagueName: "", roundNumber: "", message: "" }), "Errore sconosciuto.");
  });

  it("elenco turni: di serie solo i ricalcolabili; i grigi solo a richiesta", () => {
    const rows = [{ canRecalc: true, k: 1 }, { canRecalc: false, k: 2 }, { canRecalc: true, k: 3 }];
    assert.deepEqual(visibleRecalcRounds(rows, false).map((r) => r.k), [1, 3]);
    assert.deepEqual(visibleRecalcRounds(rows, true).map((r) => r.k), [1, 2, 3]);
    assert.equal(recalcBlockedToggleLabel(73, false), "Mostra anche i turni non ricalcolabili (73)");
    assert.equal(recalcBlockedToggleLabel(73, true), "Nascondi i turni non ricalcolabili");
  });
});
