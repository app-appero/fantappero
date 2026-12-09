import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Verifica 2/12: nello storico delle email «1 destinatari». Ora «1 destinatario».

const fetchOperatorEmailsMock = vi.fn();

vi.mock("../api/notifications", () => ({
  fetchOperatorEmails: (...args: unknown[]) => fetchOperatorEmailsMock(...args),
  sendOperatorEmail: vi.fn(),
  fetchNotificationRecipients: vi.fn().mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 10,
    counts: { all: 0, push: 0, noPush: 0, operators: 0 },
  }),
}));
vi.mock("../auth/sessionStorage", () => ({
  loadStoredSession: () => ({ accessToken: "token-op", user: { id: "op-1" } }),
}));
vi.mock("../auth/AuthContext", () => ({
  getApiErrorMessage: (_error: unknown, fallback: string) => fallback,
}));

import { AdminEmailPage } from "./AdminEmailPage";

describe("Storico email: singolare e plurale di «destinatari»", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    fetchOperatorEmailsMock.mockReset().mockResolvedValue({
      items: [
        { id: "e1", subject: "Uno", audienceLabel: "Utenti scelti", recipientCount: 1, sentAt: "2026-12-01T10:00:00Z", createdByUserId: null },
        { id: "e2", subject: "Molti", audienceLabel: "Tutti", recipientCount: 40, sentAt: "2026-12-01T11:00:00Z", createdByUserId: null },
      ],
      total: 2,
      page: 1,
      pageSize: 20,
    });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("«1 destinatario» per uno solo, «40 destinatari» per più di uno", async () => {
    await act(async () => {
      root.render(createElement(AdminEmailPage));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="admin-email-tab-storico"]')!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const numbers = [...container.querySelectorAll(".fa-nop-hist__nums")].map((node) => node.textContent?.trim());
    expect(numbers).toEqual(["1 destinatario", "40 destinatari"]);
  });
});
