import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  absenceChipLabel,
  absenceKindLabel,
  absenceLine,
  doubtNoteText,
  italianAbsenceText,
} from "./providerAbsence.ts";

describe("rientro in italiano (Rosario 27/11)", () => {
  it("i casi dello schermo «Partita»", () => {
    assert.equal(italianAbsenceText("Mid December 2026"), "metà dicembre 2026");
    assert.equal(italianAbsenceText("Early December 2026"), "inizio dicembre 2026");
    assert.equal(italianAbsenceText("Early January 2027"), "inizio gennaio 2027");
    assert.equal(italianAbsenceText("Late February 2027"), "fine febbraio 2027");
  });

  it("tutti i mesi e le abbreviazioni", () => {
    const months: Array<[string, string]> = [
      ["January", "gennaio"],
      ["February", "febbraio"],
      ["March", "marzo"],
      ["April", "aprile"],
      ["May", "maggio"],
      ["June", "giugno"],
      ["July", "luglio"],
      ["August", "agosto"],
      ["September", "settembre"],
      ["October", "ottobre"],
      ["November", "novembre"],
      ["December", "dicembre"],
    ];
    for (const [english, italian] of months) {
      assert.equal(italianAbsenceText(`Mid ${english} 2027`), `metà ${italian} 2027`);
      assert.equal(italianAbsenceText(`${english} 2027`), `${italian} 2027`);
      assert.equal(italianAbsenceText(`late ${english.slice(0, 3)} 2027`), `fine ${italian} 2027`);
    }
    assert.equal(italianAbsenceText("Sept 2027"), "settembre 2027");
  });

  it("senza anno, con maiuscole e trattini diversi", () => {
    assert.equal(italianAbsenceText("Mid-December"), "metà dicembre");
    assert.equal(italianAbsenceText("EARLY JANUARY"), "inizio gennaio");
    assert.equal(italianAbsenceText("  late   March 2027  "), "fine marzo 2027");
    assert.equal(italianAbsenceText("End of May 2027"), "fine maggio 2027");
    assert.equal(italianAbsenceText("Beginning of April"), "inizio aprile");
    assert.equal(italianAbsenceText("Early 2027"), "inizio 2027");
  });

  it("le date precise restano precise", () => {
    assert.equal(italianAbsenceText("2026-12-12"), "12/12/2026");
    assert.equal(italianAbsenceText("2026-12-05T00:00:00Z"), "05/12/2026");
    assert.equal(italianAbsenceText("12 Dec 2026"), "12 dicembre 2026");
    assert.equal(italianAbsenceText("1st January 2027"), "1 gennaio 2027");
    assert.equal(italianAbsenceText("Dec 12, 2026"), "12 dicembre 2026");
    assert.equal(italianAbsenceText("March 3rd"), "3 marzo");
    // Già in numeri all'italiana: non si tocca.
    assert.equal(italianAbsenceText("12/12/2026"), "12/12/2026");
    // Data impossibile: resta com'è.
    assert.equal(italianAbsenceText("2026-13-45"), "2026-13-45");
  });

  it("durate: giorni, settimane, mesi", () => {
    assert.equal(italianAbsenceText("1 week"), "1 settimana");
    assert.equal(italianAbsenceText("3 weeks"), "3 settimane");
    assert.equal(italianAbsenceText("2-3 weeks"), "2-3 settimane");
    assert.equal(italianAbsenceText("2 to 3 months"), "2-3 mesi");
    assert.equal(italianAbsenceText("Around 4 months"), "circa 4 mesi");
    assert.equal(italianAbsenceText("1 day"), "1 giorno");
    assert.equal(italianAbsenceText("A few weeks"), "qualche settimana");
    assert.equal(italianAbsenceText("a few days"), "qualche giorno");
    assert.equal(italianAbsenceText("Back in training"), "di nuovo in allenamento");
  });
});

