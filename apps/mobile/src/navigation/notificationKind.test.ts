import assert from "node:assert/strict";
import test from "node:test";
import { notificationDayLabel, notificationKind } from "./notificationKind.ts";

test("eventi dei giocatori", () => {
  assert.deepEqual(notificationKind({ title: "Gol di Lautaro Martinez", category: "risultati" }), { group: "giocatori", glyph: "⚽" });
  assert.equal(notificationKind({ title: "Espulso Bastoni", category: "risultati" }).glyph, "🟥");
  assert.equal(notificationKind({ title: "Esce Leao, entra Chiesa", category: "risultati" }).group, "giocatori");
});

test("«Formazioni ufficiali» e «Infortunio» dalle probabili formazioni stanno con i giocatori", () => {
  // Titoli di risultati.formazioni_ufficiali e risultati.infortunio v3 (backend/src/notifications/templates.py).
  assert.deepEqual(
    notificationKind({ title: "Formazioni ufficiali: Inter–Genoa", category: "risultati" }),
    { group: "giocatori", glyph: "📋" },
  );
  assert.deepEqual(notificationKind({ title: "Infortunio per A. Neri", category: "risultati" }), {
    group: "giocatori",
    glyph: "🩹",
  });
});

test("scambi, asta e formazione", () => {
  assert.equal(notificationKind({ title: "Giulia United ti propone uno scambio", category: "mercato" }).group, "scambi");
  assert.equal(notificationKind({ title: "Sei stato sorpassato su Y. Diouf", category: "mercato" }).group, "asta");
  assert.equal(notificationKind({ title: "Scadenza formazione in arrivo", category: "formazione" }).group, "formazione");
});

test("gli esiti degli svincolati stanno con l'asta, non con gli scambi", () => {
  for (const title of [
    "Svincolato aggiudicato",
    "Svincolato perso",
    "Spareggio svincolati aperto",
    "Spareggio svincolati annullato",
  ]) {
    assert.deepEqual(notificationKind({ title, category: "mercato" }), { group: "asta", glyph: "🔨" }, title);
  }
});

test("gli spareggi dell'asta a buste stanno con l'asta, non con gli scambi (QA 22→23/11)", () => {
  // Titoli di mercato.esito_busta (backend/src/notifications/templates.py), categoria «mercato».
  for (const title of ["Spareggio aperto", "Spareggio annullato"]) {
    assert.deepEqual(notificationKind({ title, category: "mercato" }), { group: "asta", glyph: "🔨" }, title);
  }
});

test("giorni", () => {
  const now = new Date(2026, 9, 20, 12, 0);
  assert.equal(notificationDayLabel(new Date(2026, 9, 20, 9, 0).toISOString(), now), "Oggi");
  assert.equal(notificationDayLabel(new Date(2026, 9, 19, 23, 0).toISOString(), now), "Ieri");
});

test("release 1.4: la nuova versione dell'app sta sotto «Sistema»", () => {
  assert.deepEqual(
    notificationKind({ title: "È disponibile la versione 1.4 dell'app", category: "sistema" }),
    { group: "sistema", glyph: "📲" },
  );
});

test("1.6: «Partite spostate: scegli cosa fare» sta con i turni, qualunque sia la categoria", () => {
  for (const category of ["formazione", "sistema", "risultati"] as const) {
    assert.deepEqual(notificationKind({ title: "Partite spostate: scegli cosa fare", category }), {
      group: "turni",
      glyph: "📅",
    });
  }
});
