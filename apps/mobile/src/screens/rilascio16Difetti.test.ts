import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { avatarInitialsText } from "../../../../packages/contracts/src/initials.ts";
import { avatarPhotoUsable, visibleAvatarSrc } from "../utils/avatarFallback.ts";

const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

describe("rilascio 1.6: avatar senza foto in Classifica e Home lega", () => {
  it("le iniziali o «?» ci sono sempre", () => {
    assert.equal(avatarInitialsText("QA Agente 8"), "QA");
    assert.equal(avatarInitialsText(""), "?");
    assert.equal(avatarInitialsText(null), "?");
  });

  it("una foto 0x0 o fallita non copre le iniziali", () => {
    assert.equal(avatarPhotoUsable({ width: 0, height: 0 }), false);
    assert.equal(avatarPhotoUsable({ width: 96, height: 96 }), true);
    assert.equal(avatarPhotoUsable(undefined), true);
    assert.equal(visibleAvatarSrc("https://x/a.png", "https://x/a.png"), null);
  });

  it("TeamAvatar: le iniziali non vengono mai tolte e la foto è trasparente finché non è caricata", () => {
    const source = read("../components/TeamAvatar.tsx");
    assert.match(source, /^\s*<InitialsAvatar name=\{name\} size=\{size\} \/>$/m);
    assert.ok(!/photoLoaded \? null/.test(source));
    assert.match(source, /opacity: photoLoaded \? 1 : 0/);
    assert.match(source, /avatarPhotoUsable\(/);
  });

  it("Classifica (podio e lista) e Home lega usano TeamAvatar col nome", () => {
    assert.equal((read("./StandingsScreen.tsx").match(/<TeamAvatar/g) ?? []).length, 2);
    assert.match(read("./LeagueHomeScreen.tsx"), /<TeamAvatar name=\{member\.displayName\}/);
  });
});

describe("rilascio 1.6: Scambi, Amministrazione, titolo Home lega", () => {
  it("Scambi: l'avatar usa il nome vero della squadra, non «La tua squadra»", () => {
    const source = read("./market/MarketTradeList.tsx");
    assert.match(source, /<InitialsAvatar name=\{realTeamName\(proposal\.proposerTeamId\)\}/);
    assert.ok(!/<InitialsAvatar name=\{teamNameFor/.test(source));
    assert.match(read("./MarketScreen.tsx"), /selfTeamName=\{team\?\.name\}/);
  });

  it("Amministrazione lega: l'esito di «Conferma calendario» si vede anche a calendario confermato", () => {
    const source = read("./LeagueAdminScreen.tsx");
    const confirmed = source.indexOf('calendar?.status === "confirmed" ? (');
    assert.ok(confirmed > 0);
    const block = source.slice(confirmed, source.indexOf("Calendario fantallenatori</Text>"));
    assert.match(block, /calendarSuccess \?/);
    assert.match(block, /testID="league-calendar-success"/);
  });

  it("Home lega: il titolo si riduce su una riga invece di spezzarsi a metà parola", () => {
    assert.match(read("./LeagueHomeScreen.tsx"), /\n\s+titleFit\n/);
    const container = read("../layout/PageContainer.tsx");
    assert.match(container, /numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0\.55/);
  });
});