describe("stato in italiano", () => {
  it("«Doubtful» e gli altri stati del fornitore", () => {
    assert.equal(italianAbsenceText("Doubtful"), "Dubbio");
    assert.equal(italianAbsenceText("doubtful"), "Dubbio");
    assert.equal(italianAbsenceText("Questionable"), "Dubbio");
    assert.equal(italianAbsenceText("Out"), "Fuori");
    assert.equal(italianAbsenceText("Ruled out"), "Fuori");
    assert.equal(italianAbsenceText("Suspended"), "Squalificato");
    assert.equal(italianAbsenceText("Suspension"), "Squalificato");
    assert.equal(italianAbsenceText("Injured"), "Infortunato");
    assert.equal(italianAbsenceText("Red card"), "Espulso");
    assert.equal(italianAbsenceText("Day to day"), "Giorno per giorno");
    assert.equal(italianAbsenceText("Day-to-day"), "Giorno per giorno");
    assert.equal(italianAbsenceText("Unknown"), "rientro non noto");
    assert.equal(italianAbsenceText("Missing Fixture"), "Assente");
    assert.equal(italianAbsenceText("Illness"), "Malattia");
    assert.equal(italianAbsenceText("Personal reasons"), "Motivi personali");
  });

  it("più parti insieme si traducono una per una", () => {
    assert.equal(italianAbsenceText("Doubtful, Mid December 2026"), "Dubbio, metà dicembre 2026");
    assert.equal(italianAbsenceText("Out - Late February 2027"), "Fuori, fine febbraio 2027");
    // Una parte che non si riconosce resta com'è.
    assert.equal(italianAbsenceText("Hamstring, Early March"), "Hamstring, inizio marzo");
  });
});

describe("«Out for season» e frasi vicine (QA 29/11)", () => {
  it("la stagione intera", () => {
    assert.equal(italianAbsenceText("Out for season"), "Fuori per tutta la stagione");
    assert.equal(italianAbsenceText("Out for the season"), "Fuori per tutta la stagione");
    assert.equal(italianAbsenceText("OUT FOR SEASON"), "Fuori per tutta la stagione");
    assert.equal(italianAbsenceText("Out for the whole season."), "Fuori per tutta la stagione");
    assert.equal(italianAbsenceText("Season-ending injury"), "Fuori per tutta la stagione");
    assert.equal(italianAbsenceText("season ending"), "Fuori per tutta la stagione");
    assert.equal(italianAbsenceText("Out for the rest of the season"), "Fuori fino a fine stagione");
    assert.equal(italianAbsenceText("Out for rest of season"), "Fuori fino a fine stagione");
  });

  it("«Out until…» con data, periodo o fine stagione", () => {
    assert.equal(italianAbsenceText("Out until mid December"), "Fuori fino a metà dicembre");
    assert.equal(italianAbsenceText("Out until Early January 2027"), "Fuori fino a inizio gennaio 2027");
    assert.equal(italianAbsenceText("Out until April 2027"), "Fuori fino ad aprile 2027");
    assert.equal(italianAbsenceText("Out until 2026-12-12"), "Fuori fino al 12/12/2026");
    assert.equal(italianAbsenceText("Out until 12 Dec 2026"), "Fuori fino al 12 dicembre 2026");
    assert.equal(italianAbsenceText("Out until end of season"), "Fuori fino a fine stagione");
    assert.equal(italianAbsenceText("Out until the next match"), "Fuori fino alla prossima partita");
    assert.equal(italianAbsenceText("Out until further notice"), "Fuori fino a nuovo avviso");
    assert.equal(italianAbsenceText("Out indefinitely"), "Fuori a tempo indeterminato");
  });

  it("«Out for 3 weeks» e «Out for a few days»", () => {
    assert.equal(italianAbsenceText("Out for 3 weeks"), "Fuori per 3 settimane");
    assert.equal(italianAbsenceText("Out for 2-3 months"), "Fuori per 2-3 mesi");
    assert.equal(italianAbsenceText("Out for a few days"), "Fuori per qualche giorno");
  });

  it("una frase che non si riconosce resta com'è", () => {
    assert.equal(italianAbsenceText("Out until the cows come home"), "Out until the cows come home");
    assert.equal(italianAbsenceText("Out for 2026-12-12"), "Out for 2026-12-12");
  });

  it("tradurre due volte dà lo stesso testo", () => {
    for (const text of ["Out for season", "Out until mid December", "Out for 3 weeks", "Season-ending injury"]) {
      const once = italianAbsenceText(text);
      assert.equal(italianAbsenceText(once), once);
    }
  });

  it("la riga della scheda «Partita» per L. Colombo", () => {
    assert.equal(absenceLine("injury", "Out for season"), "Infortunio · Fuori per tutta la stagione");
    assert.doesNotMatch(absenceLine("injury", "Out for season"), /\bout\b|season/i);
  });
});

