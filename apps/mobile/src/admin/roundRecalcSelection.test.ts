import {
  ROUND_RECALC_TEXTS as CONTRACT_TEXTS,
  recalcBlockedToggleLabel,
  roundRecalcErrorLine as contractErrorLine,
  roundRecalcSubmitLabel as contractSubmitLabel,
  visibleRecalcRounds,
} from "../../../../packages/contracts/src/roundRecalc.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ROUND_RECALC_PATHS,
  ROUND_RECALC_REASON_REQUIRED,
  canSubmitRoundRecalc,
  formulaChoiceTitle,
  recalcRoundFormulaText,
  recalcRoundLine,
  recalcRoundStatusLabel,
  type RatingFormulaInfo,
  type RecalcRoundRow,
  type RoundRecalcLogEntry,
} from "../../../../packages/contracts/src/roundRecalc.ts";
import {
  ROUND_RECALC_LOG_LIMIT,
  ROUND_RECALC_SESSION_MESSAGE,
  ROUND_RECALC_TEXTS,
  appendQuery,
  blockedRoundsCount,
  buildRoundRecalcRequest,
  formatRecalcDateTime,
  isRecalcSubmitEnabled,
  isRoundSelectable,
  missingRecalcInputs,
  pruneSelection,
  recalcCloseA11yLabel,
  recalcLoadError,
  recalcLogLines,
  recalcRoundA11yLabel,
  recalcScopeLabel,
  recalcSubmitLabel,
  revertPreset,
  roundIdsOfSelection,
  roundRecalcButtonA11yLabel,
  roundRecalcErrorLines,
  roundRecalcResultSummary,
  roundRecalcResultTitle,
  roundsSelectedText,
  selectAllRoundKeys,
  selectedRows,
  toggleRoundKey,
} from "./roundRecalcSelection.ts";

const FORMULAS: RatingFormulaInfo[] = [
  {
    version: "beta-v0.1",
    label: "Formula attuale",
    description: "La formula di oggi.",
    introducedOn: "2026-11-12",
    isDefault: true,
  },
  {
    version: "beta-v0.2",
    label: "Nuova formula (variante C)",
    description: "La variante C della simulazione.",
    introducedOn: "2026-12-01",
    isDefault: false,
  },
];

function row(overrides: Partial<RecalcRoundRow> & { key: string }): RecalcRoundRow {
  return {
    roundIds: [`${overrides.key}-r1`],
    leagueIds: ["lega-a"],
    leaguesCount: 1,
    roundNumber: 13,
    label: "Turno 13",
    windowStart: null,
    windowEnd: null,
    status: "homologated",
    canRecalc: true,
    blockedReason: null,
    formulaVersion: "beta-v0.1",
    calculatedAt: "2026-11-29T20:00:00Z",
    ...overrides,
  };
}

const ROWS: RecalcRoundRow[] = [
  row({ key: "t14", roundNumber: 14, label: "Turno 14", canRecalc: false, blockedReason: "Ci sono partite in corso.", status: "in_progress", formulaVersion: null, calculatedAt: null }),
  row({ key: "t13", roundNumber: 13, label: "Turno 13", roundIds: ["r13-a", "r13-b"], leagueIds: ["lega-a", "lega-b"], leaguesCount: 2 }),
  row({ key: "t12", roundNumber: 12, label: "Turno 12", formulaVersion: "beta-v0.2" }),
  row({ key: "t11", roundNumber: 11, label: "Turno 11", roundIds: ["r13-b", "r11-a"] }),
];

