import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CARD_SHADOW, cardShadowFor } from "../theme/cardShadow.ts";
import { SV_COLORS } from "../theme/svColors.ts";
import { SCROLL_FADE_WIDTH_DP, scrollFadeState } from "./scrollFade.ts";

/**
 * Test «guardia» sulle 12 scelte di stile di Rosario (canvas «Scelte di stile», 2/12/2026) per
 * l'app: leggono i sorgenti, come `designFixesPass2.test.ts`. Ogni scelta ha il suo `describe`.
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("scelta 4: filtro, scheda e pillola selezionata con la sfumatura indaco → viola", () => {
  /** Ogni file qui sotto disegna un chip/scheda/pillola selezionata e deve metterci `GradientFill`. */
  const FILES_WITH_GRADIENT = [
    "components/ScreenTabs.tsx",
    "components/AthleteChooser.tsx",
    "components/DateTimeField.tsx",
    "components/match/MatchupLists.tsx",
    "auth/EmailAccessCard.tsx",
    "screens/NotificationsScreen.tsx",
    "screens/MatchdayScreen.tsx",
    "screens/FormationScreen.tsx",
    "screens/FixtureDetailScreen.tsx",
    "screens/MatchupDetailScreen.tsx",
    "screens/FeedbackScreen.tsx",
    "screens/market/MarketTradeList.tsx",
    "screens/market/MarketTradeCreateForm.tsx",
    "screens/roster/RosterFilledSummary.tsx",
    "screens/roster/RosterAdminManualCard.tsx",
    "screens/roster/RosterSectionTabs.tsx",
    "screens/admin/AdminFeedbackScreen.tsx",
    "screens/admin/AdminListoneScreen.tsx",
    "screens/admin/AdminMarketValueDetailCard.tsx",
    "screens/admin/AdminNotificationsScreen.tsx",
  ];

  it("i filtri, i tab e le pillole selezionate usano tutti lo stesso componente GradientFill", () => {
    for (const file of FILES_WITH_GRADIENT) {
      assert.ok(/<GradientFill\b/.test(read(file)), `${file} deve disegnare GradientFill sul selezionato`);
    }
  });

  it("gli stili del selezionato vengono dallo stile condiviso selectedChipStyle, non più dal brand pieno", () => {
    const styleFiles = [
      "screens/NotificationsScreen.tsx",
      "screens/MatchdayScreen.tsx",
      "screens/FormationScreen.tsx",
      "screens/roster/rosterStyles.ts",
      "market/marketUiStyles.ts",
      "admin/adminUiStyles.ts",
      "components/ScreenTabs.tsx",
      "screens/FeedbackScreen.tsx",
      "screens/admin/AdminFeedbackScreen.tsx",
      "screens/admin/AdminNotificationsScreen.tsx",
      "components/DateTimeField.tsx",
      "auth/EmailAccessCard.tsx",
    ];
    for (const file of styleFiles) {
      const text = read(file);
      assert.ok(/selectedChipStyle\(getActiveColorScheme\(\)\)/.test(text), `${file} usa selectedChipStyle`);
      assert.ok(
        !/(pillActive|chipSelected|chipActive|filterPillActive|pillOn|timeChipActive|tabSelected|segmentItemActive):\s*\{[^}]*backgroundColor:\s*colors\.brand\b/.test(text),
        `${file}: il selezionato non è più un fondo pieno colors.brand`,
      );
    }
  });

  it("GradientFill usa react-native-svg (nessuna dipendenza nativa nuova) e non riceve tocchi", () => {
    const fill = read("components/GradientFill.tsx");
    assert.ok(/from "react-native-svg"/.test(fill));
    assert.ok(/<LinearGradient/.test(fill));
    assert.ok(/pointerEvents="none"/.test(fill));
    assert.ok(/brandGradientFor\(getActiveColorScheme\(\)\)/.test(fill));
    const pkg = read("../package.json");
    assert.ok(!/expo-linear-gradient|react-native-linear-gradient/.test(pkg));
  });

  it("il selezionato non cambia altezza né area di tocco: niente bordo da 2, ScreenTabs tiene il suo padding di tocco", () => {
    const formation = read("screens/FormationScreen.tsx");
    assert.ok(!/chipActive:\s*\{[^}]*borderWidth:\s*2/.test(formation), "il chip della Formazione non si ingrandisce quando è scelto");
    const tabs = read("components/ScreenTabs.tsx");
    assert.ok(/scrollRowTouchInsets\(TAB_CHIP_HEIGHT_DP\)/.test(tabs));
    assert.ok(/hitSlop=\{HIT_SLOP_CHIP\}/.test(tabs));
  });
});