describe("testi che non si toccano", () => {
  it("vuoto o mancante è nulla", () => {
    assert.equal(italianAbsenceText(null), null);
    assert.equal(italianAbsenceText(undefined), null);
    assert.equal(italianAbsenceText(""), null);
    assert.equal(italianAbsenceText("   "), null);
  });

  it("«In dubbio (motivo)» di SportAPI7: resta il motivo tradotto (QA 8/12)", () => {
    assert.equal(italianAbsenceText("In dubbio (Muscle Injury)"), "Infortunio muscolare");
    assert.equal(italianAbsenceText("In dubbio"), "Dubbio");
    assert.equal(italianAbsenceText("In dubbio (Motivo mai visto)"), "Motivo mai visto");
    assert.equal(doubtNoteText("In dubbio (Muscle Injury)"), "Dubbio · infortunio muscolare");
    assert.equal(absenceLine("doubtful", "In dubbio (Muscle Injury)"), "Dubbio · Infortunio muscolare");
  });

  it("il testo già in italiano o sconosciuto resta com'è", () => {
    assert.equal(italianAbsenceText("Dubbio"), "Dubbio");
    assert.equal(italianAbsenceText("Squalificato"), "Squalificato");
    assert.equal(italianAbsenceText("metà dicembre 2026"), "metà dicembre 2026");
    assert.equal(italianAbsenceText("Metatarsal stress fracture"), "Metatarsal stress fracture");
  });

  it("tradurre due volte dà lo stesso testo", () => {
    for (const text of ["Mid December 2026", "Doubtful", "2026-12-12", "3 weeks", "Day to day"]) {
      const once = italianAbsenceText(text);
      assert.equal(italianAbsenceText(once), once);
    }
  });
});

describe("tipo di assenza", () => {
  it("i tipi che manda il server", () => {
    assert.equal(absenceKindLabel("injury"), "Infortunio");
    assert.equal(absenceKindLabel("Injury"), "Infortunio");
    assert.equal(absenceKindLabel("suspension"), "Squalifica");
    assert.equal(absenceKindLabel("suspended"), "Squalifica");
    assert.equal(absenceKindLabel("red_card"), "Espulsione");
    assert.equal(absenceKindLabel("red"), "Espulsione");
    assert.equal(absenceKindLabel("Doubtful"), "Dubbio");
    assert.equal(absenceKindLabel("Questionable"), "Dubbio");
    assert.equal(absenceKindLabel("Out"), "Fuori");
  });

  it("il tipo in camelCase del fornitore: «internationalDuty» è l'impegno con la nazionale", () => {
    assert.equal(absenceKindLabel("internationalDuty"), "Impegno con la nazionale");
    assert.equal(absenceKindLabel("InternationalDuty"), "Impegno con la nazionale");
    assert.equal(absenceKindLabel("international_duty"), "Impegno con la nazionale");
    assert.equal(absenceKindLabel("international-duty"), "Impegno con la nazionale");
    assert.equal(absenceKindLabel("International duty"), "Impegno con la nazionale");
    assert.equal(absenceKindLabel("international"), "Impegno con la nazionale");
    assert.equal(absenceKindLabel("redCard"), "Espulsione");
    assert.equal(absenceKindLabel("personalReasons"), "Motivi personali");
    assert.equal(absenceKindLabel("missingFixture"), "Assente");
    assert.equal(absenceKindLabel("INJURY"), "Infortunio");
  });

  it("senza tipo noto è «Indisponibile»", () => {
    assert.equal(absenceKindLabel(null), "Indisponibile");
    assert.equal(absenceKindLabel(""), "Indisponibile");
    assert.equal(absenceKindLabel("qualcosa di nuovo"), "Indisponibile");
  });
});

