import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Verifica 2/12: nel selettore degli utenti il piede diceva «1 selezionati». Ora «1 selezionato», «2 selezionati».

vi.mock("../api/notifications", () => ({
  createBroadcast: vi.fn(),
  fetchBroadcasts: vi.fn(),
  fetchNotificationRecipients: vi.fn().mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    pageSize: 10,
    counts: { all: 0, push: 0, noPush: 0, operators: 0 },
  }),
  fetchTestSamples: vi.fn(),
  sendTestSamples: vi.fn(),
}));
vi.mock("../auth/sessionStorage", () => ({
  loadStoredSession: () => ({ accessToken: "token-op", user: { id: "op-1" } }),
}));
vi.mock("../auth/AuthContext", () => ({
  getApiErrorMessage: (_error: unknown, fallback: string) => fallback,
}));

import { RecipientPicker } from "./AdminNotificationsPage";

describe("Selettore utenti delle notifiche: singolare e plurale di «selezionati»", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function footerText(selected: string[]): Promise<string> {
    await act(async () => {
      root.render(
        createElement(RecipientPicker, {
          selected: new Map(selected.map((id) => [id, `Utente ${id}`])),
          onChange: () => undefined,
          onSelectAll: () => undefined,
          onClose: () => undefined,
        }),
      );
    });
    return container.querySelector(".fa-nop-pickfoot strong")?.textContent ?? "";
  }

  it("uno solo: «1 selezionato»", async () => {
    expect(await footerText(["u1"])).toBe("1 selezionato");
  });

  it("nessuno e più di uno: «0 selezionati», «2 selezionati»", async () => {
    expect(await footerText([])).toBe("0 selezionati");
    expect(await footerText(["u1", "u2"])).toBe("2 selezionati");
  });
});
