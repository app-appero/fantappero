import { MOVED_FIXTURES_TEXTS } from "@fantappero/contracts";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MovedFixtureInfo } from "./MovedFixtureInfo";

describe("La «i» accanto ai giocatori non inseribili per partita spostata", () => {
  let container: HTMLDivElement;
  let root: Root;

  const byTestId = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  async function render(show: boolean) {
    await act(async () => {
      root.render(
        createElement(MovedFixtureInfo, {
          show,
          athleteName: "Lautaro Martinez",
          testId: "riga",
          children: createElement(
            "button",
            { type: "button", "data-testid": "riga-bottone" },
            "Lautaro Martinez",
          ),
        }),
      );
    });
  }

  async function press(element: HTMLElement) {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  }

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("senza partita spostata la riga resta quella di prima, senza «i»", async () => {
    await render(false);

    expect(byTestId("riga-bottone")).not.toBeNull();
    expect(byTestId("riga-info")).toBeNull();
    expect(container.querySelector(".fa-moved-info-wrap")).toBeNull();
  });

  it("con partita spostata mostra la «i» accanto alla riga (fuori dal pulsante) con nome accessibile", async () => {
    await render(true);

    const info = byTestId("riga-info") as HTMLButtonElement;
    expect(info.tagName).toBe("BUTTON");
    expect(info.textContent).toBe("i");
    expect(info.getAttribute("aria-label")).toBe("Perché Lautaro Martinez non si può schierare");
    expect(info.getAttribute("aria-expanded")).toBe("false");
    // Mai un pulsante dentro un pulsante: la «i» è sorella della riga.
    expect(byTestId("riga-bottone")?.contains(info)).toBe(false);
    expect(info.parentElement).toBe(byTestId("riga-bottone")?.parentElement);
    expect(byTestId("riga-info-text")).toBeNull();
  });

  it("il tocco apre il testo del patto, un secondo tocco lo chiude", async () => {
    await render(true);
    const info = byTestId("riga-info") as HTMLButtonElement;

    await press(info);
    expect(info.getAttribute("aria-expanded")).toBe("true");
    const text = byTestId("riga-info-text");
    expect(text?.textContent).toBe(MOVED_FIXTURES_TEXTS.unavailableInfo);
    expect(info.getAttribute("aria-controls")).toBe(text?.id);

    await press(info);
    expect(info.getAttribute("aria-expanded")).toBe("false");
    expect(byTestId("riga-info-text")).toBeNull();
  });

  it("da tastiera: Esc chiude il testo e il fuoco torna sulla «i»", async () => {
    await render(true);
    const info = byTestId("riga-info") as HTMLButtonElement;
    await press(info);
    expect(byTestId("riga-info-text")).not.toBeNull();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(byTestId("riga-info-text")).toBeNull();
    expect(document.activeElement).toBe(info);
  });
});
