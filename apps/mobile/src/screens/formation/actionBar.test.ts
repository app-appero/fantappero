import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  FORMATION_OTHER_ACTIONS_LABEL,
  FORMATION_SAVE_LABEL,
  formationActionBarVisible,
  formationOtherActionsAvailable,
  type FormationActionBarInput,
} from "./actionBar.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const NOTHING: FormationActionBarInput = {
  editable: false,
  canChangeTurn: false,
  turnCount: 0,
  isOperator: false,
  teamCount: 0,
};

describe("Formazione: barra delle azioni (scelta di stile 11)", () => {
  it("a turno aperto la barra c'è sempre, con «Altre azioni» e «Salva formazione»", () => {
    assert.equal(FORMATION_OTHER_ACTIONS_LABEL, "Altre azioni");
    assert.equal(FORMATION_SAVE_LABEL, "Salva formazione");
    assert.equal(formationActionBarVisible({ ...NOTHING, editable: true }), true);
    assert.equal(formationOtherActionsAvailable({ ...NOTHING, editable: true }), true);
  });

  it("a turno concluso e con tutto spento la barra non si vede", () => {
    assert.equal(formationActionBarVisible(NOTHING), false);
    assert.equal(formationActionBarVisible({ ...NOTHING, canChangeTurn: true, turnCount: 0 }), false, "nessun turno da scegliere");
    assert.equal(formationActionBarVisible({ ...NOTHING, isOperator: true, teamCount: 0 }), false, "nessuna squadra da schierare");
  });

  it("a turno concluso resta se «Altre azioni» ha ancora qualcosa da fare", () => {
    assert.equal(formationActionBarVisible({ ...NOTHING, canChangeTurn: true, turnCount: 3 }), true, "Cambia turno");
    assert.equal(formationActionBarVisible({ ...NOTHING, isOperator: true, teamCount: 2 }), true, "Schiera per un altro fantallenatore");
    assert.equal(formationActionBarVisible({ ...NOTHING, resetAvailable: true }), true, "Ripristina formazione salvata");
    assert.equal(formationActionBarVisible({ ...NOTHING, aiAdminTool: true }), true, "Formazioni IA");
  });

  it("nella schermata: in basso solo «Altre azioni» e «Salva formazione»; la bozza e il resto stanno nel foglio", () => {
    const screen = read("FormationScreen.tsx");
    const barStart = screen.indexOf('<View style={styles.actionBar} testID="formation-action-bar">');
    assert.ok(barStart > 0, "la barra c'è");
    const barEnd = screen.indexOf("</View>\n        ) : null}", barStart);
    const bar = screen.slice(barStart, barEnd);
    assert.equal((bar.match(/<Pressable/g) ?? []).length, 2, "solo due pulsanti nella barra");
    assert.ok(/testID="formation-tools"/.test(bar) && /testID="formation-save"/.test(bar));
    assert.ok(!/formation-draft"/.test(bar), "«Bozza» non sta più nella barra");
    assert.ok(/\{actionBarVisible \? \(/.test(screen), "barra nascosta quando tutto è spento");
    // «Salva bozza» è nel foglio, insieme a Formazione migliore e Svuota.
    const sheet = screen.slice(screen.indexOf("title={FORMATION_OTHER_ACTIONS_LABEL}"));
    assert.ok(/testID="formation-draft"/.test(sheet) && /Salva bozza/.test(sheet));
    assert.ok(/testID="formation-apply-best-tool"/.test(sheet) && /testID="formation-clear-tool"/.test(sheet));
    // Il testID del salvataggio resta quello dei test automatici.
    assert.ok(/testID="formation-save"/.test(screen));
  });

  it("«Altre azioni» è un pulsante vero alto almeno 44 dp e il foglio si chiude con indietro", () => {
    const screen = read("FormationScreen.tsx");
    assert.ok(/moreButton: \{\s*\.\.\.secondaryButtonStyle\(\),\s*minHeight: 48/.test(screen));
    assert.ok(!/•••/.test(screen), "niente più cerchio «•••» senza nome");
    const parts = read("formation/FormationParts.tsx");
    assert.ok(/<Modal visible=\{visible\} transparent animationType="slide" onRequestClose=\{onClose\}>/.test(parts), "indietro chiude il foglio");
    // «✕» da 44 dp con lo stile comune (QA 5/12), non più hitSlop.
    assert.ok(/accessibilityLabel="Chiudi" onPress=\{onClose\} style=\{closeIconButtonStyle\(\)\}/.test(parts));
  });
});