describe("Ricalcola turno (app): ambito e nomi dei pulsanti", () => {
  it("l'ambito è «Tutte le leghe attive» o il nome della lega", () => {
    assert.equal(recalcScopeLabel({ leagueId: null, leagueName: null }), "Tutte le leghe attive");
    assert.equal(recalcScopeLabel({ leagueId: "lega-a", leagueName: "Lega Alfa" }), "Lega Alfa");
    // Nome vuoto con una lega scelta: meglio il testo generico che una riga vuota.
    assert.equal(recalcScopeLabel({ leagueId: "lega-a", leagueName: "  " }), "Tutte le leghe attive");
  });

  it("il pulsante «Ricalcola turno» nomina la lega per il lettore di schermo", () => {
    assert.equal(roundRecalcButtonA11yLabel("Lega Alfa"), "Ricalcola turno della lega Lega Alfa");
    assert.equal(roundRecalcButtonA11yLabel(null), "Ricalcola turno di tutte le leghe attive");
    assert.equal(
      recalcCloseA11yLabel({ leagueId: "lega-a", leagueName: "Lega Alfa" }),
      "Chiudi la finestra Ricalcola turno della lega Lega Alfa",
    );
    assert.equal(
      recalcCloseA11yLabel({ leagueId: null, leagueName: null }),
      "Chiudi la finestra Ricalcola turno",
    );
  });

  it("i nomi concordati con il sito sono scritti così", () => {
    assert.equal(ROUND_RECALC_TEXTS.windowTitle, "Ricalcola turno");
    assert.equal(ROUND_RECALC_TEXTS.logHeading, "Registro dei ricalcoli");
    assert.equal(ROUND_RECALC_TEXTS.revertLabel, "Torna alla formula precedente");
    assert.equal(ROUND_RECALC_TEXTS.selectAllLabel, "Scegli tutti i ricalcolabili");
    assert.equal(ROUND_RECALC_TEXTS.defaultBadge, "in uso per i turni nuovi");
    assert.equal(ROUND_RECALC_LOG_LIMIT, 10);
  });

  it("il pulsante dell'azione dice «Ricalcola con <nome formula>»", () => {
    assert.equal(recalcSubmitLabel(FORMULAS[1]!), "Ricalcola con Nuova formula (variante C)");
    assert.equal(recalcSubmitLabel(null), "Ricalcola turno");
  });
});

describe("Ricalcola turno (app): scelta dei turni", () => {
  it("solo i turni ricalcolabili si possono scegliere; quelli con partite in corso restano grigi", () => {
    assert.equal(isRoundSelectable(ROWS[0]!), false);
    assert.equal(isRoundSelectable(ROWS[1]!), true);
    assert.deepEqual(selectAllRoundKeys(ROWS), ["t13", "t12", "t11"]);
  });

  it("«Scegli tutti i ricalcolabili» con nessuna riga ricalcolabile non sceglie niente", () => {
    assert.deepEqual(selectAllRoundKeys([ROWS[0]!]), []);
    assert.deepEqual(selectAllRoundKeys([]), []);
  });

  it("un tocco sceglie o toglie la riga; sulle righe grigie non fa niente", () => {
    assert.deepEqual(toggleRoundKey([], ROWS, "t13"), ["t13"]);
    assert.deepEqual(toggleRoundKey(["t13"], ROWS, "t12"), ["t13", "t12"]);
    assert.deepEqual(toggleRoundKey(["t13", "t12"], ROWS, "t13"), ["t12"]);
    assert.deepEqual(toggleRoundKey(["t13"], ROWS, "t14"), ["t13"]);
    assert.deepEqual(toggleRoundKey(["t13"], ROWS, "boh"), ["t13"]);
  });

  it("dopo il ricaricamento restano scelte solo le righe ancora in elenco e ricalcolabili", () => {
    assert.deepEqual(pruneSelection(["t11", "t13", "t14", "sparita"], ROWS), ["t13", "t11"]);
    assert.deepEqual(pruneSelection([], ROWS), []);
  });

  it("i turni di lega da ricalcolare sono quelli delle righe scelte, senza doppioni, nell'ordine dell'elenco", () => {
    assert.deepEqual(roundIdsOfSelection(ROWS, ["t11", "t13"]), ["r13-a", "r13-b", "r11-a"]);
    // Una riga grigia non entra mai, nemmeno se per errore risulta scelta.
    assert.deepEqual(roundIdsOfSelection(ROWS, ["t14"]), []);
    assert.deepEqual(selectedRows(ROWS, ["t12", "t14"]).map((item) => item.key), ["t12"]);
  });

  it("il conteggio dei turni scelti si legge in italiano", () => {
    assert.equal(roundsSelectedText(0), "Nessun turno scelto");
    assert.equal(roundsSelectedText(1), "1 turno scelto");
    assert.equal(roundsSelectedText(3), "3 turni scelti");
  });
});

