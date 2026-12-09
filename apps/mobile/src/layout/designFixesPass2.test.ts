import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  HIT_SLOP_CHIP,
  HIT_SLOP_ICON,
  HIT_SLOP_LINK,
  HIT_SLOP_NAME,
  HIT_SLOP_PILL,
  MIN_TOUCH_TARGET_DP,
  SCROLL_ROW_CHIP_MIN_HEIGHT_DP,
  hitSlopForSize,
  scrollRowChipHitSlop,
  scrollRowTouchInsets,
  scrollRowTouchStyles,
} from "./touchTarget.ts";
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

  it("le misure scelte portano le icone da 36 dp a 44 e i chip FERMI da 28 dp ad almeno 44 (nelle file che scorrono serve altro: vedi sotto)", () => {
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
    // «Chiudi» è un pulsante secondario vero (scelta di stile 3), alto 48 dp con spazio 44 (`closeButtonStyle`): niente hitSlop.
    assert.ok(/onPress=\{close\} style=\{styles\.closeButton\}/.test(card) && /closeButton: closeButtonStyle\(\)/.test(card), "«Chiudi» della scheda");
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
      assert.ok(/import \{ HIT_SLOP_CHIP(, scrollRow\w+)? \} from "[./]+\/layout\/touchTarget"/.test(read(file)), `${file}: import`);
    }
  });
});

/** Tutti i file `.tsx` sotto `src` (senza i test), con il percorso relativo a `src`. */
function sourceFiles(dir: string = fileURLToPath(new URL("..", import.meta.url)), base: string = dir): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const full = `${dir}${name}`;
    if (statSync(full).isDirectory()) {
      out.push(...sourceFiles(`${full}/`, base));
    } else if (name.endsWith(".tsx")) {
      out.push({ path: full.slice(base.length), text: readFileSync(full, "utf8") });
    }
  }
  return out;
}

