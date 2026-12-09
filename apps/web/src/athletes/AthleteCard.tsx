import type { AthleteCard } from "@fantappero/contracts";
import {
  athleteAverageView,
  avatarInitials,
  formatFantasyPoints,
  LOCKED_CARD_LABEL,
  matchupSummary,
  playerAvatarUrl,
  providerPositionLabel,
  REPLACE_IN_LINEUP_LABEL,
} from "@fantappero/contracts";
import { Button, Modal, UiStatePanel } from "@fantappero/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { fetchAthleteCard } from "../api/leagues";
import { getApiErrorMessage } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { MarketValueBadge } from "../market/AthleteValueTags";
import { formatAverageValue } from "../market/athleteValue";
import { AthleteCareer } from "./AthleteCareer";
import { AthleteMatchRatings } from "./AthleteMatchRatings";

const ROLE_LABEL: Record<string, string> = {
  P: "Portiere",
  D: "Difensore",
  C: "Centrocampista",
  A: "Attaccante",
};

/** In fondo alla scheda: «Sostituisci in formazione» o la dicitura «Bloccato» (1.7). */
export type AthleteCardFooterSpec = { kind: "replace"; onPress: () => void } | { kind: "locked" };

export type AthleteCardOpenOptions = {
  /** Turno di riferimento per «Contro chi gioca»; senza, la riga non c'è. */
  roundId?: string | null;
  footer?: AthleteCardFooterSpec | null;
};

type AthleteCardContextValue = {
  open: (athleteId: string, options?: AthleteCardOpenOptions) => void;
};

const AthleteCardContext = createContext<AthleteCardContextValue | null>(null);
const AthleteCardRoundContext = createContext<string | null>(null);

/** Le schede aperte qui dentro (Turni fantallenatori) usano questo turno. */
export function AthleteCardRoundScope({
  roundId,
  children,
}: {
  roundId: string | null | undefined;
  children: ReactNode;
}) {
  return <AthleteCardRoundContext.Provider value={roundId ?? null}>{children}</AthleteCardRoundContext.Provider>;
}

export function useAthleteCard(): AthleteCardContextValue | null {
  const card = useContext(AthleteCardContext);
  const scopeRoundId = useContext(AthleteCardRoundContext);
  return useMemo(
    () =>
      card
        ? {
            open: (athleteId: string, options?: AthleteCardOpenOptions) =>
              card.open(athleteId, { ...options, roundId: options?.roundId ?? scopeRoundId }),
          }
        : null,
    [card, scopeRoundId],
  );
}

/** Nome cliccabile. Senza provider resta testo, così i test di pagina non cambiano. */
export function AthleteName({
  athleteId,
  children,
  className,
}: {
  athleteId?: string | null;
  children: ReactNode;
  className?: string;
}) {
  const card = useAthleteCard();
  if (!card || !athleteId) {
    return <span className={className}>{children}</span>;
  }
  return (
    <button
      type="button"
      className={className ? `fa-athlete-name ${className}` : "fa-athlete-name"}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        card.open(athleteId);
      }}
    >
      {children}
    </button>
  );
}

