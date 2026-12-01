import type { H2HCalendar, H2HCalendarMatchup, H2HCalendarRound } from "@fantappero/contracts";
import {
  H2H_GOALS_LABEL,
  H2H_POINTS_LABEL,
  describeH2HResult,
  h2hResultAriaLabel,
  countWithNoun,
  labelFantasyTurnStatus,
  movesBadgeValue,
} from "@fantappero/contracts";
import {
  Badge,
  Button,
  MatchCard,
  MovesBadge,
  Select,
  UiStatePanel,
} from "@fantappero/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "../router/simpleRouter";
import { resolveAvatarUrl } from "../utils/avatar";

type Props = {
  calendar: H2HCalendar | null;
  loading: boolean;
  error: string | null;
  liveDegraded: boolean;
  canAdmin: boolean;
  onRetry: () => void;
};

// Ora italiana a prescindere dal fuso del browser (QA 24-25/11).
const KICKOFF_FORMATTER = new Intl.DateTimeFormat("it-IT", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Europe/Rome",
});

/** Riga temporale della card: quando il risultato è stato calcolato. */
export function computedAtLabel(computedAt: string | null | undefined): string {
  if (!computedAt) {
    return "Risultato non ancora calcolato";
  }
  const parsed = new Date(computedAt);
  if (Number.isNaN(parsed.getTime())) {
    return "Risultato non ancora calcolato";
  }
  return `Calcolato il ${KICKOFF_FORMATTER.format(parsed)}`;
}

/**
 * Prima giornata non ancora conclusa; se tutte finite, l'ultima. Una giornata ospitata da un turno
 * saltato (anche dall'admin, «Partite spostate») non si gioca mai: non è la prossima.
 */
export function resolveDefaultH2HRound(calendar: H2HCalendar): number {
  for (const round of calendar.rounds) {
    if (
      round.beforeLeagueCreation ||
      round.homologationStatus === "homologated" ||
      round.europeanTurnStatus === "skipped"
    ) {
      continue;
    }
    const played = round.matchups.filter((matchup) => !matchup.isBye);
    const allFinal =
      played.length > 0 && played.every((matchup) => matchup.result?.resultFinal === true);
    if (!allFinal) {
      return round.roundNumber;
    }
  }
  const last = calendar.rounds[calendar.rounds.length - 1];
  return last?.roundNumber ?? 1;
}

function roundStatusHint(round: H2HCalendarRound): string {
  if (round.beforeLeagueCreation) {
    return "Lega creata dopo questo turno";
  }
  if (round.homologationStatus === "homologated") {
    return "Risultati finali (storico)";
  }
  const played = round.matchups.filter((matchup) => !matchup.isBye);
  if (played.some((matchup) => matchup.live)) {
    return "LIVE / risultati provvisori";
  }
  const hasResult = played.some((matchup) => matchup.result != null);
  if (hasResult) {
    return "Risultati provvisori / in attesa";
  }
  if (round.europeanTurnStatus === "skipped") {
    // Decisione di Rosario del 21/11: non «Da disputare» né «Turno europeo: …».
    return labelFantasyTurnStatus("skipped");
  }
  if (round.europeanTurnStatus) {
    return `Turno europeo: ${labelFantasyTurnStatus(round.europeanTurnStatus)}`;
  }
  return "Giornata da disputare";
}

function movesBadgeFor(used: number | null | undefined, max: number | null | undefined) {
  const value = movesBadgeValue(used, max);
  return value ? <MovesBadge used={value.used} max={value.max} /> : undefined;
}