describe("Ricalcola turno (app): motivo obbligatorio e pulsante «Ricalcola»", () => {
  const base = { rows: ROWS, selectedKeys: ["t13", "t12"], formulaVersion: "beta-v0.2", reason: "  Variante C approvata  " };

  it("la richiesta ha turni, formula e motivo ripulito dagli spazi", () => {
    assert.deepEqual(buildRoundRecalcRequest(base), {
      roundIds: ["r13-a", "r13-b", "t12-r1"],
      formulaVersion: "beta-v0.2",
      reason: "Variante C approvata",
    });
  });

  it("senza motivo (anche solo spazi), senza formula o senza turni la richiesta non nasce", () => {
    assert.equal(buildRoundRecalcRequest({ ...base, reason: "   " }), null);
    assert.equal(buildRoundRecalcRequest({ ...base, reason: "" }), null);
    assert.equal(buildRoundRecalcRequest({ ...base, formulaVersion: null }), null);
    assert.equal(buildRoundRecalcRequest({ ...base, selectedKeys: [] }), null);
    assert.equal(buildRoundRecalcRequest({ ...base, selectedKeys: ["t14"] }), null);
  });

  it("cosa manca si elenca nell'ordine della finestra: formula, turni, motivo", () => {
    assert.deepEqual(missingRecalcInputs({ roundIds: [], formulaVersion: null, reason: "" }), [
      "formula",
      "rounds",
      "reason",
    ]);
    assert.deepEqual(missingRecalcInputs({ roundIds: ["a"], formulaVersion: "beta-v0.1", reason: " " }), ["reason"]);
    assert.deepEqual(missingRecalcInputs({ roundIds: ["a"], formulaVersion: "beta-v0.1", reason: "ok" }), []);
    assert.equal(ROUND_RECALC_REASON_REQUIRED, "Indica il motivo del ricalcolo.");
  });

  it("«cosa manca» e la regola del patto (`canSubmitRoundRecalc`) dicono sempre la stessa cosa", () => {
    for (const roundIds of [[], ["a"]]) {
      for (const formulaVersion of [null, "beta-v0.1"]) {
        for (const reason of ["", "  ", "motivo"]) {
          const input = { roundIds, formulaVersion, reason };
          assert.equal(missingRecalcInputs(input).length === 0, canSubmitRoundRecalc(input), JSON.stringify(input));
        }
      }
    }
  });

  it("il pulsante si accende solo con tutto compilato e nessun altro lavoro in corso", () => {
    assert.equal(isRecalcSubmitEnabled({ canSubmit: true, busy: false, loading: false }), true);
    assert.equal(isRecalcSubmitEnabled({ canSubmit: false, busy: false, loading: false }), false);
    assert.equal(isRecalcSubmitEnabled({ canSubmit: true, busy: true, loading: false }), false);
    assert.equal(isRecalcSubmitEnabled({ canSubmit: true, busy: false, loading: true }), false);
  });
});

describe("Ricalcola turno (app): testi delle righe con le funzioni del patto", () => {
  it("la scheda della formula ha nome, versione e data; la riga del turno dice con quale formula e quando", () => {
    assert.equal(formulaChoiceTitle(FORMULAS[0]!), "Formula attuale · beta-v0.1 · creata il 12/11/2026");
    assert.equal(
      recalcRoundLine(ROWS[1]!, FORMULAS, { showLeagues: true }),
      "Turno 13 · calcolato con Formula attuale (beta-v0.1) il 29/11/2026 · 2 leghe",
    );
    assert.equal(recalcRoundLine(ROWS[0]!, FORMULAS), "Turno 14 · mai calcolato");
    assert.equal(recalcRoundStatusLabel(ROWS[0]!.status), "Partite in corso");
  });

  it("per il lettore di schermo la riga dice stato, motivo del blocco e lega", () => {
    assert.equal(
      recalcRoundA11yLabel({
        line: "Turno 14 · mai calcolato",
        statusLabel: "Partite in corso",
        blockedReason: "Ci sono partite in corso.",
        leagueName: "Lega Alfa",
      }),
      "Turno 14 · mai calcolato. Partite in corso. non ricalcolabile: Ci sono partite in corso.. lega Lega Alfa",
    );
    assert.equal(
      recalcRoundA11yLabel({ line: "Turno 13", statusLabel: "Omologato", blockedReason: null, leagueName: null }),
      "Turno 13. Omologato",
    );
  });
});

