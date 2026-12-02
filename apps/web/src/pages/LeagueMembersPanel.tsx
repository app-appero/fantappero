import type { FantasyCoachDirectoryItem, LeagueMember } from "@fantappero/contracts";
import {
  memberRemovedMessage,
  missingMembersLabel,
  pendingInvitesLabel,
  removeMemberConfirmation,
} from "@fantappero/contracts";
import { AvatarInitials, AvatarWithFallback, Button, Input, Modal, Select, UiStatePanel } from "@fantappero/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  assignRandomAiRoster,
  ensureFantasyTeams,
  fetchLeagueMembers,
  removeLeagueMember,
  replaceLeagueMember,
  revokeLeagueAdmin,
  transferLeagueAdmin,
} from "../api/leagues";
import { fetchManagerDirectory } from "../api/managerInvites";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { Link } from "../router/simpleRouter";
import { resolveAvatarUrl } from "../utils/avatar";

const DEMO_MEMBERS: LeagueMember[] = [
  {
    userId: "demo-admin",
    displayName: "Marco",
    email: "marco@example.com",
    userType: "human",
    role: "league_admin",
    joinedAt: "2026-08-01T10:00:00Z",
  },
  {
    userId: "demo-member-1",
    displayName: "Giulia",
    email: "giulia@example.com",
    userType: "human",
    role: "member",
    joinedAt: "2026-08-02T10:00:00Z",
  },
  {
    userId: "demo-member-2",
    displayName: "Allenatore IA 01",
    email: "ia-01@example.com",
    userType: "ai",
    role: "member",
    joinedAt: "2026-08-03T10:00:00Z",
  },
];

type LoadMembersOptions = {
  /** Non azzera il messaggio di esito: il ricaricamento segue un'azione appena riuscita. */
  keepSuccess?: boolean;
};

type LeagueMembersPanelProps = {
  leagueId: string | null;
  isDemoMode: boolean;
  search: string;
  /** Capienza regolamento (`participantCount`). */
  participantCount?: number | null;
  /**
   * Minimo ammesso per «Partecipanti» (`participantMin`): sotto questa soglia
   * il server rifiuta il salvataggio, quindi non si suggerisce di scendere lì.
   * `null` = nessun limite noto, come prima.
   */
  participantMin?: number | null;
  /**
   * Inviti nominativi in attesa (`pendingInviteCount` del server): tengono un posto, si
   * mostrano accanto agli iscritti (Rosario, 20/11). Non contano come iscritti.
   */
  pendingInviteCount?: number;
  /** Incrementato dal parent per ricaricare gli iscritti dopo un invito. */
  reloadToken?: number;
  /** Conteggio iscritti dopo ogni load, per la directory. */
  onMembersLoaded?: (count: number) => void;
  /** Ricarica regolamento/lifecycle dopo rimozione (il backend può abbassare il target). */
  onMembersChanged?: () => void;
  /** Trasferimento admin e rimozione sono possibili solo in bozza o configurazione. */
  canEditMembers?: boolean;
};