function MatchupRow({ matchup }: { matchup: H2HCalendarMatchup }) {
  const homeName =
    matchup.homeNickname?.trim() || matchup.homeDisplayName || matchup.homeTeamName || "Fantallenatore";
  const homeAvatarUrl = resolveAvatarUrl(matchup.homeAvatarUrl ?? null);
  if (matchup.isBye) {
    return (
      <div className="fa-matchday-matchup" data-testid={`h2h-matchup-${matchup.slotId}`}>
        <MatchCard
          homeTeam={homeName}
          awayTeam="Riposo"
          homeAvatarUrl={homeAvatarUrl}
          kickoffLabel="Bye"
          status="scheduled"
          statusLabel="Riposo"
          contextLabel="Scontro H2H"
        />
      </div>
    );
  }

  const awayName =
    matchup.awayNickname?.trim() || matchup.awayDisplayName || matchup.awayTeamName || "Avversario";
  const awayAvatarUrl = resolveAvatarUrl(matchup.awayAvatarUrl ?? null);
  const display = describeH2HResult(matchup.result);
  const status =
    display.status === "final" ? "finished" : matchup.live ? "live" : "scheduled";
  const statusLabel = matchup.live
    ? "LIVE / provvisorio"
    : display.status === "provisional"
      ? "Provvisorio / in attesa"
      : display.statusLabel;

  return (
    <div className="fa-matchday-matchup" data-testid={`h2h-matchup-${matchup.slotId}`}>
      <Link
        to={`/turni/scontro/${matchup.slotId}`}
        className="fa-matchday-matchup-link"
        data-testid={`h2h-matchup-link-${matchup.slotId}`}
        aria-label={h2hResultAriaLabel(display, homeName, awayName)}
      >
        <MatchCard
          homeTeam={homeName}
          awayTeam={awayName}
          homeAvatarUrl={homeAvatarUrl}
          awayAvatarUrl={awayAvatarUrl}
          homeBadge={movesBadgeFor(matchup.homeMovesUsed, matchup.maxMoves)}
          awayBadge={movesBadgeFor(matchup.awayMovesUsed, matchup.maxMoves)}
          kickoffLabel={computedAtLabel(matchup.result?.computedAt)}
          status={status}
          statusLabel={statusLabel}
          contextLabel="Scontro H2H"
          score={
            display.goalsAvailable && matchup.result
              ? {
                  home: matchup.result.homeFantasyGoals as number,
                  away: matchup.result.awayFantasyGoals as number,
                }
              : null
          }
        />
        <H2HScoreLines display={display} slotId={matchup.slotId} />
      </Link>
    </div>
  );
}

/**
 * Le due grandezze nominate esplicitamente (EP13-P02): il numero grande della
 * MatchCard sono i Gol fantasy, ma da solo resta anonimo.
 */
function H2HScoreLines({
  display,
  slotId,
}: {
  display: ReturnType<typeof describeH2HResult>;
  slotId: string;
}) {
  return (
    <>
      <dl className="fa-h2h-score" data-testid={`h2h-score-${slotId}`}>
        <div className="fa-h2h-score__row">
          <dt className="fa-h2h-score__term">{H2H_GOALS_LABEL}</dt>
          <dd className="fa-h2h-score__value" data-testid={`h2h-score-goals-${slotId}`}>
            {display.goalsLine}
          </dd>
        </div>
        <div className="fa-h2h-score__row">
          <dt className="fa-h2h-score__term">{H2H_POINTS_LABEL}</dt>
          <dd className="fa-h2h-score__value" data-testid={`h2h-score-points-${slotId}`}>
            {display.pointsLine}
          </dd>
        </div>
      </dl>
      {display.unavailableHint ? (
        <p className="fa-h2h-score__hint" data-testid={`h2h-score-hint-${slotId}`}>
          {display.unavailableHint}
        </p>
      ) : null}
    </>
  );
}

/** Tab Calendario fantallenatori — una giornata alla volta via tendina. */
type H2HView = "pages" | "list";
const H2H_VIEW_KEY = "fantappero.h2hView";

function loadH2HView(): H2HView {
  try {
    return localStorage.getItem(H2H_VIEW_KEY) === "list" ? "list" : "pages";
  } catch {
    return "pages";
  }
}