describe("Ricalcola turno (app): «Torna alla formula precedente»", () => {
  const entry: RoundRecalcLogEntry = {
    id: "log-1",
    at: "2026-12-01T14:33:00Z",
    actorName: "Rosario",
    leagueId: "lega-a",
    leagueName: "Lega Alfa",
    roundNumber: 12,
    fromVersion: "beta-v0.1",
    toVersion: "beta-v0.2",
    reason: "Prova della variante C",
    status: "ok",
    message: null,
  };

  it("prepara formula di prima e turno, senza applicare niente e senza motivo", () => {
    const preset = revertPreset(entry, ROWS, FORMULAS);
    assert.equal(preset.kind, "ready");
    if (preset.kind !== "ready") return;
    assert.equal(preset.formulaVersion, "beta-v0.1");
    assert.deepEqual(preset.selectedKeys, ["t12"]);
    assert.match(preset.notice, /Non è ancora cambiato niente/);
    assert.match(preset.notice, /scrivi il motivo/);
    // Il risultato è solo una scelta: non ha motivo, né turni di lega, né parte da solo.
    assert.deepEqual(Object.keys(preset).sort(), ["formulaVersion", "kind", "notice", "selectedKeys"]);
  });

  it("con tutte le leghe sceglie la riga che comprende la lega della voce del registro", () => {
    const preset = revertPreset({ ...entry, roundNumber: 13, leagueId: "lega-b" }, [{ ...ROWS[1]!, formulaVersion: "beta-v0.2" }], FORMULAS);
    assert.equal(preset.kind, "ready");
    if (preset.kind === "ready") assert.deepEqual(preset.selectedKeys, ["t13"]);
  });

  it("niente pulsante per i ricalcoli falliti o senza formula di partenza", () => {
    assert.deepEqual(revertPreset({ ...entry, status: "failed" }, ROWS, FORMULAS), { kind: "none" });
    assert.deepEqual(revertPreset({ ...entry, fromVersion: null }, ROWS, FORMULAS), { kind: "none" });
    assert.deepEqual(revertPreset({ ...entry, fromVersion: "beta-v0.2" }, ROWS, FORMULAS), { kind: "none" });
  });

  it("pulsante spento con il motivo se il turno non è in elenco, è bloccato o ha già quella formula", () => {
    assert.deepEqual(revertPreset({ ...entry, roundNumber: 3 }, ROWS, FORMULAS), {
      kind: "unavailable",
      reason: "Questo turno non è nell'elenco qui sopra.",
    });
    assert.deepEqual(revertPreset({ ...entry, roundNumber: null }, ROWS, FORMULAS), {
      kind: "unavailable",
      reason: "Questo turno non è nell'elenco qui sopra.",
    });
    assert.deepEqual(revertPreset({ ...entry, roundNumber: 14 }, ROWS, FORMULAS), {
      kind: "unavailable",
      reason: "Ci sono partite in corso.",
    });
    // Il turno 13 usa già beta-v0.1: tornarci non cambia niente.
    assert.deepEqual(revertPreset({ ...entry, roundNumber: 13 }, ROWS, FORMULAS), {
      kind: "unavailable",
      reason: "Il turno è già calcolato con questa formula.",
    });
    assert.deepEqual(revertPreset({ ...entry, fromVersion: "beta-v0.0" }, ROWS, FORMULAS), {
      kind: "unavailable",
      reason: "La formula di prima non è più disponibile.",
    });
  });
});

