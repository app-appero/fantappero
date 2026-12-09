import { AvatarInitials, AvatarWithFallback, Badge, Button, Input, Modal, Select, UiStatePanel } from "@fantappero/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CoachPlacement, FantasyCoachProfile } from "@fantappero/contracts";
import { formatFantasyPoints } from "@fantappero/contracts";
import {
  createNamedLeagueInvite,
  fetchManagerDirectory,
  revokeNamedLeagueInvite,
  type FantasyCoachDirectoryItem,
  type PaginatedFantasyCoachDirectory,
  type UserType,
} from "../api/managerInvites";
import { ApiError } from "../api/client";
import { getApiErrorMessage } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { Link } from "../router/simpleRouter";
import { resolveAvatarUrl } from "../utils/avatar";

/** Foto fittizie (pravatar.cc) solo per popolare la demo — nessun dato reale. */
function demoAvatar(seed: string): string {
  return `https://i.pravatar.cc/150?u=${seed}`;
}

export const DEMO_MANAGERS: FantasyCoachDirectoryItem[] = [
  {
    userId: "manager-lucia",
    displayName: "Lucia Bianchi",
    avatarUrl: demoAvatar("manager-lucia"),
    userType: "human",
    availableForInvites: true,
    namedInviteStatus: null,
    memberSince: "03/2025",
    concludedLeagues: 3,
    bestPosition: 1,
    historySummary: "3 leghe concluse · miglior 1º",
  },
  {
    userId: "manager-paolo",
    displayName: "Paolo Verdi",
    avatarUrl: null,
    userType: "human",
    availableForInvites: false,
    namedInviteStatus: null,
    memberSince: "11/2025",
    concludedLeagues: 0,
    bestPosition: null,
    historySummary: "Nessuna lega conclusa",
  },
  {
    userId: "manager-ai",
    displayName: "Allenatore IA 01",
    avatarUrl: demoAvatar("manager-ai"),
    userType: "ai",
    availableForInvites: true,
    namedInviteStatus: "pending",
    memberSince: "01/2026",
    concludedLeagues: 1,
    bestPosition: 4,
    historySummary: "1 lega conclusa · miglior 4º",
  },
  {
    userId: "manager-ai-02",
    displayName: "Allenatore IA 02",
    avatarUrl: demoAvatar("manager-ai-02"),
    userType: "ai",
    availableForInvites: true,
    namedInviteStatus: null,
    memberSince: "02/2026",
    concludedLeagues: 2,
    bestPosition: 2,
    historySummary: "2 leghe concluse · miglior 2º",
  },
  {
    userId: "manager-ai-03",
    displayName: "Allenatore IA 03",
    avatarUrl: demoAvatar("manager-ai-03"),
    userType: "ai",
    availableForInvites: false,
    namedInviteStatus: null,
    memberSince: "02/2026",
    concludedLeagues: 0,
    bestPosition: null,
    historySummary: "Nessuna lega conclusa",
  },
  {
    userId: "manager-ai-04",
    displayName: "Allenatore IA 04",
    avatarUrl: null,
    userType: "ai",
    availableForInvites: true,
    namedInviteStatus: null,
    memberSince: "08/2026",
    concludedLeagues: 0,
    bestPosition: null,
    historySummary: "Nessuna lega conclusa",
  },
  {
    userId: "manager-ai-05",
    displayName: "Allenatore IA 05",
    avatarUrl: demoAvatar("manager-ai-05"),
    userType: "ai",
    availableForInvites: true,
    namedInviteStatus: null,
    memberSince: "08/2026",
    concludedLeagues: 0,
    bestPosition: null,
    historySummary: "Nessuna lega conclusa",
  },
  {
    userId: "manager-ai-06",
    displayName: "Allenatore IA 06",
    avatarUrl: demoAvatar("manager-ai-06"),
    userType: "ai",
    availableForInvites: true,
    namedInviteStatus: "pending",
    memberSince: "08/2026",
    concludedLeagues: 0,
    bestPosition: null,
    historySummary: "Nessuna lega conclusa",
  },
  {
    userId: "manager-ai-07",
    displayName: "Allenatore IA 07",
    avatarUrl: demoAvatar("manager-ai-07"),
    userType: "ai",
    availableForInvites: true,
    namedInviteStatus: null,
    memberSince: "01/2026",
    concludedLeagues: 4,
    bestPosition: 1,
    historySummary: "4 leghe concluse · miglior 1º",
  },
  {
    userId: "manager-ai-08",
    displayName: "Allenatore IA 08",
    avatarUrl: demoAvatar("manager-ai-08"),
    userType: "ai",
    availableForInvites: true,
    namedInviteStatus: null,
    memberSince: "08/2026",
    concludedLeagues: 0,
    bestPosition: null,
    historySummary: "Nessuna lega conclusa",
  },
  {
    userId: "manager-ai-09",
    displayName: "Allenatore IA 09",
    avatarUrl: demoAvatar("manager-ai-09"),
    userType: "ai",
    availableForInvites: false,
    namedInviteStatus: "accepted",
    memberSince: "07/2026",
    concludedLeagues: 1,
    bestPosition: 3,
    historySummary: "1 lega conclusa · miglior 3º",
  },
];

