import type { MatchBadge, PitchPosition } from "@fantappero/contracts";
import { firstGrapheme } from "@fantappero/contracts";
import { type CSSProperties, type HTMLAttributes } from "react";
import { classNames } from "../../utils/classNames.js";
import { EventBadges } from "./EventBadges.js";
import { pitchSlotWidths } from "./pitchSlots.js";
import { RoleBadge } from "./RoleBadge.js";

export type PitchPlayer = {
  id: string;
  shirtNumber?: number | null;
  name: string;
  /** Codice ruolo (G/D/M/F o P/D/C/A), passato a `RoleBadge`. */
  role: string | null;
  badges?: readonly MatchBadge[];
  /** Punteggio da mostrare sulla pill (fantasy): `"7.5"` o `"7.5 LIVE"`. */
  scoreLabel?: string | null;
  /** Foto dal provider, quando disponibile; altrimenti resta il cerchio con il numero. */
  photoUrl?: string | null;
  /** Id interno del calciatore, quando il pallino deve aprire la scheda. */
  athleteId?: string | null;
  /** Titolare probabile: anello e nome verde sul campo. */
  probableStarter?: boolean;
  /** Partita del giocatore in corso: alone blu lampeggiante. */
  live?: boolean;
  /** `sv` = titolare senza voto (grigio neutro); `provisional` = 6 LIVE provvisorio (bollino tratteggiato). */
  voteKind?: "sv" | "provisional" | "final" | null;
  /**
   * Altri stati dalle formazioni probabili: possibile panchina (giallo), espulso (rosso),
   * indisponibile (grigio), in dubbio (arancione, 1.5), `none` = nessuna informazione (alone
   * neutro, legenda «Nessuna informazione»).
   */
  probableState?: "bench" | "expelled" | "unavailable" | "doubt" | "none" | null;
  /** Calciatore bloccato (partita iniziata): lucchetto sul pallino. */
  locked?: boolean;
  /** Countdown del prossimo blocco, sotto il nome. */
  lockCountdown?: string | null;
};

export type FootballPitchProps = HTMLAttributes<HTMLDivElement> & {
  title: string;
  players: readonly PitchPlayer[];
  positions: readonly PitchPosition[];
  pitchAriaLabel?: string;
  /** Apre la scheda del calciatore toccando il pallino, se `athleteId` è presente. */
  onAthletePress?: (athleteId: string) => void;
};

/** `"Kevin De Bruyne"` → iniziali `"K. D. "` e cognome `"Bruyne"` (un solo nome: niente iniziali). */
function splitName(name: string): { initials: string; surname: string } {
  const parts = name.trim().split(/\s+/);
  if (parts.length <= 1) {
    return { initials: "", surname: name };
  }
  const last = parts[parts.length - 1] ?? name;
  const initials = parts.slice(0, -1).map((part) => `${firstGrapheme(part)}.`);
  return { initials: `${initials.join(" ")} `, surname: last };
}

/**
 * Nome sotto il pallino. Il testo intero (con le iniziali) è nel DOM; su uno slot stretto il CSS
 * toglie le iniziali (`.fa-pitch-player__initials`) per far stare il cognome, e in ogni caso mette i
 * puntini invece di uscire dal campo. Il nome per esteso è nel `title` (e nel nome accessibile del pulsante).
 */
function PlayerName({ name }: { name: string }) {
  const { initials, surname } = splitName(name);
  return (
    <span className="fa-pitch-player__name" title={name}>
      {initials ? <span className="fa-pitch-player__initials">{initials}</span> : null}
      {surname}
    </span>
  );
}

function PlayerScore({ player, above }: { player: PitchPlayer; above?: boolean }) {
  if (!player.scoreLabel) {
    return null;
  }
  return (
    <span
      className={classNames(
        "fa-pitch-player__score",
        above && "fa-pitch-player__score--above",
        player.voteKind === "sv" && "fa-pitch-player__score--sv",
        player.voteKind === "provisional" && "fa-pitch-player__score--provisional",
        player.voteKind === "final" && "fa-pitch-player__score--final",
      )}
    >
      {player.scoreLabel}
    </span>
  );
}

