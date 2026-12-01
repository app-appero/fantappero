import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { HIT_SLOP_CHIP, HIT_SLOP_ICON, HIT_SLOP_LINK, HIT_SLOP_NAME, HIT_SLOP_PILL, MIN_TOUCH_TARGET_DP, hitSlopForSize } from "./touchTarget.ts";
import { KEYBOARD_FIELD_MARGIN_DP, keyboardBottomInset, keyboardScrollDelta } from "./keyboardScroll.ts";
import { SWITCH_OFF_TRACK_LIGHT, switchTrackColors } from "../theme/switchColors.ts";
import {
  STANDING_PODIUM_FIRST_RANK_COLORS,
  standingPodiumFirstRankColor,
  standingRecordColors,
} from "../leagues/standingRecordColors.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function rgb(hex: string): [number, number, number] {
  const v = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number];
}
function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const LIGHT_BACKGROUNDS = ["#ffffff", "#f4f6fb", "#e8eef2"];

describe("app: contrasti del secondo giro dell'agente design (1/12)", () => {
  it("«1°» del podio: oro scuro nel tema chiaro (almeno 4,5:1), lo stesso oro di prima nello scuro", () => {
    assert.equal(standingPodiumFirstRankColor("dark"), "#ffd23f");
    assert.equal(standingPodiumFirstRankColor("light"), STANDING_PODIUM_FIRST_RANK_COLORS.light);
    for (const bg of LIGHT_BACKGROUNDS) {
      assert.ok(contrast(standingPodiumFirstRankColor("light"), bg) >= 4.5, `1° su ${bg}`);
    }
    const screen = read("../screens/StandingsScreen.tsx");
    assert.ok(!/#ffd23f/i.test(screen), "StandingsScreen non deve più avere l'oro fisso");
    assert.ok(/standingPodiumFirstRankColor\(getActiveColorScheme\(\)\)/.test(screen));
  });

  it("verde del tema chiaro (success600): almeno 4,5:1 sui fondi chiari, anche sul velo della scheda «tu»", () => {
    const palette = read("../../../../packages/ui/src/tokens/palette.ts");
    const green = /success600:\s*"(#[0-9a-fA-F]{6})"/.exec(palette)?.[1];
    assert.ok(green, "success600 in palette.ts");
    for (const bg of [...LIGHT_BACKGROUNDS, "#e6e9fb"]) {
      assert.ok(contrast(green!, bg) >= 4.5, `${green} su ${bg}`);
    }
    // Lo stesso verde del sito (tokens.css, tema chiaro).
    const css = read("../../../../packages/ui/src/css/tokens.css");
    assert.ok(css.includes(`--fa-success-600: ${green};`), "tokens.css allineato a palette.ts");
  });

  it("Movimenti crediti: «+» e «−» prendono i colori vinto/perso del tema, non più rosa e verde fissi", () => {
    const section = read("../screens/roster/RosterHistorySection.tsx");
    assert.ok(!/#34D399|#FF6B8A/i.test(section));
    assert.ok(/standingRecordColors\(getActiveColorScheme\(\)\)/.test(section));
    for (const bg of LIGHT_BACKGROUNDS) {
      assert.ok(contrast(standingRecordColors("light").won, bg) >= 4.5);
      assert.ok(contrast(standingRecordColors("light").lost, bg) >= 4.5);
    }
  });

  it("interruttore spento nel tema chiaro: almeno 3:1 sul bianco; nel tema scuro resta il bordo", () => {
    assert.ok(contrast(SWITCH_OFF_TRACK_LIGHT, "#ffffff") >= 3);
    const light = switchTrackColors("light", { border: "#d3dde4" }, "#4f5cf5");
    assert.deepEqual(light, { true: "#4f5cf5", false: SWITCH_OFF_TRACK_LIGHT });
    const dark = switchTrackColors("dark", { border: "#123456" }, "#4f5cf5");
    assert.deepEqual(dark, { true: "#4f5cf5", false: "#123456" });
  });

  it("tutti gli interruttori usano l'helper (nessun fondo spento = colore dei bordi)", () => {
    for (const file of [
      "../components/NotificationEventSettings.tsx",
      "../screens/CreateLeagueScreen.tsx",
      "../screens/admin/AdminJobsScreen.tsx",
      "../screens/admin/AdminNotificationsScreen.tsx",
    ]) {
      const source = read(file);
      assert.ok(!/trackColor=\{\{/.test(source), `${file}: trackColor scritto a mano`);
      assert.ok(/trackColor=\{switchTrackColors\(/.test(source), `${file}: manca switchTrackColors`);
    }
  });

  it("«Mancano giocatori» (avviso informativo): l'icona usa il colore pieno dell'avviso, non quello attenuato", () => {
    const source = read("../market/TradeShortfall.tsx");
    assert.ok(/iconInfo: \{ color: colors\.warning \}/.test(source));
    assert.ok(!/iconInfo: \{ color: colors\.warningMuted \}/.test(source));
  });
});

describe("app: area di tocco di almeno 44 dp (secondo giro dell'agente design, 1/12)", () => {
  it("hitSlopForSize allarga solo ciò che è sotto 44 dp", () => {
    assert.equal(hitSlopForSize(36), 4);
    assert.equal(hitSlopForSize(40), 2);
    assert.equal(hitSlopForSize(44), 0);
    assert.equal(hitSlopForSize(60), 0);
    assert.equal(hitSlopForSize(Number.NaN), 0);
  });

  it("le misure scelte portano le icone da 36 dp a 44 e i chip da 28 dp ad almeno 44", () => {
    assert.ok(36 + HIT_SLOP_ICON.top + HIT_SLOP_ICON.bottom >= MIN_TOUCH_TARGET_DP);
    assert.ok(36 + HIT_SLOP_ICON.left + HIT_SLOP_ICON.right >= MIN_TOUCH_TARGET_DP);
    assert.ok(28 + HIT_SLOP_CHIP.top + HIT_SLOP_CHIP.bottom >= MIN_TOUCH_TARGET_DP);
    assert.ok(40 + HIT_SLOP_PILL.top + HIT_SLOP_PILL.bottom >= MIN_TOUCH_TARGET_DP);
    assert.ok(HIT_SLOP_LINK.top > 0 && HIT_SLOP_NAME.top > 0);
  });

  it("intestazione, schede, filtri, nomi dei calciatori e «Chiudi» usano l'area di tocco allargata", () => {
    const header = read("./AppHeader.tsx");
    assert.ok((header.match(/hitSlop=\{HIT_SLOP_ICON\}/g) ?? []).length >= 3, "profilo, campanello e «+»");
    assert.ok(/hitSlop=\{HIT_SLOP_CHIP\}/.test(header), "logo");
    assert.ok(/hitSlop=\{HIT_SLOP_PILL\}/.test(read("../components/LeagueSelector.tsx")), "selettore lega");
    assert.ok(/hitSlop=\{HIT_SLOP_CHIP\}/.test(read("../components/ScreenTabs.tsx")), "tab del Mercato e dell'Asta");
    assert.ok(/hitSlop=\{HIT_SLOP_CHIP\}/.test(read("../screens/NotificationsScreen.tsx")), "filtri Notifiche");
    const card = read("../athletes/AthleteCard.tsx");
    assert.ok(/hitSlop=\{HIT_SLOP_NAME\}/.test(card), "nome del calciatore");
    assert.ok(/onPress=\{close\} hitSlop=\{HIT_SLOP_LINK\}/.test(card), "«Chiudi» della scheda");
  });

  it("ogni pulsante a pillola o scheda delle schermate ha l'area di tocco allargata", () => {
    const files = [
      "../components/match/MatchupLists.tsx",
      "../components/AthleteChooser.tsx",
      "../screens/MatchdayScreen.tsx",
      "../screens/FormationScreen.tsx",
      "../screens/FixtureDetailScreen.tsx",
      "../screens/FeedbackScreen.tsx",
      "../screens/formation/FormationParts.tsx",
      "../screens/market/MarketTradeCreateForm.tsx",
      "../screens/roster/RosterFilledSummary.tsx",
    ];
    for (const file of files) {
      assert.ok(/hitSlop=\{HIT_SLOP_CHIP\}/.test(read(file)), file);
      assert.ok(/import \{ HIT_SLOP_CHIP \} from "[./]+\/layout\/touchTarget"/.test(read(file)), `${file}: import`);
    }
  });
});

describe("app: la tastiera non copre più il campo che si sta scrivendo (secondo giro, 1/12)", () => {
  it("keyboardScrollDelta: scorre solo se il campo (con un po' d'aria) finisce sotto la tastiera", () => {
    assert.equal(keyboardScrollDelta(300, 600), 0);
    assert.equal(keyboardScrollDelta(600 - KEYBOARD_FIELD_MARGIN_DP, 600), 0);
    assert.equal(keyboardScrollDelta(700, 600), 700 + KEYBOARD_FIELD_MARGIN_DP - 600);
    assert.equal(keyboardScrollDelta(Number.NaN, 600), 0);
    assert.equal(keyboardScrollDelta(700, Number.POSITIVE_INFINITY), 0);
  });

  it("keyboardBottomInset: altezza della tastiera, mai negativa", () => {
    assert.equal(keyboardBottomInset(0), 0);
    assert.equal(keyboardBottomInset(-5), 0);
    assert.equal(keyboardBottomInset(312.4), 313);
  });

  it("PageContainer ascolta la tastiera, aggiunge spazio in fondo e porta il campo sopra la tastiera", () => {
    const page = read("./PageContainer.tsx");
    assert.ok(/Keyboard\.addListener\("keyboardDidShow"/.test(page));
    assert.ok(/Keyboard\.addListener\("keyboardDidHide"/.test(page));
    assert.ok(/keyboardScrollDelta\(/.test(page) && /scrollTo\(/.test(page));
    assert.ok(/currentlyFocusedInput/.test(page));
    assert.ok(/keyboardInset > 0/.test(page));
    // Gli schermi che passano `scrollRef` (Profilo) continuano a riceverlo.
    assert.ok(/forwardedRef/.test(page));
  });
});
