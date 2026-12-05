import {
  MOVED_FIXTURES_TEXTS,
  MOVED_FIXTURE_POLICIES,
  MOVED_FIXTURE_POLICY_TEXTS,
  countWithNoun,
  movedFixtureTurnName,
  movedFixturesConfirmation,
  movedFixturesHoursLeft,
  movedFixturesSummary,
  type MovedFixturePolicy,
  type MovedFixturesCase,
} from "@fantappero/contracts";
import { Badge, Button, Modal } from "@fantappero/ui";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { decideMovedFixtures, fetchMovedFixtures } from "../api/movedFixtures";
import { ApiError, getApiErrorMessage } from "../api/client";
import { loadStoredSession } from "../auth/sessionStorage";

type Props = {
  leagueId: string | null;
  isDemoMode: boolean;
  /** Vero con `?vai=partite-spostate` (link della notifica): a caricamento finito porta alla scheda. */
  scrollToOnLoad?: boolean;
};

const DECISION_ERROR_FALLBACK = "Non riesco a registrare la scelta. Riprova tra poco.";

/** Data e ora di Roma, es. «sab 6 dic, 21:00». */
function formatRome(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("it-IT", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Rome",
  }).format(date);
}

function isAvailable(movedCase: MovedFixturesCase, policy: MovedFixturePolicy): boolean {
  return movedCase.options.find((option) => option.policy === policy)?.available ?? true;
}

function unavailableReason(movedCase: MovedFixturesCase, policy: MovedFixturePolicy): string {
  return (
    movedCase.options.find((option) => option.policy === policy)?.unavailableReason ??
    "Questa scelta non è disponibile per questo turno."
  );
}

function deadlineText(movedCase: MovedFixturesCase): string {
  const hours = movedFixturesHoursLeft(movedCase.deadlineAt, Date.now());
  return hours === 0
    ? "Scegli subito: il tempo sta per scadere"
    : `Scegli entro ${countWithNoun(hours, "ora", "ore")}`;
}

/**
 * «Partite spostate» in Amministrazione lega (solo admin, in cima alla pagina): quando il
 * fornitore sposta una partita fuori dalle date del turno, l'admin sceglie con due pulsanti
 * («Salta il turno», «Escludi quei giocatori») cosa fare. «Schiera subito» non si usa per ora. Non c'è nulla da mostrare se non ci sono casi. Ogni scelta chiede «Sei sicuro?»
 * e poi la registra; non si cambia più dopo.
 */
