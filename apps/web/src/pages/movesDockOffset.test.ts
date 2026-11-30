import { afterEach, describe, expect, it, vi } from "vitest";
import { MOVES_DOCK_GAP, movesDockTop, stickyChromeBottom } from "./movesDockOffset";

// QA 30/11 (regressione già su pilota dal 28/11): a 390 px la barra delle mosse della Formazione era
// quasi tutta coperta dall'intestazione. `headerBottom()` misurava solo il `<header>`, ma la fascia
// fissa in cima (`.fa-app-chrome`) su telefono comprende anche la striscia del «Prossimo blocco» sotto
// le icone: la barra veniva messa a metà della fascia. Il punto di partenza giusto è il fondo della
// fascia intera. jsdom non fa il layout: i rettangoli si simulano a mano, con le misure rilevate in
// Chromium a 390 px (intestazione 51, fascia 85) e a 1280 px (tutte e due 61).

function rect(bottom: number): DOMRect {
  return { top: 0, left: 0, right: 390, width: 390, height: bottom, x: 0, y: 0, bottom, toJSON: () => ({}) };
}

function stubBottoms(bottoms: { header?: number; chrome?: number }) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this.classList.contains("fa-app-chrome")) return rect(bottoms.chrome ?? 0);
    if (this.tagName === "HEADER") return rect(bottoms.header ?? 0);
    return rect(0);
  });
}

describe("Barra delle mosse della Formazione: dove si aggancia (QA 30/11)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  function mountChrome(withChrome: boolean) {
    document.body.innerHTML = withChrome
      ? '<div class="fa-app-chrome"><header>Intestazione</header><div class="fa-lock-countdown-bar"></div></div>'
      : "<header>Intestazione</header>";
  }

  it("a 390 px si parte dal fondo di tutta la fascia (con la striscia del blocco), non dal solo header", () => {
    mountChrome(true);
    stubBottoms({ header: 51, chrome: 85 });

    expect(stickyChromeBottom()).toBe(85);
    // Era 51 + 8 = 59: la barra finiva 26 px dentro la fascia e se ne vedeva una striscia di ~10 px.
    expect(movesDockTop()).toBe(85 + MOVES_DOCK_GAP);
    expect(movesDockTop()).toBeGreaterThan(51 + MOVES_DOCK_GAP);
  });

  it("a 1280 px fascia e header coincidono: la barra sta dove stava", () => {
    mountChrome(true);
    stubBottoms({ header: 61, chrome: 61 });

    expect(movesDockTop()).toBe(61 + MOVES_DOCK_GAP);
  });

  it("senza la fascia (demo, prove) si ripiega sul solo header, poi su un valore di riserva", () => {
    mountChrome(false);
    stubBottoms({ header: 51 });
    expect(stickyChromeBottom()).toBe(51);

    document.body.innerHTML = "<main></main>";
    expect(stickyChromeBottom()).toBe(64);
    expect(movesDockTop()).toBe(64 + MOVES_DOCK_GAP);
  });

  it("arrotonda ai pixel interi", () => {
    mountChrome(true);
    stubBottoms({ chrome: 84.6 });

    expect(movesDockTop()).toBe(85 + MOVES_DOCK_GAP);
  });
});
