import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { contrastRatio, schemeColors } from "../../theme/tokenContrast.mjs";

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

  it("ambito, avanzamento, formula, turni e registro scorrono; motivo e pulsante stanno sotto, nel piede", () => {
    const order = [
      'testID="admin-round-recalc-scope"',
      'testID="admin-round-recalc-progress"',
      'testID="admin-round-recalc-result"',
      'testID="admin-round-recalc-formulas"',
      'testID="admin-round-recalc-rounds"',
      'testID="admin-round-recalc-log"',
      'testID="admin-round-recalc-footer"',
      'testID="admin-round-recalc-reason"',
      'testID="admin-round-recalc-submit"',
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
    assert.ok(win.includes("selectAllRoundKeys(visibleRecalcRounds(rows, showBlocked))"));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.selectAllLabel"));
  });

  it("«in uso per i turni nuovi» è la formula della lega (dal server), non la predefinita globale (QA 11/12)", () => {
    // La lista dei turni porta la formula dei turni nuovi della lega; senza lega è nulla.
    assert.ok(win.includes("setLeagueFormulaVersion(roundsResult.value.leagueFormulaVersion ?? null)"));
    // La scheda usa la regola del patto, uguale al sito: con tutte le leghe nessuna formula è «in uso».
    assert.ok(win.includes("const inUse = isFormulaInUseForNewRounds(item, leagueFormulaVersion);"));
    assert.ok(/\{inUse \? \(/.test(win), "la pastiglia segue la formula della lega");
    // Il lettore di schermo dice la stessa cosa della pastiglia.
    assert.ok(win.includes("(inUse ? `. ${ROUND_RECALC_TEXTS.defaultBadge}` : \"\")"));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.defaultBadge"));
    // `isDefault` è la predefinita globale: non decide più la pastiglia né l'etichetta.
    assert.ok(!/item\.isDefault/.test(win), "nessuna scheda segnata con isDefault");
  });

  it("il registro mostra gli ultimi 10 ricalcoli", () => {
    assert.ok(win.includes("limit: ROUND_RECALC_LOG_LIMIT"));
    assert.ok(win.includes("ROUND_RECALC_TEXTS.logHeading"));
  });
});

describe("Ricalcola turno (app): di serie solo i turni ricalcolabili (verifica grafica del 2/12)", () => {
  it("l'elenco usa visibleRecalcRounds del patto e parte senza i turni grigi", () => {
    assert.ok(/const \[showBlocked, setShowBlocked\] = useState\(false\)/.test(win));
    assert.ok(win.includes("visibleRecalcRounds(rows, showBlocked)"));
    assert.ok(win.includes("{visibleRows.map((row) => {"), "le righe mostrate sono solo le visibili");
    assert.ok(!win.includes("{rows.map((row) => {"), "nessun giro su tutte le righe");
  });

  it("il pulsante «Mostra anche i turni non ricalcolabili (N)» c'è solo se ce ne sono e usa la frase del patto", () => {
    const toggle = body(win, "{blockedCount > 0 ? (", "{emptyRounds ? (");
    assert.ok(toggle.includes("recalcBlockedToggleLabel(blockedCount, showBlocked)"));
    assert.ok(toggle.includes("setShowBlocked((current) => !current)"));
    assert.ok(toggle.includes("hitSlop={HIT_SLOP_CHIP}"));
    assert.ok(toggle.includes('testID="admin-round-recalc-toggle-blocked"'));
    assert.ok(toggle.includes("accessibilityState={{ expanded: showBlocked }}"));
    assert.ok(win.includes("const blockedCount = blockedRoundsCount(rows)"));
  });

  it("«Scegli tutti i ricalcolabili» sceglie solo i visibili ricalcolabili e si spegne se non ce ne sono", () => {
    assert.ok(win.includes("const selectableVisibleKeys = selectAllRoundKeys(visibleRows)"));
    assert.ok(win.includes("disabled={running || selectableVisibleKeys.length === 0}"));
    assert.ok(win.includes("setSelectedKeys(selectAllRoundKeys(visibleRecalcRounds(rows, showBlocked)))"));
  });

  it("senza turni visibili compare «Nessun turno» (e il pulsante per vedere quelli grigi resta)", () => {
    assert.ok(win.includes("visibleRows.length === 0"));
    assert.ok(win.includes('testID="admin-round-recalc-rounds-empty"'));
  });
});

describe("Ricalcola turno (app): «Motivo» e «Ricalcola con…» in un piede sempre visibile", () => {
  it("il piede sta DOPO lo scorrimento, non dentro: la lista scorre, il piede resta", () => {
    const scrollStart = win.indexOf("<ScrollView");
    const scrollEnd = win.indexOf("</ScrollView>");
    const footer = win.indexOf('testID="admin-round-recalc-footer"');
    assert.ok(scrollStart > 0 && scrollEnd > scrollStart && footer > scrollEnd, "piede fuori dalla ScrollView");
    const inside = win.slice(scrollStart, scrollEnd);
    assert.ok(!inside.includes('testID="admin-round-recalc-reason"'), "il motivo non è nella lista");
    assert.ok(!inside.includes('testID="admin-round-recalc-submit"'), "il pulsante non è nella lista");
    const foot = win.slice(footer, win.indexOf("<ConfirmDialog"));
    assert.ok(foot.includes('testID="admin-round-recalc-reason"'));
    assert.ok(foot.includes('testID="admin-round-recalc-submit"'));
    assert.ok(foot.includes("{recalcSubmitLabel(formula)}"));
  });

  it("il piede sale sopra la tastiera e sopra la barra di sistema", () => {
    assert.ok(/local\.footer, \{ paddingBottom: spacing\.sm \+ insets\.bottom \+ keyboardInset \}/.test(win));
    const style = body(win, "    footer: {", "    footerTitle: {");
    assert.ok(style.includes("borderTopWidth: 1"));
    assert.ok(style.includes("backgroundColor: colors.background"));
    // La lista prende lo spazio che resta (flex: 1) e il piede non si schiaccia.
    assert.ok(/scroll: \{\s*flex: 1,/.test(win));
  });

  it("il campo del motivo è più basso (64 dp) ma cresce fino a 120 dp: il piede non mangia la lista", () => {
    const style = body(win, "    reasonInput: {", "    logReason: {");
    assert.ok(/minHeight: 64/.test(style) && /maxHeight: 120/.test(style));
  });

  it("avanzamento e risultato stanno in alto nella lista e la lista torna in cima quando parte e quando finisce", () => {
    const run = body(win, "async function onConfirmRun()", "function requestClose()");
    assert.ok(run.includes("scrollRef.current?.scrollTo({ y: 0, animated: true })"));
    assert.ok((run.match(/scrollTo\(\{ y: 0/g) ?? []).length >= 2, "all'avvio e alla fine");
  });

  it("con la tastiera aperta l'elenco di «cosa manca» non occupa posto", () => {
    assert.ok(win.includes("missing.length > 0 && !running && keyboardInset === 0"));
  });
});

describe("Ricalcola turno (app): un solo riquadro d'errore di caricamento, in italiano", () => {
  it("la finestra non fa più un riquadro per ogni richiesta e non mostra il testo del server", () => {
    assert.ok(!win.includes("loadErrors"), "niente elenco di riquadri");
    assert.ok(!win.includes('title="Dati non disponibili"'));
    assert.ok(!/Impossibile caricare (le formule|i turni|il registro)/.test(win));
    const reload = body(win, "const reload = useCallback(", "useEffect(() => {\n    void reload();");
    assert.ok(!reload.includes("getApiErrorMessage"), "il testo del server non entra nell'errore di caricamento");
    assert.ok(reload.includes("setFormulasFailed(true)") && reload.includes("setRoundsFailed(true)") && reload.includes("setLogFailed(true)"));
  });

  it("il riquadro è uno e usa titolo e frase fissi del patto con «Riprova»", () => {
    assert.equal((win.match(/testID="admin-round-recalc-load-error"/g) ?? []).length, 1);
    assert.ok(win.includes("recalcLoadError({"));
    assert.ok(win.includes("title={loadError.title}") && win.includes("message={loadError.message}"));
    assert.ok(win.includes("{ROUND_RECALC_TEXTS.retryLabel}"));
    assert.ok(!/>Riprova</.test(win), "«Riprova» viene dai testi condivisi");
    assert.ok(win.includes('testID="admin-round-recalc-retry"'));
  });
});

describe("Ricalcola turno (app): testi e pulsante spento si leggono (almeno 4,5:1, tema chiaro e scuro)", () => {
  const ui = read("../../admin/adminUiStyles.ts");

  it("il pulsante spento non usa più la trasparenza: fondo e testo espliciti dai token", () => {
    const disabled = body(ui, "  buttonDisabled: {", "  rowActions: {");
    assert.ok(/backgroundColor: colors\.backgroundSubtle/.test(disabled));
    assert.ok(/color: colors\.foregroundMuted/.test(disabled));
    assert.ok(!/opacity/.test(disabled));
    const submit = body(win, 'testID="admin-round-recalc-submit"', "{/* Cosa manca");
    assert.ok(/styles\.button, !submitEnabled && styles\.buttonDisabled/.test(win));
    assert.ok(submit.includes("styles.buttonLabelDisabled"));
  });

  it("testo del pulsante spento sul suo fondo: almeno 4,5:1 in tutti e due i temi", () => {
    for (const scheme of ["light", "dark"] as const) {
      const c = schemeColors(scheme);
      const ratio = contrastRatio(c.foregroundMuted!, c.backgroundSubtle!);
      assert.ok(ratio >= 4.5, `${scheme}: pulsante spento ${ratio.toFixed(2)}:1`);
    }
  });

  it("turni non ricalcolabili («Saltato», «Non ancora giocato»): riga, stato e motivo ≥ 4,5:1 sul fondo spento", () => {
    for (const scheme of ["light", "dark"] as const) {
      const c = schemeColors(scheme);
      for (const [name, color] of [
        ["riga", c.foreground!],
        ["stato e motivo", c.foregroundMuted!],
      ] as const) {
        const ratio = contrastRatio(color, c.backgroundSubtle!);
        assert.ok(ratio >= 4.5, `${scheme}: ${name} ${ratio.toFixed(2)}:1`);
      }
    }
    assert.ok(/roundLineBlocked: \{\s*color: colors\.foreground,/.test(win));
    assert.ok(/roundStatusBlocked: \{\s*color: colors\.foregroundMuted,/.test(win));
    assert.ok(/blockedReason: \{\s*color: colors\.foregroundMuted,/.test(win));
    // Il testo non si attenua con la trasparenza.
    const blocked = body(win, "    roundRowBlocked: {", "    markBlocked: {");
    assert.ok(!/opacity/.test(blocked));
  });

  it("«Chiudi» spento durante il lavoro usa lo stesso stato leggibile", () => {
    assert.ok(win.includes("running && styles.buttonDisabled"));
    assert.ok(win.includes("running && styles.buttonLabelDisabled"));
  });
});

describe("Operatore › Turni (app): le etichette dei pulsanti spenti si leggono", () => {
  it("«Sincronizza turni» ha l'etichetta del pulsante chiaro (non il bianco del pulsante pieno) e lo stato spento leggibile", () => {
    const sync = body(screen, 'testID="admin-turni-sync-all"', 'testID="admin-turni-calendar-sync-all"');
    assert.ok(sync.includes("styles.secondaryButtonLabel"));
    assert.ok(!/styles\.buttonLabel[,\]}]/.test(sync), "niente etichetta bianca su un fondo chiaro");
    assert.ok(sync.includes("syncingTurns && styles.buttonLabelDisabled"));
    const pressable = screen.slice(screen.lastIndexOf("<Pressable", screen.indexOf('testID="admin-turni-sync-all"')));
    assert.ok(pressable.includes("syncingTurns && styles.buttonDisabled"));
  });

  it("nessun pulsante di «Turni» si spegne più con la sola trasparenza", () => {
    assert.ok(!/styles\.secondaryButton, [^\]]*&& styles\.disabled/.test(screen));
    assert.ok(!/styles\.button, [^\]]*&& styles\.disabled/.test(screen));
    assert.ok((screen.match(/styles\.buttonLabelDisabled/g) ?? []).length >= 12);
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