function formatIsoDate(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) {
    return value;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function roleLabel(code: string | null): string | null {
  if (!code) {
    return null;
  }
  return ROLE_LABEL[code] ? `${ROLE_LABEL[code]} (${code})` : code;
}

function initials(name: string): string {
  return avatarInitials(name, { words: "first-last", singleWordLength: 2 });
}

function MatchupRows({ card }: { card: AthleteCard }) {
  const summary = matchupSummary(card.matchups);
  if (summary.kind === "hidden") {
    return null;
  }
  return (
    <div className="fa-athlete-card__matchups" data-testid="athlete-card-matchups">
      {summary.kind === "rest" ? (
        <p className="fa-athlete-card__muted">{summary.text}</p>
      ) : (
        summary.lines.map((line) => (
          <p key={line.key} className="fa-athlete-card__matchup" aria-label={line.text}>
            <span className="fa-athlete-card__chip">{line.venue}</span>
            <span>
              {line.opponent}
              {line.score ? ` · ${line.score}` : ""}
              {line.minute ? ` · ${line.minute}` : ""}
            </span>
          </p>
        ))
      )}
    </div>
  );
}

export function AthleteCardView({ card }: { card: AthleteCard }) {
  const facts: Array<{ label: string; value: string; note?: string | null; title?: string }> = [];
  const birth = formatIsoDate(card.birthDate);
  if (birth) {
    facts.push({ label: "Nascita", value: card.age != null ? `${birth} · ${card.age} anni` : birth });
  } else if (card.age != null) {
    facts.push({ label: "Età", value: `${card.age} anni` });
  }
  if (card.nationality) {
    facts.push({ label: "Nazionalità", value: card.nationality });
  }
  if (card.height) {
    facts.push({ label: "Altezza", value: card.height });
  }
  if (card.weight) {
    facts.push({ label: "Peso", value: card.weight });
  }
  const role = roleLabel(card.effectiveRole ?? card.role);
  if (role) {
    facts.push({
      label: card.effectiveRole && card.role && card.effectiveRole !== card.role ? "Ruolo in lega" : "Ruolo",
      value: role,
    });
  }
  if (card.providerPositionRaw) {
    facts.push({ label: "Posizione del fornitore", value: providerPositionLabel(card.providerPositionRaw) });
  }
  if (card.shirtNumber != null) {
    facts.push({ label: "Maglia", value: String(card.shirtNumber) });
  }
  if (card.injured != null) {
    facts.push({ label: "Stato", value: card.injured ? "Infortunato" : "Disponibile" });
  }
  if (card.live) {
    facts.unshift({
      label: "Voto live",
      value: card.live.score != null ? `${formatFantasyPoints(card.live.score)}${card.live.isFantasy ? "" : " (voto del fornitore)"}` : "In corso",
    });
  }
  // «Media voto»: quella di quest'anno; senza voti di quest'anno la media dell'ultima stagione con
  // voti («Media 25/26»); senza nessun voto «—» con «Nessun voto ancora» (Rosario 29/11, 1.5).
  const average = athleteAverageView({
    current: card.seasonStats?.averageRating,
    seasonAverage: card.seasonAverage,
    career: card.career,
  });
  const averageFact = {
    label: average.label,
    value: average.value,
    note: average.note,
    title: average.kind === "previous" ? average.hint : undefined,
  };
  if (card.seasonStats) {
    const st = card.seasonStats;
    facts.push(
      // Medie con due decimali e la virgola, come la carriera e il listone (QA 29/11: 7,88, non 7,9).
      averageFact,
      { label: "Media fantacalcio", value: st.fantasyAverage != null ? formatAverageValue(st.fantasyAverage) : "—" },
      { label: "Partite giocate", value: String(st.matches) },
      { label: "Gol", value: String(st.goals) },
      { label: "Assist", value: String(st.assists) },
    );
  } else if (average.kind !== "none") {
    // Nessuna partita della stagione con dati, ma una media c'è (della stagione scorsa, o quella
    // del listone): la si mostra comunque. Senza nessun voto la griglia resta com'era, senza righe.
    facts.push(averageFact);
  }

  return (
    <div className="fa-athlete-card" data-testid="athlete-card">
      <div className="fa-athlete-card__hero">
        {card.athleteId ? (
          <img className="fa-athlete-card__photo" src={playerAvatarUrl(card.athleteId, card.clubName)} alt="" />
        ) : (
          <div className="fa-athlete-card__photo fa-athlete-card__photo--empty" aria-hidden="true">
            {initials(card.canonicalName)}
          </div>
        )}
        <div>
          <p className="fa-athlete-card__club">
            {[card.firstName, card.lastName].filter(Boolean).join(" ") || card.canonicalName}
          </p>
          <p className="fa-athlete-card__club">{card.clubName ?? "Club non disponibile"}</p>
          {/* «Valore 58» sotto il nome (canvas «Scheda calciatore», 1.3). */}
          <MarketValueBadge value={card.marketValue} />
        </div>
      </div>
      <MatchupRows card={card} />
      <dl className="fa-athlete-card__facts">
        {facts.map((fact) => (
          <div key={fact.label} className="fa-athlete-card__fact">
            <dt>{fact.label}</dt>
            <dd title={fact.title}>{fact.value}</dd>
            {fact.note ? <dd className="fa-athlete-card__fact-note">{fact.note}</dd> : null}
          </div>
        ))}
      </dl>
      {/* 1.6: voto e fantavoto di ogni partita, nella formula del turno della lega (prima della carriera). */}
      <AthleteMatchRatings ratings={card.seasonStats?.matchRatings} />
      {card.career ? (
        // 1.3: l'elenco «Stagioni» diventa la carriera stagione per stagione.
        <AthleteCareer rows={card.career} role={card.role ?? card.effectiveRole} />
      ) : (
        // Backend più vecchio, senza `career`: resta l'elenco di prima.
        <section className="fa-athlete-card__section">
          <h3>Stagioni</h3>
          {card.seasons.length === 0 ? (
            <p className="fa-athlete-card__muted">Nessuna stagione salvata dal fornitore.</p>
          ) : (
            <ul className="fa-athlete-card__list">
              {card.seasons.map((season) => (
                <li key={`${season.seasonYear}-${season.clubName}-${season.shirtNumber ?? ""}`}>
                  {season.seasonYear} · {season.clubName}
                  {season.shirtNumber != null ? ` · n. ${season.shirtNumber}` : ""}
                  {season.positionRaw ? ` · ${season.positionRaw}` : ""}
                  {season.isActive ? " · in rosa" : ""}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

export function AthleteCardProvider({ children }: { children: ReactNode }) {
  const { activeLeagueId, isDemoMode } = useAuth();
  const [athleteId, setAthleteId] = useState<string | null>(null);
  const [options, setOptions] = useState<AthleteCardOpenOptions>({});
  const [card, setCard] = useState<AthleteCard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback((nextId: string, nextOptions?: AthleteCardOpenOptions) => {
    setOptions(nextOptions ?? {});
    setAthleteId(nextId);
  }, []);
  const roundId = options.roundId ?? null;

  const close = useCallback(() => {
    setAthleteId(null);
  }, []);

  useEffect(() => {
    if (!athleteId) {
      setCard(null);
      setError(null);
      setLoading(false);
      return;
    }
    if (isDemoMode) {
      setCard(null);
      setLoading(false);
      setError("La scheda completa è disponibile in una lega reale.");
      return;
    }
    if (!activeLeagueId) {
      setCard(null);
      setLoading(false);
      setError("Seleziona una lega per aprire la scheda del calciatore.");
      return;
    }
    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setCard(null);
      setLoading(false);
      setError("Accedi per aprire la scheda del calciatore.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCard(null);
    fetchAthleteCard(stored.accessToken, activeLeagueId, athleteId, roundId)
      .then((result) => {
        if (!cancelled) {
          setCard(result);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(getApiErrorMessage(loadError, "Impossibile caricare la scheda."));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeLeagueId, athleteId, isDemoMode, roundId]);

  return (
    <AthleteCardContext.Provider value={{ open }}>
      {children}
      <Modal
        open={athleteId != null}
        onClose={close}
        title={card?.canonicalName ?? "Calciatore"}
        className="fa-athlete-card-dialog"
      >
        {loading ? (
          <UiStatePanel
            state="loading"
            title="Caricamento scheda"
            message="Recupero foto, anagrafica e rosa di lega…"
            testId="athlete-card-loading"
          />
        ) : null}
        {!loading && error ? (
          <UiStatePanel
            state="error"
            title="Scheda non disponibile"
            message={error}
            testId="athlete-card-error"
          />
        ) : null}
        {!loading && !error && card ? <AthleteCardView card={card} /> : null}
        {options.footer ? (
          <div className="fa-athlete-card__footer" data-testid="athlete-card-footer">
            {options.footer.kind === "replace" ? (
              <Button
                type="button"
                data-testid="athlete-card-replace"
                onClick={() => {
                  const run = options.footer?.kind === "replace" ? options.footer.onPress : null;
                  close();
                  run?.();
                }}
              >
                {REPLACE_IN_LINEUP_LABEL}
              </Button>
            ) : (
              <p className="fa-athlete-card__locked" data-testid="athlete-card-locked">
                {LOCKED_CARD_LABEL}
              </p>
            )}
          </div>
        ) : null}
      </Modal>
    </AthleteCardContext.Provider>
  );
}
