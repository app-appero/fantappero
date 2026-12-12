import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CARD_SHADOW, cardShadowFor } from "../theme/cardShadow.ts";
import { SV_COLORS } from "../theme/svColors.ts";
import { SCROLL_FADE_WIDTH_DP, scrollFadeState } from "./scrollFade.ts";
import { MOBILE_ADMIN_NAV_ITEMS, MOBILE_DRAWER_NAV_ITEMS } from "../navigation/navConfig.ts";
import { adminBreadcrumb } from "../navigation/adminScreens.ts";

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

  it("GradientFill copre tutto il riquadro, padding compreso: guscio assoluto e Svg al 100% dentro (11/12)", () => {
    const fill = read("components/GradientFill.tsx");
    // L'Svg assoluto al 100% su Android si fermava all'area interna: rettangolo più piccolo.
    assert.ok(!/<Svg[^>]*absoluteFill/.test(fill), "l'Svg non deve essere lui stesso assoluto");
    assert.ok(/fill: \{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, padding: 0 \}/.test(fill));
    assert.ok(/<View style=\{styles\.fill\} pointerEvents="none"/.test(fill));
    assert.ok(/<Svg width="100%" height="100%"/.test(fill));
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

describe("scelta 3: tre soli tipi di pulsante (principale, secondario, pericolo), alti almeno 44 dp", () => {
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const paletteValue = (name: string) =>
    new RegExp(`${name}:\\s*"(#[0-9a-fA-F]{6})"`).exec(read("../../../packages/ui/src/tokens/palette.ts"))![1]!;

  it("il rosso del pericolo (testo e bordo) fa almeno 4,5:1: dangerMuted nello scuro, danger nel chiaro", () => {
    const schemes = read("../../../packages/ui/src/tokens/colorSchemes.ts");
    assert.ok(/dangerMuted: palette\.danger400/.test(schemes), "scuro: dangerMuted = danger400");
    assert.ok(/danger: palette\.danger600/.test(schemes), "chiaro: danger = danger600");
    for (const bg of [paletteValue("pitch800"), paletteValue("pitch700"), paletteValue("pitch900")]) {
      assert.ok(ratio(paletteValue("danger400"), bg) >= 4.5, `scuro su ${bg}`);
    }
    for (const bg of ["#ffffff", paletteValue("cloud50"), paletteValue("cloud100")]) {
      assert.ok(ratio(paletteValue("danger600"), bg) >= 4.5, `chiaro su ${bg}`);
    }
    const style = read("theme/buttonStyle.ts");
    assert.ok(/getActiveColorScheme\(\) === "light" \? colors\.danger : colors\.dangerMuted/.test(style));
    assert.ok(/BUTTON_MIN_HEIGHT_DP = 44/.test(style));
  });

  it("«Elimina», «Ritira proposta» ed «Elimina il mio account» usano lo stile pericolo unico", () => {
    for (const [file, text] of [
      ["screens/admin/AdminLeaguesScreen.tsx", ">\n                    {deletingId === league.id ? \"Eliminazione…\" : \"Elimina\"}"],
      ["screens/admin/AdminUsersScreen.tsx", "Elimina e lista nera"],
      ["screens/admin/AdminFeedbackScreen.tsx", "Elimina</Text>"],
      ["screens/ProfileScreen.tsx", "Elimina il mio account"],
      ["screens/LeagueAdminScreen.tsx", "Elimina lega</Text>"],
      ["screens/market/MarketTradeList.tsx", "Ritira proposta"],
    ] as const) {
      const source = read(file);
      const hits: number[] = [];
      for (let at = source.indexOf(text); at >= 0; at = source.indexOf(text, at + 1)) hits.push(at);
      assert.ok(hits.length > 0, `${file}: «${text.trim()}»`);
      const red = hits.some((at) => /<Text style=\{[\w.]*[dD]anger\w*\}[^<]*$/.test(source.slice(Math.max(0, at - 160), at)));
      assert.ok(red, `${file}: l'etichetta è rossa (stile *danger*)`);
    }
    assert.ok(/dangerButton: dangerButtonStyle\(\)/.test(read("admin/adminUiStyles.ts")));
    assert.ok(/dangerButton: dangerButtonStyle\(\)/.test(read("market/marketUiStyles.ts")));
    assert.ok(/danger: \{ \.\.\.dangerButtonStyle\(\)/.test(read("components/ConfirmDialog.tsx")));
    // Niente più «Elimina» pieno e rosso diverso dagli altri nell'Admin della segnalazione.
    const feedback = read("screens/admin/AdminFeedbackScreen.tsx");
    assert.ok(!/dangerSolid/.test(feedback), "un solo stile pericolo");
    // La proposta ritirata tiene il suo testID e il suo comportamento.
    assert.ok(/testID=\{`market-trade-cancel-\$\{proposal\.id\}`\}/.test(read("screens/market/MarketTradeList.tsx")));
  });

  it("«Chiudi», «Esci» e «Cambia foto» sono pulsanti veri (secondario), non testo semplice", () => {
    const drawer = read("components/AppDrawer.tsx");
    // «Chiudi» ed «Esci» partono dallo stile secondario (alti 48 dp, spazio 44: `closeButtonStyle`, vedi `closeExitButtons.test.ts`).
    assert.ok(/closeBtn: closeButtonStyle\(\)/.test(drawer));
    assert.ok(/logoutBtn: closeButtonStyle\(\)/.test(drawer));
    assert.ok(/linkButton: \{ \.\.\.closeButtonStyle\(\)/.test(read("layout/AppHeader.tsx")));
    assert.ok(/closeButton: closeButtonStyle\(\)/.test(read("athletes/AthleteCard.tsx")));
    assert.ok(/creditsButton: secondaryButtonStyle\(\)/.test(read("screens/roster/rosterStyles.ts")));
    assert.ok(/creditsCloseButton: closeButtonStyle\(\)/.test(read("screens/roster/rosterStyles.ts")));
    assert.ok(/dialogGhost: \{ \.\.\.secondaryButtonStyle\(\)/.test(read("screens/LeagueAdminScreen.tsx")));
    // «Cambia foto» (il caricamento dell'avatar) era già un pulsante secondario con bordo.
    const profile = read("screens/ProfileScreen.tsx");
    assert.ok(/style=\{\[styles\.secondaryButton, avatarBusy && styles\.disabled\]\}/.test(profile));
  });

  it("AppButton: tre varianti, sfumatura sul principale, alto almeno 44 dp", () => {
    const button = read("components/AppButton.tsx");
    assert.ok(/AppButtonVariant = "primary" \| "secondary" \| "danger"/.test(button));
    assert.ok(/variant === "primary" \? <GradientFill \/>/.test(button));
    assert.ok(/accessibilityRole="button"/.test(button));
    const style = read("theme/buttonStyle.ts");
    assert.equal((style.match(/minHeight: BUTTON_MIN_HEIGHT_DP/g) ?? []).length, 1, "la base di tutti e tre");
  });

  it("ogni pulsante dichiarato a mano ha un'altezza di almeno 44 dp (o ha l'area di tocco allargata)", () => {
    // Eccezioni note: icone tonde da 36 dp con hitSlop (36 + 4 + 4 = 44), il logo, i segmenti e le righe di scelta.
    const EXCEPTIONS = new Set([
      "layout/AppHeader.tsx:profileButton",
      "layout/AppHeader.tsx:addLeagueButton",
      "layout/AppHeader.tsx:brandButton",
      "layout/AppHeader.tsx:brandButtonApp",
      "screens/MatchupDetailScreen.tsx:viewButton",
      "market/TradeReplacementSheet.tsx:roleButton",
      "components/AppUpdateBanner.tsx:primary",
      "components/AppUpdateBanner.tsx:secondary",
      "screens/FormationScreen.tsx:startButtonPrimary",
    ]);
    const files = [
      "admin/adminUiStyles.ts",
      "auth/authFormStyles.ts",
      "components/AdminBackBar.tsx",
      "components/AppUpdateBanner.tsx",
      "components/CalendarActionDialog.tsx",
      "components/CoachDirectoryPanel.tsx",
      "components/ConfirmDialog.tsx",
      "components/DateTimeField.tsx",
      "components/ImpersonationBanner.tsx",
      "components/LeagueSelector.tsx",
      "components/NotificationEventSettings.tsx",
      "layout/AppHeader.tsx",
      "market/TradeReplacementSheet.tsx",
      "market/TradeShortfall.tsx",
      "market/marketUiStyles.ts",
      "screens/CoachProfileScreen.tsx",
      "screens/CreateLeagueScreen.tsx",
      "screens/FormationScreen.tsx",
      "screens/JoinLeagueScreen.tsx",
      "screens/LeagueAdminScreen.tsx",
      "screens/LeagueHomeScreen.tsx",
      "screens/MatchdayScreen.tsx",
      "screens/MatchupDetailScreen.tsx",
      "screens/NotificationsScreen.tsx",
      "screens/ProfileScreen.tsx",
      "screens/ReceivedInvitesScreen.tsx",
      "screens/StandingsScreen.tsx",
      "screens/admin/AdminFeedbackScreen.tsx",
      "screens/admin/AdminListoneRoles.tsx",
      "screens/admin/AdminListoneScreen.tsx",
      "screens/matchday/MatchdayH2HPanel.tsx",
      "screens/roster/rosterStyles.ts",
    ];
    const low: string[] = [];
    for (const file of files) {
      const text = read(file);
      for (const match of text.matchAll(/\n[ \t]*((?:\w*[bB]utton\w*|primary\w*|secondary\w*|danger\w*|ghost\w*)):\s*(\{|\w+Style\(\))/g)) {
        const key = match[1]!;
        if (/Label|Disabled|Busy|Active|Glyph/.test(key)) continue;
        if (EXCEPTIONS.has(`${file}:${key}`)) continue;
        if (match[2] !== "{") continue; // `...Style()` condiviso: alto 44 per costruzione
        let depth = 0;
        let end = (match.index ?? 0) + match[0].length - 1;
        for (; end < text.length; end += 1) {
          if (text[end] === "{") depth += 1;
          else if (text[end] === "}") {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        const body = text.slice((match.index ?? 0) + match[0].length, end);
        if (/\.\.\.(primary|secondary|danger|close)ButtonStyle\(\)/.test(body)) continue;
        const heights = [...body.matchAll(/(?:minHeight|height):\s*(\d+)/g)].map((entry) => Number(entry[1]));
        if (!heights.some((value) => value >= 44)) low.push(`${file}:${key}`);
      }
    }
    assert.deepEqual(low, []);
  });
});

describe("scelta 1: ogni voce di menù ha un'icona propria, mai la stessa per voci diverse", () => {
  const icons = read("navigation/NavIcons.tsx");
  const mapBody = /NAV_ICON_MAP: Record<string, FeatherName> = \{([\s\S]*?)\n\};/.exec(icons)?.[1] ?? "";
  const entries = [...mapBody.matchAll(/^\s*"?([\w-]+)"?:\s*"([\w-]+)",?\s*(?:\/\/.*)?$/gm)].map((m) => [m[1]!, m[2]!] as const);

  it("nessun nome di icona compare per due voci diverse (Lega/Classifica, Turni/Formazione, Fantallenatori/Inviti…)", () => {
    assert.ok(entries.length >= 20, `lette ${entries.length} icone`);
    const seen = new Map<string, string>();
    const repeated: string[] = [];
    for (const [id, icon] of entries) {
      const first = seen.get(icon);
      if (first) repeated.push(`${icon}: ${first} e ${id}`);
      else seen.set(icon, id);
    }
    assert.deepEqual(repeated, []);
  });

  it("ogni voce del menù dell'app e del pannello ha la sua icona, e anche «Notifiche» e «Torna all'app»", () => {
    const ids = new Set(entries.map(([id]) => id));
    for (const item of [...MOBILE_DRAWER_NAV_ITEMS, ...MOBILE_ADMIN_NAV_ITEMS]) {
      assert.ok(ids.has(item.id), `manca l'icona di ${item.id}`);
    }
    for (const id of ["notifications", "back-to-app", "more", "profile"]) {
      assert.ok(ids.has(id), `manca l'icona di ${id}`);
    }
    const drawer = read("components/AppDrawer.tsx");
    assert.ok(/<NavIcon id="notifications"/.test(drawer), "«Notifiche» non usa più l'icona del pannello globale");
    assert.ok(/<NavIcon id="back-to-app"/.test(drawer), "«Torna all'app» non usa più l'icona della lega");
    assert.equal((drawer.match(/<NavIcon id="admin-home"/g) ?? []).length, 1, "l'icona del pannello è solo di «Pannello globale»");
  });
});

describe("scelta 2: «dove sono», con gli stessi nomi del sito", () => {
  it("nel pannello operatore la barra in alto mostra «Operazioni › pagina», con il nome della voce di menù", () => {
    assert.equal(adminBreadcrumb("Segnalazioni"), "Operazioni › Segnalazioni");
    assert.equal(adminBreadcrumb("Turni"), "Operazioni › Turni");
    assert.equal(adminBreadcrumb(""), "Operazioni");
    assert.equal(adminBreadcrumb(undefined), "Operazioni");
    const navigator = read("navigation/AdminNavigator.tsx");
    // Ora è il componente condiviso del percorso (`PageBreadcrumb`): «Operazioni» riporta al Riepilogo,
    // tranne nel Riepilogo stesso (vedi `pageBreadcrumb.test.ts`).
    assert.ok(
      /breadcrumb=\{adminBreadcrumbItems\(\s*adminBreadcrumbPage\(ADMIN_NAV_ID_BY_ROUTE\[name\], NAV_LABELS\[ADMIN_NAV_ID_BY_ROUTE\[name\] \?\? ""\]\),\s*\{ current: name === "AdminHome" \},\s*\)\}/.test(navigator),
    );
    const bar = read("components/AdminBackBar.tsx");
    assert.ok(/testID="admin-breadcrumb"/.test(bar) && /<PageBreadcrumb items=\{breadcrumb\} \/>/.test(bar));
    // L'area di tocco di «Indietro» non cambia: 44 dp.
    assert.ok(/minHeight: 44/.test(bar));
  });

  it("i nomi sono quelli del sito: «Fantallenatori» e «Turni» ovunque, niente più «Directory» nei titoli", () => {
    const labels = read("navigation/navConfig.ts");
    assert.ok(/"manager-directory": "Fantallenatori"/.test(labels));
    assert.ok(/matchday: "Turni"/.test(labels) && /"admin-turni": "Turni"/.test(labels));
    assert.ok(/title: "Fantallenatori"/.test(read("navigation/RootNavigator.tsx")));
    assert.ok(/<PageContainer title="Fantallenatori"/.test(read("screens/ManagerDirectoryScreen.tsx")));
    assert.ok(/<PageContainer title="Turni"/.test(read("screens/MatchdayScreen.tsx")));
    for (const file of ["screens/ProfileScreen.tsx", "screens/LeagueAdminScreen.tsx", "components/CoachDirectoryPanel.tsx"]) {
      const text = read(file);
      assert.ok(!/>Directory|title="Directory/.test(text), `${file}: nessun titolo «Directory»`);
    }
    assert.ok(/<Text style=\{styles\.heading\}>Fantallenatori<\/Text>/.test(read("screens/LeagueAdminScreen.tsx")));
  });
});

describe("scelta 10: la Rosa per ruolo senza pagine", () => {
  const summary = read("screens/roster/RosterFilledSummary.tsx");

  it("ogni ruolo mostra tutti i suoi giocatori: niente «Pagina 1 di 2», niente Precedente/Successiva", () => {
    assert.ok(!/ROSTER_PAGE_SIZE|pagedSlots|setPage|pageCount|safePage/.test(summary));
    assert.ok(!/Pagina \{|Precedente|Successiva|-pagination/.test(summary));
    assert.ok(/\{slots\.map\(\(slot\) => \{/.test(summary), "tutte le righe del ruolo");
    assert.ok(!/ROSTER_PAGE_SIZE/.test(read("screens/roster/listoneFilter.ts")), "il numero di righe per pagina non esiste più");
  });

  it("le altre paginazioni restano (Listone dell'inserimento manuale, storico crediti, Admin)", () => {
    assert.ok(/Pagina \{safePage \+ 1\} di \{pageCount\}/.test(read("screens/roster/RosterAdminManualCard.tsx")));
    assert.ok(/Pagina \{history\.page\} di \{history\.totalPages\}/.test(read("screens/market/MarketHistorySection.tsx")));
    assert.ok(/LISTONE_PAGE_SIZE = 20/.test(read("screens/roster/listoneFilter.ts")));
  });
});

describe("scelta 12: «più orizzontale» (Home lega e dettaglio Partita)", () => {
  it("Home lega: i partecipanti in una fila di avatar che scorre di lato, con il nome a capo (mai tagliato)", () => {
    const home = read("screens/LeagueHomeScreen.tsx");
    assert.ok(/<FadedScroll\b[^>]*testID="league-home-members-list"/s.test(home), "fila che scorre con la sfumatura sul bordo");
    assert.ok(/testID=\{`league-home-member-\$\{member\.userId\}`\}/.test(home));
    assert.ok(!/memberRow/.test(home), "niente più colonna lunga di righe");
    const strip = /memberItemName: \{[^}]*\}/.exec(home)?.[0] ?? "";
    assert.ok(strip.length > 0 && !/numberOfLines/.test(home.slice(home.indexOf("memberItemName}"), home.indexOf("memberItemName}") + 80)), "il nome va a capo");
  });

  it("Home lega: il regolamento è chiuso di serie («Regolamento ▸») e si apre con un tocco da almeno 44 dp", () => {
    const home = read("screens/LeagueHomeScreen.tsx");
    assert.ok(/const \[rulesOpen, setRulesOpen\] = useState\(false\)/.test(home), "chiuso di serie");
    assert.ok(/rulesOpen \? "Regolamento ▾" : "Regolamento ▸"/.test(home));
    assert.ok(/accessibilityState=\{\{ expanded: rulesOpen \}\}/.test(home));
    assert.ok(/rulesToggle: \{[^}]*minHeight: 44/s.test(home));
    assert.ok(/testID="league-home-rules-toggle"/.test(home) && /testID="league-home-rules"/.test(home));
    // Senza regolamento impostato resta il messaggio, non un pulsante che non apre nulla.
    assert.ok(/testID="league-home-rules-empty"/.test(home));
  });

  it("Partita: «Squadra A | Squadra B» in alto e due pagine a tutta larghezza da sfogliare; formazioni, panchina e cronologia restano raggiungibili", () => {
    const fixture = read("screens/FixtureDetailScreen.tsx");
    const swipe = read("components/match/SwipeTeams.tsx");
    assert.ok(/<SwipeTeams\b/.test(fixture), "le due squadre si sfogliano di lato");
    assert.ok(/tabTestIDs=\{\["fixture-lineups-tab-home", "fixture-lineups-tab-away"\]\}/.test(fixture), "interruttore fra le due squadre");
    assert.equal((fixture.match(/<LineupBlock\b/g) ?? []).length, 2, "una pagina per squadra");
    assert.ok(/embedded\b/.test(fixture) && /styles\.embedded/.test(fixture), "niente scheda dentro la scheda");
    assert.ok(/detail\.homeClubName/.test(fixture) && /detail\.awayClubName/.test(fixture), "i nomi delle due squadre");
    assert.ok(/testID="fixture-lineups"/.test(fixture), "il punto a cui porta «Formazioni ufficiali» resta");
    assert.ok(/SquadTabs bench=\{lineup\.bench\}/.test(fixture), "panchina e indisponibili restano");
    assert.ok(/<Text style=\{styles\.heading\}>Cronologia<\/Text>/.test(fixture), "la cronologia resta");
    // Pagine a tutta larghezza (una sola formazione per schermata) e tab con la stessa area di tocco degli altri.
    assert.ok(/pagingEnabled/.test(swipe) && /style=\{\{ width \}\}/.test(swipe), "ogni pagina larga quanto lo schermo");
    assert.ok(/hitSlop=\{HIT_SLOP_CHIP\}/.test(swipe));
  });
});