describe("etichetta a pillola del tipo di assenza (scheda «Partita»)", () => {
  it("infortunio, squalifica e gli altri tipi, in italiano", () => {
    assert.equal(absenceChipLabel("injury"), "Infortunio");
    assert.equal(absenceChipLabel("suspension"), "Squalifica");
    assert.equal(absenceChipLabel("suspended"), "Squalifica");
    // L'espulsione era già «Squalifica» nella pillola.
    assert.equal(absenceChipLabel("red_card"), "Squalifica");
    assert.equal(absenceChipLabel("redCard"), "Squalifica");
    assert.equal(absenceChipLabel("internationalDuty"), "Nazionale");
    assert.equal(absenceChipLabel("illness"), "Malattia");
    assert.equal(absenceChipLabel("personalReasons"), "Motivi personali");
    assert.equal(absenceChipLabel("doubtful"), "Dubbio");
    assert.equal(absenceChipLabel("missing fixture"), "Assente");
  });

  it("tipo mancante o nuovo: «Indisponibile», non più «Infortunio» a caso", () => {
    assert.equal(absenceChipLabel(null), "Indisponibile");
    assert.equal(absenceChipLabel(undefined), "Indisponibile");
    assert.equal(absenceChipLabel(""), "Indisponibile");
    assert.equal(absenceChipLabel("qualcosa di nuovo"), "Indisponibile");
  });
});