describe("app: area di tocco nelle file che scorrono di lato (2/12: hitSlop lì non funziona)", () => {
  it("scrollRowTouchInsets: padding sopra e sotto + margine negativo uguale, tocco ≥ 44 dp", () => {
    // Tab alti 29 dp (Rosa / Asta / Scambi): 8 dp sopra e sotto → 45 dp.
    assert.deepEqual(scrollRowTouchInsets(29), { padding: 8, margin: -8 });
    // Chip di Turni alti 37 dp: 4 dp sopra e sotto → 45 dp.
    assert.deepEqual(scrollRowTouchInsets(37), { padding: 4, margin: -4 });
    assert.deepEqual(scrollRowTouchInsets(40), { padding: 2, margin: -2 });
    // Già a 44 dp o più: niente da aggiungere (e niente «-0»).
    for (const height of [44, 48, 100]) {
      const insets = scrollRowTouchInsets(height);
      assert.equal(insets.padding, 0);
      assert.ok(Object.is(insets.margin, 0), `${height}: margine 0, non -0`);
    }
  });

  it("per ogni altezza sotto 44 dp: la zona che risponde arriva a 44 e la pagina occupa lo spazio di prima", () => {
    for (let height = 16; height < MIN_TOUCH_TARGET_DP; height += 0.5) {
      const { padding, margin } = scrollRowTouchInsets(height);
      assert.ok(height + 2 * padding >= MIN_TOUCH_TARGET_DP, `${height}: tocco ${height + 2 * padding}`);
      assert.equal(margin, -padding, `${height}: margine uguale e contrario`);
      assert.equal(height + 2 * padding + 2 * margin, height, `${height}: l'ingombro sulla pagina non cambia`);
      assert.ok(padding <= Math.ceil((MIN_TOUCH_TARGET_DP - height) / 2), `${height}: non si aggiunge più del necessario`);
    }
  });

  it("senza altezza, o con un valore non valido, si parte dal caso più basso (28 dp → 8 dp di padding)", () => {
    assert.equal(SCROLL_ROW_CHIP_MIN_HEIGHT_DP, 28);
    assert.deepEqual(scrollRowTouchInsets(), { padding: 8, margin: -8 });
    assert.deepEqual(scrollRowTouchInsets(Number.NaN), { padding: 8, margin: -8 });
    assert.deepEqual(scrollRowTouchInsets(Number.POSITIVE_INFINITY), { padding: 8, margin: -8 });
  });

  it("scrollRowTouchStyles dà gli stili pronti: margini sul contenitore, padding sul contenuto", () => {
    assert.deepEqual(scrollRowTouchStyles(29), {
      scroll: { marginTop: -8, marginBottom: -8 },
      content: { paddingTop: 8, paddingBottom: 8 },
    });
    assert.deepEqual(scrollRowTouchStyles(44).scroll, { marginTop: 0, marginBottom: 0 });
  });

  it("ScreenTabs (tab Rosa/Asta/Scambi, alti 29 dp) usa padding + margine negativo, non solo hitSlop", () => {
    const tabs = read("../components/ScreenTabs.tsx");
    assert.ok(/import \{ HIT_SLOP_CHIP, scrollRowTouchInsets \} from "\.\.\/layout\/touchTarget"/.test(tabs));
    assert.ok(/const tabTouch = scrollRowTouchInsets\(TAB_CHIP_HEIGHT_DP\)/.test(tabs));
    assert.ok(/TAB_CHIP_HEIGHT_DP = 29/.test(tabs));
    assert.ok(/marginTop: tabTouch\.margin/.test(tabs), "margine negativo sopra");
    assert.ok(/marginBottom: spacing\.md \+ tabTouch\.margin/.test(tabs), "sotto resta lo spazio di prima (16 dp)");
    assert.ok(/paddingVertical: tabTouch\.padding/.test(tabs), "padding dentro il contenuto che scorre");
    assert.ok(/hitSlop=\{HIT_SLOP_CHIP\}/.test(tabs), "di lato resta l'allargamento");
    const sizes = scrollRowTouchInsets(29);
    assert.ok(29 + 2 * sizes.padding >= MIN_TOUCH_TARGET_DP);
  });

  it("HScroll (filtri di Notifiche, Turni, Formazione, Listone, Scambi…) ha lo stesso padding e margine, con l'altezza dei chip a scelta", () => {
    const hscroll = read("../components/HScroll.tsx");
    assert.ok(/import \{ scrollRowTouchStyles \} from "\.\.\/layout\/touchTarget"/.test(hscroll));
    assert.ok(/scrollRowTouchStyles\(chipHeight\)/.test(hscroll));
    assert.ok(/style=\{\[styles\.scroll, touch\.scroll\]\}/.test(hscroll));
    assert.ok(/contentContainerStyle=\{\[styles\.content, touch\.content\]\}/.test(hscroll));
    assert.ok(/chipHeight\?: number/.test(hscroll));
    // Il chip di Turni (35-37 dp) dà all'HScroll la sua altezza; senza, il caso più basso.
    const matchday = read("../screens/MatchdayScreen.tsx");
    assert.equal((matchday.match(/<HScroll [^>]*chipHeight=\{MATCHDAY_CHIP_HEIGHT_DP\}/g) ?? []).length, 2);
    assert.ok(/MATCHDAY_CHIP_HEIGHT_DP = 34/.test(matchday));
    assert.ok(34 + 2 * scrollRowTouchInsets(34).padding >= MIN_TOUCH_TARGET_DP);
  });

  it("le altre righe che scorrono (ore e minuti, squadre dell'inserimento manuale, filtri per ruolo della Rosa) hanno lo stesso schema", () => {
    const time = read("../components/DateTimeField.tsx");
    assert.equal((time.match(/style=\{timeRowTouch\.scroll\} contentContainerStyle=\{\[styles\.timeRow, timeRowTouch\.content\]\}/g) ?? []).length, 2);
    const manual = read("../screens/roster/RosterAdminManualCard.tsx");
    assert.ok(/style=\{teamPillsTouch\.scroll\}/.test(manual) && /teamPillsTouch\.content/.test(manual));
    const summary = read("../screens/roster/RosterFilledSummary.tsx");
    // Qui la riga aveva già 4 dp di aria sopra e sotto: il margine negativo ne tiene conto.
    assert.ok(/marginVertical: roleFilterTouch\.margin \+ ROLE_FILTER_ROW_SPACE_DP/.test(summary));
    assert.ok(/paddingVertical: roleFilterTouch\.padding/.test(summary));
    assert.equal(34 + 2 * scrollRowTouchInsets(34).padding >= MIN_TOUCH_TARGET_DP, true);
  });

  it("nessuna ScrollView orizzontale resta senza padding di tocco: tutte usano HScroll, ScreenTabs o scrollRowTouch*", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      let from = 0;
      for (;;) {
        const start = file.text.indexOf("<ScrollView", from);
        if (start < 0) break;
        from = start + 1;
        // L'apertura del tag: fino al primo «>» che chiude le proprietà (non quello di «=>»).
        const head = file.text.slice(start, start + 700).split(/\n\s*>\s*\n|\s>\n/)[0] ?? "";
        if (!/\shorizontal\b/.test(head)) continue;
        const ok = /scrollRowTouch|Touch\.scroll|chipScroll|timeRowTouch|teamPillsTouch|roleFilterTouch/.test(head) || file.path.endsWith("HScroll.tsx") || file.path.endsWith("ScreenTabs.tsx") || file.path.endsWith("FadedScroll.tsx");
        if (!ok) offenders.push(`${file.path}: ${head.split("\n")[0]}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it("scrollRowChipHitSlop: il chip allarga il tocco in verticale quanto il padding del contenitore (non oltre, sarebbe tagliato)", () => {
    for (const height of [28, 29, 34, 37, 40]) {
      const slop = scrollRowChipHitSlop(height);
      const { padding } = scrollRowTouchInsets(height);
      assert.equal(slop.top, padding);
      assert.equal(slop.bottom, padding);
      assert.deepEqual([slop.left, slop.right], [4, 4]);
      assert.ok(height + slop.top + slop.bottom >= MIN_TOUCH_TARGET_DP, `${height}: tocco ${height + slop.top + slop.bottom}`);
    }
    // Senza altezza si parte dal caso più basso: gli 8 dp di HIT_SLOP_CHIP bastano.
    assert.deepEqual(scrollRowChipHitSlop(), { top: 8, bottom: 8, left: 4, right: 4 });
    assert.equal(scrollRowChipHitSlop().top, HIT_SLOP_CHIP.top);
  });

  it("il padding da solo non basta: ogni chip dentro una riga che scorre ha anche il suo hitSlop", () => {
    // Il padding del contenitore evita il taglio dei tocchi, ma a riceverli deve essere il chip.
    const missing: string[] = [];
    for (const file of sourceFiles()) {
      for (const match of file.text.matchAll(/<(HScroll|ScrollView|FadedScroll)\b([^>]*?)>([\s\S]*?)<\/\1>/g)) {
        const [, tag, head, body] = match;
        if (tag === "ScrollView" && !/\bhorizontal\b/.test(head ?? "")) continue;
        const pressables = (body?.match(/<Pressable\b/g) ?? []).length;
        const slops = (body?.match(/hitSlop=/g) ?? []).length;
        if (pressables > slops) {
          const line = file.text.slice(0, match.index).split("\n").length;
          missing.push(`${file.path}:${line} (${pressables} chip, ${slops} hitSlop)`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  it("l'unica eccezione, i tab delle competizioni di Turni, ha già 4 dp di padding fra i chip da 36 e il bordo: 44 dp", () => {
    const matchday = read("../screens/MatchdayScreen.tsx");
    assert.ok(/chipScroll: \{[^}]*paddingVertical: spacing\.xs/s.test(matchday));
    assert.ok(36 + 2 * 4 >= MIN_TOUCH_TARGET_DP);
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
