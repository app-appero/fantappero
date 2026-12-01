import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Test «guardia» di «Ricalcola turno» (app, 1.6): leggono i sorgenti delle schermate (le finestre
 * di React Native non girano nei test `node:test`) e controllano che i punti concordati con
 * Rosario e con il sito ci siano: i due pulsanti, le funzioni del patto, l'area di tocco, il motivo
 * obbligatorio, la conferma «Sei sicuro?», l'ordine delle parti, i colori dai token.
 */
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, import.meta.url)), "utf8");

const screen = read("./AdminTurniScreen.tsx");
const win = read("./RoundRecalcWindow.tsx");
const api = read("../../api/admin.ts");
const page = read("../../layout/PageContainer.tsx");

/** Il corpo di una funzione della finestra, dal suo nome fino alla funzione successiva. */
function body(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return source.slice(start, end);
}

describe("Ricalcola turno (app): i due pulsanti nella schermata «Turni»", () => {
  it("c'è il pulsante generico «Ricalcola turno» fra le azioni massive, per tutte le leghe", () => {
    const massive = body(screen, 'testID="admin-turni-massive"', 'testID="admin-turni-repair"');
    assert.ok(massive.includes('testID="admin-turni-round-recalc-all"'));
    assert.ok(massive.includes("setRecalcScope({ leagueId: null, leagueName: null })"));
    assert.ok(massive.includes("roundRecalcButtonA11yLabel(null)"));
    assert.ok(massive.includes("{ROUND_RECALC_TEXTS.windowTitle}"));
  });

  it("c'è un pulsante «Ricalcola turno» su ogni lega, solo per quella lega e con il nome della lega per il lettore di schermo", () => {
    const leagues = screen.slice(screen.indexOf("visibleLeagues.map("));
    assert.ok(leagues.includes("testID={`admin-turni-round-recalc-${league.leagueId}`}"));
    assert.ok(leagues.includes("roundRecalcButtonA11yLabel(league.leagueName)"));
    assert.ok(
      leagues.includes("setRecalcScope({ leagueId: league.leagueId, leagueName: league.leagueName })"),
    );
    // Il pulsante non dipende dal turno corrente: anche una lega senza turno aperto ha i turni passati.
    const perLeague = body(leagues, "admin-turni-round-recalc-${league.leagueId}", "</View>\n        ))}");
    assert.ok(!perLeague.includes("currentRoundId"));
  });

  it("il tocco apre la finestra e a lavoro finito la lista dei turni si ricarica", () => {
    assert.ok(/import \{ RoundRecalcWindow \} from "\.\/RoundRecalcWindow"/.test(screen));
    assert.ok(/\{recalcScope \? \(\s*<RoundRecalcWindow\s+scope=\{recalcScope\}/.test(screen));
    assert.ok(screen.includes("onClose={() => setRecalcScope(null)}"));
    assert.ok(screen.includes("onFinished={() => void load({ silent: true })}"));
  });

  it("la legenda dei comandi spiega «Ricalcola turno»", () => {
    const legend = body(screen, "const COMMAND_LEGEND", "function formatDateTime");
    assert.ok(legend.includes("label: ROUND_RECALC_TEXTS.windowTitle"));
    assert.match(legend, /non invia notifiche/);
  });
});

describe("Ricalcola turno (app): le funzioni dell'API usano il patto dei dati", () => {
  it("cinque funzioni, tutte sui percorsi e sui tipi di @fantappero/contracts, senza percorsi scritti a mano", () => {
    assert.ok(/import \{ ROUND_RECALC_PATHS, roundRecalcProgressPath \} from "@fantappero\/contracts";/.test(api));
    for (const name of [
      "fetchRatingFormulas",
      "fetchRecalcRounds",
      "startRoundRecalc",
      "fetchRoundRecalcProgress",
      "fetchRoundRecalcLog",
      "recalculateRounds",
    ]) {
      assert.ok(new RegExp(`export (async )?function ${name}\\(`).test(api), name);
    }
    for (const path of ["formulas", "rounds", "start", "log"]) {
      assert.ok(api.includes(`ROUND_RECALC_PATHS.${path}`), path);
    }
    assert.ok(api.includes("roundRecalcProgressPath(jobId)"));
    assert.ok(!/["'`]\/admin\/(formule|turni\/ricalcolo)/.test(api), "nessun percorso del patto scritto a mano");
    const start = body(api, "export function startRoundRecalc(", "export function fetchRoundRecalcProgress(");
    assert.ok(/method: "POST"/.test(start) && /body,/.test(start));
    for (const type of ["RatingFormulaList", "RecalcRoundList", "RoundRecalcJob", "RoundRecalcLog", "RoundRecalcProgress", "RoundRecalcRequest", "RoundRecalcResult"]) {
      assert.ok(new RegExp(`\\b${type}\\b`).test(api), type);
    }
  });

  it("la lista dei turni e il registro passano la lega e il limite come parametri", () => {
    assert.ok(api.includes("appendQuery(ROUND_RECALC_PATHS.rounds, { leagueId })"));
    assert.ok(api.includes("leagueId: options.leagueId"));
    assert.ok(api.includes("limit: options.limit ?? ROUND_RECALC_LOG_LIMIT"));
  });
});

describe("Ricalcola turno (app): la finestra usa i testi e le regole condivise con il sito", () => {
  it("scheda della formula, riga del turno, stato, motivo, conferma e nome della formula vengono dal patto", () => {
    for (const name of [
      "formulaChoiceTitle(",
      "recalcRoundLine(",
      "recalcRoundStatusLabel(",
      "recalcRoundFormulaText(",
      "canSubmitRoundRecalc(",
      "roundRecalcConfirmation(",
      "formulaByVersion(",
      "ROUND_RECALC_REASON_REQUIRED",
    ]) {
      assert.ok(win.includes(name), name);
    }
    assert.ok(/from "@fantappero\/contracts"/.test(win));
  });

  it("ambito, formula, turni, motivo, pulsante, avanzamento e registro compaiono in quest'ordine", () => {
    const order = [
      'testID="admin-round-recalc-scope"',
      'testID="admin-round-recalc-formulas"',
      'testID="admin-round-recalc-rounds"',
      'testID="admin-round-recalc-reason-section"',
      'testID="admin-round-recalc-submit"',
      'testID="admin-round-recalc-progress"',
      'testID="admin-round-recalc-result"',
      'testID="admin-round-recalc-log"',
    ].map((id) => {
      const index = win.indexOf(id);
      assert.ok(index >= 0, id);
      return index;
    });
    assert.deepEqual([...order].sort((a, b) => a - b), order);
  });

  it("ogni turno ha riga, stato e, se grigio, il motivo del blocco; le righe grigie non si toccano", () => {
    assert.ok(win.includes("{recalcRoundStatusLabel(row.status)}") || win.includes("recalcRoundStatusLabel(row.status)"));
    assert.ok(win.includes("disabled={blocked || running}"));
    assert.ok(win.includes("row.blockedReason"));
    assert.ok(win.includes("blocked && local.roundRowBlocked"));
    assert.ok(win.includes("toggleRoundKey(current, rows, key)"));
    assert.ok(win.includes("selectAllRoundKeys(rows)"));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.selectAllLabel"));
  });

  it("la formula predefinita è segnata «in uso per i turni nuovi»", () => {
    assert.ok(/item\.isDefault \? \(/.test(win));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.defaultBadge"));
  });

  it("il registro mostra gli ultimi 10 ricalcoli", () => {
    assert.ok(win.includes("limit: ROUND_RECALC_LOG_LIMIT"));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.logHeading"));
  });
});

describe("Ricalcola turno (app): motivo obbligatorio e conferma «Sei sicuro?»", () => {
  it("il motivo è un campo AppTextInput e il pulsante resta spento senza motivo, formula e turni", () => {
    assert.ok(/import \{ AppTextInput as TextInput \} from "\.\.\/\.\.\/components\/AppTextInput"/.test(win));
    assert.ok(/<TextInput[^>]*testID="admin-round-recalc-reason"/s.test(win));
    assert.ok(win.includes("canSubmitRoundRecalc({ roundIds, formulaVersion, reason })"));
    assert.ok(win.includes("isRecalcSubmitEnabled({ canSubmit, busy: running, loading })"));
    assert.ok(win.includes("disabled={!submitEnabled}"));
    assert.ok(win.includes("missingRecalcInputs("));
  });

  it("il pulsante dell'azione si chiama «Ricalcola con <nome formula>»", () => {
    assert.ok(win.includes("{recalcSubmitLabel(formula)}"));
  });

  it("il pulsante apre solo la conferma: il ricalcolo parte solo dopo «Ricalcola» nella finestra «Sei sicuro?»", () => {
    assert.ok(win.includes("onPress={() => setConfirmOpen(true)}"));
    assert.ok(/import \{ ConfirmDialog \} from "\.\.\/\.\.\/components\/ConfirmDialog"/.test(win));
    assert.ok(/<ConfirmDialog[^>]*copy=\{confirmCopy\}/s.test(win));
    assert.ok(win.includes("onConfirm={() => void onConfirmRun()}"));
    assert.ok(win.includes("cancelLabel: CONFIRM_CANCEL_LABEL"));
    assert.equal(win.match(/await recalculateRounds\(/g)?.length, 1);
    const run = body(win, "async function onConfirmRun()", "function requestClose()");
    assert.ok(run.includes("await recalculateRounds("));
    assert.ok(run.includes("buildRoundRecalcRequest("));
  });

  it("a fine lavoro si ricarica l'elenco della finestra e si avvisa la schermata dei turni, anche se è andata male", () => {
    const run = body(win, "async function onConfirmRun()", "function requestClose()");
    assert.ok(run.indexOf("} finally {") > 0);
    assert.ok(run.indexOf("await reload();") > run.indexOf("} finally {"));
    assert.ok(run.indexOf("onFinished();") > run.indexOf("await reload();"));
  });

  it("durante il lavoro la finestra non si chiude e mostra avanzamento, poi risultato o errore", () => {
    assert.ok(win.includes("disabled={running}"));
    assert.ok(win.includes("if (!running) {"));
    assert.ok(win.includes("ProgressBar percent={progress?.percent ?? 0}"));
    assert.ok(win.includes("roundRecalcResultTitle(result)"));
    assert.ok(win.includes("roundRecalcResultSummary(result)"));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.failedTitle"));
  });
});

describe("Ricalcola turno (app): «Torna alla formula precedente» non applica niente da solo", () => {
  it("prepara formula e turno, svuota il motivo e riporta in cima; non avvia né apre la conferma", () => {
    const revert = body(win, "function applyRevert(", "async function onConfirmRun()");
    assert.ok(revert.includes("setFormulaVersion(preset.formulaVersion)"));
    assert.ok(revert.includes("setSelectedKeys(preset.selectedKeys)"));
    assert.ok(revert.includes('setReason("")'));
    assert.ok(revert.includes("scrollRef.current?.scrollTo({ y: 0"));
    assert.ok(!revert.includes("recalculateRounds"));
    assert.ok(!revert.includes("setConfirmOpen(true)"));
    assert.ok(win.includes("revertPreset(entry, rows, formulas)"));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.revertLabel"));
  });
});

describe("Ricalcola turno (app): regole di grafica dell'app", () => {
  it("area di tocco di almeno 44 dp: schede, righe, chip e «Chiudi» allargano il tocco con touchTarget", () => {
    assert.ok(/import \{ HIT_SLOP_CHIP, HIT_SLOP_ICON \} from "\.\.\/\.\.\/layout\/touchTarget"/.test(win));
    assert.ok((win.match(/hitSlop=\{HIT_SLOP_CHIP\}/g) ?? []).length >= 4, "scheda formula, riga turno, «Scegli tutti», «Torna alla formula precedente»");
    assert.ok(/hitSlop=\{HIT_SLOP_ICON\}/.test(win), "«Chiudi»");
    // Pulsanti grandi e righe: mai sotto 44 dp di altezza.
    assert.ok(/minHeight: 44/.test(win));
  });

  it("colori solo dai token del tema; verde e rosso da standingRecordColors; stili che seguono il tema", () => {
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(win), "nessun colore scritto a mano");
    assert.ok(!/\brgba?\(/.test(win), "nessun rgb()/rgba()");
    assert.ok(/from "@fantappero\/ui\/theme"/.test(win));
    assert.ok(/import \{ standingRecordColors \} from "\.\.\/\.\.\/leagues\/standingRecordColors"/.test(win));
    assert.ok(win.includes("standingRecordColors(getActiveColorScheme())"));
    assert.ok(/const local = lazyStyles\(\(\) =>/.test(win));
    assert.ok(/import \{ adminUiStyles as styles \} from "\.\.\/\.\.\/admin\/adminUiStyles"/.test(win));
  });

  it("i testi vanno a capo: nessun numberOfLines né adjustsFontSizeToFit nella finestra, righe che si restringono con flexShrink", () => {
    assert.ok(!/numberOfLines/.test(win));
    assert.ok(!/adjustsFontSizeToFit/.test(win));
    assert.ok((win.match(/flexShrink: 1/g) ?? []).length >= 3);
  });

  it("la tastiera non copre il campo «Motivo»: la finestra usa lo stesso scorrimento di PageContainer", () => {
    assert.ok(/export function useKeyboardAwareScroll\(/.test(page));
    assert.ok(/import \{ useKeyboardAwareScroll \} from "\.\.\/\.\.\/layout\/PageContainer"/.test(win));
    assert.ok(win.includes("useKeyboardAwareScroll(scrollRef, undefined)"));
    assert.ok(win.includes("ref={setScrollRef}"));
    assert.ok(win.includes("onScroll={handleScroll}"));
    assert.ok(win.includes("keyboardInset"));
    assert.ok(win.includes('keyboardShouldPersistTaps="handled"'));
    assert.ok(/<Modal[^>]*statusBarTranslucent/.test(win), "la finestra a tutto schermo parte da sotto la barra di stato come le altre");
    assert.ok(win.includes("useSafeAreaInsets()"));
  });

  it("accessibilità: finestra modale, titoli, scelte come radio e caselle, lega nominata, componenti con testID", () => {
    assert.ok(win.includes("accessibilityViewIsModal"));
    assert.ok(/accessibilityRole="header"/.test(win));
    assert.ok(win.includes('accessibilityRole="radio"') && win.includes('accessibilityRole="checkbox"'));
    assert.ok(win.includes("accessibilityState={{ selected: chosen, disabled: running }}"));
    assert.ok(win.includes("accessibilityState={{ checked, disabled: blocked || running }}"));
    assert.ok(win.includes("recalcCloseA11yLabel(scope)"));
    assert.ok(win.includes("recalcRoundA11yLabel({"));
    for (const id of ["window", "title", "close", "scroll", "scope", "formulas", "rounds", "select-all", "reason", "submit", "progress", "result", "error", "log", "confirm"]) {
      assert.ok(win.includes(`"admin-round-recalc-${id}"`), id);
    }
    assert.ok(win.includes("testID={`admin-round-recalc-formula-${item.version}`}"));
    assert.ok(win.includes("testID={`admin-round-recalc-round-${row.key}`}"));
    assert.ok(win.includes("testID={`admin-round-recalc-revert-${entry.id}`}"));
  });
});

describe("Ricalcola turno (app): i test sono nello script `npm test`", () => {
  it("l'elenco esplicito di apps/mobile/package.json comprende i file nuovi", () => {
    const pkg = JSON.parse(read("../../../package.json")) as { scripts: { test: string } };
    for (const file of [
      "src/admin/roundRecalcSelection.test.ts",
      "src/admin/roundRecalcJob.test.ts",
      "src/screens/admin/roundRecalcWindow.test.ts",
    ]) {
      assert.ok(pkg.scripts.test.split(/\s+/).includes(file), file);
    }
  });
});