describe("scelta 5: schede con raggio 24 e ombra leggera uguali ovunque", () => {
  /** Schede (stili di contenitori a pagina) che prendono `cardShape()`: raggio e ombra dal token unico. */
  const CARD_FILES = [
    "admin/adminUiStyles.ts",
    "auth/EmailAccessCard.tsx",
    "components/CoachDirectoryPanel.tsx",
    "components/UiStatePanel.tsx",
    "market/marketUiStyles.ts",
    "screens/CoachProfileScreen.tsx",
    "screens/FaqScreen.tsx",
    "screens/FixtureDetailScreen.tsx",
    "screens/FormationScreen.tsx",
    "screens/LeagueHomeScreen.tsx",
    "screens/MatchdayScreen.tsx",
    "screens/MatchupDetailScreen.tsx",
    "screens/NotificationsScreen.tsx",
    "screens/ProfileScreen.tsx",
    "screens/ReceivedInvitesScreen.tsx",
    "screens/StandingsScreen.tsx",
    "screens/admin/AdminJobsScreen.tsx",
    "screens/admin/AdminNotificationsScreen.tsx",
    "screens/matchday/MatchdayH2HPanel.tsx",
    "screens/roster/rosterStyles.ts",
  ];

  it("il raggio delle schede è il token radius.xl (24) e lo stile viene da un solo posto", () => {
    const radius = read("../../../packages/ui/src/tokens/radius.ts");
    assert.ok(/xl:\s*24,/.test(radius), "radius.xl = 24");
    const style = read("theme/cardStyle.ts");
    assert.ok(/CARD_RADIUS = theme\.radius\.xl/.test(style));
    assert.ok(/cardShadowFor\(getActiveColorScheme\(\)\)/.test(style));
    for (const file of CARD_FILES) {
      const text = read(file);
      assert.ok(/\.\.\.cardShape\(\)/.test(text), `${file} usa cardShape()`);
      assert.ok(/from "(\.\.\/)+theme\/cardStyle"/.test(text), `${file} importa cardStyle`);
    }
  });

  it("le schede principali non hanno più raggi propri da 16 o 20: tutte e solo cardShape", () => {
    for (const [file, key] of [
      ["screens/FaqScreen.tsx", "card"],
      ["screens/FormationScreen.tsx", "startCard"],
      ["screens/FixtureDetailScreen.tsx", "section"],
      ["market/marketUiStyles.ts", "lotCard"],
      ["screens/NotificationsScreen.tsx", "card"],
    ] as const) {
      const text = read(file);
      const start = text.search(new RegExp(`(?<![\\w.])${key}:\\s*\\{`));
      assert.ok(start >= 0, `${file} ${key}`);
      const block = text.slice(start, text.indexOf("}", start));
      assert.ok(block.includes("...cardShape()"), `${file} ${key}`);
      assert.ok(!/borderRadius/.test(block), `${file} ${key} non ha un raggio suo`);
    }
  });

  it("ombra leggera: una per tema, con colore e opacità fissi (nessun numero sparso nei file)", () => {
    for (const scheme of ["light", "dark"] as const) {
      const shadow = cardShadowFor(scheme);
      assert.equal(shadow, CARD_SHADOW[scheme]);
      assert.ok(shadow.shadowOpacity > 0 && shadow.shadowOpacity <= 0.4, "leggera");
      assert.ok(shadow.shadowRadius >= 4 && shadow.shadowRadius <= 12);
      assert.equal(shadow.elevation, 2);
    }
    assert.ok(CARD_SHADOW.light.shadowOpacity < CARD_SHADOW.dark.shadowOpacity, "nel chiaro più tenue che nello scuro");
    for (const file of CARD_FILES) {
      assert.ok(!/shadowOpacity/.test(read(file)), `${file}: l'ombra delle schede viene solo da cardShadow.ts`);
    }
  });
});