describe("Ricalcola turno (app): risultato e registro", () => {
  it("il risultato riassume leghe e turni; con errori il titolo lo dice", () => {
    const ok = { leagues: 3, roundsConsidered: 5, roundsRecalculated: 5, roundsFailed: 0, errors: [] };
    assert.equal(roundRecalcResultSummary(ok), "Leghe: 3. Turni considerati: 5, ricalcolati: 5, falliti: 0.");
    assert.equal(roundRecalcResultTitle(ok), "Turni ricalcolati");
    const partial = { ...ok, roundsRecalculated: 4, roundsFailed: 1, errors: [{ leagueName: "Alfa", roundNumber: "13", message: "Voti mancanti" }] };
    assert.equal(roundRecalcResultTitle(partial), "Ricalcolo finito con errori");
    assert.deepEqual(roundRecalcErrorLines(partial.errors), ["Lega Alfa · turno 13 · Voti mancanti"]);
    assert.deepEqual(roundRecalcErrorLines([{ leagueName: "", roundNumber: "", message: "" }]), ["Errore sconosciuto."]);
    assert.deepEqual(roundRecalcErrorLines(undefined), []);
  });

  it("ogni voce del registro dice lega (se tutte), turno, cambio formula, chi e quando, motivo, esito", () => {
    const entry: RoundRecalcLogEntry = {
      id: "log-2",
      at: "2026-12-01T14:33:00Z",
      actorName: "Rosario",
      leagueId: "lega-a",
      leagueName: "Lega Alfa",
      roundNumber: 12,
      fromVersion: "beta-v0.1",
      toVersion: "beta-v0.2",
      reason: "Prova della variante C",
      status: "ok",
      message: null,
    };
    const options = {
      showLeague: true,
      formulaText: (version: string | null) => recalcRoundFormulaText(version, FORMULAS),
      dateTimeText: formatRecalcDateTime(entry.at),
    };
    assert.deepEqual(recalcLogLines(entry, options), {
      title: "Lega Alfa · Turno 12",
      change: "Formula attuale (beta-v0.1) → Nuova formula (variante C) (beta-v0.2)",
      by: "Rosario · 01/12/2026 15:33",
      reason: "Prova della variante C",
      outcome: "Riuscito",
      ok: true,
    });
    assert.equal(recalcLogLines(entry, { ...options, showLeague: false }).title, "Turno 12");
    const failed = recalcLogLines({ ...entry, status: "failed", message: "Voti mancanti", fromVersion: null }, options);
    assert.equal(failed.outcome, "Non riuscito: Voti mancanti");
    assert.equal(failed.ok, false);
    assert.equal(failed.change, "mai calcolato → Nuova formula (variante C) (beta-v0.2)");
    assert.equal(recalcLogLines({ ...entry, status: "failed", message: null }, options).outcome, "Non riuscito");
  });

  it("data e ora del registro sono sempre GG/MM/AAAA HH:MM, ora di Roma", () => {
    assert.equal(formatRecalcDateTime("2026-12-01T14:33:00Z"), "01/12/2026 15:33");
    assert.equal(formatRecalcDateTime("2026-07-01T10:05:00Z"), "01/07/2026 12:05");
    assert.equal(formatRecalcDateTime("2026-12-01T23:30:00Z"), "02/12/2026 00:30");
    assert.equal(formatRecalcDateTime(null), "–");
    assert.equal(formatRecalcDateTime("boh"), "–");
  });
});

describe("Ricalcola turno (app): indirizzi con i percorsi del patto", () => {
  it("aggiunge solo i parametri valorizzati", () => {
    assert.equal(appendQuery(ROUND_RECALC_PATHS.rounds, {}), "/admin/turni/ricalcolo/turni");
    assert.equal(appendQuery(ROUND_RECALC_PATHS.rounds, { leagueId: null }), "/admin/turni/ricalcolo/turni");
    assert.equal(
      appendQuery(ROUND_RECALC_PATHS.rounds, { leagueId: "3f2b" }),
      "/admin/turni/ricalcolo/turni?leagueId=3f2b",
    );
    assert.equal(
      appendQuery(ROUND_RECALC_PATHS.log, { leagueId: undefined, limit: 10 }),
      "/admin/turni/ricalcolo/registro?limit=10",
    );
    assert.equal(
      appendQuery(ROUND_RECALC_PATHS.log, { leagueId: "a b", limit: ROUND_RECALC_LOG_LIMIT }),
      "/admin/turni/ricalcolo/registro?leagueId=a+b&limit=10",
    );
  });
});

