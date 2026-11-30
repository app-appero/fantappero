import assert from "node:assert/strict";
import test from "node:test";
import { movesBadgeLabel, movesBadgeTone, movesBadgeValue } from "./movesBadge.ts";

test("tono: neutro, ambra a una dalla fine, rosso a mosse finite", () => {
  assert.equal(movesBadgeTone(0, 3), "neutral");
  assert.equal(movesBadgeTone(1, 3), "neutral");
  assert.equal(movesBadgeTone(2, 3), "warning");
  assert.equal(movesBadgeTone(3, 3), "danger");
  assert.equal(movesBadgeTone(3, 5), "neutral");
  assert.equal(movesBadgeTone(4, 5), "warning");
  assert.equal(movesBadgeTone(5, 5), "danger");
});

test("etichetta per screen reader", () => {
  assert.equal(movesBadgeLabel(2, 3), "2 mosse usate su 3");
  assert.equal(movesBadgeLabel(1, 3), "1 mossa usata su 3");
  assert.equal(movesBadgeLabel(0, 3), "0 mosse usate su 3");
});

test("valore assente se turno non iniziato o dati mancanti", () => {
  assert.equal(movesBadgeValue(null, 3), null);
  assert.equal(movesBadgeValue(1, undefined), null);
  assert.deepEqual(movesBadgeValue(5, 3), { used: 3, max: 3 });
});
