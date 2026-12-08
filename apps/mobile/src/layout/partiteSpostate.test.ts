import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MIN_TOUCH_TARGET_DP } from "./touchTarget.ts";

/**
 * Test «guardia» sulle «Partite spostate fuori dal turno» (1.6): leggono i sorgenti, come
 * `stileScelte.test.ts` (le finestre di React Native non girano in `node:test`).
 */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const NEW_UI_FILES = [
  "components/MovedFixturesCard.tsx",
  "components/MovedFixturesNotice.tsx",
  "screens/formation/MovedFixtureInfo.tsx",
];
const NEW_FILES = [
  ...NEW_UI_FILES,
  "api/movedFixtures.ts",
  "leagues/movedFixtures.ts",
  "leagues/movedFixturesCopy.ts",
  "leagues/useMovedFixtures.ts",
  "screens/formation/movedFixtureReasons.ts",
];

describe("partite spostate: scheda in Amministrazione lega", () => {
  const screen = read("screens/LeagueAdminScreen.tsx");
  const card = read("components/MovedFixturesCard.tsx");

  it("la scheda sta in cima: subito dopo le schede «Home lega / Amministrazione», prima del calendario", () => {
    const tabs = screen.indexOf('testID="league-hub-tabs"');
    const moved = screen.indexOf("<MovedFixturesCard");
    const calendar = screen.indexOf('testID="league-calendar-panel"');
    assert.ok(tabs > 0 && moved > tabs && calendar > moved, "ordine: schede, partite spostate, calendario");
    assert.ok(/useMovedFixturesAdmin\(can\(\["league:admin"\]\) \? accessToken : null, leagueId \?\? null\)/.test(screen));
    // Solo admin: la schermata esce prima con «Permessi insufficienti» e la scheda sta dopo quel ritorno.
    assert.ok(screen.indexOf('if (!can(["league:admin"]))') < moved);
  });

  it("si rilegge insieme agli altri dati della schermata (apertura e «tira per aggiornare»), senza richieste in più", () => {
    assert.ok(/void reloadMovedFixtures\(\);/.test(screen));
    assert.ok(/\[accessToken, leagueId, reloadMovedFixtures\]/.test(screen));
    const hook = read("leagues/useMovedFixtures.ts");
    const admin = hook.slice(hook.indexOf("useMovedFixturesAdmin"), hook.indexOf("export function useMovedFixturesStatus"));
    assert.ok(!/useEffect/.test(admin), "la scheda dell'admin non carica da sola: lo fa la schermata");
  });

  it("si vede solo se ci sono casi", () => {
    assert.ok(/if \(cases\.length === 0 && !loadError\) \{\s*return null;/.test(card));
  });

  it("i pulsanti sono AppButton (secondario, 44 dp), con nome e spiegazione dal patto; mai il rosso del «pericolo»", () => {
    assert.ok(/<AppButton\b/.test(card));
    assert.ok(/variant="secondary"/.test(card));
    assert.ok(!/variant="danger"/.test(card), "il rosso è riservato a «Elimina», «Ritira proposta», «Elimina il mio account»");
    assert.ok(/movedFixtureOptionViews\(moved, MOVED_FIXTURES_COPY, busy\)/.test(card));
    const button = read("theme/buttonStyle.ts");
    assert.ok(/BUTTON_MIN_HEIGHT_DP = 44/.test(button));
    assert.ok(MIN_TOUCH_TARGET_DP >= 44);
  });

  it("la scelta non disponibile mostra il motivo sotto il pulsante spento", () => {
    assert.ok(/option\.unavailableReason \? \(/.test(card));
    assert.ok(/-reason`\}/.test(card), "il motivo ha il suo testID");
    assert.ok(/disabled=\{option\.disabled\}/.test(card));
  });

  it("prima della scelta c'è «Sei sicuro?» (ConfirmDialog, testo del patto) e solo dopo parte la POST", () => {
    assert.ok(/<ConfirmDialog\b/.test(card));
    assert.ok(/movedFixturesConfirmation\(\{\s*roundNumber: choice\.roundNumber,\s*leagueRoundNumber: choice\.leagueRoundNumber,\s*policy: choice\.policy,\s*\}\)/.test(card));
    // Il tocco sul pulsante apre la finestra (setChoice); `onDecide` sta solo nel «Conferma».
    const onPress = card.slice(card.indexOf("onPress={() =>"), card.indexOf("testID={`${caseID}-${option.policy}`}"));
    assert.ok(/setChoice\(/.test(onPress) && !/onDecide/.test(onPress), "il pulsante non decide da solo");
    const confirm = card.slice(card.indexOf("onConfirm={() => {"));
    assert.ok(/onDecide\(picked\.roundId, picked\.policy\)/.test(confirm));
  });

  it("mostra il turno, le partite, la nuova data e ora di Roma, lo stato e la nota del sistema", () => {
    // Giornata della lega + turno europeo (ripiego «Turno N»): il nome arriva dal patto dei dati.
    assert.ok(/\{movedFixtureTurnName\(moved\)\}/.test(card));
    assert.ok(!/Turno \{moved\.roundNumber\}/.test(card));
    assert.ok(/leagueRoundNumber: moved\.leagueRoundNumber/.test(card));
    assert.ok(/movedFixturesSummary\(moved\.fixtures\)/.test(card));
    assert.ok(/movedFixtureRows\(moved\.fixtures, formatRomeDateTime\)/.test(card));
    assert.ok(/movedFixturesStatusLine\(moved, nowMs, MOVED_FIXTURES_COPY\)/.test(card));
    assert.ok(/status\.autoNote/.test(card));
    assert.ok(/timeZone: "Europe\/Rome"/.test(read("utils/romeTime.ts")));
  });

  it("l'errore del server, in italiano, si vede nella scheda; l'aggiornamento arriva dal caso rimandato dal server", () => {
    assert.ok(/decideError \? \(/.test(card));
    const hook = read("leagues/useMovedFixtures.ts");
    assert.ok(/getApiErrorMessage\(error, MOVED_FIXTURES_DECISION_ERROR\)/.test(hook));
    assert.ok(/replaceMovedFixturesCase\(current, updated\)/.test(hook));
  });
});

describe("partite spostate: avviso ai membri", () => {
  const notice = read("components/MovedFixturesNotice.tsx");
  const hook = read("leagues/useMovedFixtures.ts");
  const status = hook.slice(hook.indexOf("export function useMovedFixturesStatus"));

  it("l'avviso ha il testo del patto e lo stile degli altri avvisi (bordo arancio, testo normale)", () => {
    assert.ok(/MOVED_FIXTURES_TEXTS\.memberNotice/.test(notice));
    assert.ok(/borderColor: colors\.warning/.test(notice));
    assert.ok(/color: colors\.foreground/.test(notice));
  });

  it("compare in Formazione e in Turni solo se pendingCount > 0", () => {
    for (const file of ["screens/FormationScreen.tsx", "screens/MatchdayScreen.tsx"]) {
      const text = read(file);
      assert.ok(/useMovedFixturesStatus\(accessToken, activeLeagueId\)/.test(text), file);
      assert.ok(/movedFixturesStatus\.showNotice \? <MovedFixturesNotice/.test(text), file);
    }
    assert.ok(/movedFixturesNoticeVisible\(status\)/.test(status));
  });

  it("una sola richiesta, nessun polling", () => {
    assert.ok(!/setInterval|setTimeout|useLiveH2HPolling|AppState/.test(status), "niente timer");
    assert.equal((status.match(/fetchMovedFixturesStatus\(/g) ?? []).length, 1);
    assert.ok(/useEffect\(\(\) => \{\s*void reload\(\);\s*\}, \[reload\]\);/.test(status), "parte all'apertura");
    assert.ok(/\[leagueId, signedIn\]/.test(status), "il rinnovo del gettone non rifà la richiesta");
  });
});

describe("partite spostate: la «i» sui non inseribili", () => {
  const info = read("screens/formation/MovedFixtureInfo.tsx");
  const parts = read("screens/formation/FormationParts.tsx");
  const formation = read("screens/FormationScreen.tsx");

  it("area di tocco 44 dp, testo del patto, nome accessibile", () => {
    assert.ok(/minWidth: MIN_TOUCH_TARGET_DP/.test(info) && /minHeight: MIN_TOUCH_TARGET_DP/.test(info));
    assert.ok(/MOVED_FIXTURES_TEXTS\.unavailableInfo/.test(info));
    assert.ok(/accessibilityRole="button"/.test(info));
    assert.ok(/movedFixtureInfoLabel\(athleteName\)/.test(info));
  });

  it("sta nell'elenco dei candidati (titolari e panchina), in panchina e in tribuna", () => {
    assert.ok(/<MovedFixtureInfoButton/.test(parts), "elenco «Scegli…»");
    assert.equal((formation.match(/<MovedFixtureInfoButton/g) ?? []).length, 2, "panchina e tribuna");
    assert.equal((formation.match(/movedFixture: movedFixtureIds\.has\(row\.athleteId\)/g) ?? []).length, 2, "i due elenchi dei candidati");
    assert.ok(/movedFixtureAthleteIds\(context, MOVED_FIXTURE_UNAVAILABLE_CODE\)/.test(formation));
  });

  it("`unavailableReasons` si legge in un solo punto (finché non è nel tipo dei contratti)", () => {
    const reasons = read("screens/formation/movedFixtureReasons.ts");
    assert.ok(/unavailableReasons/.test(reasons));
    for (const file of [...NEW_FILES, "screens/FormationScreen.tsx", "screens/formation/FormationParts.tsx"]) {
      if (file === "screens/formation/movedFixtureReasons.ts") continue;
      assert.ok(!/unavailableReasons/.test(read(file)), `${file} non legge unavailableReasons`);
    }
  });
});

describe("partite spostate: regole di grafica e di codice dei file nuovi", () => {
  it("colori solo dai token: nessun colore scritto a mano; schede con cardShape(); niente numberOfLines", () => {
    for (const file of NEW_UI_FILES) {
      const text = read(file);
      assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(text), `${file}: niente esadecimali`);
      assert.ok(!/rgba?\(/.test(text), `${file}: niente rgb()`);
      assert.ok(!/numberOfLines/.test(text), `${file}: niente testo tagliato`);
      assert.ok(/lazyStyles\(/.test(text), `${file}: stili con lazyStyles (tema chiaro e scuro)`);
      assert.ok(/testID/.test(text), `${file}: testID`);
    }
    const card = read("components/MovedFixturesCard.tsx");
    assert.ok(/\.\.\.cardShape\(\)/.test(card) && /from "\.\.\/theme\/cardStyle"/.test(card));
    assert.ok(!/shadowOpacity|borderRadius: (16|20|24)\b/.test(card), "raggio e ombra solo da cardShape()");
  });

  it("la logica pura importa dai contratti solo i tipi (gira nei test node:test)", () => {
    for (const file of ["leagues/movedFixtures.ts", "screens/formation/movedFixtureReasons.ts"]) {
      const text = read(file);
      const imports = text.match(/^import [^;]*;/gm) ?? [];
      for (const line of imports) {
        assert.ok(/^import type /.test(line), `${file}: ${line.slice(0, 60)}…`);
      }
    }
  });

  it("i testi e le funzioni vengono dal patto dei dati, non copiati nell'app", () => {
    // Nei commenti i testi si possono citare; nel codice no.
    const withoutComments = (text: string) =>
      text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const all = NEW_FILES.map((file) => withoutComments(read(file))).join("\n");
    for (const text of [
      "Il fornitore ha spostato alcune partite",
      "Alcune partite di questo turno sono state spostate",
      "La partita del suo club è stata spostata fuori da questo turno",
      "Schiera subito",
      "Salta il turno",
      "Escludi quei giocatori",
      "Deciso dal sistema perché nessuno ha scelto in tempo",
      "Sei sicuro?",
    ]) {
      assert.ok(!all.includes(text), `«${text}» non va copiato: sta nei contratti`);
    }
    assert.ok(/movedFixturesHoursLeft/.test(read("leagues/movedFixturesCopy.ts")));
  });

  it("i file di test nuovi sono nello script `test` del pacchetto e la versione dell'app è quella dell'APK dev 1.6.3", () => {
    const pkg = read("../package.json");
    for (const file of [
      "src/api/movedFixtures.test.ts",
      "src/leagues/movedFixtures.test.ts",
      "src/screens/formation/movedFixtureReasons.test.ts",
      "src/layout/partiteSpostate.test.ts",
    ]) {
      assert.ok(pkg.includes(file), file);
    }
    const app = read("../app.json");
    assert.ok(/"version": "1\.6\.3"/.test(app) && /"versionCode": 10/.test(app));
  });
});