describe("riga «Infortunati e squalificati»", () => {
  it("tipo e rientro in italiano, separati da un punto", () => {
    assert.equal(absenceLine("injury", "Mid December 2026"), "Infortunio · metà dicembre 2026");
    assert.equal(absenceLine("injury", "Early January 2027"), "Infortunio · inizio gennaio 2027");
    assert.equal(absenceLine("injury", "Doubtful"), "Infortunio · Dubbio");
    assert.equal(absenceLine("suspension", "Late February 2027"), "Squalifica · fine febbraio 2027");
    assert.equal(absenceLine("injury", "Unknown"), "Infortunio · rientro non noto");
  });

  it("traduce «<parte> Injury» e «Broken Leg» del fornitore (QA 7/12, scheda Partita)", () => {
    assert.equal(italianAbsenceText("Shoulder Injury"), "Infortunio alla spalla");
    assert.equal(italianAbsenceText("Thigh Injury"), "Infortunio alla coscia");
    assert.equal(italianAbsenceText("Knee Injury"), "Infortunio al ginocchio");
    assert.equal(italianAbsenceText("Cruciate Ligament Injury"), "Infortunio al legamento crociato");
    assert.equal(italianAbsenceText("Muscle Injury"), "Infortunio muscolare");
    assert.equal(italianAbsenceText("Hamstring Injury"), "Infortunio al bicipite femorale");
    assert.equal(italianAbsenceText("Ankle Injury"), "Infortunio alla caviglia");
    assert.equal(italianAbsenceText("Tendon Injury"), "Infortunio al tendine");
    assert.equal(italianAbsenceText("Ligament Injury"), "Infortunio al legamento");
    assert.equal(italianAbsenceText("Head Injury"), "Infortunio alla testa");
    assert.equal(italianAbsenceText("Broken Leg"), "Frattura alla gamba");
    assert.equal(italianAbsenceText("Spleen Injury"), "Spleen Injury", "parte sconosciuta: com'è");
    assert.equal(italianAbsenceText("Season ending injury"), "Fuori per tutta la stagione");
  });

  it("la nazionale di SportAPI7 non si ripete («Impegno con la nazionale · Con la nazionale»)", () => {
    assert.equal(absenceLine("internationalDuty", "Con la nazionale"), "Impegno con la nazionale");
    assert.equal(absenceChipLabel("internationalDuty"), "Nazionale");
  });

  it("non ripete il tipo quando il testo lo dice già", () => {
    assert.equal(absenceLine("injury", "Shoulder Injury"), "Infortunio alla spalla");
    assert.equal(absenceLine("injury", "Broken Leg"), "Infortunio · Frattura alla gamba");
    assert.equal(absenceLine(null, "Thigh Injury"), "Indisponibile · Infortunio alla coscia");
  });

  it("«Squalificato» dopo «Squalifica» e «Physical Discomfort» in dubbio (QA 10/12)", () => {
    assert.equal(absenceLine("suspension", "Suspended"), "Squalifica");
    assert.equal(absenceLine("suspension", "Squalificato"), "Squalifica");
    assert.equal(absenceLine("suspension", "fine febbraio 2027"), "Squalifica · fine febbraio 2027");
    assert.equal(italianAbsenceText("Physical Discomfort"), "Fastidio fisico");
    assert.equal(doubtNoteText("Physical Discomfort"), "Dubbio · fastidio fisico");
  });

  it("«Knock Injury» è una contusione (QA 11/12, «Indisponibili» della scheda Partita)", () => {
    assert.equal(italianAbsenceText("Knock Injury"), "Contusione");
    assert.equal(absenceLine("injury", "Knock Injury"), "Infortunio · Contusione");
  });

  it("«Appendicitis» è in italiano (QA 12/12, «Indisponibili» della scheda Partita)", () => {
    assert.equal(italianAbsenceText("Appendicitis"), "Appendicite");
    assert.equal(absenceLine("absent", "Appendicitis"), "Assente · Appendicite");
  });

  it("senza testo resta il solo tipo", () => {
    assert.equal(absenceLine("injury", null), "Infortunio");
    assert.equal(absenceLine("suspension", ""), "Squalifica");
    assert.equal(absenceLine(null, null), "Indisponibile");
    assert.equal(absenceLine(null, "Mid December 2026"), "Indisponibile · metà dicembre 2026");
  });

  it("nazionale: tipo in camelCase e rientro in italiano", () => {
    assert.equal(absenceLine("internationalDuty", null), "Impegno con la nazionale");
    assert.equal(absenceLine("internationalDuty", "International duty"), "Impegno con la nazionale");
    assert.equal(
      absenceLine("internationalDuty", "Mid December 2026"),
      "Impegno con la nazionale · metà dicembre 2026",
    );
  });

  it("tipo e testo uguali non si ripetono", () => {
    assert.equal(absenceLine("Doubtful", "Doubtful"), "Dubbio");
    assert.equal(absenceLine("doubtful", "Mid December 2026"), "Dubbio · metà dicembre 2026");
  });

  it("nessun testo inglese del fornitore resta nella riga", () => {
    const samples = [
      "Mid December 2026",
      "Early December 2026",
      "Early January 2027",
      "Late February 2027",
      "Doubtful",
      "Questionable",
      "Out",
      "Suspended",
      "Day to day",
      "Unknown",
    ];
    for (const sample of samples) {
      const line = absenceLine("injury", sample);
      assert.doesNotMatch(
        line,
        /\b(mid|early|late|december|january|february|doubtful|questionable|out|suspended|day to day|unknown)\b/i,
        `${sample} → ${line}`,
      );
    }
  });
});

describe("nota dell'«in dubbio» (28/11)", () => {
  it("dice sempre «Dubbio», con lo stato del fornitore tradotto se aggiunge qualcosa", () => {
    assert.equal(doubtNoteText("Doubtful"), "Dubbio");
    assert.equal(doubtNoteText("Questionable"), "Dubbio");
    assert.equal(doubtNoteText(null), "Dubbio");
    assert.equal(doubtNoteText("Day-to-day"), "Dubbio · giorno per giorno");
    assert.equal(doubtNoteText("Mid December 2026"), "Dubbio · metà dicembre 2026");
  });
});
