import type { H2HCalendar, H2HCalendarMatchup, H2HCalendarRound } from "@fantappero/contracts";
import {
  H2H_GOALS_LABEL,
  H2H_POINTS_LABEL,
  describeH2HResult,
  h2hResultAriaLabel,
  countWithNoun,
  h2hRoundName,
  h2hVisibleRounds,
  labelFantasyTurnStatus,
  movesBadgeValue,
  resolveDefaultH2HRound,
} from "@fantappero/contracts";
import {
  Badge,
  Button,
  MatchCard,
  MovesBadge,
  Select,
  UiStatePanel,
} from "@fantappero/ui";
import { useEffect, useMemo, useState } from "react";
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

export { resolveDefaultH2HRound };

function roundStatusHint(round: H2HCalendarRound): string {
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

  useEffect(() => {
    if (!calendar || h2hVisibleRounds(calendar).length === 0) {
      setSelectedRound(null);
      return;
    }
    setSelectedRound((current) => {
      if (current != null && h2hVisibleRounds(calendar).some((round) => round.roundNumber === current)) {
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
    return (
      h2hVisibleRounds(calendar).find((round) => round.roundNumber === activeRoundNumber) ?? null
    );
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

  const roundOptions = h2hVisibleRounds(calendar).map((round) => {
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
      label: `${h2hRoundName(calendar, round)}${suffix}`,
    };
  });

  return (
    <div className="fa-matchday-h2h" data-testid="h2h-calendar">
      <header className="fa-matchday-toolbar">
        <div className="fa-matchday-toolbar__meta">
          <p className="fa-matchday-lede">
            {countWithNoun(h2hVisibleRounds(calendar).length, "giornata", "giornate")} · {calendar.matchupCount} scontri
            {calendar.byeCount > 0 ? ` · ${calendar.byeCount} riposi` : ""}
            {calendar.status === "draft" ? " · anteprima" : ""}
          </p>
          <p className="fa-matchday-hint">
            Seleziona una giornata per vedere gli scontri. Le giornate già concluse restano
            disponibili come storico.
          </p>
        </div>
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
            <h2 id="h2h-round-title">{h2hRoundName(calendar, activeRound)}</h2>
            <Badge
              variant={
                activeRound.homologationStatus === "homologated" ? "success" : "warning"
              }
              data-testid="h2h-round-status"
            >
              {roundStatusHint(activeRound)}
            </Badge>
          </div>
          <div className="fa-matchday-matchups">
            {activeRound.matchups.map((matchup) => (
              <MatchupRow key={matchup.slotId} matchup={matchup} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
