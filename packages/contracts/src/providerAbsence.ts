/**
 * Assenze dei giocatori nelle partite dei turni europei, in italiano (1.5, Rosario 27/11).
 *
 * Lo stato e il rientro arrivano dal fornitore delle probabili formazioni in inglese
 * («Doubtful», «Mid December 2026», «Early January 2027»…) e finivano così sullo schermo
 * «Partita» e negli elenchi della Formazione. Qui sta l'UNICA funzione che li traduce, per
 * sito e app: il server continua a mandare il testo originale (l'app 1.4 già installata lo
 * legge com'è) e ogni schermata lo passa da qui prima di mostrarlo.
 *
 * Solo logica pura. Un testo che non si riconosce resta com'è: meglio l'originale di un
 * testo inventato.
 */

const MONTHS: Record<string, string> = {
  january: "gennaio",
  jan: "gennaio",
  february: "febbraio",
  feb: "febbraio",
  march: "marzo",
  mar: "marzo",
  april: "aprile",
  apr: "aprile",
  may: "maggio",
  june: "giugno",
  jun: "giugno",
  july: "luglio",
  jul: "luglio",
  august: "agosto",
  aug: "agosto",
  september: "settembre",
  sept: "settembre",
  sep: "settembre",
  october: "ottobre",
  oct: "ottobre",
  november: "novembre",
  nov: "novembre",
  december: "dicembre",
  dec: "dicembre",
};

const MONTH_NAMES = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join("|");

/** «early / mid / late» davanti al mese: «inizio», «metà», «fine». */
const PERIOD_WORDS: Record<string, string> = {
  early: "inizio",
  beginning: "inizio",
  "beginning of": "inizio",
  "start of": "inizio",
  mid: "metà",
  middle: "metà",
  "middle of": "metà",
  late: "fine",
  end: "fine",
  "end of": "fine",
};

const PERIOD_ALTERNATION =
  "early|beginning of|beginning|start of|mid|middle of|middle|late|end of|end";

/** Stati e frasi intere (confronto in minuscolo, trattini e spazi doppi ridotti a uno spazio). */
const PHRASES: Record<string, string> = {
  doubtful: "Dubbio",
  questionable: "Dubbio",
  uncertain: "Dubbio",
  doubt: "Dubbio",
  "in doubt": "Dubbio",
  "in dubbio": "Dubbio",
  "50 50": "Dubbio",
  out: "Fuori",
  "ruled out": "Fuori",
  "missing fixture": "Assente",
  absent: "Assente",
  suspended: "Squalificato",
  suspension: "Squalificato",
  banned: "Squalificato",
  injured: "Infortunato",
  injury: "Infortunato",
  "red card": "Espulso",
  red: "Espulso",
  "sent off": "Espulso",
  "day to day": "Giorno per giorno",
  "week to week": "Settimana per settimana",
  unavailable: "Indisponibile",
  available: "Disponibile",
  fit: "Disponibile",
  illness: "Malattia",
  ill: "Malattia",
  sick: "Malattia",
  "personal reasons": "Motivi personali",
  "international duty": "Impegno con la nazionale",
  rest: "Riposo",
  rested: "Riposo",
  unknown: "rientro non noto",
  "back in training": "di nuovo in allenamento",
  "back in team training": "di nuovo in allenamento",
  "a few days": "qualche giorno",
  "few days": "qualche giorno",
  "a few weeks": "qualche settimana",
  "few weeks": "qualche settimana",
  "a few months": "qualche mese",
  "few months": "qualche mese",
  "several weeks": "diverse settimane",
  "several months": "diversi mesi",
  "next week": "prossima settimana",
  "this week": "questa settimana",
  "next match": "prossima partita",
  "next game": "prossima partita",
  "end of season": "fine stagione",
  "end of the season": "fine stagione",
  // «Out for season» (QA 29/11, L. Colombo): il fornitore dà il rientro come frase di stato.
  "out for season": "Fuori per tutta la stagione",
  "out for the season": "Fuori per tutta la stagione",
  "out for entire season": "Fuori per tutta la stagione",
  "out for the entire season": "Fuori per tutta la stagione",
  "out for whole season": "Fuori per tutta la stagione",
  "out for the whole season": "Fuori per tutta la stagione",
  "out for the year": "Fuori per tutta la stagione",
  "out for the campaign": "Fuori per tutta la stagione",
  "season ending": "Fuori per tutta la stagione",
  "season ending injury": "Fuori per tutta la stagione",
  "out for rest of season": "Fuori fino a fine stagione",
  "out for the rest of season": "Fuori fino a fine stagione",
  "out for the rest of the season": "Fuori fino a fine stagione",
  "out for remainder of season": "Fuori fino a fine stagione",
  "out for the remainder of the season": "Fuori fino a fine stagione",
  "out for rest of the season": "Fuori fino a fine stagione",
  "out until further notice": "Fuori fino a nuovo avviso",
  "out indefinitely": "Fuori a tempo indeterminato",
  indefinitely: "a tempo indeterminato",
  "until further notice": "fino a nuovo avviso",
  "next season": "prossima stagione",
  "after the international break": "dopo la sosta",
  "after international break": "dopo la sosta",
  "broken leg": "Frattura alla gamba",
  "physical discomfort": "Fastidio fisico",
  // «Knock Injury» (QA 11/12): «knock» è una botta, non una parte del corpo (INJURY_PARTS).
  "knock injury": "Contusione",
  // «Appendicitis» (QA 12/12, scheda Partita): SportAPI7 la manda come assenza generica.
  appendicitis: "Appendicite",
};