/** Piazzamenti fittizi per userId, usati solo dalla vista profilo in modalità demo. */
export const DEMO_PLACEMENTS: Record<string, CoachPlacement[]> = {
  "manager-lucia": [
    { seasonYear: 2026, position: 1, participantCount: 8, played: 14, points: 30, fantasyPoints: 812.5 },
    { seasonYear: 2025, position: 3, participantCount: 8, played: 14, points: 24, fantasyPoints: 745 },
    { seasonYear: 2024, position: 5, participantCount: 6, played: 10, points: 15, fantasyPoints: 610 },
  ],
  "manager-ai": [
    { seasonYear: 2026, position: 4, participantCount: 8, played: 14, points: 18, fantasyPoints: 690 },
  ],
  "manager-ai-02": [
    { seasonYear: 2026, position: 2, participantCount: 6, played: 10, points: 21, fantasyPoints: 720 },
    { seasonYear: 2025, position: 6, participantCount: 8, played: 14, points: 12, fantasyPoints: 580 },
  ],
  "manager-ai-07": [
    { seasonYear: 2026, position: 1, participantCount: 10, played: 18, points: 34, fantasyPoints: 905 },
    { seasonYear: 2025, position: 2, participantCount: 10, played: 18, points: 30, fantasyPoints: 870 },
    { seasonYear: 2024, position: 5, participantCount: 8, played: 14, points: 16, fantasyPoints: 650 },
    { seasonYear: 2023, position: 3, participantCount: 6, played: 10, points: 19, fantasyPoints: 605 },
  ],
  "manager-ai-09": [
    { seasonYear: 2026, position: 3, participantCount: 8, played: 14, points: 19, fantasyPoints: 700 },
  ],
};

function CoachAvatar({
  name,
  avatarUrl,
  className,
}: {
  name: string;
  avatarUrl: string | null;
  className: string;
}) {
  // Se la foto non si carica (es. 404) restano le iniziali, non un'immagine rotta.
  return (
    <AvatarWithFallback
      src={resolveAvatarUrl(avatarUrl)}
      className={className}
      fallback={<AvatarInitials name={name} className={className} />}
    />
  );
}

type ManagerDirectoryProps = {
  leagueId?: string | null;
  isDemoMode: boolean;
  search?: string;
  title?: string;
  compact?: boolean;
  /** Iscritti attuali, per mostrare «lega al completo» senza un invito fallito. */
  memberCount?: number | null;
  /** Capienza regolamento (`participantCount`). */
  participantCount?: number | null;
  /** Incrementato dopo un ingresso o una rimozione, per ricaricare senza refresh. */
  reloadToken?: number;
  /** Ricarica iscritti e prerequisiti dopo un ingresso in lega o a capienza piena. */
  onMembershipChanged?: () => void;
  /** Invito nominativo inviato o annullato: cambiano gli inviti in attesa accanto al conto. */
  onInvitesChanged?: () => void;
};

function inviteErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return "Non hai i permessi per invitare in questa lega.";
    if (error.code === "recipient_unavailable") return "Questo fantallenatore non accetta inviti.";
    if (error.code === "named_invite_already_pending") return "Hai già invitato questo fantallenatore.";
    if (error.code === "already_member") return "Il fantallenatore è già nella lega.";
    if (error.code === "league_full") return "La lega ha raggiunto la capienza massima.";
  }
  return getApiErrorMessage(error, "Impossibile inviare l'invito nominativo.");
}

/** Errori dell'invito che dicono che la riga mostrata non è aggiornata: va ricaricata. */
function inviteErrorMeansStaleRow(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === "named_invite_already_pending" ||
      error.code === "already_member" ||
      error.code === "recipient_unavailable")
  );
}

function revokeErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 403) return "Non hai i permessi per annullare gli inviti di questa lega.";
    if (error.code === "named_invite_not_pending") {
      return "L'invito non è più annullabile: il fantallenatore ha già risposto o è scaduto.";
    }
    if (error.code === "named_invite_not_found") return "Invito non trovato.";
  }
  return getApiErrorMessage(error, "Impossibile annullare l'invito.");
}

/** «Annulla invito» solo su un invito ancora pendente di cui si conosce l'id (in demo basta lo stato). */
function canRevokeInvite(manager: FantasyCoachDirectoryItem, isDemoMode: boolean): boolean {
  return (
    manager.namedInviteStatus === "pending" &&
    manager.isSelf !== true &&
    manager.inLeague !== true &&
    (isDemoMode || Boolean(manager.namedInviteId))
  );
}

function userTypeLabel(userType: UserType): string {
  return userType === "ai" ? "IA" : "Manuale";
}

