/**
 * «Partite spostate fuori dal turno» (1.6): logica della scheda in Amministrazione lega e
 * dell'avviso ai membri. L'admin della lega sceglie fra due pulsanti; qui si decide solo cosa
 * mostrare (stato dei pulsanti, testi, ore che restano).
 *
 * Solo logica pura e import di tipo: i testi e le funzioni del patto dei dati restano in
 * `@fantappero/contracts` (`movedFixtures.ts`, uguali per server, sito e app) e arrivano dal
 * chiamante in `MovedFixturesCopy`, così il file gira nei test `node:test`.
 */
import type {
  MOVED_FIXTURES_TEXTS,
  MOVED_FIXTURE_POLICY_TEXTS,
  MovedFixtureItem,
  MovedFixturePolicy,
  MovedFixturesCase,
  MovedFixturesStatus,
} from "@fantappero/contracts";

/** Quello che serve dal patto dei dati, passato da chi chiama (vedi `movedFixturesCopy.ts`). */
export interface MovedFixturesCopy {
  texts: typeof MOVED_FIXTURES_TEXTS;
  policyTexts: typeof MOVED_FIXTURE_POLICY_TEXTS;
  /** Le scelte che si mostrano (due: «Schiera subito» non si usa), nell'ordine dei pulsanti. */
  policies: readonly MovedFixturePolicy[];
  /** Ore che restano alla scelta (per eccesso, minimo 0). */
  hoursLeft: (deadlineAtIso: string, nowMs: number) => number;
}

/** Errore mostrato quando la scelta non parte e il server non dice il perché. */
export const MOVED_FIXTURES_DECISION_ERROR = "Non riesco ad applicare la scelta. Riprova tra poco.";

/** Motivo mostrato sotto un pulsante spento se il server non ne ha mandato uno. */
export const MOVED_FIXTURES_UNAVAILABLE_FALLBACK = "Questa scelta non è disponibile per questo turno.";

/** «1 ora» / «5 ore». */
export function hoursLabel(hours: number): string {
  return hours === 1 ? "1 ora" : `${hours} ore`;
}

/** Un pulsante della scheda: nome, spiegazione, spento o no, e il motivo se non è disponibile. */
export interface MovedFixtureOptionView {
  policy: MovedFixturePolicy;
  label: string;
  description: string;
  disabled: boolean;
  /** Visibile sotto il pulsante quando la scelta non è disponibile (mai spento senza dirlo). */
  unavailableReason: string | null;
}

/**
 * I pulsanti di un caso ancora «da decidere», sempre nell'ordine del patto. Una scelta non
 * disponibile resta visibile ma spenta, con il motivo; mentre una scelta sta partendo (`busy`)
 * sono spenti tutti, così non se ne manda una seconda. Un caso già deciso non ha pulsanti.
 */
export function movedFixtureOptionViews(
  moved: Pick<MovedFixturesCase, "status" | "options">,
  copy: Pick<MovedFixturesCopy, "policyTexts" | "policies">,
  busy: boolean,
): MovedFixtureOptionView[] {
  if (moved.status !== "pending") {
    return [];
  }
  return copy.policies.map((policy) => {
    const option = moved.options.find((candidate) => candidate.policy === policy);
    const available = option?.available === true;
    const text = copy.policyTexts[policy];
    const reason = option?.unavailableReason?.trim() ?? "";
    return {
      policy,
      label: text.label,
      description: text.description,
      disabled: busy || !available,
      unavailableReason: available ? null : reason || MOVED_FIXTURES_UNAVAILABLE_FALLBACK,
    };
  });
}

export interface MovedFixturesStatusLine {
  tone: "pending" | "decided";
  /** «Da decidere» / «Deciso»: l'etichetta corta. */
  badge: string;
  /** La riga intera: «Da decidere · scegli entro N ore» / «Deciso: <scelta> da <nome>». */
  text: string;
  /** Solo se ha deciso il sistema perché nessuno ha scelto in tempo. */
  autoNote: string | null;
}

/** Stato di un caso: da decidere (con le ore che restano) oppure deciso (che cosa, da chi). */
export function movedFixturesStatusLine(
  moved: Pick<
    MovedFixturesCase,
    "status" | "policy" | "decidedByName" | "autoApplied" | "deadlineAt"
  >,
  nowMs: number,
  copy: Pick<MovedFixturesCopy, "texts" | "policyTexts" | "hoursLeft">,
): MovedFixturesStatusLine {
  if (moved.status === "pending") {
    const hours = copy.hoursLeft(moved.deadlineAt, nowMs);
    const when = hours > 0 ? `scegli entro ${hoursLabel(hours)}` : "il tempo per scegliere è finito";
    return {
      tone: "pending",
      badge: copy.texts.pendingBadge,
      text: `${copy.texts.pendingBadge} · ${when}`,
      autoNote: null,
    };
  }
  const choice = moved.policy ? copy.policyTexts[moved.policy].label : null;
  const name = moved.decidedByName?.trim();
  const decided = `${copy.texts.decidedBadge}${choice ? `: ${choice}` : ""}${name ? ` da ${name}` : ""}`;
  return {
    tone: "decided",
    badge: copy.texts.decidedBadge,
    text: decided,
    autoNote: moved.autoApplied ? copy.texts.autoNote : null,
  };
}

export interface MovedFixtureRow {
  fixtureId: string;
  /** «Real Sociedad–Real Madrid»: solo se le partite sono più di una (con una sola c'è già nel titolo). */
  names: string | null;
  competitionName: string | null;
  /** Nuova data e ora, già scritte (ora di Roma). */
  when: string;
}

/** Una riga per partita spostata, con la nuova data e ora scritte da `formatDateTime`. */
export function movedFixtureRows(
  fixtures: readonly MovedFixtureItem[],
  formatDateTime: (iso: string) => string,
): MovedFixtureRow[] {
  return fixtures.map((fixture) => ({
    fixtureId: fixture.fixtureId,
    names: fixtures.length > 1 ? `${fixture.homeName}–${fixture.awayName}` : null,
    competitionName: fixture.competitionName,
    when: formatDateTime(fixture.kickoffAt),
  }));
}

/** Finestra «Sei sicuro?» dell'app: il testo del patto più il pulsante «Annulla». */
export function movedFixturesConfirmCopy(
  confirmation: { title: string; message: string; confirmLabel: string },
  copy: Pick<MovedFixturesCopy, "texts">,
): { title: string; message: string; confirmLabel: string; cancelLabel: string } {
  return { ...confirmation, cancelLabel: copy.texts.cancelLabel };
}

/** L'avviso ai membri in Formazione e Turni si vede solo se c'è almeno un caso «da decidere». */
export function movedFixturesNoticeVisible(
  status: Pick<MovedFixturesStatus, "pendingCount"> | null | undefined,
): boolean {
  return (status?.pendingCount ?? 0) > 0;
}

/** Dopo la scelta il caso deciso sostituisce quello di prima (stesso `roundId`); gli altri restano. */
export function replaceMovedFixturesCase(
  cases: readonly MovedFixturesCase[],
  updated: MovedFixturesCase,
): MovedFixturesCase[] {
  return cases.some((moved) => moved.roundId === updated.roundId)
    ? cases.map((moved) => (moved.roundId === updated.roundId ? updated : moved))
    : [...cases, updated];
}