/**
 * «<parte> Injury» del fornitore (QA 7/12: «Shoulder Injury», «Cruciate Ligament Injury»…):
 * parte del corpo → complemento italiano. Una parte non in tabella lascia il testo com'è.
 */
const INJURY_PARTS: Record<string, string> = {
  shoulder: "alla spalla",
  thigh: "alla coscia",
  knee: "al ginocchio",
  "cruciate ligament": "al legamento crociato",
  "anterior cruciate ligament": "al legamento crociato anteriore",
  acl: "al legamento crociato",
  ligament: "al legamento",
  "knee ligament": "ai legamenti del ginocchio",
  "ankle ligament": "ai legamenti della caviglia",
  muscle: "muscolare",
  muscular: "muscolare",
  hamstring: "al bicipite femorale",
  ankle: "alla caviglia",
  tendon: "al tendine",
  achilles: "al tendine d'Achille",
  "achilles tendon": "al tendine d'Achille",
  head: "alla testa",
  back: "alla schiena",
  groin: "all'inguine",
  adductor: "all'adduttore",
  calf: "al polpaccio",
  foot: "al piede",
  heel: "al tallone",
  toe: "al dito del piede",
  hip: "all'anca",
  hand: "alla mano",
  wrist: "al polso",
  finger: "al dito",
  arm: "al braccio",
  elbow: "al gomito",
  leg: "alla gamba",
  rib: "alla costola",
  chest: "al torace",
  neck: "al collo",
  face: "al volto",
  nose: "al naso",
  eye: "all'occhio",
  abdominal: "addominale",
  "lower back": "alla zona lombare",
  pelvis: "al bacino",
  quadriceps: "al quadricipite",
  meniscus: "al menisco",
  metatarsal: "al metatarso",
};

function translateInjury(text: string): string | null {
  const match = /^(.+) injury$/.exec(text);
  const part = match ? INJURY_PARTS[match[1] ?? ""] : undefined;
  return part === undefined ? null : `Infortunio ${part}`;
}

/** «internationalDuty» → «international Duty» (il fornitore scrive i tipi in camelCase). */
function splitCamelCase(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
}

function normalize(text: string): string {
  return splitCamelCase(text.trim())
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[.!]+$/, "");
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function translateDate(raw: string): string | null {
  // «2026-12-12» (anche con l'ora): data già in numeri, resta precisa: «12/12/2026».
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[t ].*)?$/i.exec(raw.trim());
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${pad2(day)}/${pad2(month)}/${year}`;
    }
    return null;
  }
  const text = raw.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.!]+$/, "");
  // «12 Dec 2026», «12th December 2026», «12 December».
  const dayFirst = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_NAMES})\\.?(?:,?\\s+(\\d{4}))?$`).exec(text);
  if (dayFirst) {
    const month = MONTHS[dayFirst[2] ?? ""];
    const year = dayFirst[3];
    return month ? `${Number(dayFirst[1])} ${month}${year ? ` ${year}` : ""}` : null;
  }
  // «Dec 12, 2026», «December 12th 2026».
  const monthFirst = new RegExp(`^(${MONTH_NAMES})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$`).exec(text);
  if (monthFirst) {
    const month = MONTHS[monthFirst[1] ?? ""];
    const year = monthFirst[3];
    return month ? `${Number(monthFirst[2])} ${month}${year ? ` ${year}` : ""}` : null;
  }
  return null;
}

