import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { blockedModuleCodes } from "./moduleLocks.ts";

const MODULES = ["3-4-3", "3-5-2", "4-3-3", "4-4-2", "4-5-1", "5-3-2"] as const;
type Code = (typeof MODULES)[number];

const sorted = (codes: Set<Code>) => [...codes].sort();

describe("blockedModuleCodes: lucchetti sui moduli (Rosario, 30/11)", () => {
  it("formazione non modificabile: lucchetto su tutti i moduli tranne quello in uso", () => {
    const blocked = blockedModuleCodes<Code>({
      modules: MODULES,
      current: "4-3-3",
      editable: false,
      lockedCount: 11,
      isUnreachable: () => false,
    });
    assert.deepEqual(sorted(blocked), ["3-4-3", "3-5-2", "4-4-2", "4-5-1", "5-3-2"]);
    assert.equal(blocked.has("4-3-3"), false);
  });

  it("non modificabile anche senza calciatori bloccati (mosse finite, permesso mancante)", () => {
    const blocked = blockedModuleCodes<Code>({
      modules: MODULES,
      current: "3-5-2",
      editable: false,
      lockedCount: 0,
      isUnreachable: () => false,
    });
    assert.equal(blocked.size, MODULES.length - 1);
    assert.equal(blocked.has("3-5-2"), false);
  });

  it("modificabile senza titolari bloccati: nessun lucchetto", () => {
    const blocked = blockedModuleCodes<Code>({
      modules: MODULES,
      current: "4-3-3",
      editable: true,
      lockedCount: 0,
      // Anche se la pagina dicesse «non raggiungibile», senza bloccati non conta.
      isUnreachable: () => true,
    });
    assert.equal(blocked.size, 0);
  });

  it("modificabile con titolari bloccati: lucchetto solo sui moduli non raggiungibili, come prima", () => {
    const unreachable = new Set<Code>(["3-4-3", "5-3-2", "4-3-3"]);
    const blocked = blockedModuleCodes<Code>({
      modules: MODULES,
      current: "4-3-3",
      editable: true,
      lockedCount: 2,
      isUnreachable: (code) => unreachable.has(code),
    });
    // Il modulo in uso non ha mai il lucchetto, anche se la regola lo darebbe.
    assert.deepEqual(sorted(blocked), ["3-4-3", "5-3-2"]);
  });
});
