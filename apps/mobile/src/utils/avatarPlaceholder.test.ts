import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
// L'app usa questi helper da `@fantappero/contracts`; i file non hanno import e si caricano dal sorgente.
import {
  AVATAR_COLORS,
  AVATAR_TEXT_COLOR,
  avatarColorForName,
} from "../../../../packages/contracts/src/avatarColor.ts";
import { avatarInitials } from "../../../../packages/contracts/src/initials.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function luminance(hex: string): number {
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("avatar senza immagine: iniziali e colore dal nome (scelta di stile 8)", () => {
  it("lo stesso nome ha sempre lo stesso colore e le stesse iniziali, anche con maiuscole e spazi diversi", () => {
    assert.equal(avatarColorForName("QA Agente 8"), avatarColorForName("  qa agente 8 "));
    assert.equal(avatarColorForName("Lega Amici"), avatarColorForName("Lega Amici"));
    assert.equal(avatarInitials("QA Agente 8"), "QA");
    assert.equal(avatarInitials("Lega Amici"), "LA");
    assert.equal(avatarInitials(""), "?");
    assert.equal(avatarColorForName(""), AVATAR_COLORS[AVATAR_COLORS.length - 1], "nome vuoto: grigio");
  });

  it("leghe con lo stesso inizio («QA-…») non hanno tutte lo stesso cerchio", () => {
    const leagues = ["QA-PREP-PARI", "QA-PREP-DISPARI", "QA-2026-11-25-2223-B", "QA-2026-11-26-0900-A", "QA-PREP-LIVE", "QA-PREP-ASTA"];
    const colors = new Set(leagues.map((name) => avatarColorForName(name)));
    assert.ok(colors.size >= 3, `solo ${colors.size} colori per ${leagues.length} leghe`);
  });

  it("ogni tinta fa almeno 4,5:1 con il testo bianco", () => {
    assert.equal(AVATAR_TEXT_COLOR, "#ffffff");
    for (const color of AVATAR_COLORS) {
      assert.ok(contrast(AVATAR_TEXT_COLOR, color) >= 4.5, `${color}: ${contrast(AVATAR_TEXT_COLOR, color).toFixed(2)}`);
    }
  });

  it("InitialsAvatar usa solo le funzioni condivise, senza colori propri", () => {
    const avatar = read("components/InitialsAvatar.tsx");
    assert.ok(/avatarColorForName\(name\)/.test(avatar));
    assert.ok(/avatarInitialsText\(name\)/.test(avatar), "due iniziali, la regola di sito e app");
    assert.ok(/AVATAR_TEXT_COLOR/.test(avatar));
    assert.ok(!/colors\.brand|#[0-9a-fA-F]{6}/.test(avatar), "nessun colore scritto a mano");
  });

  it("leghe, squadre, fantallenatori e partecipanti usano tutti InitialsAvatar (o il colore dal nome)", () => {
    for (const file of [
      "components/TeamAvatar.tsx",
      "components/CoachDirectoryPanel.tsx",
      "screens/ProfileScreen.tsx",
      "screens/CoachProfileScreen.tsx",
      "screens/LeagueAdminScreen.tsx",
      "screens/roster/RosterCreditsPanel.tsx",
      "screens/market/MarketTradeList.tsx",
      "screens/admin/AdminUsersScreen.tsx",
      "screens/admin/AdminNotificationsScreen.tsx",
      "screens/auction-live/LiveAuctionTable.tsx",
    ]) {
      assert.ok(/<InitialsAvatar\b/.test(read(file)), `${file} deve usare InitialsAvatar`);
    }
    const selector = read("components/LeagueSelector.tsx");
    assert.ok(/<InitialsAvatar name=\{league\.label\} size=\{38\} \/>/.test(selector), "il selettore usa il componente condiviso");
    assert.ok(!/avatarLetters|avatarInitials|avatarColorForName/.test(selector), "nessuna regola propria nel selettore");
    const team = read("components/TeamAvatar.tsx");
    assert.ok(!/colors\.brand|accentSecondary/.test(team), "niente più cerchio blu con anello viola");
    assert.ok(!/avatarColorForName/.test(team), "il colore viene solo da InitialsAvatar");
  });
});