function translatePeriod(text: string): string | null {
  // «Mid December 2026», «Early January», «Late February 2027», «December 2026», «End of May».
  const monthMatch = new RegExp(
    `^(?:(${PERIOD_ALTERNATION})\\s+)?(?:the\\s+)?(${MONTH_NAMES})\\.?(?:\\s+(\\d{4}))?$`,
  ).exec(text);
  if (monthMatch) {
    const month = MONTHS[monthMatch[2] ?? ""];
    if (!month) {
      return null;
    }
    const period = monthMatch[1] ? PERIOD_WORDS[monthMatch[1]] : null;
    const year = monthMatch[3];
    return [period, month, year].filter(Boolean).join(" ");
  }
  // «Early 2027», «Late 2026».
  const yearMatch = new RegExp(`^(${PERIOD_ALTERNATION})\\s+(\\d{4})$`).exec(text);
  if (yearMatch) {
    const period = PERIOD_WORDS[yearMatch[1] ?? ""];
    return period ? `${period} ${yearMatch[2]}` : null;
  }
  return null;
}

const DURATION_UNIT: Record<string, [string, string]> = {
  day: ["giorno", "giorni"],
  week: ["settimana", "settimane"],
  month: ["mese", "mesi"],
};

function translateDuration(text: string): string | null {
  // «3 weeks», «2-3 weeks» (il trattino è già uno spazio), «2 to 3 weeks», «around 4 months».
  const match =
    /^(?:(around|about|approximately|approx|circa|~)\s*)?(\d{1,3})(?:\s+(?:to\s+)?(\d{1,3}))?\s*(day|week|month)s?$/.exec(
      text,
    );
  if (!match) {
    return null;
  }
  const unit = DURATION_UNIT[match[4] ?? ""];
  if (!unit) {
    return null;
  }
  const first = Number(match[2]);
  const second = match[3] === undefined ? null : Number(match[3]);
  const amount = second === null ? String(first) : `${first}-${second}`;
  const plural = second !== null || first !== 1;
  return `${match[1] ? "circa " : ""}${amount} ${plural ? unit[1] : unit[0]}`;
}

/** «fino a», «fino al», «fino alla», «fino ad»: la preposizione giusta davanti al resto. */
function untilPhrase(rest: string): string {
  if (/^\d/.test(rest)) {
    return `fino al ${rest}`;
  }
  if (/^prossim[ao]\b/i.test(rest)) {
    return `fino alla ${rest}`;
  }
  if (/^a/i.test(rest)) {
    return `fino ad ${rest}`;
  }
  return `fino a ${rest}`;
}

/**
 * «Out until mid December» → «Fuori fino a metà dicembre»; «Out for 3 weeks» → «Fuori per 3
 * settimane». Solo se la parte dopo «until» o «for» si riconosce: altrimenti `null` e il testo
 * resta quello del fornitore.
 */
function translateOutPhrase(raw: string): string | null {
  const match = /^out\s+(until|till|for)\s+(.+)$/i.exec(raw.trim());
  if (!match) {
    return null;
  }
  const word = (match[1] ?? "").toLowerCase();
  const rest = match[2] ?? "";
  if (word === "for") {
    const text = normalize(rest);
    const amount = translateDuration(text) ?? PHRASES[text] ?? null;
    return amount === null || /^fuori\b/i.test(amount) ? null : `Fuori per ${amount}`;
  }
  const until = translateWhole(rest.replace(/^the\s+/i, ""));
  return until === null ? null : `Fuori ${untilPhrase(until)}`;
}

function translateWhole(raw: string): string | null {
  // «In dubbio (Muscle Injury)»: forma salvata dal server per gli «in dubbio» di SportAPI7 (sportapi_parse.py);
  // vale il motivo tradotto, il tipo «Dubbio» lo mette già chi chiama.
  const doubtWithReason = /^in dubbio\s*\((.+)\)$/i.exec(raw.trim());
  if (doubtWithReason) {
    const reason = (doubtWithReason[1] ?? "").trim();
    return translateWhole(reason) ?? reason;
  }
  const date = translateDate(raw);
  if (date !== null) {
    return date;
  }
  const text = normalize(raw);
  const phrase = PHRASES[text];
  if (phrase !== undefined) {
    return phrase;
  }
  const injury = translateInjury(text);
  if (injury !== null) {
    return injury;
  }
  return translatePeriod(text) ?? translateDuration(text) ?? translateOutPhrase(raw);
}

/**
 * Testo del fornitore su stato o rientro di un'assenza, in italiano.
 * «Doubtful» → «Dubbio»; «Mid December 2026» → «metà dicembre 2026»;
 * «Early December 2026» → «inizio dicembre 2026»; «Late February 2027» → «fine febbraio 2027»;
 * «2026-12-12» → «12/12/2026». Vuoto → `null`; un testo non riconosciuto torna com'è
 * (già in italiano, per esempio). Più parti separate da virgola o trattino si traducono una
 * per una.
 */
