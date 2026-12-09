import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, it } from "node:test";
import { CLOSE_BUTTON_HEIGHT_DP, MIN_TOUCH_TARGET_DP, closeButtonFootprintMargin } from "./touchTarget.ts";

/**
 * Ripasso del design sul 1.6 (2/12/2026): «Chiudi» ed «Esci» (pulsanti secondari a pillola) misurati
 * alti circa 41 dp invece di 44, e «Torna al calendario fantallenatori» ancora un piccolo link blu.
 * I test leggono i sorgenti (le finestre di React Native non girano in `node:test`).
 */
const SRC = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, SRC), "utf8");

function sourceFiles(dir: URL = SRC): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const stat = statSync(new URL(name, dir));
    const child = new URL(stat.isDirectory() ? `${name}/` : name, dir);
    if (stat.isDirectory()) {
      out.push(...sourceFiles(child));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push({ path: child.pathname.slice(SRC.pathname.length), text: readFileSync(child, "utf8") });
    }
  }
  return out;
}

describe("«Chiudi» ed «Esci»: altezza minima 44 dp senza spostare il resto", () => {
  it("la pillola è alta 48 dp (almeno 44) e occupa 44 dp: il margine negativo compensa", () => {
    assert.ok(CLOSE_BUTTON_HEIGHT_DP >= MIN_TOUCH_TARGET_DP, "mai sotto i 44 dp");
    assert.equal(CLOSE_BUTTON_HEIGHT_DP, 48);
    assert.equal(closeButtonFootprintMargin(), -2);
    // Altezza + margini sopra e sotto = lo spazio di prima (44): le altre voci non si muovono.
    assert.equal(CLOSE_BUTTON_HEIGHT_DP + 2 * closeButtonFootprintMargin(), MIN_TOUCH_TARGET_DP);
    // Una pillola già alta 44 (o meno) non ha margini negativi.
    assert.equal(closeButtonFootprintMargin(44), 0);
    assert.equal(closeButtonFootprintMargin(40), 0);
    assert.equal(closeButtonFootprintMargin(Number.NaN), 0);
  });

  it("lo stile è uno solo (buttonStyle.ts): parte dal secondario e ha altezza e margine dai valori sopra", () => {
    const style = read("theme/buttonStyle.ts");
    assert.ok(/export function closeButtonExtraStyle\(\) \{\s*return \{ minHeight: CLOSE_BUTTON_HEIGHT_DP, marginVertical: closeButtonFootprintMargin\(\) \};/.test(style));
    assert.ok(/export function closeButtonStyle\(\) \{\s*return \{ \.\.\.secondaryButtonStyle\(\), \.\.\.closeButtonExtraStyle\(\) \};/.test(style));
    // Il secondario di partenza è alto almeno 44: si parte da lì, non da un'altezza propria.
    assert.ok(/BUTTON_MIN_HEIGHT_DP = 44/.test(style));
  });

  /**
   * Ogni pulsante che dice «Chiudi» o «Esci» (testo scritto nel sorgente): cerco il `<Pressable>` che lo
   * contiene, leggo i suoi stili (`styles.x`, `local.x`) e controllo che vengano da `closeButtonStyle()`
   * o `closeButtonExtraStyle()`, cioè alti 48 dp con spazio 44.
   */
  it("tutti i pulsanti «Chiudi» ed «Esci» dell'app (drawer, intestazione, schede, finestre) usano lo stile alto", () => {
    const files = sourceFiles();
    const allText = files.map((file) => file.text).join("\n");
    const found: string[] = [];
    const wrong: string[] = [];
    for (const file of files) {
      for (const label of file.text.matchAll(/<Text\b[^>]*>(Chiudi|Esci)<\/Text>/g)) {
        const before = file.text.slice(0, label.index);
        const open = before.lastIndexOf("<Pressable");
        assert.ok(open >= 0, `${file.path}: «${label[1]}» fuori da un Pressable`);
        const tag = before.slice(open);
        const keys = [...tag.matchAll(/\b(?:styles|local)\.(\w+)/g)].map((entry) => entry[1]!);
        found.push(`${file.path}:${label[1]}`);
        const ok = keys.some((key) =>
          new RegExp(`\\b${key}:\\s*(?:\\{\\s*)?(?:\\.\\.\\.)?close(?:Button)(?:Extra)?Style\\(\\)`).test(allText),
        );
        if (!ok) wrong.push(`${file.path}:${label[1]} (${keys.join(", ")})`);
      }
    }
    assert.deepEqual(wrong, []);
    // I punti noti ci sono tutti: se ne sparisce o ne nasce uno, il test lo dice.
    for (const expected of [
      "components/AppDrawer.tsx:Chiudi",
      "components/AppDrawer.tsx:Esci",
      "layout/AppHeader.tsx:Esci",
      "athletes/AthleteCard.tsx:Chiudi",
      "screens/roster/RosterCreditsPanel.tsx:Chiudi",
      "screens/LeagueAdminScreen.tsx:Chiudi",
      "screens/admin/AdminUsersScreen.tsx:Chiudi",
    ]) {
      assert.ok(found.includes(expected), `${expected} non trovato`);
    }
  });

  it("nelle intestazioni e nel menù il resto non si sposta: il margine negativo sta sulla pillola, non sulle voci vicine", () => {
    const header = read("layout/AppHeader.tsx");
    assert.ok(/linkButton: \{ \.\.\.closeButtonStyle\(\), flexShrink: 0 \}/.test(header));
    const drawer = read("components/AppDrawer.tsx");
    assert.ok(/closeBtn: closeButtonStyle\(\),/.test(drawer) && /logoutBtn: closeButtonStyle\(\),/.test(drawer));
    assert.ok(/creditsCloseButton: closeButtonStyle\(\)/.test(read("screens/roster/rosterStyles.ts")));
    assert.ok(/dialogCloseButton: \{ \.\.\.closeButtonStyle\(\), paddingHorizontal: spacing\.lg \}/.test(read("screens/LeagueAdminScreen.tsx")));
    assert.ok(/closeExtra: closeButtonExtraStyle\(\)/.test(read("screens/admin/AdminUsersScreen.tsx")));
  });
});

describe("Scontro diretto: «Torna al calendario fantallenatori» è un pulsante secondario vero", () => {
  const screen = read("screens/MatchupDetailScreen.tsx");

  it("usa AppButton secondario (alto almeno 44 dp), col testo italiano di prima e lo stesso testID", () => {
    assert.ok(/<AppButton\s+label="← Torna al calendario fantallenatori"\s+variant="secondary"\s+onPress=\{\(\) => navigation\.goBack\(\)\}\s+style=\{styles.backSelf\}\s+testID="matchup-back"\s*\/>/.test(screen));
    assert.ok(/import \{ AppButton \} from "\.\.\/components\/AppButton";/.test(screen));
    // Non resta il vecchio link blu.
    assert.ok(!/<Text style=\{styles\.link\}>← Torna/.test(screen));
    assert.ok(!/\n  link: \{/.test(screen), "lo stile del link blu è stato tolto");
  });

  it("l'altezza minima viene dallo stile secondario condiviso (44 dp), la larghezza è quella del testo, a sinistra", () => {
    const button = read("components/AppButton.tsx");
    assert.ok(/secondary: secondaryButtonStyle\(\),/.test(button));
    assert.ok(/accessibilityRole="button"/.test(button));
    assert.ok(/BUTTON_MIN_HEIGHT_DP = 44/.test(read("theme/buttonStyle.ts")));
    assert.ok(/backSelf: \{\s*alignSelf: "flex-start",\s*\}/.test(screen));
  });

  it("il tocco riporta indietro come prima e il testo è lo stesso del sito (con la freccia)", () => {
    assert.ok(/onPress=\{\(\) => navigation\.goBack\(\)\}/.test(screen));
    const web = readFileSync(new URL("../../../web/src/pages/MatchupDetailPage.tsx", import.meta.url), "utf8");
    assert.ok(web.includes("← Torna al calendario fantallenatori"));
  });
});
