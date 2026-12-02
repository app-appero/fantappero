import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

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
