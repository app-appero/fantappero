import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

// QA 11/12: nella «Cronologia» della scheda «Partita» un cambio senza chi esce
// (`{"eventType":"subst","athleteName":null,"relatedAthleteName":"Rafel Bauzà"}`) si leggeva
// «? · Rafel Bauzà 83'». L'app non ha un renderer nei test (come `fixtureAbsenceLabels.test.ts`):
// si legge il sorgente di `eventVisual` per essere sicuri che senza nome scriva l'evento e mai «?».

const SCREEN = readFileSync(fileURLToPath(new URL("./FixtureDetailScreen.tsx", import.meta.url)), "utf8");
const EVENT_VISUAL = SCREEN.slice(SCREEN.indexOf("function eventVisual("), SCREEN.indexOf("function buildTimelineEntries("));

describe("Scheda «Partita» nell'app: cronologia senza nome del calciatore (QA 11/12)", () => {
  it("trova la funzione che disegna gli eventi", () => {
    assert.ok(EVENT_VISUAL.length > 0);
    assert.match(EVENT_VISUAL, /type === "subst"/);
  });

  it("non scrive mai «?» al posto del nome", () => {
    assert.doesNotMatch(EVENT_VISUAL, /athleteName \?\? "\?"/);
    assert.doesNotMatch(EVENT_VISUAL, /"\?"/);
  });

  it("cambio senza chi esce: «Entra NOME» con la freccia d'ingresso, senza nomi «Cambio»", () => {
    const subst = EVENT_VISUAL.slice(EVENT_VISUAL.indexOf('type === "subst"'), EVENT_VISUAL.indexOf('type === "var"'));
    const missingOut = subst.slice(subst.indexOf("if (!event.athleteName)"), subst.indexOf('headline: "Cambio"'));
    assert.match(missingOut, /name="arrow-up-bold-box"[^>]*color=\{colors\.success\}/);
    assert.match(missingOut, />Entra <\/Text>/);
    assert.match(missingOut, /\{event\.relatedAthleteName\}/);
    assert.match(subst, /headline: "Cambio"/);
  });

  it("gli altri eventi senza nome dicono cosa è successo", () => {
    for (const text of ["Autogol", "Rigore sbagliato", "Gol (rigore)", "Gol", "Cartellino giallo", "Cartellino rosso"]) {
      assert.ok(EVENT_VISUAL.includes(`"${text}"`), text);
    }
  });

  it("VAR senza nome: niente riga del calciatore", () => {
    assert.match(EVENT_VISUAL, /detail: event\.athleteId && event\.athleteName \?/);
  });
});
