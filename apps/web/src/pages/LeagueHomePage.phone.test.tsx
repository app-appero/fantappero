import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/auth", () => ({
  login: vi.fn(),
  register: vi.fn(),
  forgotPassword: vi.fn(),
  resetPassword: vi.fn(),
  verifyEmail: vi.fn(),
  fetchMe: vi.fn(),
  refresh: vi.fn(),
  logout: vi.fn(),
  resendVerification: vi.fn(),
}));

vi.mock("../api/leagues", () => ({
  fetchCompetitions: vi.fn(),
  fetchMyLeagues: vi.fn(),
  fetchLeague: vi.fn(),
  fetchLeagueMembersPublic: vi.fn(),
  fetchLeagueCalendar: vi.fn(),
}));

import { AuthProvider } from "../auth/AuthContext";
import { MemoryRouter } from "../router/simpleRouter";
import { LeagueHomePage } from "./LeagueHomePage";

// Stile n. 12a (2/12): Home lega a 390 px, partecipanti in una fila di avatar che scorre di lato e regolamento chiuso.

function stubMatchMedia(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === "(max-width: 767px)",
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

describe("Stile n. 12a: Home lega a telefono", () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalMatchMedia = window.matchMedia;

  async function render() {
    await act(async () => {
      root.render(
        createElement(MemoryRouter, {
          initialEntries: ["/leghe?persona=member"],
          children: createElement(AuthProvider, { children: createElement(LeagueHomePage) }),
        }),
      );
    });
  }

  const q = <T extends Element = HTMLElement>(selector: string) => container.querySelector<T>(selector);

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.matchMedia = originalMatchMedia;
  });

  it("a 390 px i partecipanti stanno in una fila che scorre di lato con la sfumatura sul bordo", async () => {
    stubMatchMedia(true);
    await render();
    const list = q("[data-testid='league-home-members-list']");
    expect(list).not.toBeNull();
    const row = list!.parentElement!;
    expect(row.className).toContain("fa-lhome__members-scroll");
    expect(row.className).toContain("fa-scroll-fade");
    expect(list!.querySelectorAll("li .fa-avatar-initials").length).toBe(list!.querySelectorAll("li").length);
  });

  it("a 390 px il regolamento è chiuso di serie, «Regolamento ▸», e si apre con un tocco", async () => {
    stubMatchMedia(true);
    await render();
    const toggle = q<HTMLButtonElement>("[data-testid='league-home-rules-toggle']");
    expect(toggle).not.toBeNull();
    expect(toggle!.textContent).toContain("Regolamento");
    expect(toggle!.textContent).toContain("▸");
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");
    expect(toggle!.getAttribute("aria-controls")).toBe("league-home-rules-body");
    expect(q("#league-home-rules-body")?.hasAttribute("hidden")).toBe(true);
    await act(async () => {
      toggle!.click();
    });
    expect(toggle!.getAttribute("aria-expanded")).toBe("true");
    expect(toggle!.textContent).toContain("▾");
    expect(q("#league-home-rules-body")?.hasAttribute("hidden")).toBe(false);
    expect(q("#league-home-rules-body")?.textContent).toContain("Crediti iniziali");
  });

  it("da 768 px in su il regolamento è aperto e senza pulsante", async () => {
    stubMatchMedia(false);
    await render();
    expect(q("[data-testid='league-home-rules-toggle']")).toBeNull();
    expect(q("#league-home-rules-body")?.hasAttribute("hidden")).toBe(false);
    expect(q("#league-home-rules-title")?.textContent).toBe("Regolamento");
  });
});
