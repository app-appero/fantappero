import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NavDrawer } from "@fantappero/ui";
import { MemoryRouter } from "./router/simpleRouter";
import { AuthProvider } from "./auth/AuthContext";
import { LogoutButton } from "./auth/LogoutButton";

// Stile n. 3 (2/12): «Esci» e «Chiudi» del cassetto sono pulsanti secondari veri.

describe("Stile n. 3: markup di «Esci» e «Chiudi»", () => {
  it("«Esci» è un pulsante secondario (fa-btn fa-btn--secondary), non un link in grigio", () => {
    const html = renderToStaticMarkup(
      createElement(MemoryRouter, {
        initialEntries: ["/"],
        children: createElement(AuthProvider, { children: createElement(LogoutButton) }),
      }),
    );
    expect(html).toMatch(/class="fa-btn fa-btn--secondary fa-logout-button"/);
    expect(html).not.toContain("fa-link-muted");
    expect(html).toContain(">Esci<");
  });

  it("«Chiudi» del cassetto è un pulsante secondario con la stessa altezza degli altri", async () => {
    // Il cassetto usa un portale: serve il DOM vero (jsdom), non il render su stringa.
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        createElement(NavDrawer, { open: true, onClose: () => undefined, children: createElement("nav", null, "voci") }),
      );
    });
    const close = document.querySelector('[data-testid="nav-drawer-close"]');
    expect(close?.className).toBe("fa-btn fa-btn--secondary fa-nav-drawer__close");
    expect(close?.textContent).toBe("Chiudi");
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