describe("Ricalcola turno (app): stessi testi e stessa riga d'errore del patto e del sito", () => {
  it("ogni testo condiviso del patto è identico a quello dell'app", () => {
    for (const [key, value] of Object.entries(CONTRACT_TEXTS)) {
      if (key in ROUND_RECALC_TEXTS) {
        assert.equal((ROUND_RECALC_TEXTS as Record<string, string>)[key], value, key);
      }
    }
    // Quelli che l'app usa con un altro nome o in un'altra forma.
    assert.equal(ROUND_RECALC_TEXTS.reasonHeading, CONTRACT_TEXTS.reasonLabel);
    assert.equal(ROUND_RECALC_TEXTS.logHeading, CONTRACT_TEXTS.logHeading);
    assert.equal(ROUND_RECALC_TEXTS.revertLabel, CONTRACT_TEXTS.revertLabel);
    assert.equal(ROUND_RECALC_TEXTS.scopeAll, CONTRACT_TEXTS.scopeAll);
  });

  it("la riga d'errore dell'app è quella del patto; il pulsante dell'azione anche", () => {
    const errors = [
      { leagueName: "Alfa", roundNumber: "13", message: "Voti mancanti" },
      { leagueName: "", roundNumber: "", message: "" },
      { leagueName: "Beta", roundNumber: "", message: "Turno non finito" },
    ];
    assert.deepEqual(roundRecalcErrorLines(errors), errors.map((error) => contractErrorLine(error)));
    const formula = { label: "Nuova formula (variante C)" };
    assert.equal(recalcSubmitLabel(formula), contractSubmitLabel(formula));
    assert.equal(recalcSubmitLabel(null), contractSubmitLabel(null));
  });
});

