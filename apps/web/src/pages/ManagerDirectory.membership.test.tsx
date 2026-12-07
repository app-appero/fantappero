import type { FantasyCoachDirectoryItem } from "@fantappero/contracts";
import { act, createElement, Fragment, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import {
  createNamedLeagueInvite,
  fetchManagerDirectory,
  revokeNamedLeagueInvite,
} from "../api/managerInvites";
import { clearStoredSession, saveStoredSession } from "../auth/sessionStorage";
import { ManagerDirectory } from "../components/ManagerDirectory";
import { MemoryRouter } from "../router/simpleRouter";

// QA 30/11: nella pagina della lega, dopo un'azione su una riga della directory l'avviso del mercato
// si aggiornava («3/4») ma «Iscritti: 2 / Previsti: 4» e «Serve ancora…» restavano vecchi. Quando la
// riga è vecchia (l'altro fantallenatore è già entrato o ha già risposto all'invito) la directory
// chiamava solo `onInvitesChanged`: il genitore rilegge gli inviti e il banner del mercato, ma non gli
// iscritti. Serve anche `onMembershipChanged`, che nella pagina fa ripartire il conto degli iscritti.

vi.mock("../api/managerInvites", async (importOriginal) => {
  const original = await importOriginal<typeof import("../api/managerInvites")>();
  return {
    ...original,
    fetchManagerDirectory: vi.fn(),
    createNamedLeagueInvite: vi.fn(),
    revokeNamedLeagueInvite: vi.fn(),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PINA: FantasyCoachDirectoryItem = {
  userId: "user-pina",
  displayName: "Pina Pendente",
  avatarUrl: null,
  userType: "human",
  availableForInvites: true,
  namedInviteStatus: null,
  namedInviteId: null,
  memberSince: "10/2026",
  concludedLeagues: 0,
  bestPosition: null,
  historySummary: "Nessuna lega conclusa",
};
const PINA_PENDING: FantasyCoachDirectoryItem = {
  ...PINA,
  namedInviteStatus: "pending",
  namedInviteId: "invite-1",
};

function page(items: FantasyCoachDirectoryItem[]) {
  return { items, page: 1, pageSize: 10, total: items.length, totalPages: 1 };
}

describe("Directory fantallenatori: riga vecchia, si rileggono anche gli iscritti (QA 30/11)", () => {
  let host: HTMLDivElement;
  let root: Root;
  const onMembershipChanged = vi.fn();
  const onInvitesChanged = vi.fn();

  /** Come `LeagueAdminPage`: la pagina tiene un contatore che ricarica gli iscritti e la directory. */
  function Parent() {
    const [membersReloadToken, setMembersReloadToken] = useState(0);
    const membershipChanged = useCallback(() => {
      onMembershipChanged();
      setMembersReloadToken((current) => current + 1);
    }, []);
    return createElement(MemoryRouter, {
      initialEntries: ["/lega/amministrazione"],
      children: createElement(
        Fragment,
        null,
        createElement("span", { "data-testid": "members-reload-token" }, String(membersReloadToken)),
        // Un altro pannello (es. «Partecipanti iscritti» dopo una rimozione) fa ripartire il contatore.
        createElement(
          "button",
          { "data-testid": "other-panel-reload", onClick: () => setMembersReloadToken((current) => current + 1) },
          "altro pannello",
        ),
        createElement(ManagerDirectory, {
          leagueId: "league-1",
          isDemoMode: false,
          reloadToken: membersReloadToken,
          onMembershipChanged: membershipChanged,
          onInvitesChanged,
        }),
      ),
    });
  }

  async function mount() {
    await act(async () => {
      root.render(createElement(Parent));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function click(selector: string) {
    const element = host.querySelector<HTMLElement>(selector);
    expect(element, selector).not.toBeNull();
    await act(async () => {
      element?.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // Il ricaricamento che parte dal contatore del genitore.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const text = (selector: string) => host.querySelector(selector)?.textContent ?? null;

  beforeEach(() => {
    saveStoredSession({
      accessToken: "token-admin",
      refreshToken: "refresh-admin",
      user: { id: "admin-1", displayName: "Admin", globalRole: "member" },
    });
    vi.mocked(fetchManagerDirectory).mockReset();
    vi.mocked(createNamedLeagueInvite).mockReset();
    vi.mocked(revokeNamedLeagueInvite).mockReset();
    onMembershipChanged.mockReset();
    onInvitesChanged.mockReset();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    clearStoredSession();
  });

  it("«Il fantallenatore è già nella lega»: oltre agli inviti si rileggono gli iscritti, e l'errore resta", async () => {
    vi.mocked(fetchManagerDirectory).mockResolvedValue(page([PINA]));
    vi.mocked(createNamedLeagueInvite).mockRejectedValue(
      new ApiError("Già nella lega.", 400, "already_member"),
    );
    await mount();

    await click('[data-testid="manager-invite-user-pina"]');

    expect(createNamedLeagueInvite).toHaveBeenCalledTimes(1);
    expect(onInvitesChanged).toHaveBeenCalledTimes(1);
    expect(onMembershipChanged).toHaveBeenCalledTimes(1);
    expect(text('[data-testid="members-reload-token"]')).toBe("1");
    // Il ricaricamento fatto ripartire dal genitore non cancella il messaggio d'errore.
    expect(text('[data-testid="manager-directory-invite-error"]')).toContain(
      "Il fantallenatore è già nella lega.",
    );
  });

  it("«Hai già invitato questo fantallenatore» (riga vecchia): si rileggono anche gli iscritti", async () => {
    vi.mocked(fetchManagerDirectory).mockResolvedValue(page([PINA]));
    vi.mocked(createNamedLeagueInvite).mockRejectedValue(
      new ApiError("Invito già inviato.", 400, "named_invite_already_pending"),
    );
    await mount();

    await click('[data-testid="manager-invite-user-pina"]');

    expect(onInvitesChanged).toHaveBeenCalledTimes(1);
    expect(onMembershipChanged).toHaveBeenCalledTimes(1);
    expect(text('[data-testid="manager-directory-invite-error"]')).toContain(
      "Hai già invitato questo fantallenatore.",
    );
  });

  it("annullare un invito a cui il fantallenatore ha già risposto: si rileggono anche gli iscritti, e l'errore resta", async () => {
    vi.mocked(fetchManagerDirectory).mockResolvedValue(page([PINA_PENDING]));
    vi.mocked(revokeNamedLeagueInvite).mockRejectedValue(
      new ApiError("L'invito non è più revocabile.", 400, "named_invite_not_pending"),
    );
    await mount();

    await click('[data-testid="manager-revoke-user-pina"]');
    await click('[data-testid="manager-revoke-confirm"]');

    expect(revokeNamedLeagueInvite).toHaveBeenCalledTimes(1);
    expect(onInvitesChanged).toHaveBeenCalledTimes(1);
    expect(onMembershipChanged).toHaveBeenCalledTimes(1);
    expect(text('[data-testid="manager-directory-revoke-error"]')).toContain("non è più annullabile");
  });

  it("invito accettato subito (ingresso automatico): si rileggono gli iscritti e il messaggio di successo resta", async () => {
    vi.mocked(fetchManagerDirectory).mockResolvedValue(page([PINA]));
    vi.mocked(createNamedLeagueInvite).mockResolvedValue({
      id: "invite-2",
      leagueId: "league-1",
      leagueName: "Lega Test",
      recipientUserId: "user-pina",
      recipientDisplayName: "Pina Pendente",
      recipientUserType: "ai",
      status: "accepted",
      expiresAt: "2026-12-01T00:00:00Z",
      respondedAt: "2026-11-30T00:00:00Z",
      createdAt: "2026-11-30T00:00:00Z",
      autoAccepted: true,
    });
    await mount();

    await click('[data-testid="manager-invite-user-pina"]');

    expect(onMembershipChanged).toHaveBeenCalledTimes(1);
    expect(onInvitesChanged).not.toHaveBeenCalled();
    expect(text('[data-testid="manager-directory-success"]')).toContain("è entrato automaticamente nella lega");
  });

  it("ingresso automatico, poi un altro pannello (rimozione di quel membro) ricarica la pagina: il messaggio vecchio sparisce", async () => {
    vi.mocked(fetchManagerDirectory).mockResolvedValue(page([PINA]));
    vi.mocked(createNamedLeagueInvite).mockResolvedValue({
      id: "invite-2",
      leagueId: "league-1",
      leagueName: "Lega Test",
      recipientUserId: "user-pina",
      recipientDisplayName: "Pina Pendente",
      recipientUserType: "ai",
      status: "accepted",
      expiresAt: "2026-12-01T00:00:00Z",
      respondedAt: "2026-11-30T00:00:00Z",
      createdAt: "2026-11-30T00:00:00Z",
      autoAccepted: true,
    });
    await mount();

    await click('[data-testid="manager-invite-user-pina"]');
    expect(text('[data-testid="manager-directory-success"]')).toContain("è entrato automaticamente nella lega");

    await click('[data-testid="other-panel-reload"]');

    expect(text('[data-testid="manager-directory-success"]')).toBeNull();
  });

  it("annullare un invito ancora in attesa non cambia gli iscritti: solo gli inviti", async () => {
    vi.mocked(fetchManagerDirectory)
      .mockResolvedValueOnce(page([PINA_PENDING]))
      .mockResolvedValue(page([{ ...PINA, namedInviteStatus: "revoked", namedInviteId: "invite-1" }]));
    vi.mocked(revokeNamedLeagueInvite).mockResolvedValue({
      id: "invite-1",
      leagueId: "league-1",
      leagueName: "Lega Test",
      recipientUserId: "user-pina",
      recipientDisplayName: "Pina Pendente",
      recipientUserType: "human",
      status: "revoked",
      expiresAt: "2026-12-01T00:00:00Z",
      respondedAt: null,
      createdAt: "2026-11-19T00:00:00Z",
      autoAccepted: false,
    });
    await mount();

    await click('[data-testid="manager-revoke-user-pina"]');
    await click('[data-testid="manager-revoke-confirm"]');

    expect(onInvitesChanged).toHaveBeenCalledTimes(1);
    expect(onMembershipChanged).not.toHaveBeenCalled();
  });

  it("un errore che non riguarda la riga non rilegge né inviti né iscritti", async () => {
    vi.mocked(fetchManagerDirectory).mockResolvedValue(page([PINA]));
    vi.mocked(createNamedLeagueInvite).mockRejectedValue(new ApiError("Errore del server.", 500, "internal_error"));
    await mount();

    await click('[data-testid="manager-invite-user-pina"]');

    expect(onInvitesChanged).not.toHaveBeenCalled();
    expect(onMembershipChanged).not.toHaveBeenCalled();
    expect(text('[data-testid="manager-directory-invite-error"]')).not.toBeNull();
  });
});
