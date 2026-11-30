import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { blockedModuleCodes } from "../../../../../packages/contracts/src/moduleLocks.ts";

// Lucchetti sui moduli, Rosario 30/11: «perché io con il mio profilo non vedo i lucchetti nei
// moduli ma in altri utenti sì». Chi ha la formazione tutta bloccata non vedeva nessun lucchetto.
// Stessa regola del sito (`FormationPage.tsx`), una sola funzione in contracts.

const MODULES = ["3-4-3", "3-5-2", "4-3-3", "4-4-2", "4-5-1", "5-3-2", "5-4-1"] as const;
type Code = (typeof MODULES)[number];
const OTHERS = MODULES.filter((code) => code !== "4-3-3");

describe("Formazione: lucchetti sui moduli", () => {
  it("formazione non modificabile (tutto bloccato, mosse finite, modifica non consentita): lucchetto su tutti i moduli tranne quello in uso", () => {
    for (const lockedCount of [0, 4, 11]) {
      const blocked = blockedModuleCodes<Code>({
        modules: MODULES,
        current: "4-3-3",
        editable: false,
        lockedCount,
        isUnreachable: () => false,
      });
      assert.deepEqual([...blocked], OTHERS);
      assert.equal(blocked.has("4-3-3"), false);
    }
  });

  it("modificabile senza titolari bloccati: nessun lucchetto", () => {
    const blocked = blockedModuleCodes<Code>({
      modules: MODULES,
      current: "4-3-3",
      editable: true,
      lockedCount: 0,
      isUnreachable: () => true,
    });
    assert.equal(blocked.size, 0);
  });

  it("modificabile con alcuni titolari bloccati: come prima, solo i moduli non raggiungibili", () => {
    const blocked = blockedModuleCodes<Code>({
      modules: MODULES,
      current: "4-3-3",
      editable: true,
      lockedCount: 4,
      isUnreachable: (code) => code.startsWith("3-"),
    });
    assert.deepEqual([...blocked], ["3-4-3", "3-5-2"]);
  });

  it("la schermata usa la regola condivisa e mostra il lucchetto con l'etichetta «<codice>, bloccato»", () => {
    const screen = readFileSync(fileURLToPath(new URL("../FormationScreen.tsx", import.meta.url)), "utf8");
    assert.match(screen, /const blockedModules = blockedModuleCodes<FantasyModule>\(\{/);
    assert.match(screen, /current: moduleCode,\s+editable,\s+lockedCount: lockedAthleteIds\.length,/);
    // Niente più il vecchio calcolo che dava insieme vuoto quando la formazione non è modificabile.
    assert.doesNotMatch(screen, /new Set\(\s*editable && lockedAthleteIds\.length > 0/);
    assert.match(screen, /accessibilityLabel=\{blockedModules\.has\(code\) \? `\$\{code\}, bloccato` : code\}/);
    assert.match(screen, /\{blockedModules\.has\(code\) \? `🔒\$\{code\}` : code\}/);
    assert.match(screen, /disabled=\{busy \|\| !editable \|\| blockedModules\.has\(code\)\}/);
  });
});