export function LeagueMovedFixturesPanel({ leagueId, isDemoMode, scrollToOnLoad = false }: Props) {
  const titleId = useId();
  const sectionRef = useRef<HTMLElement>(null);
  const scrolledRef = useRef(false);
  const [cases, setCases] = useState<MovedFixturesCase[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [confirm, setConfirm] = useState<{ roundId: string; policy: MovedFixturePolicy } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [decisionError, setDecisionError] = useState<{ roundId: string; message: string } | null>(
    null,
  );
  const [doneRoundId, setDoneRoundId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const accessToken = loadStoredSession()?.accessToken;
    if (isDemoMode || !leagueId || !accessToken) {
      setCases([]);
      setLoadFailed(false);
      return;
    }
    try {
      const list = await fetchMovedFixtures(accessToken, leagueId);
      setCases(list.cases);
      setLoadFailed(false);
    } catch (error) {
      // Un 404 vuol dire che il server non ha ancora questa funzione: niente da mostrare.
      if (error instanceof ApiError && error.status === 404) {
        setCases([]);
        setLoadFailed(false);
        return;
      }
      setLoadFailed(true);
    }
  }, [isDemoMode, leagueId]);

  useEffect(() => {
    scrolledRef.current = false;
    setCases([]);
    setLoadFailed(false);
    setDecisionError(null);
    setDoneRoundId(null);
    void load();
  }, [load]);

  const visible = cases.length > 0 || loadFailed;

  // Dal link della notifica: a caricamento finito la scheda si porta in vista (e riceve il fuoco).
  useEffect(() => {
    if (!scrollToOnLoad || !visible || scrolledRef.current || !sectionRef.current) {
      return;
    }
    scrolledRef.current = true;
    sectionRef.current.scrollIntoView?.({ behavior: "smooth", block: "start" });
    sectionRef.current.focus({ preventScroll: true });
  }, [scrollToOnLoad, visible]);

  async function submitDecision() {
    if (!confirm || !leagueId) {
      return;
    }
    const target = confirm;
    const accessToken = loadStoredSession()?.accessToken;
    if (!accessToken) {
      setConfirm(null);
      setDecisionError({
        roundId: target.roundId,
        message: "Sessione non disponibile. Accedi di nuovo.",
      });
      return;
    }
    setBusy(true);
    setDecisionError(null);
    setDoneRoundId(null);
    try {
      const updated = await decideMovedFixtures(accessToken, leagueId, target.roundId, target.policy);
      setCases((current) =>
        current.map((item) => (item.roundId === updated.roundId ? updated : item)),
      );
      setDoneRoundId(updated.roundId);
      setConfirm(null);
    } catch (error) {
      setConfirm(null);
      setDecisionError({
        roundId: target.roundId,
        message: getApiErrorMessage(error, DECISION_ERROR_FALLBACK),
      });
      // Un'altra scelta può essere arrivata nel frattempo: la scheda si rilegge.
      void load();
    } finally {
      setBusy(false);
    }
  }

  if (!visible) {
    return null;
  }

  const confirmCase = confirm ? cases.find((item) => item.roundId === confirm.roundId) : undefined;
  const confirmation =
    confirm && confirmCase
      ? movedFixturesConfirmation({
          roundNumber: confirmCase.roundNumber,
          leagueRoundNumber: confirmCase.leagueRoundNumber,
          policy: confirm.policy,
        })
      : null;

  return (
    <section
      ref={sectionRef}
      id="partite-spostate"
      className="fa-moved"
      aria-labelledby={titleId}
      tabIndex={-1}
      data-testid="moved-fixtures-panel"
    >
      <h2 id={titleId}>{MOVED_FIXTURES_TEXTS.title}</h2>

      {loadFailed ? (
        <div className="fa-card fa-moved-case" data-testid="moved-fixtures-error">
          <p role="alert" className="fa-moved-case__error">
            {MOVED_FIXTURES_TEXTS.loadError}
          </p>
          <div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void load()}
              data-testid="moved-fixtures-retry"
            >
              Riprova
            </Button>
          </div>
        </div>
      ) : (
        <p className="fa-moved__intro">{MOVED_FIXTURES_TEXTS.intro}</p>
      )}

      {cases.map((movedCase) => {
        const pending = movedCase.status === "pending";
        const chosen = movedCase.policy ? MOVED_FIXTURE_POLICY_TEXTS[movedCase.policy] : null;
        const caseTitleId = `${titleId}-${movedCase.roundId}`;
        const error = decisionError?.roundId === movedCase.roundId ? decisionError.message : null;
        return (
          <article
            key={movedCase.roundId}
            className="fa-card fa-moved-case"
            aria-labelledby={caseTitleId}
            data-testid={`moved-fixtures-case-${movedCase.roundId}`}
            data-status={movedCase.status}
          >
            <header className="fa-moved-case__header">
              <h3 id={caseTitleId}>{movedFixtureTurnName(movedCase)}</h3>
              <Badge
                variant={pending ? "warning" : "success"}
                data-testid={`moved-fixtures-badge-${movedCase.roundId}`}
              >
                {pending ? MOVED_FIXTURES_TEXTS.pendingBadge : MOVED_FIXTURES_TEXTS.decidedBadge}
              </Badge>
            </header>

            <ul
              className="fa-moved-case__fixtures"
              aria-label={`Partite spostate: ${movedFixturesSummary(movedCase.fixtures)}`}
            >
              {movedCase.fixtures.map((fixture) => (
                <li key={fixture.fixtureId} className="fa-moved-case__fixture">
                  <span className="fa-moved-case__match">
                    {fixture.homeName}–{fixture.awayName}
                  </span>
                  {fixture.competitionName ? (
                    <span className="fa-moved-case__competition">{fixture.competitionName}</span>
                  ) : null}
                  <span className="fa-moved-case__when">
                    Nuova data{" "}
                    <time dateTime={fixture.kickoffAt}>{formatRome(fixture.kickoffAt)}</time>
                    <span className="fa-moved-case__muted"> (ora di Roma)</span>
                  </span>
                </li>
              ))}
            </ul>

            {pending ? (
              <p
                className="fa-moved-case__status"
                data-testid={`moved-fixtures-status-${movedCase.roundId}`}
              >
                <strong>{deadlineText(movedCase)}</strong>
                <span className="fa-moved-case__muted">
                  {" "}
                  · entro {formatRome(movedCase.deadlineAt)} (ora di Roma)
                </span>
              </p>
            ) : (
              <div data-testid={`moved-fixtures-status-${movedCase.roundId}`}>
                <p className="fa-moved-case__status">
                  {MOVED_FIXTURES_TEXTS.decidedBadge}:{" "}
                  <strong>{chosen ? chosen.label : "scelta registrata"}</strong>
                  {!movedCase.autoApplied && movedCase.decidedByName
                    ? ` da ${movedCase.decidedByName}`
                    : ""}
                  {movedCase.decidedAt ? (
                    <span className="fa-moved-case__muted">
                      {" "}
                      · {formatRome(movedCase.decidedAt)}
                    </span>
                  ) : null}
                </p>
                {movedCase.autoApplied ? (
                  <p
                    className="fa-moved-case__note"
                    data-testid={`moved-fixtures-auto-${movedCase.roundId}`}
                  >
                    {MOVED_FIXTURES_TEXTS.autoNote}
                  </p>
                ) : null}
                {chosen ? <p className="fa-moved-case__muted">{chosen.description}</p> : null}
              </div>
            )}

            {doneRoundId === movedCase.roundId ? (
              <p
                className="fa-moved-case__done"
                role="status"
                data-testid={`moved-fixtures-done-${movedCase.roundId}`}
              >
                Scelta registrata.
              </p>
            ) : null}

            {error ? (
              <p
                className="fa-moved-case__error"
                role="alert"
                data-testid={`moved-fixtures-decision-error-${movedCase.roundId}`}
              >
                {error}
              </p>
            ) : null}

            {pending ? (
              <ul className="fa-moved-case__options" aria-label="Scelte possibili">
                {MOVED_FIXTURE_POLICIES.map((policy) => {
                  const text = MOVED_FIXTURE_POLICY_TEXTS[policy];
                  const available = isAvailable(movedCase, policy);
                  const descriptionId = `${caseTitleId}-${policy}`;
                  return (
                    <li
                      key={policy}
                      className={
                        available ? "fa-moved-option" : "fa-moved-option fa-moved-option--off"
                      }
                    >
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={!available || busy}
                        aria-describedby={
                          available ? descriptionId : `${descriptionId} ${descriptionId}-reason`
                        }
                        onClick={() => {
                          setDecisionError(null);
                          setDoneRoundId(null);
                          setConfirm({ roundId: movedCase.roundId, policy });
                        }}
                        data-testid={`moved-fixtures-choose-${movedCase.roundId}-${policy}`}
                      >
                        {text.label}
                      </Button>
                      <p id={descriptionId} className="fa-moved-option__text">
                        {text.description}
                      </p>
                      {available ? null : (
                        <p
                          id={`${descriptionId}-reason`}
                          className="fa-moved-option__reason"
                          data-testid={`moved-fixtures-reason-${movedCase.roundId}-${policy}`}
                        >
                          {unavailableReason(movedCase, policy)}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </article>
        );
      })}

      {typeof document !== "undefined" && confirm && confirmation
        ? createPortal(
            <Modal
              open
              onClose={() => {
                if (!busy) {
                  setConfirm(null);
                }
              }}
              title={confirmation.title}
              footer={
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirm(null)}
                    data-testid="moved-fixtures-cancel"
                  >
                    {MOVED_FIXTURES_TEXTS.cancelLabel}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    loading={busy}
                    onClick={() => void submitDecision()}
                    data-testid="moved-fixtures-confirm"
                  >
                    {confirmation.confirmLabel}
                  </Button>
                </>
              }
            >
              <p data-testid="moved-fixtures-confirm-text">{confirmation.message}</p>
            </Modal>,
            document.body,
          )
        : null}
    </section>
  );
}
