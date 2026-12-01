import assert from "node:assert/strict";
import { test } from "node:test";
import { FIXTURE_FOCUS_LINEUPS, lineupsScrollY } from "./fixtureFocus.ts";

test("lo scorrimento alle formazioni somma la colonna e il blocco, con un piccolo margine sopra", () => {
  assert.equal(FIXTURE_FOCUS_LINEUPS, "formazioni");
  assert.equal(lineupsScrollY(60, 240), 292);
  assert.equal(lineupsScrollY(0, 4), 0);
  assert.equal(lineupsScrollY(10.4, 100.3), 103);
});

test("la schermata della partita usa lo scorrimento da notifica sul blocco delle formazioni", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const source = readFileSync(fileURLToPath(new URL("./FixtureDetailScreen.tsx", import.meta.url)), "utf8");
  assert.match(source, /scrollRef=\{pageScrollRef\}/);
  assert.match(source, /testID="fixture-lineups"/);
  assert.match(source, /scrollToLineups\(event\.nativeEvent\.layout\.y\)/);
  assert.match(source, /lineupsScrollY\(stackY, lineupsYInStack\.current\)/);
});