export function italianAbsenceText(text: string | null | undefined): string | null {
  if (typeof text !== "string") {
    return null;
  }
  const trimmed = text.trim();
  if (trimmed === "") {
    return null;
  }
  const whole = translateWhole(trimmed);
  if (whole !== null) {
    return whole;
  }
  const parts = trimmed.split(/\s*[,;|·]\s*|\s+[-–]\s+/).filter((part) => part !== "");
  if (parts.length > 1) {
    const translated = parts.map((part) => translateWhole(part));
    if (translated.some((part) => part !== null)) {
      return parts.map((part, index) => translated[index] ?? part).join(", ");
    }
  }
  return trimmed;
}

const KIND_LABEL: Record<string, string> = {
  injury: "Infortunio",
  injured: "Infortunio",
  suspension: "Squalifica",
  suspended: "Squalifica",
  red: "Espulsione",
  "red card": "Espulsione",
  redcard: "Espulsione",
  "sent off": "Espulsione",
  doubtful: "Dubbio",
  questionable: "Dubbio",
  uncertain: "Dubbio",
  out: "Fuori",
  "missing fixture": "Assente",
  absent: "Assente",
  illness: "Malattia",
  ill: "Malattia",
  sick: "Malattia",
  "personal reasons": "Motivi personali",
  personal: "Motivi personali",
  "international duty": "Impegno con la nazionale",
  international: "Impegno con la nazionale",
  "national duty": "Impegno con la nazionale",
  "national team": "Impegno con la nazionale",
  rest: "Riposo",
  rested: "Riposo",
};

/** Il tipo del fornitore per il confronto: «internationalDuty» e «red_card» come parole separate. */
function normalizeKind(kind: string | null | undefined): string {
  return splitCamelCase((kind ?? "").trim())
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

/**
 * Tipo di assenza: «Infortunio», «Squalifica», «Espulsione», «Impegno con la nazionale»…
 * Senza tipo noto: «Indisponibile». Il tipo può arrivare anche in camelCase («internationalDuty»).
 */
export function absenceKindLabel(kind: string | null | undefined): string {
  return KIND_LABEL[normalizeKind(kind)] ?? "Indisponibile";
}

/**
 * Etichetta corta (a pillola) del tipo di assenza, per la scheda «Partita»: stessi nomi di
 * `absenceKindLabel`, ma «Squalifica» anche per l'espulsione (com'era) e «Nazionale» al posto di
 * «Impegno con la nazionale». Tipo non noto: «Indisponibile», non più «Infortunio» per forza.
 */
export function absenceChipLabel(kind: string | null | undefined): string {
  const label = absenceKindLabel(kind);
  if (label === "Espulsione") {
    return "Squalifica";
  }
  if (label === "Impegno con la nazionale") {
    return "Nazionale";
  }
  return label;
}

/** Testi che ripetono il tipo con un'altra forma («Squalificato» dopo «Squalifica»): si scrive il tipo. */
const SAME_AS_KIND: Record<string, readonly string[]> = {
  squalifica: ["squalificato"],
  infortunio: ["infortunato"],
  espulsione: ["espulso"],
};

/**
 * Riga «Infortunio · metà dicembre 2026» dell'elenco «Infortunati e squalificati»: il tipo
 * dell'assenza e, dopo il punto, stato o rientro tradotti. Se i due dicono la stessa cosa
 * («Dubbio» e «Doubtful») si scrive una volta sola; se il testo comincia già col tipo
 * («Infortunio alla spalla») resta solo il testo.
 */
export function absenceLine(
  kind: string | null | undefined,
  label: string | null | undefined,
): string {
  const kindLabel = absenceKindLabel(kind);
  const text = italianAbsenceText(label);
  if (text === null || text.toLowerCase() === kindLabel.toLowerCase()) {
    return kindLabel;
  }
  if (text.toLowerCase().startsWith(`${kindLabel.toLowerCase()} `)) {
    return text;
  }
  if (SAME_AS_KIND[kindLabel.toLowerCase()]?.includes(text.toLowerCase())) {
    return kindLabel;
  }
  // «Impegno con la nazionale» + «Con la nazionale» (SportAPI7) dicono la stessa cosa.
  if (kindLabel === "Impegno con la nazionale" && text.toLowerCase() === "con la nazionale") {
    return kindLabel;
  }
  return `${kindLabel} · ${text}`;
}

/**
 * Nota di un «in dubbio» nella lista «Cambia» e nelle note: sempre «Dubbio», più lo stato o il
 * rientro del fornitore tradotti quando dicono qualcosa in più («Dubbio · giorno per giorno»).
 */
export function doubtNoteText(note: string | null | undefined): string {
  const text = italianAbsenceText(note);
  if (text === null || text.toLowerCase() === "dubbio") {
    return "Dubbio";
  }
  return `Dubbio · ${text.charAt(0).toLowerCase()}${text.slice(1)}`;
}
