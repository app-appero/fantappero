import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ScrollFade } from "./ScrollFade.js";
import { Tab, TabList, Tabs } from "./Tabs.js";
import { scrollFadeEdges } from "./useScrollFade.js";

// Stile n. 9 (2/12): sfumatura sul bordo delle file di filtri che scorrono di lato.

const box = (scrollLeft: number, scrollWidth: number, clientWidth: number, scrollable = true) => ({
  scrollLeft,
  scrollWidth,
  clientWidth,
  scrollable,
});

describe("scrollFadeEdges", () => {
  it("nessuna sfumatura se il contenuto ci sta tutto", () => {
    expect(scrollFadeEdges(box(0, 300, 300))).toBe("");
    expect(scrollFadeEdges(box(0, 301, 300))).toBe("");
  });

  it("in cima a una fila più larga: sfumatura solo a destra", () => {
    expect(scrollFadeEdges(box(0, 600, 300))).toBe("end");
  });

  it("scorsa a metà: sfumatura su entrambi i lati", () => {
    expect(scrollFadeEdges(box(120, 600, 300))).toBe("start end");
  });

  it("scorsa fino in fondo: sfumatura solo a sinistra", () => {
    expect(scrollFadeEdges(box(300, 600, 300))).toBe("start");
  });

  it("se la fila non scorre davvero (overflow visibile) nessuna sfumatura anche se il contenuto sborda", () => {
    expect(scrollFadeEdges(box(0, 600, 300, false))).toBe("");
  });
});

describe("markup: le file che scorrono portano la classe condivisa", () => {
  it("la lista delle schede (Tabs) ha fa-scroll-fade", () => {
    const html = renderToStaticMarkup(
      createElement(
        Tabs,
        { defaultValue: "a", "aria-label": "Prova" },
        createElement(TabList, null, createElement(Tab, { value: "a" }, "A"), createElement(Tab, { value: "b" }, "B")),
      ),
    );
    expect(html).toMatch(/class="fa-tablist fa-scroll-fade"/);
  });

  it("ScrollFade mette la classe e tiene le altre classi e attributi", () => {
    const html = renderToStaticMarkup(
      createElement(ScrollFade, { className: "fa-nop-filters", role: "tablist" }, createElement("span", null, "x")),
    );
    expect(html).toContain('class="fa-scroll-fade fa-nop-filters"');
    expect(html).toContain('role="tablist"');
  });
});