export function LeagueMembersPanel({
  leagueId,
  isDemoMode,
  search,
  participantCount = null,
  participantMin = null,
  pendingInviteCount = 0,
  reloadToken = 0,
  onMembersLoaded,
  onMembersChanged,
  canEditMembers = true,
}: LeagueMembersPanelProps) {
  const { user } = useAuth();
  const demoState = new URLSearchParams(search).get("partecipanti");
  const [members, setMembers] = useState<LeagueMember[]>(
    isDemoMode && demoState !== "empty" ? DEMO_MEMBERS : [],
  );
  const [loading, setLoading] = useState(!isDemoMode || demoState === "loading");
  const [error, setError] = useState<string | null>(
    isDemoMode && demoState === "error"
      ? "Impossibile caricare i partecipanti (demo)."
      : null,
  );
  const [success, setSuccess] = useState<string | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  // «Rimuovi» chiede prima «Sei sicuro?» (1.5): finestra aperta se c'è un partecipante da confermare.
  const [removeTarget, setRemoveTarget] = useState<LeagueMember | null>(null);
  // Sostituzione fantallenatore: finestra a due passi (chi togliere, chi mettere).
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceFromId, setReplaceFromId] = useState("");
  const [replaceToId, setReplaceToId] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [replaceError, setReplaceError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<FantasyCoachDirectoryItem[]>([]);
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const onMembersLoadedRef = useRef(onMembersLoaded);
  onMembersLoadedRef.current = onMembersLoaded;
  // Dopo un'azione riuscita il pannello avvisa il genitore (`onMembersChanged`), che cambia
  // `reloadToken` e fa ricaricare gli iscritti: quel ricaricamento non deve cancellare il
  // messaggio di esito appena mostrato (QA 28/11, N3). Un ricaricamento chiesto da fuori
  // (una nuova iscrizione dalla directory, un invito) lo azzera come prima.
  const keepSuccessOnReloadRef = useRef(false);

  const loadMembers = useCallback(async ({ keepSuccess = false }: LoadMembersOptions = {}) => {
    if (!keepSuccess) {
      setSuccess(null);
    }
    if (isDemoMode) {
      setLoading(demoState === "loading");
      setError(
        demoState === "error" ? "Impossibile caricare i partecipanti (demo)." : null,
      );
      const next = demoState === "empty" || demoState === "error" ? [] : DEMO_MEMBERS;
      setMembers(next);
      onMembersLoadedRef.current?.(next.length);
      return;
    }
    if (!leagueId) {
      setLoading(false);
      setMembers([]);
      onMembersLoadedRef.current?.(0);
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setLoading(false);
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchLeagueMembers(session.accessToken, leagueId);
      setMembers(next);
      onMembersLoadedRef.current?.(next.length);
    } catch (loadError) {
      setMembers([]);
      onMembersLoadedRef.current?.(0);
      setError(getApiErrorMessage(loadError, "Impossibile caricare i partecipanti."));
    } finally {
      setLoading(false);
    }
  }, [demoState, isDemoMode, leagueId]);

  useEffect(() => {
    const keepSuccess = keepSuccessOnReloadRef.current;
    keepSuccessOnReloadRef.current = false;
    void loadMembers({ keepSuccess });
  }, [loadMembers, reloadToken]);

  // Il consenso a tenere il messaggio vale per il solo ricaricamento che segue l'azione: se il
  // genitore non ha cambiato `reloadToken`, a fine rendering cade e non resta addosso a un
  // ricaricamento successivo chiesto da fuori. Va dichiarato dopo l'effetto che lo legge.
  useEffect(() => {
    keepSuccessOnReloadRef.current = false;
  });

  /** Avvisa il genitore di un cambio riuscito, chiedendo che il ricaricamento tenga l'esito. */
  function notifyMembersChanged() {
    if (!onMembersChanged) {
      return;
    }
    keepSuccessOnReloadRef.current = true;
    onMembersChanged();
  }

  // Amministratori: passare il controllo, condividerlo (co-admin) o toglierlo a un co-admin.
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminTargetId, setAdminTargetId] = useState("");
  const [adminMode, setAdminMode] = useState<"co_admin" | "transfer">("co_admin");
  const [adminError, setAdminError] = useState<string | null>(null);

  function openAdmin() {
    setAdminTargetId("");
    setAdminMode("co_admin");
    setAdminError(null);
    setAdminOpen(true);
  }

  async function onAdminChange(action: () => Promise<string>) {
    setAdminError(null);
    setSuccess(null);
    setWorkingId("admin");
    try {
      setSuccess(await action());
      setAdminOpen(false);
      await loadMembers({ keepSuccess: true });
      notifyMembersChanged();
    } catch (adminFailure) {
      setAdminError(getApiErrorMessage(adminFailure, "Impossibile modificare gli amministratori."));
    } finally {
      setWorkingId(null);
    }
  }

  async function onConfirmAdmin() {
    const target = members.find((member) => member.userId === adminTargetId);
    const session = loadStoredSession();
    if (!target) {
      return;
    }
    if (!leagueId || !session?.accessToken) {
      setAdminError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    const keepCurrent = adminMode === "co_admin";
    await onAdminChange(async () => {
      await transferLeagueAdmin(session.accessToken, leagueId, target.userId, keepCurrent);
      return keepCurrent
        ? `${target.displayName} è ora co-amministratore insieme a te.`
        : `Hai passato il controllo della lega a ${target.displayName}: ora sei un partecipante.`;
    });
  }

  async function onRevokeAdmin(target: LeagueMember) {
    const session = loadStoredSession();
    if (!leagueId || !session?.accessToken) {
      setAdminError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    await onAdminChange(async () => {
      await revokeLeagueAdmin(session.accessToken, leagueId, target.userId);
      return `${target.displayName} non è più amministratore.`;
    });
  }

  /** Previsti e iscritti rimasti dopo «Rimuovi»: servono a dire se i previsti cambiano davvero. */
  function removalCounts(remaining: number) {
    return { participantCount, participantMin, remaining };
  }

  async function onRemove(target: LeagueMember) {
    setError(null);
    setSuccess(null);
    if (isDemoMode) {
      const next = members.filter((member) => member.userId !== target.userId);
      setMembers(next);
      onMembersLoadedRef.current?.(next.length);
      setSuccess(memberRemovedMessage(target.displayName, removalCounts(next.length)));
      onMembersChanged?.();
      return;
    }
    const session = loadStoredSession();
    if (!leagueId || !session?.accessToken) {
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setWorkingId(`remove-${target.userId}`);
    try {
      const removed = await removeLeagueMember(session.accessToken, leagueId, target.userId);
      const next = members.filter((member) => member.userId !== removed.userId);
      setMembers(next);
      onMembersLoadedRef.current?.(next.length);
      setSuccess(memberRemovedMessage(removed.displayName, removalCounts(next.length)));
      notifyMembersChanged();
    } catch (removeError) {
      setError(getApiErrorMessage(removeError, "Impossibile rimuovere il partecipante."));
    } finally {
      setWorkingId(null);
    }
  }

  useEffect(() => {
    if (!replaceOpen || isDemoMode || !leagueId) {
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken) {
      return;
    }
    const timer = window.setTimeout(() => {
      setCandidatesLoading(true);
      void fetchManagerDirectory(session.accessToken, leagueId, {
        query: replaceQuery.trim() || undefined,
        available: true,
        pageSize: 8,
      })
        .then((result) =>
          setCandidates(result.items.filter((item) => !item.inLeague && !item.isSelf)),
        )
        .catch(() => setCandidates([]))
        .finally(() => setCandidatesLoading(false));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [replaceOpen, replaceQuery, leagueId, isDemoMode]);

  function openReplace() {
    setReplaceFromId("");
    setReplaceToId("");
    setReplaceQuery("");
    setReplaceError(null);
    setCandidates([]);
    setReplaceOpen(true);
  }

  async function onReplace() {
    const from = members.find((member) => member.userId === replaceFromId);
    const to = candidates.find((candidate) => candidate.userId === replaceToId);
    if (!from || !to) {
      return;
    }
    setReplaceError(null);
    setSuccess(null);
    const session = loadStoredSession();
    if (!leagueId || !session?.accessToken) {
      setReplaceError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setWorkingId("replace");
    try {
      const joined = await replaceLeagueMember(
        session.accessToken,
        leagueId,
        from.userId,
        to.userId,
      );
      setSuccess(
        `${joined.displayName} è subentrato a ${from.displayName}: squadra, rosa e punti restano invariati.`,
      );
      setReplaceOpen(false);
      await loadMembers({ keepSuccess: true });
      notifyMembersChanged();
    } catch (replaceFailure) {
      setReplaceError(
        getApiErrorMessage(replaceFailure, "Impossibile sostituire il fantallenatore."),
      );
    } finally {
      setWorkingId(null);
    }
  }

  // Il server rifiuta «Partecipanti» sotto il minimo (invalid_participant_count):
  // abbassarlo agli iscritti si suggerisce solo se arrivano almeno al minimo.
  const canLowerToMembers = participantMin == null || members.length >= participantMin;

  async function onAssignRandomRoster(target: LeagueMember) {
    setError(null);
    setSuccess(null);
    if (target.userType !== "ai") {
      setError("La rosa random è disponibile solo per i fantallenatori IA.");
      return;
    }
    if (isDemoMode) {
      setSuccess(`Rosa random assegnata a ${target.displayName} (demo).`);
      return;
    }
    const session = loadStoredSession();
    if (!leagueId || !session?.accessToken) {
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setWorkingId(`random-${target.userId}`);
    try {
      const ensured = await ensureFantasyTeams(session.accessToken, leagueId);
      const team = ensured.teams.find((row) => row.userId === target.userId);
      if (!team) {
        setError("Squadra del fantallenatore IA non trovata. Assicura prima le squadre.");
        return;
      }
      const updated = await assignRandomAiRoster(session.accessToken, leagueId, team.id);
      setSuccess(
        `Rosa random assegnata a ${target.displayName}: ${updated.filledSlots}/${updated.rosterSize} giocatori.`,
      );
    } catch (assignError) {
      setError(
        getApiErrorMessage(assignError, "Impossibile assegnare la rosa random."),
      );
    } finally {
      setWorkingId(null);
    }
  }

  const removeConfirmation = removeTarget
    ? removeMemberConfirmation(removeTarget.displayName, removalCounts(members.length - 1))
    : null;

  return (
    <section
      className="fa-members"
      aria-labelledby="league-members-title"
      data-testid="league-members-panel"
    >
      <h2 id="league-members-title">Partecipanti iscritti</h2>
      <p>Sostituisci i fantallenatori e gestisci gli amministratori in qualsiasi momento; le rimozioni solo prima dell’avvio.</p>
      <div className="fa-members__toolbar">
        <Button
          type="button"
          variant="primary"
          size="sm"
          onClick={openReplace}
          disabled={isDemoMode || members.filter((member) => member.role === "member").length === 0}
          data-testid="league-members-replace-open"
        >
          Sostituisci fantallenatore
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={openAdmin}
          disabled={isDemoMode}
          data-testid="league-members-admin-open"
        >
          Amministratori
        </Button>
      </div>
      {!canEditMembers ? (
        <p className="fa-field__hint" data-testid="league-members-locked-hint">
          A stagione avviata si possono sostituire i fantallenatori e gestire gli amministratori;
          rimuovere un partecipante è possibile solo prima dell&apos;avvio.
        </p>
      ) : null}
      {!loading && !error && participantCount != null ? (
        <p data-testid="league-members-capacity">
          Iscritti: <strong>{members.length}</strong>
          {" / "}
          Previsti: <strong>{participantCount}</strong>
          {pendingInviteCount > 0 ? (
            <span data-testid="league-members-pending-invites">
              {` · ${pendingInvitesLabel(pendingInviteCount)}`}
            </span>
          ) : null}
        </p>
      ) : null}
      {!loading &&
      !error &&
      participantCount != null &&
      members.length !== participantCount ? (
        <UiStatePanel
          state="empty"
          title="Numero partecipanti non allineato"
          message={
            members.length < participantCount
              ? canLowerToMembers
                ? `${missingMembersLabel(participantCount - members.length)}, oppure abbassa «Partecipanti» nel regolamento a ${members.length} e salva.`
                : `${missingMembersLabel(participantCount - members.length)}.`
              : `Ci sono più iscritti del previsto: alza «Partecipanti» a ${members.length} e salva, oppure rimuovi i membri in eccesso.`
          }
          testId="league-members-mismatch"
        />
      ) : null}

      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento partecipanti"
          message="Recupero dei membri della lega in corso…"
          testId="league-members-loading"
        />
      ) : null}
      {!loading && error ? (
        <div>
          <UiStatePanel
            state="error"
            title="Partecipanti non disponibili"
            message={error}
            testId="league-members-error"
          />
          <Button type="button" variant="ghost" onClick={() => void loadMembers()}>
            Riprova
          </Button>
        </div>
      ) : null}
      {!loading && !error && members.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Nessun partecipante"
          message="Non risultano partecipanti iscritti alla lega."
          testId="league-members-empty"
        />
      ) : null}
      {!loading && !error && members.length > 0 ? (
        <ul className="fa-member-list" data-testid="league-members-list">
          {members.map((member) => {
            const roleLabel = `${member.role === "league_admin" ? "Amministratore" : "Partecipante"}${member.userType === "ai" ? " · IA" : ""}`;
            const params = new URLSearchParams(search);
            if (leagueId) params.set("league", leagueId);
            const qs = params.toString();
            const profileHref =
              user && member.userId === user.id
                ? null
                : `/fantallenatori/${member.userId}${qs ? `?${qs}` : ""}`;
            const avatarSrc = resolveAvatarUrl(member.avatarUrl ?? null);
            const identity = (
              <>
                <span className="fa-member-list__avatar" aria-hidden="true">
                  {/* Se la foto non si carica (es. 404) restano le iniziali su un cerchio colorato dal nome. */}
                  <AvatarWithFallback
                    src={avatarSrc}
                    fallback={<AvatarInitials name={member.displayName} className="fa-member-list__initials" />}
                  />
                </span>
                <span className="fa-member-list__text">
                  <strong>{member.displayName}</strong>
                  {member.email ? (
                    <span
                      className="fa-member-list__email"
                      data-testid={`league-member-email-${member.userId}`}
                    >
                      {member.email}
                    </span>
                  ) : null}
                </span>
                <span>{`· ${roleLabel}`}</span>
              </>
            );
            return (
            <li key={member.userId} className="fa-member-list__item">
              {profileHref ? (
                <Link
                  to={profileHref}
                  className="fa-member-list__identity"
                  aria-label={`Apri il profilo di ${member.displayName}`}
                  data-testid={`league-member-open-${member.userId}`}
                >
                  {identity}
                </Link>
              ) : (
                <span className="fa-member-list__identity">{identity}</span>
              )}
              {member.role === "member" && canEditMembers ? (
                <span className="fa-ds-showcase__row fa-member-list__actions">
                  {member.userType === "ai" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid={`league-members-random-ai-${member.userId}`}
                      loading={workingId === `random-${member.userId}`}
                      disabled={workingId !== null}
                      onClick={() => void onAssignRandomRoster(member)}
                    >
                      Assegna rosa random
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    loading={workingId === `remove-${member.userId}`}
                    disabled={workingId !== null}
                    onClick={() => setRemoveTarget(member)}
                    data-testid={`league-member-remove-${member.userId}`}
                  >
                    Rimuovi
                  </Button>
                </span>
              ) : null}
            </li>
            );
          })}
        </ul>
      ) : null}
      {success ? (
        <UiStatePanel
          state="success"
          title="Partecipanti aggiornati"
          message={success}
          testId="league-members-success"
        />
      ) : null}
      <Modal
        open={removeTarget !== null}
        onClose={() => setRemoveTarget(null)}
        title={removeConfirmation?.title ?? "Sei sicuro?"}
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setRemoveTarget(null)}
              data-testid="league-members-remove-cancel"
            >
              {removeConfirmation?.cancelLabel ?? "Annulla"}
            </Button>
            <Button
              type="button"
              variant="danger"
              onClick={() => {
                const target = removeTarget;
                setRemoveTarget(null);
                if (target) {
                  void onRemove(target);
                }
              }}
              data-testid="league-members-remove-confirm"
            >
              {removeConfirmation?.confirmLabel ?? "Rimuovi"}
            </Button>
          </>
        }
      >
        <p data-testid="league-members-remove-dialog">{removeConfirmation?.message}</p>
      </Modal>
      <Modal
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        title="Amministratori della lega"
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setAdminOpen(false)}>
              Chiudi
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!adminTargetId}
              loading={workingId === "admin"}
              onClick={() => void onConfirmAdmin()}
              data-testid="league-members-admin-confirm"
            >
              Conferma
            </Button>
          </>
        }
      >
        <div data-testid="league-members-admin-panel">
          <h3>Amministratori attuali</h3>
          <ul className="fa-member-list">
            {members
              .filter((member) => member.role === "league_admin")
              .map((admin) => (
                <li key={admin.userId} className="fa-member-list__item">
                  <span className="fa-member-list__text">
                    <strong>{admin.displayName}</strong>
                    {user && admin.userId === user.id ? <span> (tu)</span> : null}
                  </span>
                  {members.filter((member) => member.role === "league_admin").length > 1 &&
                  !(user && admin.userId === user.id) ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={workingId !== null}
                      onClick={() => void onRevokeAdmin(admin)}
                      data-testid={`league-members-admin-revoke-${admin.userId}`}
                    >
                      Togli ruolo
                    </Button>
                  ) : null}
                </li>
              ))}
          </ul>
          <h3>Aggiungi o passa il ruolo</h3>
          <Select
            label="Chi diventa amministratore"
            name="admin-target"
            value={adminTargetId}
            placeholder="Scegli un partecipante"
            options={members
              .filter((member) => member.role === "member")
              .map((member) => ({ value: member.userId, label: member.displayName }))}
            onChange={(event) => setAdminTargetId(event.target.value)}
            data-testid="league-members-admin-target"
          />
          <fieldset className="fa-profile-notifications">
            <legend className="fa-field__label">Come</legend>
            <label className="fa-profile-checkbox">
              <input
                type="radio"
                name="admin-mode"
                checked={adminMode === "co_admin"}
                onChange={() => setAdminMode("co_admin")}
              />
              Condividi il controllo: restiamo entrambi amministratori
            </label>
            <label className="fa-profile-checkbox">
              <input
                type="radio"
                name="admin-mode"
                checked={adminMode === "transfer"}
                onChange={() => setAdminMode("transfer")}
              />
              Passa il controllo: io divento un partecipante
            </label>
          </fieldset>
          {adminError ? (
            <p className="fa-field__error" role="alert" data-testid="league-members-admin-error">
              {adminError}
            </p>
          ) : null}
        </div>
      </Modal>
      <Modal
        open={replaceOpen}
        onClose={() => setReplaceOpen(false)}
        title="Sostituisci fantallenatore"
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setReplaceOpen(false)}>
              Annulla
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!replaceFromId || !replaceToId}
              loading={workingId === "replace"}
              onClick={() => void onReplace()}
              data-testid="league-members-replace-confirm"
            >
              Sostituisci
            </Button>
          </>
        }
      >
        <div data-testid="league-members-replace-panel">
          <Select
            label="1. Chi vuoi togliere"
            name="replace-from"
            value={replaceFromId}
            placeholder="Scegli il fantallenatore"
            options={members
              .filter((member) => member.role === "member")
              .map((member) => ({ value: member.userId, label: member.displayName }))}
            onChange={(event) => setReplaceFromId(event.target.value)}
            data-testid="league-members-replace-from"
          />
          <h3>2. Chi vuoi mettere</h3>
          <Input
            label="Cerca per nome o nickname"
            name="replace-coach-query"
            value={replaceQuery}
            onChange={(event) => setReplaceQuery(event.target.value)}
          />
          {candidatesLoading ? <p>Ricerca in corso…</p> : null}
          {!candidatesLoading && candidates.length === 0 ? (
            <p data-testid="league-members-replace-empty">
              Nessun fantallenatore disponibile: chi vuoi aggiungere deve aver già fatto l&apos;accesso
              ed essere disponibile agli inviti.
            </p>
          ) : (
            <ul className="fa-member-list" data-testid="league-members-replace-list">
              {candidates.map((candidate) => (
                <li key={candidate.userId} className="fa-member-list__item">
                  <label className="fa-member-list__identity">
                    <input
                      type="radio"
                      name="replace-to"
                      checked={replaceToId === candidate.userId}
                      onChange={() => setReplaceToId(candidate.userId)}
                      data-testid={`league-members-replace-pick-${candidate.userId}`}
                    />
                    <span className="fa-member-list__text">
                      <strong>{candidate.displayName}</strong>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {replaceFromId && replaceToId ? (
            <p className="fa-field__hint">
              Chi subentra eredita squadra, rosa, formazioni e punti di chi viene tolto.
            </p>
          ) : null}
          {replaceError ? (
            <p className="fa-field__error" role="alert" data-testid="league-members-replace-error">
              {replaceError}
            </p>
          ) : null}
        </div>
      </Modal>
    </section>
  );
}
