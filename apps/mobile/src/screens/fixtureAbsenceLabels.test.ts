import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { absenceChipLabel, absenceLine } from "../../../../packages/contracts/src/providerAbsence.ts";

// QA 29/11: nella scheda «Partita» l'assenza di L. Colombo diceva «Infortunio · Out for season»
// (frase del fornitore in inglese), il tipo `internationalDuty` usciva come «Indisponibile» e la
// pillola a destra valeva solo «Infortunio» o «Squalifica». Le frasi stanno in
// `packages/contracts/src/providerAbsence.ts` (sito e app le usano uguali). L'app non ha un
// renderer nei test: qui si prova la funzione condivisa con i casi della segnalazione e si legge
// il sorgente della schermata, per essere sicuri che le usi e non riscriva il testo a mano.

const SCREEN = readFileSync(fileURLToPath(new URL("./FixtureDetailScreen.tsx", import.meta.url)), "utf8");

describe("Scheda «Partita» nell'app: assenze in italiano (QA 29/11)", () => {
  it("la riga e la pillola dei casi della segnalazione", () => {
    assert.equal(absenceLine("injury", "Out for season"), "Infortunio · Fuori per tutta la stagione");
    assert.equal(absenceLine("internationalDuty", null), "Impegno con la nazionale");
    assert.equal(absenceChipLabel("injury"), "Infortunio");
    assert.equal(absenceChipLabel("suspension"), "Squalifica");
    assert.equal(absenceChipLabel("internationalDuty"), "Nazionale");
    assert.equal(absenceChipLabel(null), "Indisponibile");
  });

  it("la schermata usa le funzioni condivise, senza testi scritti a mano", () => {
    assert.match(SCREEN, /absenceChipLabel\(player\.kind\)/);
    assert.match(SCREEN, /absenceLine\(player\.kind, player\.label\)/);
    // La vecchia pillola: «Squalifica» o «Infortunio» a seconda del solo colore.
    assert.doesNotMatch(SCREEN, /susp \? "Squalifica" : "Infortunio"/);
  });
});

describe("Scheda «Partita» nell'app: pillola leggibile nel tema chiaro (QA 29/11)", () => {
  it("il testo della pillola segue il tema e non è bianco fisso", () => {
    const chip = SCREEN.match(/chip: \{[^}]*\}/s)?.[0] ?? "";
    assert.match(chip, /color: colors\.foreground/);
    assert.doesNotMatch(chip, /color: "#ffffff"/);
  });
});