/** Telefono: scelta tra scontri a pagine (da sfogliare) e lista compatta; si ricorda per utente. */
function H2HViewToggle({ view, onChange }: { view: H2HView; onChange: (next: H2HView) => void }) {
  return (
    <div className="fa-mview fa-h2h-viewtoggle" role="group" aria-label="Vista scontri" data-testid="h2h-view-toggle">
      {(
        [
          ["pages", "▭ Pagine"],
          ["list", "≡ Lista"],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={view === id}
          className={`fa-mview__btn${view === id ? " fa-mview__btn--active" : ""}`}
          onClick={() => onChange(id)}
          data-testid={`h2h-view-${id}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Giornate come chip che scorrono di lato (telefono); il menu a tendina resta per i computer. */
function H2HRoundChips({
  rounds,
  active,
  onSelect,
}: {
  rounds: readonly { roundNumber: number }[];
  active: number | null;
  onSelect: (roundNumber: number) => void;
}) {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [active]);
  return (
    <div className="fa-h2h-roundchips" role="group" aria-label="Giornate" data-testid="h2h-round-chips">
      {rounds.map((round) => (
        <button
          key={round.roundNumber}
          ref={round.roundNumber === active ? activeRef : null}
          type="button"
          aria-pressed={round.roundNumber === active}
          className={`fa-h2h-roundchips__chip${round.roundNumber === active ? " fa-h2h-roundchips__chip--active" : ""}`}
          onClick={() => onSelect(round.roundNumber)}
        >
          G{round.roundNumber}
        </button>
      ))}
    </div>
  );
}

/** Puntini sotto la striscia di scontri a pagine: seguono lo scorrimento laterale. */
function H2HPagedMatchups({ children, count }: { children: ReactNode; count: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(0);
  const onScroll = () => {
    const el = ref.current;
    if (!el || el.children.length === 0) {
      return;
    }
    const first = el.children[0] as HTMLElement;
    const step = first.offsetWidth + 12;
    setIndex(Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / Math.max(step, 1)))));
  };
  return (
    <>
      <div className="fa-matchday-matchups fa-matchday-matchups--pages" ref={ref} onScroll={onScroll}>
        {children}
      </div>
      {count > 1 ? (
        <div className="fa-h2h-dots" aria-hidden="true">
          {Array.from({ length: count }, (_, i) => (
            <i key={i} className={i === index ? "fa-h2h-dots__on" : ""} />
          ))}
        </div>
      ) : null}
    </>
  );
}

export function MatchdayH2HPanel({
  calendar,
  loading,
  error,
  liveDegraded,
  canAdmin,
  onRetry,
}: Props) {
  const [selectedRound, setSelectedRound] = useState<number | null>(() =>
    calendar ? resolveDefaultH2HRound(calendar) : null,
  );
  const [view, setView] = useState<H2HView>(loadH2HView);
  const chooseView = (next: H2HView) => {
    setView(next);
    try {
      localStorage.setItem(H2H_VIEW_KEY, next);
    } catch {
      /* preferenza solo comoda: senza archivio resta quella della sessione */
    }
  };

  useEffect(() => {
    if (!calendar || calendar.rounds.length === 0) {
      setSelectedRound(null);
      return;
    }
    setSelectedRound((current) => {
      if (current != null && calendar.rounds.some((round) => round.roundNumber === current)) {
        return current;
      }
      return resolveDefaultH2HRound(calendar);
    });
  }, [calendar]);

  const activeRoundNumber = selectedRound ?? (calendar ? resolveDefaultH2HRound(calendar) : null);

  const activeRound = useMemo(() => {
    if (!calendar || activeRoundNumber == null) {
      return null;
    }
    return calendar.rounds.find((round) => round.roundNumber === activeRoundNumber) ?? null;
  }, [calendar, activeRoundNumber]);

  if (loading) {
    return (
      <UiStatePanel
        state="loading"
        title="Caricamento calendario"
        message="Recupero degli scontri tra fantallenatori…"
        testId="h2h-loading"
      />
    );
  }

  if (error) {
    return (
      <div data-testid="h2h-error-wrap">
        <UiStatePanel
          state="error"
          title="Calendario non disponibile"
          message={error}
          testId="h2h-error"
        />
        <Button type="button" variant="secondary" onClick={onRetry}>
          Ricarica
        </Button>
      </div>
    );
  }

  if (!calendar) {
    return (
      <div data-testid="h2h-empty-wrap">
        <UiStatePanel
          state="empty"
          title="Calendario non ancora confermato"
          message={
            canAdmin
              ? "Genera e conferma il calendario scontri diretti qui sopra."
              : "L'amministratore deve generare e confermare il calendario H2H prima che compaia qui."
          }
          testId="h2h-empty"
        />
      </div>
    );
  }

  const roundOptions = calendar.rounds.map((round) => {
    if (round.beforeLeagueCreation) {
      return {
        value: String(round.roundNumber),
        label: `Giornata ${round.roundNumber} · lega creata dopo`,
      };
    }
    const played = round.matchups.filter((matchup) => !matchup.isBye);
    const finals = played.filter((matchup) => matchup.result?.resultFinal).length;
    const suffix =
      round.homologationStatus === "homologated"
        ? " · storico"
        : finals > 0
          ? ` · ${finals}/${played.length} finali`
          : "";
    return {
      value: String(round.roundNumber),
      label: `Giornata ${round.roundNumber}${suffix}`,
    };
  });

  return (
    <div className="fa-matchday-h2h" data-testid="h2h-calendar">
      <header className="fa-matchday-toolbar">
        <div className="fa-matchday-toolbar__meta">
          <p className="fa-matchday-lede">
            {countWithNoun(calendar.roundCount, "turno", "turni")} · {calendar.matchupCount} scontri
            {calendar.byeCount > 0 ? ` · ${calendar.byeCount} riposi` : ""}
            {calendar.status === "draft" ? " · anteprima" : ""}
          </p>
          <p className="fa-matchday-hint">
            Seleziona una giornata per vedere gli scontri. Le giornate già concluse restano
            disponibili come storico.
          </p>
        </div>
        <H2HRoundChips
          rounds={calendar.rounds}
          active={activeRoundNumber}
          onSelect={setSelectedRound}
        />
        <H2HViewToggle view={view} onChange={chooseView} />
        <Select
          label="Giornata"
          options={roundOptions}
          value={activeRoundNumber != null ? String(activeRoundNumber) : ""}
          onChange={(event) => setSelectedRound(Number(event.target.value))}
          data-testid="h2h-round-select"
        />
        <div className="fa-matchday-toolbar__badges">
          {calendar.live ? (
            <Badge variant="warning" data-testid="h2h-live-badge">
              Aggiornamento live
            </Badge>
          ) : null}
          {liveDegraded ? (
            <span data-testid="h2h-live-degraded" className="fa-matchday-degraded">
              Aggiornamento live rallentato…
            </span>
          ) : null}
        </div>
      </header>

      {activeRound ? (
        <section
          className="fa-matchday-round"
          data-testid={`h2h-round-${activeRound.roundNumber}`}
          aria-labelledby="h2h-round-title"
        >
          <div className="fa-matchday-round__header">
            <h2 id="h2h-round-title">Giornata {activeRound.roundNumber}</h2>
            <Badge
              variant={
                activeRound.homologationStatus === "homologated" ? "success" : "warning"
              }
              data-testid="h2h-round-status"
            >
              {roundStatusHint(activeRound)}
            </Badge>
          </div>
          {activeRound.beforeLeagueCreation ? (
            <UiStatePanel
              state="empty"
              title="Lega creata dopo questo turno"
              message="Questo turno europeo è già trascorso al momento della creazione della lega: non ospita scontri fantasy."
              testId="h2h-round-before-creation"
            />
          ) : (
            <div className={`fa-h2h-matchups fa-h2h-matchups--${view}`}>
              {view === "pages" ? (
                <H2HPagedMatchups count={activeRound.matchups.length}>
                  {activeRound.matchups.map((matchup) => (
                    <MatchupRow key={matchup.slotId} matchup={matchup} />
                  ))}
                </H2HPagedMatchups>
              ) : (
                <div className="fa-matchday-matchups">
                  {activeRound.matchups.map((matchup) => (
                    <MatchupRow key={matchup.slotId} matchup={matchup} />
                  ))}
                </div>
              )}
              {view === "pages" && activeRound.matchups.length > 1 ? (
                <button type="button" className="fa-h2h-seeall" onClick={() => chooseView("list")}>
                  Vedi tutti gli scontri della giornata ({activeRound.matchups.length}) ›
                </button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}