describe("Ricalcola turno (app): di serie solo i turni ricalcolabili (verifica grafica del 2/12)", () => {
  // Come nella vita vera: pochi turni ricalcolabili e tanti grigi (in corso, futuri, saltati).
  const MANY: RecalcRoundRow[] = [
    row({ key: "t14", roundNumber: 14, label: "Turno 14", canRecalc: false, blockedReason: "Ci sono partite in corso.", status: "in_progress" }),
    row({ key: "t13", roundNumber: 13, label: "Turno 13" }),
    row({ key: "t12", roundNumber: 12, label: "Turno 12" }),
    row({ key: "t3", roundNumber: 3, label: "Turno 3", canRecalc: false, blockedReason: "Turno saltato.", status: "skipped" }),
    row({ key: "t40", roundNumber: 40, label: "Turno 40", canRecalc: false, blockedReason: "Non ancora giocato.", status: "upcoming", formulaVersion: null, calculatedAt: null }),
  ];

  it("senza chiedere niente si vedono solo i ricalcolabili, nell'ordine dell'elenco", () => {
    assert.deepEqual(visibleRecalcRounds(MANY, false).map((item) => item.key), ["t13", "t12"]);
  });

  it("con «Mostra anche i turni non ricalcolabili» si vedono tutti", () => {
    assert.deepEqual(visibleRecalcRounds(MANY, true).map((item) => item.key), ["t14", "t13", "t12", "t3", "t40"]);
  });

  it("i turni nascosti si contano e il pulsante dice quanti sono (frase del patto)", () => {
    assert.equal(blockedRoundsCount(MANY), 3);
    assert.equal(blockedRoundsCount([]), 0);
    assert.equal(blockedRoundsCount([ROWS[1]!]), 0);
    assert.equal(recalcBlockedToggleLabel(3, false), "Mostra anche i turni non ricalcolabili (3)");
    assert.equal(recalcBlockedToggleLabel(3, true), "Nascondi i turni non ricalcolabili");
    assert.equal(ROUND_RECALC_TEXTS.showBlockedLabel, "Mostra anche i turni non ricalcolabili");
    assert.equal(ROUND_RECALC_TEXTS.hideBlockedLabel, "Nascondi i turni non ricalcolabili");
  });

  it("«Scegli tutti i ricalcolabili» sulle righe visibili sceglie solo i ricalcolabili, con i grigi nascosti o mostrati", () => {
    assert.deepEqual(selectAllRoundKeys(visibleRecalcRounds(MANY, false)), ["t13", "t12"]);
    // Anche con i grigi in vista non ne sceglie nessuno.
    assert.deepEqual(selectAllRoundKeys(visibleRecalcRounds(MANY, true)), ["t13", "t12"]);
    // Se i ricalcolabili non ci sono, non sceglie niente e il pulsante si spegne.
    const onlyBlocked = MANY.filter((item) => !item.canRecalc);
    assert.deepEqual(selectAllRoundKeys(visibleRecalcRounds(onlyBlocked, false)), []);
    assert.deepEqual(visibleRecalcRounds(onlyBlocked, false), []);
  });

  it("nascondere i grigi non cambia la scelta: i turni grigi non si scelgono mai", () => {
    const chosen = toggleRoundKey(toggleRoundKey([], MANY, "t13"), MANY, "t14");
    assert.deepEqual(chosen, ["t13"]);
    assert.deepEqual(pruneSelection(chosen, MANY), ["t13"]);
  });

  it("il testo del pulsante e quello di «Nascondi» sono identici a quelli del patto e del sito", () => {
    assert.equal(ROUND_RECALC_TEXTS.showBlockedLabel, CONTRACT_TEXTS.showBlockedLabel);
    assert.equal(ROUND_RECALC_TEXTS.hideBlockedLabel, CONTRACT_TEXTS.hideBlockedLabel);
  });
});

describe("Ricalcola turno (app): un solo riquadro d'errore di caricamento, in italiano", () => {
  it("senza errori nessun riquadro", () => {
    assert.equal(recalcLoadError({ formulas: false, rounds: false, log: false }), null);
  });

  it("formule, turni e registro che falliscono insieme danno UN riquadro con i testi fissi del patto", () => {
    const all = recalcLoadError({ formulas: true, rounds: true, log: true });
    assert.deepEqual(all, {
      title: CONTRACT_TEXTS.loadErrorTitle,
      message: CONTRACT_TEXTS.loadErrorMessage,
    });
    assert.equal(all?.title, "Non riesco a caricare i dati");
    assert.equal(all?.message, "Controlla la connessione e riprova.");
    // Un errore solo, o un altro: stesso riquadro.
    for (const input of [
      { formulas: true, rounds: false, log: false },
      { formulas: false, rounds: true, log: false },
      { formulas: false, rounds: false, log: true },
    ]) {
      assert.deepEqual(recalcLoadError(input), all);
    }
  });

  it("senza accesso dice di accedere di nuovo, sempre con lo stesso titolo", () => {
    const missing = recalcLoadError({ formulas: false, rounds: false, log: false, sessionMissing: true });
    assert.equal(missing?.title, CONTRACT_TEXTS.loadErrorTitle);
    assert.equal(missing?.message, ROUND_RECALC_SESSION_MESSAGE);
    assert.equal(ROUND_RECALC_SESSION_MESSAGE, "Sessione non disponibile. Accedi di nuovo.");
  });

  it("nessun testo in inglese del server passa dal riquadro", () => {
    const error = recalcLoadError({ formulas: true, rounds: true, log: true });
    assert.ok(!/failed|respond|error/i.test(`${error?.title} ${error?.message}`));
    assert.equal(ROUND_RECALC_TEXTS.retryLabel, "Riprova");
    assert.equal(ROUND_RECALC_TEXTS.retryLabel, CONTRACT_TEXTS.retryLabel);
  });
});