function PlayerPillBody({ player }: { player: PitchPlayer }) {
  // Il portiere sta in fondo al campo: nome, countdown, voto e bonus/malus vanno
  // a destra della foto (come nell'app), così non escono dal bordo.
  const isGoalkeeper = player.role === "P" || player.role === "G";
  const card = (
    <div className="fa-pitch-player__card">
      {player.photoUrl ? (
        <img className="fa-pitch-player__photo" src={player.photoUrl} alt="" aria-hidden="true" />
      ) : player.shirtNumber != null ? (
        <span className="fa-pitch-player__number">{player.shirtNumber}</span>
      ) : null}
      {player.photoUrl && player.shirtNumber != null ? (
        <span className="fa-pitch-player__number-badge">{player.shirtNumber}</span>
      ) : null}
      <RoleBadge code={player.role} className="fa-pitch-player__role" />
      {player.locked ? (
        <span className="fa-pitch-player__lockdot" role="img" aria-label="Bloccato">
          🔒
        </span>
      ) : null}
    </div>
  );
  if (isGoalkeeper) {
    return (
      <>
        {card}
        <div className="fa-pitch-player__gkside">
          <PlayerName name={player.name} />
          {player.lockCountdown ? <span className="fa-pitch-player__lock">{player.lockCountdown}</span> : null}
          <PlayerScore player={player} />
          <div className="fa-pitch-player__badges fa-pitch-player__badges--side">
            <EventBadges badges={player.badges ?? []} size={12} />
          </div>
        </div>
      </>
    );
  }
  return (
    <>
      <div className="fa-pitch-player__badges">
        <EventBadges badges={player.badges ?? []} size={12} />
      </div>
      {card}
      <PlayerName name={player.name} />
      {player.lockCountdown ? (
        <span className="fa-pitch-player__lock">{player.lockCountdown}</span>
      ) : null}
      <PlayerScore player={player} />
    </>
  );
}

function PlayerPill({
  player,
  onAthletePress,
}: {
  player: PitchPlayer;
  onAthletePress?: (athleteId: string) => void;
}) {
  const className = classNames(
    "fa-pitch-player",
    (player.role === "P" || player.role === "G") && "fa-pitch-player--gk",
    player.probableStarter && "fa-pitch-player--probable",
    player.live && "fa-pitch-player--live",
    player.voteKind === "sv" && "fa-pitch-player--sv",
    player.voteKind === "final" && "fa-pitch-player--final",
    player.probableState === "bench" && "fa-pitch-player--bench",
    player.probableState === "expelled" && "fa-pitch-player--expelled",
    player.probableState === "unavailable" && "fa-pitch-player--unavailable",
    player.probableState === "doubt" && "fa-pitch-player--doubt",
    player.probableState === "none" && "fa-pitch-player--no-info",
  );
  if (player.athleteId && onAthletePress) {
    const athleteId = player.athleteId;
    return (
      <button
        type="button"
        className={className}
        data-testid={`pitch-player-${player.id}`}
        aria-label={`Apri scheda di ${player.name}`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          onAthletePress(athleteId);
        }}
      >
        <PlayerPillBody player={player} />
      </button>
    );
  }
  return (
    <div className={className} data-testid={`pitch-player-${player.id}`}>
      <PlayerPillBody player={player} />
    </div>
  );
}

/**
 * Rappresentazione grafica del campo (EP13-P04-quater §2/§4): rettangolo,
 * linea di metà campo, cerchio centrale, aree di rigore in puro CSS —
 * nessuna immagine, nessuna nuova dipendenza. I giocatori sono posizionati
 * dalle coordinate già calcolate da `layoutFromGrid`/`layoutFromModule`
 * (`packages/contracts/pitch.ts`), condivise con l'app mobile.
 */
export function FootballPitch({
  title,
  players,
  positions,
  pitchAriaLabel,
  onAthletePress,
  className,
  ...rest
}: FootballPitchProps) {
  const positionById = new Map(positions.map((position) => [position.id, position]));
  const widthById = pitchSlotWidths(positions);
  return (
    <div className={classNames("fa-pitch-wrap", className)} data-testid="football-pitch" {...rest}>
      <h3 className="fa-pitch-wrap__title">{title}</h3>
      <div className="fa-pitch" role="list" aria-label={pitchAriaLabel}>
        <div className="fa-pitch__halfway-line" aria-hidden="true" />
        <div className="fa-pitch__center-circle" aria-hidden="true" />
        <div className="fa-pitch__box fa-pitch__box--top" aria-hidden="true" />
        <div className="fa-pitch__box fa-pitch__box--bottom" aria-hidden="true" />
        {players.map((player) => {
          const position = positionById.get(player.id);
          if (!position) {
            return null;
          }
          return (
            <div
              key={player.id}
              role="listitem"
              className="fa-pitch__slot"
              style={
                {
                  // Posizione del centro del pallino e spazio che ha a disposizione il nome: il CSS
                  // tiene dentro il campo icone e nome (vedi `.fa-pitch__slot` in layout.css).
                  "--fa-pitch-x": `${position.xPercent}%`,
                  "--fa-pitch-y": `${position.yPercent}%`,
                  "--fa-pitch-w": String(widthById.get(player.id) ?? 100),
                } as CSSProperties
              }
            >
              <PlayerPill player={player} onAthletePress={onAthletePress} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