/** Profilo storico limitato: solo fatti da leghe concluse (EP13-P06). */
export function CoachProfilePanel({
  profile,
  onClose,
  closeLabel = "Chiudi",
}: {
  profile: FantasyCoachProfile;
  onClose: () => void;
  closeLabel?: string;
}) {
  return (
    <section
      className="fa-coach-profile"
      aria-labelledby="coach-profile-title"
      data-testid="coach-profile"
    >
      <header className="fa-coach-profile__header">
        <CoachAvatar
          name={profile.displayName}
          avatarUrl={profile.avatarUrl}
          className="fa-coach-profile__avatar"
        />
        <div>
          <h3 id="coach-profile-title" className="fa-coach-profile__title">
            {profile.nickname?.trim() || profile.displayName}
          </h3>
          {profile.nickname ? (
            <p className="fa-manager-directory__nickname">{profile.displayName}</p>
          ) : null}
          {/* Arriva solo all'admin della lega e all'operatore: per gli altri è null. */}
          {profile.email ? (
            <p className="fa-coach-profile__email" data-testid="coach-profile-email">
              {profile.email}
            </p>
          ) : null}
          <div className="fa-coach-profile__meta">
            <Badge variant={profile.userType === "ai" ? "accent" : "neutral"}>
              {userTypeLabel(profile.userType)}
            </Badge>
            <Badge variant={profile.availableForInvites ? "success" : "neutral"}>
              {profile.availableForInvites ? "Disponibile" : "Non disponibile"}
            </Badge>
            {profile.memberSince ? <span>iscritto da {profile.memberSince}</span> : null}
          </div>
        </div>
      </header>

      <ul className="fa-coach-profile__tiles" aria-label="Riepilogo">
        <li>
          <span>Leghe concluse</span>
          <strong>{profile.concludedLeagues}</strong>
        </li>
        <li>
          <span>Miglior piazzamento</span>
          <strong>{profile.bestPosition !== null ? `${profile.bestPosition}º` : "—"}</strong>
        </li>
        <li>
          <span>Iscritto da</span>
          <strong>{profile.memberSince ?? "—"}</strong>
        </li>
      </ul>

      <p className="fa-coach-profile__summary" data-testid="coach-profile-summary">
        {profile.historySummary}
      </p>

      {profile.placements.length === 0 ? (
        <p className="fa-coach-profile__empty" data-testid="coach-profile-empty">
          Nessuna lega conclusa: questo fantallenatore non ha ancora uno storico.
        </p>
      ) : (
        <div className="fa-table-wrap">
          <table className="fa-table" data-testid="coach-profile-placements">
            <caption className="fa-sr-only">Piazzamenti in leghe concluse</caption>
            <thead>
              <tr>
                <th scope="col">Stagione</th>
                <th scope="col">Posizione</th>
                <th scope="col">Partite</th>
                <th scope="col">Punti</th>
                <th scope="col">Fantapunti</th>
              </tr>
            </thead>
            <tbody>
              {profile.placements.map((item) => (
                <tr key={`${item.seasonYear}-${item.position}-${item.participantCount}`}>
                  <td>{item.seasonYear}</td>
                  <td>
                    {item.position}º su {item.participantCount}
                  </td>
                  <td>{item.played}</td>
                  <td>{item.points}</td>
                  <td>{formatFantasyPoints(item.fantasyPoints)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="fa-coach-profile__hint">
        Lo storico mostra solo leghe concluse. I nomi delle leghe non sono visibili.
      </p>
      <Button type="button" variant="secondary" onClick={onClose} data-testid="coach-profile-close">
        {closeLabel}
      </Button>
    </section>
  );
}

export function ManagerDirectory({
  leagueId = null,
  isDemoMode,
  search = "",
  title = "Fantallenatori",
  compact = false,
  memberCount = null,
  participantCount = null,
  reloadToken = 0,
  onMembershipChanged,
  onInvitesChanged,
}: ManagerDirectoryProps) {
  const demoState = new URLSearchParams(search).get("directory");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [userType, setUserType] = useState<"" | UserType>("");
  const [availableFilter, setAvailableFilter] = useState<"" | "true" | "false">("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<PaginatedFantasyCoachDirectory | null>(() =>
    isDemoMode && demoState !== "error" && demoState !== "forbidden"
      ? {
          items: demoState === "empty" ? [] : DEMO_MANAGERS,
          page: 1,
          pageSize: 10,
          total: demoState === "empty" ? 0 : DEMO_MANAGERS.length,
          totalPages: 1,
        }
      : null,
  );
  const [loading, setLoading] = useState(!isDemoMode);
  const [loadError, setLoadError] = useState<string | null>(() => {
    if (!isDemoMode) return null;
    if (demoState === "error") return "Impossibile caricare i fantallenatori (demo).";
    if (demoState === "forbidden") return "Non hai i permessi per consultare i fantallenatori.";
    return null;
  });
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [success, setSuccess] = useState<{ title: string; message: string } | null>(null);
  // Invito di cui si chiede conferma dell'annullamento (finestra aperta se valorizzato).
  const [revokeTarget, setRevokeTarget] = useState<FantasyCoachDirectoryItem | null>(null);
  const [capacityReached, setCapacityReached] = useState(isDemoMode && demoState === "capacity");
  const membersFull =
    memberCount != null && participantCount != null && memberCount >= participantCount;
  const leagueFull = capacityReached || membersFull;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setDebouncedQuery(query.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  // `keepMessages`: il ricaricamento fatto ripartire dalla pagina (`reloadToken`, dopo un ingresso in
  // lega) non deve cancellare il messaggio appena mostrato («… è entrato automaticamente», «Il
  // fantallenatore è già nella lega»).
  const load = useCallback(async ({ keepMessages = false }: { keepMessages?: boolean } = {}) => {
    if (!keepMessages) {
      setSuccess(null);
      setInviteError(null);
      setRevokeError(null);
    }
    if (isDemoMode) {
      setLoading(demoState === "loading");
      setCapacityReached(demoState === "capacity");
      if (demoState === "error") {
        setLoadError("Impossibile caricare i fantallenatori (demo).");
        setResult(null);
        return;
      }
      if (demoState === "forbidden") {
        setLoadError("Non hai i permessi per consultare i fantallenatori.");
        setResult(null);
        return;
      }
      const filtered =
        demoState === "empty"
          ? []
          : DEMO_MANAGERS.filter(
              (manager) => {
                const query = debouncedQuery.toLowerCase();
                return (
                  (!query ||
                    manager.displayName.toLowerCase().includes(query) ||
                    manager.nickname?.toLowerCase().includes(query) === true) &&
                (!userType || manager.userType === userType) &&
                (availableFilter === "" ||
                    manager.availableForInvites === (availableFilter === "true"))
                );
              },
            );
      setResult({ items: filtered, page: 1, pageSize: 10, total: filtered.length, totalPages: 1 });
      setLoadError(null);
      return;
    }

    const session = loadStoredSession();
    if (!session?.accessToken) {
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      setLoading(false);
      return;
    }
    if (!leagueId) {
      setLoadError("Seleziona una lega amministrata per consultare i fantallenatori.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      setResult(
        await fetchManagerDirectory(session.accessToken, leagueId, {
          query: debouncedQuery || undefined,
          userType: userType || undefined,
          available:
            availableFilter === "" ? undefined : availableFilter === "true",
          page,
          pageSize: 10,
        }),
      );
    } catch (directoryError) {
      if (directoryError instanceof ApiError && directoryError.status === 403) {
        setLoadError("Non hai i permessi per consultare i fantallenatori.");
      } else {
        setLoadError(getApiErrorMessage(directoryError, "Impossibile caricare i fantallenatori."));
      }
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [availableFilter, debouncedQuery, demoState, isDemoMode, leagueId, page, reloadToken, userType]);

  const reloadTokenRef = useRef(reloadToken);
  // Vero solo quando è questo pannello a far ripartire il ricaricamento (ingresso automatico, lega piena,
  // riga vecchia): i messaggi restano. Se il contatore sale per un altro pannello (es. «Partecipanti
  // iscritti» dopo una rimozione) i messaggi vecchi non sono più veri e spariscono.
  const keepMessagesOnPageReloadRef = useRef(false);
  const notifyMembershipChanged = () => {
    keepMessagesOnPageReloadRef.current = true;
    onMembershipChanged?.();
  };
  useEffect(() => {
    const reloadedByPage = reloadTokenRef.current !== reloadToken && keepMessagesOnPageReloadRef.current;
    reloadTokenRef.current = reloadToken;
    keepMessagesOnPageReloadRef.current = false;
    void load({ keepMessages: reloadedByPage });
  }, [load, reloadToken]);

  function profileHref(manager: FantasyCoachDirectoryItem): string {
    const params = new URLSearchParams(search);
    if (leagueId) params.set("league", leagueId);
    const qs = params.toString();
    return `/fantallenatori/${manager.userId}${qs ? `?${qs}` : ""}`;
  }

  async function onInvite(manager: FantasyCoachDirectoryItem) {
    setInviteError(null);
    setRevokeError(null);
    setSuccess(null);
    if (manager.isSelf || manager.inLeague || manager.emailVerified === false) {
      return;
    }
    if (!manager.availableForInvites) {
      setInviteError("Questo fantallenatore non accetta inviti.");
      return;
    }
    if (manager.namedInviteStatus === "pending") {
      setInviteError("Hai già invitato questo fantallenatore.");
      return;
    }
    if (leagueFull) {
      return;
    }
    if (!leagueId) {
      setInviteError("Seleziona una lega prima di inviare un invito.");
      return;
    }
    if (isDemoMode) {
      setSuccess({
        title: "Invito inviato",
        message: `Invito inviato a ${manager.displayName} (demo).`,
      });
      setResult((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.userId === manager.userId ? { ...row, namedInviteStatus: "pending" } : row,
              ),
            }
          : current,
      );
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setInviteError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setWorkingId(manager.userId);
    try {
      const created = await createNamedLeagueInvite(session.accessToken, leagueId, manager.userId);
      setSuccess({
        title: "Invito inviato",
        message: created.autoAccepted
          ? `${manager.displayName} è entrato automaticamente nella lega.`
          : `Invito inviato a ${manager.displayName}.`,
      });
      setResult((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.userId === manager.userId
                  ? { ...row, namedInviteStatus: created.status, namedInviteId: created.id }
                  : row,
              ),
            }
          : current,
      );
      if (created.autoAccepted) {
        notifyMembershipChanged();
      } else {
        onInvitesChanged?.();
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "league_full") {
        setCapacityReached(true);
        notifyMembershipChanged();
        return;
      }
      if (inviteErrorMeansStaleRow(error)) {
        // La riga era vecchia (es. invito già inviato da un'altra scheda o da un altro
        // admin): si ricarica dal server, così non offre più «Invita». `load` azzera i
        // messaggi, quindi l'errore si mostra dopo. Anche gli inviti in attesa accanto al
        // conto e il banner del mercato sono vecchi: si rileggono (QA notturna 23→24/11). Lo sono
        // anche gli iscritti («Iscritti: 2 / Previsti: 4», «Serve ancora…»): il fantallenatore può
        // essere entrato nel frattempo, e l'avviso del mercato diceva già 3/4 (QA 30/11).
        await load();
        onInvitesChanged?.();
        notifyMembershipChanged();
      }
      setInviteError(inviteErrorMessage(error));
    } finally {
      setWorkingId(null);
    }
  }

  async function onConfirmRevoke() {
    const manager = revokeTarget;
    if (!manager) {
      return;
    }
    setInviteError(null);
    setRevokeError(null);
    setSuccess(null);
    const revokedMessage = `L'invito a ${manager.displayName} è stato annullato: puoi invitarlo di nuovo.`;
    if (isDemoMode) {
      setRevokeTarget(null);
      setResult((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) =>
                row.userId === manager.userId
                  ? { ...row, namedInviteStatus: "revoked", namedInviteId: null }
                  : row,
              ),
            }
          : current,
      );
      setSuccess({ title: "Invito annullato", message: `${revokedMessage} (demo)` });
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setRevokeTarget(null);
      setRevokeError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    if (!leagueId || !manager.namedInviteId) {
      setRevokeTarget(null);
      return;
    }
    setWorkingId(`revoke-${manager.userId}`);
    try {
      await revokeNamedLeagueInvite(session.accessToken, leagueId, manager.namedInviteId);
      setRevokeTarget(null);
      // Ricarica dal server: la riga torna su «Invita» e il posto prenotato si libera.
      await load();
      onInvitesChanged?.();
      setSuccess({ title: "Invito annullato", message: revokedMessage });
    } catch (error) {
      setRevokeTarget(null);
      if (
        error instanceof ApiError &&
        (error.code === "named_invite_not_pending" || error.code === "named_invite_not_found")
      ) {
        // Il fantallenatore ha già risposto (o l'invito è scaduto): riallinea la riga e il
        // conto degli inviti in attesa (QA notturna 23→24/11). Se ha accettato è entrato in lega:
        // si rileggono anche gli iscritti (QA 30/11).
        await load();
        onInvitesChanged?.();
        notifyMembershipChanged();
      }
      setRevokeError(revokeErrorMessage(error));
    } finally {
      setWorkingId(null);
    }
  }

  return (
    <section
      className={compact ? "fa-manager-directory fa-manager-directory--compact" : "fa-manager-directory"}
      aria-labelledby="manager-directory-title"
    >
      <h2 id="manager-directory-title" className="fa-manager-directory__title">
        {title}
      </h2>
      <p className="fa-manager-directory__intro">
        Consulta i fantallenatori e invitali nominativamente nella lega.
      </p>

      <div className="fa-manager-directory__panel">
      <div className="fa-manager-directory__filters">
        <Input
          label="Cerca per nome o nickname"
          name="manager-query"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Select
          label="Tipologia"
          name="manager-type"
          value={userType}
          onChange={(event) => {
            setPage(1);
            setUserType(event.target.value as "" | UserType);
          }}
          options={[
            { value: "", label: "Tutte" },
            { value: "human", label: "Manuale" },
            { value: "ai", label: "IA" },
          ]}
        />
        <label className="fa-manager-directory__check">
          <input
            type="checkbox"
            name="manager-available"
            checked={availableFilter === "true"}
            onChange={(event) => {
              setPage(1);
              setAvailableFilter(event.target.checked ? "true" : "");
            }}
          />
          <span>Solo disponibili</span>
        </label>
      </div>
      <div className="fa-manager-directory__panel-foot">
        <span>Filtra i fantallenatori e invita quelli che vuoi nella tua lega.</span>
        {query || userType || availableFilter ? (
          <button
            type="button"
            className="fa-manager-directory__reset"
            onClick={() => {
              setQuery("");
              setUserType("");
              setAvailableFilter("");
              setPage(1);
            }}
          >
            Reimposta filtri
          </button>
        ) : null}
      </div>
      </div>

      {success ? (
        <UiStatePanel
          state="success"
          title={success.title}
          message={success.message}
          testId="manager-directory-success"
        />
      ) : null}
      {leagueFull ? (
        <UiStatePanel
          state="empty"
          title="Lega al completo"
          message="La lega è al completo: non puoi inviare altri inviti. L'elenco resta consultabile."
          testId="manager-directory-capacity"
        />
      ) : null}
      {inviteError ? (
        <UiStatePanel
          state="error"
          title="Invito non riuscito"
          message={inviteError}
          testId="manager-directory-invite-error"
        />
      ) : null}
      {revokeError ? (
        <UiStatePanel
          state="error"
          title="Annullamento non riuscito"
          message={revokeError}
          testId="manager-directory-revoke-error"
        />
      ) : null}
      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento fantallenatori"
          message="Ricerca fantallenatori in corso…"
          testId="manager-directory-loading"
        />
      ) : null}
      {!loading && loadError ? (
        <div>
          <UiStatePanel
            state={loadError.includes("permessi") ? "forbidden" : "error"}
            title="Fantallenatori non disponibili"
            message={loadError}
            testId="manager-directory-error"
          />
          <Button type="button" variant="ghost" onClick={() => void load()}>
            Riprova
          </Button>
        </div>
      ) : null}
      {!loading && !loadError && result?.items.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Nessun fantallenatore trovato"
          message="Modifica la ricerca o riprova più tardi."
          testId="manager-directory-empty"
        />
      ) : null}
      {!loading && !loadError && result && result.items.length > 0 ? (
        <>
          <p className="fa-manager-directory__count" data-testid="manager-directory-count">
            {result.total} {result.total === 1 ? "fantallenatore" : "fantallenatori"}
          </p>
          <ul className="fa-manager-directory__list" data-testid="manager-directory-list">
            {result.items.map((manager) => {
              const unavailable = !manager.availableForInvites;
              const alreadyInvited = manager.namedInviteStatus === "pending";
              const inLeague = manager.inLeague === true;
              const isSelf = manager.isSelf === true;
              const unverified = manager.emailVerified === false;
              const inviteBlocked =
                isSelf || inLeague || unverified || unavailable || alreadyInvited || leagueFull;
              const revocable = Boolean(leagueId) && canRevokeInvite(manager, isDemoMode);
              const inviteButton = (
                <Button
                  type="button"
                  size="sm"
                  variant={inviteBlocked ? "secondary" : "primary"}
                  disabled={inviteBlocked}
                  loading={workingId === manager.userId}
                  onClick={() => void onInvite(manager)}
                  data-testid={`manager-invite-${manager.userId}`}
                >
                  {isSelf
                    ? "Sei tu"
                    : inLeague
                      ? "Già in lega"
                      : unverified
                        ? "Non verificato"
                        : unavailable
                          ? "Indisponibile"
                          : alreadyInvited
                            ? "Già invitato"
                            : "Invita"}
                </Button>
              );
              return (
                <li key={manager.userId} className="fa-manager-directory__item">
                  <CoachAvatar
                    name={manager.displayName}
                    avatarUrl={manager.avatarUrl}
                    className="fa-manager-directory__avatar"
                  />
                  <Link
                    to={profileHref(manager)}
                    className="fa-manager-directory__identity"
                    aria-label={
                      manager.email
                        ? `Apri il profilo di ${manager.displayName} (${manager.email})`
                        : `Apri il profilo di ${manager.displayName}`
                    }
                    data-testid={`manager-open-${manager.userId}`}
                  >
                    <span className="fa-manager-directory__name">
                      {manager.nickname?.trim() || manager.displayName}
                    </span>
                    {manager.nickname ? (
                      <span className="fa-manager-directory__nickname">{manager.displayName}</span>
                    ) : null}
                    {/* Solo per l'admin della lega e l'operatore: distingue gli omonimi. */}
                    {manager.email ? (
                      <span
                        className="fa-manager-directory__email"
                        data-testid={`manager-email-${manager.userId}`}
                      >
                        {manager.email}
                      </span>
                    ) : null}
                    <span className="fa-manager-directory__badges">
                      <Badge variant={manager.userType === "ai" ? "accent" : "neutral"}>
                        {userTypeLabel(manager.userType)}
                      </Badge>
                      <Badge variant={unavailable ? "neutral" : "success"}>
                        {unavailable ? "Non disponibile" : "Disponibile"}
                      </Badge>
                      {manager.memberSince ? (
                        <span className="fa-manager-directory__meta">dal {manager.memberSince}</span>
                      ) : null}
                    </span>
                    <span
                      className="fa-manager-directory__history"
                      data-testid={`manager-history-${manager.userId}`}
                    >
                      {manager.historySummary}
                    </span>
                  </Link>
                  {revocable ? (
                    <div className="fa-manager-directory__actions">
                      {inviteButton}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={workingId !== null}
                        loading={workingId === `revoke-${manager.userId}`}
                        onClick={() => {
                          setRevokeError(null);
                          setRevokeTarget(manager);
                        }}
                        data-testid={`manager-revoke-${manager.userId}`}
                      >
                        Annulla invito
                      </Button>
                    </div>
                  ) : leagueId ? (
                    inviteButton
                  ) : (
                    <span className="fa-manager-directory__status">
                      {unavailable ? "Non disponibile" : "Disponibile"}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          {result.totalPages > 1 ? (
            <div className="fa-manager-directory__pagination">
              <Button
                type="button"
                variant="ghost"
                disabled={page <= 1}
                onClick={() => setPage((value) => value - 1)}
              >
                Precedente
              </Button>
              <span>
                Pagina {result.page} di {result.totalPages}
              </span>
              <Button
                type="button"
                variant="ghost"
                disabled={page >= result.totalPages}
                onClick={() => setPage((value) => value + 1)}
              >
                Successiva
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      <Modal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        title="Annullare l'invito?"
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRevokeTarget(null)}
              data-testid="manager-revoke-cancel"
            >
              Indietro
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={revokeTarget !== null && workingId === `revoke-${revokeTarget.userId}`}
              onClick={() => void onConfirmRevoke()}
              data-testid="manager-revoke-confirm"
            >
              Annulla invito
            </Button>
          </>
        }
      >
        <p data-testid="manager-revoke-dialog">
          {revokeTarget
            ? `${revokeTarget.displayName} non vedrà più l'invito tra quelli ricevuti. Potrai invitarlo di nuovo quando vuoi.`
            : null}
        </p>
      </Modal>
    </section>
  );
}
