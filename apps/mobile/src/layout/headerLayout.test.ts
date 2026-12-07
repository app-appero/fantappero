import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { HEADER_STACK_LEAGUE_BELOW_DP, shouldStackLeagueSelector } from "./headerLayout.ts";

describe("selettore della lega nell'intestazione sui telefoni stretti (1/12)", () => {
  it("sotto 380 dp (360, 375) va su una seconda riga; da 380 dp (390, 393, 411) resta accanto alle icone", () => {
    assert.equal(HEADER_STACK_LEAGUE_BELOW_DP, 380);
    for (const width of [320, 360, 375, 379]) {
      assert.equal(shouldStackLeagueSelector(width), true, `${width} dp`);
    }
    for (const width of [380, 390, 393, 411, 412, 430, 600, 1024]) {
      assert.equal(shouldStackLeagueSelector(width), false, `${width} dp`);
    }
  });

  it("una larghezza non ancora nota non cambia la disposizione", () => {
    assert.equal(shouldStackLeagueSelector(0), false);
  });

  it("dal 7/12 l'intestazione sta su una riga: la lega è un bottone tondo con le iniziali, mai su una seconda riga", () => {
    const source = readFileSync(fileURLToPath(new URL("./AppHeader.tsx", import.meta.url)), "utf8");
    assert.doesNotMatch(source, /"header-league-row"/);
    assert.match(source, /<LeagueSelector[\s\S]*?\bcompact\b[\s\S]*?\/>/);
    // Il bottone della lega viene prima del profilo e del campanello.
    assert.ok(source.indexOf("{leagueControl}") < source.indexOf("header-profile-button"));
  });
});

describe("selettore della lega a tutta riga quando va sulla seconda riga (2/12)", () => {
  const header = readFileSync(fileURLToPath(new URL("./AppHeader.tsx", import.meta.url)), "utf8");
  const selector = readFileSync(fileURLToPath(new URL("../components/LeagueSelector.tsx", import.meta.url)), "utf8");

  it("AppHeader usa il bottone compatto (iniziali e pallino di stato), che apre la stessa finestra delle leghe", () => {
    assert.match(header, /<LeagueSelector[\s\S]*?\bcompact\b[\s\S]*?\/>/);
    assert.match(selector, /compact\?: boolean;/);
    assert.match(selector, /<InitialsAvatar name=\{current\?\.label \?\? placeholder\} size=\{36\} \/>/);
  });

  it("LeagueSelector ha la prop fullWidth (spenta di serie) e toglie il tetto dei 220 dp", () => {
    assert.match(selector, /fullWidth\?: boolean;/);
    assert.match(selector, /fullWidth = false,/);
    // Di serie la pillola resta con il tetto di 220 dp (da 380 dp in su il selettore sta accanto alle icone).
    assert.match(selector, /pill: \{[^}]*maxWidth: 220/);
    // A tutta riga: il contenitore cresce, la pillola va a 100% e il nome spinge la freccia a destra.
    assert.match(selector, /style=\{\[styles\.wrapper, fullWidth && styles\.wrapperFull\]\}/);
    assert.match(selector, /style=\{\[styles\.pill, fullWidth && styles\.pillFull\]\}/);
    assert.match(selector, /style=\{\[styles\.pillLabel, fullWidth && styles\.pillLabelFull\]\}/);
    assert.match(selector, /wrapperFull: \{[^}]*flexGrow: 1/);
    assert.match(selector, /pillFull: \{[^}]*maxWidth: "100%"[^}]*alignSelf: "stretch"/);
    assert.match(selector, /pillLabelFull: \{[^}]*flexGrow: 1/);
  });

  it("senza fullWidth l'aspetto è quello di prima: nessun altro stile cambia", () => {
    assert.ok(!/fullWidth\s*\?/.test(selector.replace("fullWidth?: boolean;", "")), "nessuna ramificazione oltre agli stili");
    // Il tocco della pillola resta allargato a 44 dp (HIT_SLOP_PILL).
    assert.match(selector, /hitSlop=\{HIT_SLOP_PILL\}/);
  });
});