describe("scelta 6: notifica non letta = pallino a sinistra, non più il bordo viola", () => {
  const screen = read("screens/NotificationsScreen.tsx");

  it("il pallino è 8 dp, nel colore d'accento del tema, e sta a sinistra dell'icona", () => {
    assert.ok(/UNREAD_DOT_SIZE_DP = 8;/.test(screen));
    assert.ok(/unreadDot:\s*\{[^}]*backgroundColor:\s*colors\.accent\b/.test(screen));
    assert.ok(!/#FF6B8A/i.test(screen), "niente rosa fisso");
    const slot = screen.indexOf("styles.unreadSlot");
    const glyph = screen.indexOf("styles.glyphBox");
    assert.ok(slot > 0 && glyph > slot, "il pallino viene prima dell'icona");
  });

  it("nessun bordo viola per le non lette; il lettore di schermo continua a sentire «non letta»", () => {
    assert.ok(!/cardUnread/.test(screen));
    assert.ok(!/borderColor:\s*colors\.accentSecondary/.test(screen));
    assert.ok(/non letta/.test(screen));
    assert.ok(/testID=\{`notification-unread-\$\{item\.id\}`\}/.test(screen), "il testID per i test automatici resta");
  });
});

describe("scelta 7: «S.V.» in grigio neutro, non più viola né rosso", () => {
  const rgb = (hex: string): [number, number, number] =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  const lum = (hex: string) => {
    const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = rgb(hex);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it("fondo e testo vengono dalla palette (slate500, onBrand) e fanno almeno 4,5:1", () => {
    const palette = read("../../../packages/ui/src/tokens/palette.ts");
    assert.ok(palette.includes(`slate500: "${SV_COLORS.background}"`), "fondo = slate500");
    assert.ok(palette.includes(`slate300: "${SV_COLORS.ring}"`), "anello = slate300");
    assert.ok(palette.includes(`onBrand: "${SV_COLORS.text}"`), "testo = onBrand");
    assert.ok(contrast(SV_COLORS.text, SV_COLORS.background) >= 4.5, `${contrast(SV_COLORS.text, SV_COLORS.background).toFixed(2)}:1`);
  });

  it("è grigio neutro: poca saturazione, niente rosso e niente viola", () => {
    const [r, g, b] = rgb(SV_COLORS.background);
    assert.ok(r <= b && g <= b && b - r < 80, "tinta fredda e spenta");
    assert.ok(!(r > 150 && g < 100), "non è rosso");
  });

  it("nessun viola o rosso fisso resta negli stili dell'S.V. (campo, elenchi, Formazione)", () => {
    for (const file of ["components/match/PitchView.tsx", "components/match/MatchupLists.tsx", "screens/formation/FormationParts.tsx"]) {
      const text = read(file);
      assert.ok(/SV_COLORS/.test(text), `${file} usa SV_COLORS`);
      assert.ok(!/#7c3aed|#a855f7|#c084fc|168,85,247|181,140,255/i.test(text), `${file}: niente viola fisso`);
    }
    const parts = read("screens/formation/FormationParts.tsx");
    assert.ok(/scorePillTextSv/.test(parts), "la pillola S.V. in Formazione ha il testo bianco, non il giallo del voto");
  });
});

describe("scelta 9: sfumatura sul bordo delle file di filtri che scorrono di lato", () => {
  it("scrollFadeState: nessuna sfumatura se il contenuto sta tutto, destra se c'è altro, sinistra solo dopo aver scorso", () => {
    // Contenuto più stretto o uguale al contenitore: niente.
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 300, offsetX: 0 }), { left: false, right: false });
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 360, offsetX: 0 }), { left: false, right: false });
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 361, offsetX: 0 }), { left: false, right: false }, "dentro la tolleranza");
    // Più largo, all'inizio: solo destra.
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 700, offsetX: 0 }), { left: false, right: true });
    // A metà: tutte e due.
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 700, offsetX: 120 }), { left: true, right: true });
    // In fondo (700 - 360 = 340): solo sinistra.
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 700, offsetX: 340 }), { left: true, right: false });
    // Rimbalzo oltre il bordo e valori strani: mai sfumature a vuoto.
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 700, offsetX: -30 }), { left: false, right: true });
    assert.deepEqual(scrollFadeState({ containerWidth: 360, contentWidth: 700, offsetX: 380 }), { left: true, right: false });
    assert.deepEqual(scrollFadeState({ containerWidth: 0, contentWidth: 700, offsetX: 0 }), { left: false, right: false }, "non ancora misurato");
    assert.deepEqual(scrollFadeState({ containerWidth: Number.NaN, contentWidth: 700, offsetX: 0 }), { left: false, right: false });
  });

  it("HScroll e ScreenTabs passano da FadedScroll; anche le altre file di filtri (Turni, Rosa, inserimento manuale)", () => {
    for (const file of [
      "components/HScroll.tsx",
      "components/ScreenTabs.tsx",
      "screens/MatchdayScreen.tsx",
      "screens/roster/RosterFilledSummary.tsx",
      "screens/roster/RosterAdminManualCard.tsx",
    ]) {
      const text = read(file);
      assert.ok(/<FadedScroll\b/.test(text), `${file} usa FadedScroll`);
      assert.ok(/import \{ FadedScroll \} from/.test(text), `${file} importa FadedScroll`);
    }
  });

  it("FadedScroll: la sfumatura sta sopra la riga e non riceve tocchi; non cambia altezza né area di tocco", () => {
    const fade = read("components/FadedScroll.tsx");
    assert.ok(/pointerEvents="none"/.test(fade), "non riceve tocchi");
    assert.ok(/scrollFadeState\(/.test(fade), "solo se il contenuto è più largo (logica pura)");
    assert.ok(/fade\.left \?/.test(fade) && /fade\.right \?/.test(fade));
    assert.ok(/from "react-native-svg"/.test(fade), "nessuna dipendenza nativa nuova");
    // I margini e il padding di tocco restano quelli di prima: `style` va al contenitore esterno, il contenuto alla ScrollView.
    assert.ok(/<View style=\{style\}>/.test(fade));
    assert.ok(/contentContainerStyle/.test(read("components/ScreenTabs.tsx")) && /tabTouch\.padding/.test(read("components/ScreenTabs.tsx")));
    assert.ok(/touch\.scroll/.test(read("components/HScroll.tsx")) && /touch\.content/.test(read("components/HScroll.tsx")));
    assert.ok(SCROLL_FADE_WIDTH_DP >= 16 && SCROLL_FADE_WIDTH_DP <= 40, "larga abbastanza da vedersi, non da coprire un chip");
  });
});
