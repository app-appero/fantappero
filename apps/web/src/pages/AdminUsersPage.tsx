import type {
  AdminBlocklist,
  AdminTestMode,
  AdminUser,
  PaginatedAdminUsers,
} from "@fantappero/contracts";
import {
  Badge,
  Breadcrumb,
  Button,
  Input,
  Modal,
  PageContainer,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  UiStatePanel,
} from "@fantappero/ui";
import { useCallback, useEffect, useState } from "react";
import {
  addBlocked,
  addTester,
  deleteUser,
  fetchAdminUsers,
  fetchBlocklist,
  fetchTesterRequests,
  fetchTestMode,
  impersonateUser,
  promoteOperator,
  removeBlocked,
  removeTester,
  revokeOperator,
  setTestMode,
} from "../api/admin";
import { ApiError } from "../api/client";
import { AdminTesterRequestsPanel } from "./AdminTesterRequestsPanel";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { useNavigate } from "../router/simpleRouter";

const TESTER_PAGE_SIZE = 10;

type PendingAction = {
  user: AdminUser;
  kind: "promote" | "revoke" | "impersonate" | "delete";
};

export function AdminUsersPage() {
  const { startImpersonation, user: currentUser } = useAuth();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<PaginatedAdminUsers | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [testMode, setTestModeState] = useState<AdminTestMode | null>(null);
  const [testModeBusy, setTestModeBusy] = useState(false);
  const [newTesterEmail, setNewTesterEmail] = useState("");
  const [testersOpen, setTestersOpen] = useState(false);
  const [testerQuery, setTesterQuery] = useState("");
  const [testerPage, setTesterPage] = useState(1);
  const [pendingRequests, setPendingRequests] = useState(0);
  const [blocklist, setBlocklist] = useState<AdminBlocklist | null>(null);
  const [blockEmail, setBlockEmail] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [blockBusy, setBlockBusy] = useState(false);

  useEffect(() => {
    const session = loadStoredSession();
    if (!session?.accessToken) {
      return;
    }
    void fetchTestMode(session.accessToken)
      .then(setTestModeState)
      .catch(() => setTestModeState(null));
    void fetchTesterRequests(session.accessToken, "pending")
      .then((result) => setPendingRequests(result.requests.length))
      .catch(() => setPendingRequests(0));
    void fetchBlocklist(session.accessToken)
      .then(setBlocklist)
      .catch(() => setBlocklist(null));
  }, []);

  /** Modifica alla lista nera (aggiungi/rimuovi) con messaggi di esito. */
  async function runBlocklistAction(
    action: (token: string) => Promise<AdminBlocklist>,
    message: string,
  ): Promise<boolean> {
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setError("Sessione non disponibile. Accedi di nuovo.");
      return false;
    }
    setBlockBusy(true);
    setError(null);
    setSuccess(null);
    try {
      setBlocklist(await action(session.accessToken));
      setSuccess(message);
      return true;
    } catch (actionError) {
      setError(getApiErrorMessage(actionError, "Operazione sulla lista nera non riuscita."));
      return false;
    } finally {
      setBlockBusy(false);
    }
  }

  /** Esegue una modifica alla modalità test e aggiorna stato e messaggi. */
  async function runTestModeAction(
    action: (token: string) => Promise<AdminTestMode>,
    message: string,
    refreshUsers = false,
  ) {
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setTestModeBusy(true);
    setError(null);
    setSuccess(null);
    try {
      setTestModeState(await action(session.accessToken));
      setSuccess(message);
      if (refreshUsers) {
        await load();
      }
    } catch (actionError) {
      setError(getApiErrorMessage(actionError, "Operazione sulla modalità test non riuscita."));
    } finally {
      setTestModeBusy(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setDebouncedQuery(query.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setError("Sessione non disponibile. Accedi di nuovo.");
      setLoading(false);
      return;
    }
    try {
      setResult(
        await fetchAdminUsers(session.accessToken, {
          query: debouncedQuery || undefined,
          page,
        }),
      );
    } catch (loadError) {
      if (loadError instanceof ApiError && loadError.status === 403) {
        setError("Non hai i permessi per consultare gli utenti.");
      } else {
        setError(getApiErrorMessage(loadError, "Impossibile caricare gli utenti."));
      }
      setResult(null);
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, page]);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirmAction(block = true) {
    if (!pending) {
      return;
    }
    const session = loadStoredSession();
    if (!session?.accessToken) {
      setError("Sessione non disponibile. Accedi di nuovo.");
      setPending(null);
      return;
    }
    setWorkingId(pending.user.id);
    setError(null);
    setSuccess(null);
    try {
      if (pending.kind === "impersonate") {
        const result = await impersonateUser(session.accessToken, pending.user.id);
        await startImpersonation(result);
        navigate("/leghe");
        return;
      }
      if (pending.kind === "delete") {
        const deleted = await deleteUser(session.accessToken, pending.user.id, block);
        setSuccess(
          deleted.blockedEmail
            ? `${pending.user.displayName} è stato eliminato e ${deleted.blockedEmail} è in lista nera.`
            : `${pending.user.displayName} è stato eliminato.`,
        );
        setBlocklist(await fetchBlocklist(session.accessToken));
        await load();
        return;
      }
      const updated =
        pending.kind === "promote"
          ? await promoteOperator(session.accessToken, pending.user.id)
          : await revokeOperator(session.accessToken, pending.user.id);
      setSuccess(
        pending.kind === "promote"
          ? `${updated.displayName} è ora operatore.`
          : `${updated.displayName} non è più operatore.`,
      );
      setResult((current) =>
        current
          ? {
              ...current,
              items: current.items.map((row) => (row.id === updated.id ? updated : row)),
            }
          : current,
      );
    } catch (actionError) {
      if (actionError instanceof ApiError && actionError.code === "last_operator") {
        setError("Non puoi revocare l'ultimo operatore rimasto sulla piattaforma.");
      } else if (actionError instanceof ApiError && actionError.code === "protected_operator") {
        setError("Questo operatore è protetto: non può essere declassato, eliminato o bloccato.");
      } else if (
        actionError instanceof ApiError &&
        actionError.code === "operator_must_be_revoked_first"
      ) {
        setError("Per eliminare o bloccare un operatore revoca prima il suo ruolo.");
      } else if (actionError instanceof ApiError && actionError.code === "cannot_impersonate_self") {
        setError("Non puoi impersonare te stesso.");
      } else if (actionError instanceof ApiError && actionError.status === 403) {
        setError("Non hai i permessi per modificare questo utente.");
      } else {
        setError(getApiErrorMessage(actionError, "Impossibile completare l'operazione."));
      }
    } finally {
      setWorkingId(null);
      setPending(null);
    }
  }

  const filteredTesters = (testMode?.testers ?? []).filter((tester) => {
    const needle = testerQuery.trim().toLowerCase();
    return (
      !needle ||
      tester.email.toLowerCase().includes(needle) ||
      (tester.displayName ?? "").toLowerCase().includes(needle)
    );
  });
  const testerPages = Math.max(1, Math.ceil(filteredTesters.length / TESTER_PAGE_SIZE));
  const safeTesterPage = Math.min(testerPage, testerPages);
  const visibleTesters = filteredTesters.slice(
    (safeTesterPage - 1) * TESTER_PAGE_SIZE,
    safeTesterPage * TESTER_PAGE_SIZE,
  );

  return (
    <PageContainer
      title="Utenti"
      header={
        <Breadcrumb items={[{ label: "Operazioni", href: "/admin" }, { label: "Utenti" }]} />
      }
    >
      <Tabs defaultValue="utenti" aria-label="Utenti e lista nera">
        <TabList>
          <Tab value="utenti">Utenti</Tab>
          <Tab value="richieste">{`Richieste tester${pendingRequests > 0 ? ` (${pendingRequests})` : ""}`}</Tab>
          <Tab value="lista-nera">{`Lista nera${blocklist ? ` (${blocklist.items.length})` : ""}`}</Tab>
        </TabList>
        <TabPanel value="richieste">
          <AdminTesterRequestsPanel onPendingCount={setPendingRequests} />
        </TabPanel>
        <TabPanel value="utenti">
      <section className="fa-admin-testmode" data-testid="admin-testmode">
        <h2>Modalità test</h2>
        {testMode ? (
          <>
            <p>
              {testMode.enabled
                ? "Attiva: possono accedere solo i tester e gli operatori. Gli altri vedono «Non autorizzato»."
                : "Spenta: chiunque abbia il link può accedere con Google."}
            </p>
            <div className="fa-admin-testmode__actions">
              <Button
                type="button"
                variant={testMode.enabled ? "secondary" : "primary"}
                loading={testModeBusy}
                onClick={() =>
                  void runTestModeAction(
                    (token) => setTestMode(token, !testMode.enabled),
                    testMode.enabled ? "Modalità test disattivata." : "Modalità test attivata.",
                  )
                }
                data-testid="admin-testmode-toggle"
              >
                {testMode.enabled ? "Disattiva modalità test" : "Attiva modalità test"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setTesterPage(1);
                  setTesterQuery("");
                  setTestersOpen(true);
                }}
                aria-label="Gestisci tester"
                data-testid="admin-testers-open"
              >
                {`+ Tester (${testMode.testers.length})`}
              </Button>
            </div>
          </>
        ) : (
          <p>Stato della modalità test non disponibile.</p>
        )}
      </section>

      <Input
        label="Cerca per email o nome"
        name="admin-users-query"
        placeholder="Scrivi un nome o un'email"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />

      {success ? (
        <UiStatePanel
          state="success"
          title="Operazione completata"
          message={success}
          testId="admin-users-success"
        />
      ) : null}
      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento utenti"
          message="Ricerca utenti in corso…"
          testId="admin-users-loading"
        />
      ) : null}
      {!loading && error ? (
        <UiStatePanel
          state={error.includes("permessi") ? "forbidden" : "error"}
          title="Utenti non disponibili"
          message={error}
          testId="admin-users-error"
        />
      ) : null}
      {!loading && !error && result?.items.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Nessun utente trovato"
          message="Modifica la ricerca o riprova più tardi."
          testId="admin-users-empty"
        />
      ) : null}
      {!loading && !error && result && result.items.length > 0 ? (
        <ul className="fa-admin-users__list fa-admin-users__list--table" data-testid="admin-users-list">
          <li className="fa-admin-users__head" aria-hidden="true">
            <span>Utente</span>
            <span>Ruolo</span>
            <span>Tester</span>
            <span>Accesso</span>
            <span>Assistenza</span>
            <span />
          </li>
          {result.items.map((row) => (
            <li key={row.id} className="fa-admin-users__item fa-admin-users__item--user">
              <span className="fa-admin-users__identity">
                <strong>{row.displayName}</strong>
                <small>{row.email}</small>
              </span>
              <span className="fa-admin-users__col">
                <Badge
                  variant={row.platformRole === "operator" ? "accent" : "neutral"}
                  className="fa-admin-users__role"
                >
                  {row.platformRole === "operator" ? "Operatore" : "Utente"}
                </Badge>
              </span>
              <span className="fa-admin-users__col">
                {row.isTester ? (
                  <Badge variant="success" data-testid={`admin-user-tester-badge-${row.id}`}>
                    Tester
                  </Badge>
                ) : (
                  <span className="fa-admin-users__none" aria-hidden="true">—</span>
                )}
              </span>
              <span className="fa-admin-users__col fa-admin-users__col--access">
                {row.platformRole !== "operator" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant={row.isTester ? "secondary" : "primary"}
                    loading={testModeBusy}
                    onClick={() => {
                      const existing = testMode?.testers.find(
                        (tester) => tester.email.toLowerCase() === row.email.toLowerCase(),
                      );
                      if (row.isTester && existing) {
                        void runTestModeAction(
                          (token) => removeTester(token, existing.id),
                          `${row.displayName} non è più tester.`,
                          true,
                        );
                      } else if (!row.isTester) {
                        void runTestModeAction(
                          (token) => addTester(token, row.email),
                          `${row.displayName} è ora tester.`,
                          true,
                        );
                      }
                    }}
                    data-testid={`admin-user-tester-${row.id}`}
                  >
                    {row.isTester ? "Revoca tester" : "Abilita tester"}
                  </Button>
                ) : null}
              </span>
              <span className="fa-admin-users__col fa-admin-users__col--assist">
                {row.id !== currentUser?.id ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    loading={workingId === row.id}
                    onClick={() => setPending({ user: row, kind: "impersonate" })}
                    data-testid={`admin-user-impersonate-${row.id}`}
                  >
                    Impersona
                  </Button>
                ) : null}
              </span>
              <span className="fa-admin-users__col fa-admin-users__col--more">
                {row.isProtected ? (
                  <Badge variant="accent" data-testid={`admin-user-protected-${row.id}`}>
                    🔒
                  </Badge>
                ) : (
                  <details className="fa-admin-users__more">
                    <summary aria-label={`Altre azioni per ${row.displayName}`}>⋯</summary>
                    <div className="fa-admin-users__menu">
                      {row.platformRole === "operator" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={workingId === row.id}
                          onClick={() => setPending({ user: row, kind: "revoke" })}
                          data-testid={`admin-user-revoke-${row.id}`}
                        >
                          Revoca operator
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          loading={workingId === row.id}
                          onClick={() => setPending({ user: row, kind: "promote" })}
                          data-testid={`admin-user-promote-${row.id}`}
                        >
                          Promuovi a operator
                        </Button>
                      )}
                      {row.platformRole !== "operator" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          loading={workingId === row.id}
                          onClick={() => setPending({ user: row, kind: "delete" })}
                          data-testid={`admin-user-delete-${row.id}`}
                        >
                          Elimina
                        </Button>
                      ) : null}
                    </div>
                  </details>
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {!loading && !error && result && result.totalPages > 1 ? (
        <div className="fa-feedback-admin__pager" data-testid="admin-users-pager">
          <Button type="button" variant="secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>
            Precedente
          </Button>
          <span>
            Pagina {result.page} di {result.totalPages} · {result.total} utenti
          </span>
          <Button
            type="button"
            variant="secondary"
            disabled={page >= result.totalPages}
            onClick={() => setPage((value) => value + 1)}
          >
            Successiva
          </Button>
        </div>
      ) : null}

        </TabPanel>
        <TabPanel value="lista-nera">
          <section className="fa-admin-testmode" data-testid="admin-blocklist">
            <h2>Lista nera</h2>
            <p>
              Chi è in lista nera non può accedere né registrarsi di nuovo, nemmeno con un altro
              dispositivo. Gli utenti eliminati dall&apos;operatore finiscono qui in automatico.
            </p>
            <form
              className="fa-admin-testmode__add"
              onSubmit={(event) => {
                event.preventDefault();
                const email = blockEmail.trim();
                if (!email) {
                  return;
                }
                void runBlocklistAction(
                  (token) => addBlocked(token, email, blockReason.trim()),
                  `${email} è stato aggiunto alla lista nera.`,
                ).then((ok) => {
                  if (ok) {
                    setBlockEmail("");
                    setBlockReason("");
                  }
                });
              }}
            >
              <Input
                label="Email da bloccare"
                name="admin-block-email"
                type="email"
                value={blockEmail}
                onChange={(event) => setBlockEmail(event.target.value)}
              />
              <Input
                label="Motivo (facoltativo)"
                name="admin-block-reason"
                value={blockReason}
                onChange={(event) => setBlockReason(event.target.value)}
              />
              <Button type="submit" variant="primary" loading={blockBusy} data-testid="admin-block-add">
                Aggiungi alla lista nera
              </Button>
            </form>
            {blocklist === null ? (
              <p>Lista nera non disponibile.</p>
            ) : blocklist.items.length === 0 ? (
              <p data-testid="admin-blocklist-empty">La lista nera è vuota.</p>
            ) : (
              <ul className="fa-admin-users__list fa-admin-users__list--table" data-testid="admin-blocklist-list">
                <li className="fa-admin-users__head fa-admin-users__head--block" aria-hidden="true">
                  <span>Email</span>
                  <span>Motivo</span>
                  <span>Data</span>
                  <span />
                </li>
                {blocklist.items.map((entry) => (
                  <li key={entry.id} className="fa-admin-users__item fa-admin-users__item--block">
                    <span className="fa-admin-users__identity">
                      <strong>{entry.email}</strong>
                    </span>
                    <span className="fa-admin-users__reason">{entry.reason || "—"}</span>
                    <span className="fa-admin-users__date">
                      {new Date(entry.createdAt).toLocaleDateString("it-IT")}
                    </span>
                    <span className="fa-admin-users__col fa-admin-users__col--more">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        loading={blockBusy}
                        onClick={() =>
                          void runBlocklistAction(
                            (token) => removeBlocked(token, entry.id),
                            `${entry.email} è stato tolto dalla lista nera.`,
                          )
                        }
                        data-testid={`admin-block-remove-${entry.id}`}
                      >
                        Togli dalla lista nera
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </TabPanel>
      </Tabs>

      <Modal
        open={testersOpen}
        onClose={() => setTestersOpen(false)}
        title="Tester"
        footer={
          <Button type="button" variant="ghost" onClick={() => setTestersOpen(false)}>
            Chiudi
          </Button>
        }
      >
        <div data-testid="admin-testers-modal">
          <form
            className="fa-admin-testmode__add"
            onSubmit={(event) => {
              event.preventDefault();
              const email = newTesterEmail.trim();
              if (!email) {
                return;
              }
              void runTestModeAction(
                (token) => addTester(token, email),
                `${email} è ora tester.`,
                true,
              ).then(() => setNewTesterEmail(""));
            }}
          >
            <Input
              label="Aggiungi un tester (email Google)"
              name="admin-tester-email"
              type="email"
              value={newTesterEmail}
              onChange={(event) => setNewTesterEmail(event.target.value)}
            />
            <Button type="submit" variant="primary" loading={testModeBusy} data-testid="admin-tester-add">
              Aggiungi
            </Button>
          </form>
          {success ? <p role="status">{success}</p> : null}
          {error ? (
            <p role="alert" className="fa-field__error">
              {error}
            </p>
          ) : null}
          <Input
            label="Cerca tester"
            name="admin-tester-query"
            placeholder="Scrivi un nome o un'email"
            value={testerQuery}
            onChange={(event) => {
              setTesterQuery(event.target.value);
              setTesterPage(1);
            }}
          />
          {filteredTesters.length === 0 ? (
            <p data-testid="admin-testers-empty">
              {testerQuery.trim()
                ? "Nessun tester trovato."
                : "Nessun tester in lista (gli operatori sono sempre abilitati)."}
            </p>
          ) : (
            <ul className="fa-admin-users__list" data-testid="admin-testers-list">
              {visibleTesters.map((tester) => (
                <li key={tester.id} className="fa-admin-users__item">
                  <span className="fa-admin-users__identity">
                    <strong>{tester.displayName ?? "Non ha ancora acceduto"}</strong>
                    <small>{tester.email}</small>
                  </span>
                  <span className="fa-admin-users__actions">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      loading={testModeBusy}
                      onClick={() =>
                        void runTestModeAction(
                          (token) => removeTester(token, tester.id),
                          `${tester.email} non è più tester.`,
                          true,
                        )
                      }
                      data-testid={`admin-tester-remove-${tester.id}`}
                    >
                      Rimuovi
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {testerPages > 1 ? (
            <div className="fa-feedback-admin__pager" data-testid="admin-testers-pager">
              <Button
                type="button"
                variant="secondary"
                disabled={safeTesterPage <= 1}
                onClick={() => setTesterPage(safeTesterPage - 1)}
              >
                Precedente
              </Button>
              <span>
                Pagina {safeTesterPage} di {testerPages} · {filteredTesters.length} tester
              </span>
              <Button
                type="button"
                variant="secondary"
                disabled={safeTesterPage >= testerPages}
                onClick={() => setTesterPage(safeTesterPage + 1)}
              >
                Successiva
              </Button>
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={pending !== null}
        onClose={() => setPending(null)}
        title={
          pending?.kind === "promote"
            ? "Promuovi a operator"
            : pending?.kind === "impersonate"
              ? "Impersona utente"
              : pending?.kind === "delete"
                ? "Elimina utente"
                : "Revoca operator"
        }
        footer={
          <>
            <Button type="button" variant="ghost" onClick={() => setPending(null)}>
              Annulla
            </Button>
            {pending?.kind === "delete" ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void confirmAction(false)}
                  data-testid="admin-user-delete-only"
                >
                  Elimina
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => void confirmAction(true)}
                  data-testid="admin-user-delete-and-block"
                >
                  Elimina e lista nera
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="primary"
                onClick={() => void confirmAction()}
                data-testid="admin-user-confirm"
              >
                Conferma
              </Button>
            )}
          </>
        }
      >
        <p>
          {pending?.kind === "promote"
            ? `Confermi di voler promuovere ${pending.user.displayName} a operatore globale? Otterrà accesso al pannello /admin.`
            : pending?.kind === "impersonate"
              ? `Accederai come ${pending.user.displayName} per qualche minuto, a scopo di assistenza. L'operazione viene registrata nell'audit log.`
              : pending?.kind === "delete"
                ? `Sei sicuro di voler eliminare ${pending.user.displayName} (${pending.user.email})? ${(pending.user.leagueCount ?? 0) > 0 ? `Partecipa a ${pending.user.leagueCount} ${pending.user.leagueCount === 1 ? 'lega' : 'leghe'}: ci resterà come partecipante anonimo con la sua squadra, finché l'amministratore di lega non lo sostituisce. ` : ''}I suoi dati personali vengono rimossi. Scegli «Elimina» per eliminare e basta (potrà registrarsi di nuovo), oppure «Elimina e lista nera» per bloccare anche l'indirizzo: non potrà più accedere né registrarsi.`
                : `Confermi di voler revocare il ruolo di operatore a ${pending?.user.displayName}?`}
        </p>
      </Modal>
    </PageContainer>
  );
}
