import { Modal, getTabbableElements } from "@fantappero/ui";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Finestre (`Modal` condiviso di `@fantappero/ui`): il focus non esce con Tab e Maiusc+Tab, Esc le
 * chiude anche con il focus sul fondo, e alla chiusura il focus torna al pulsante di apertura.
 * (jsdom non muove il focus da solo con Tab: si prova cosa fa la finestra quando riceve il tasto.)
 */

function press(key: string, options: KeyboardEventInit = {}, target: EventTarget = document.activeElement ?? document.body) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

describe("Modal: trappola del focus, Esc e ritorno del focus", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]');
  const byTestId = (testId: string) => container.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;

  /** Pagina con un pulsante di apertura, un campo dietro la finestra e una finestra con `content`. */
  function Page({ content, onClose }: { content: () => ReturnType<typeof createElement>; onClose?: () => void }) {
    const [open, setOpen] = useState(false);
    return createElement(
      "div",
      null,
      createElement("button", { type: "button", "data-testid": "opener", onClick: () => setOpen(true) }, "Apri"),
      createElement("input", { "data-testid": "behind", "aria-label": "Dietro" }),
      <Modal
        open={open}
        title="Finestra"
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        footer={
          <button type="button" data-testid="footer-close" onClick={() => setOpen(false)}>
            Chiudi
          </button>
        }
      >
        {content()}
      </Modal>,
    );
  }

  function render(content: () => ReturnType<typeof createElement>, onClose?: () => void) {
    act(() => {
      root.render(createElement(Page, { content, onClose }));
    });
    const opener = byTestId("opener");
    act(() => {
      opener.focus();
      opener.click();
    });
    return opener;
  }

  const twoFields = () =>
    createElement(
      "div",
      null,
      createElement("input", { "data-testid": "field-a", "aria-label": "A" }),
      createElement("input", { "data-testid": "field-b", "aria-label": "B" }),
    );

  it("all'apertura il focus va sulla finestra", () => {
    render(twoFields);
    expect(document.activeElement).toBe(dialog());
  });

  it("Tab sull'ultimo elemento (il pulsante del piede) torna alla ✕ in testa, senza uscire", () => {
    render(twoFields);
    const close = container.querySelector<HTMLElement>(".fa-modal__close")!;
    const footerClose = byTestId("footer-close");

    footerClose.focus();
    const event = press("Tab");

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
  });

  it("Maiusc+Tab sulla ✕ (il primo) va a «Chiudi» in fondo", () => {
    render(twoFields);
    const close = container.querySelector<HTMLElement>(".fa-modal__close")!;

    close.focus();
    const event = press("Tab", { shiftKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byTestId("footer-close"));
  });

  it("in mezzo il Tab è quello del browser (non lo ferma)", () => {
    render(twoFields);
    byTestId("field-a").focus();

    expect(press("Tab").defaultPrevented).toBe(false);
    expect(press("Tab", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(byTestId("field-a"));
  });

  it("dalla finestra stessa Tab va al primo elemento e Maiusc+Tab all'ultimo", () => {
    render(twoFields);
    expect(document.activeElement).toBe(dialog());

    press("Tab");
    expect(document.activeElement).toBe(container.querySelector(".fa-modal__close"));

    dialog()!.focus();
    press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(byTestId("footer-close"));
  });

  it("se il focus finisce sul fondo (pagina dietro), il Tab lo riporta dentro", () => {
    render(twoFields);
    // Il campo dietro la finestra riceve il focus per forza (per esempio uno script).
    const behind = byTestId("behind");
    act(() => {
      behind.focus();
    });
    // Appena il focus esce, la finestra lo richiama.
    expect(dialog()!.contains(document.activeElement)).toBe(true);

    // E se il focus è sul corpo della pagina (clic su un'area non selezionabile), Tab rientra dal primo.
    act(() => {
      (document.activeElement as HTMLElement).blur();
    });
    expect(document.activeElement).toBe(document.body);
    const event = press("Tab", {}, document.body);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(container.querySelector(".fa-modal__close"));
  });

  it("non ferma i Tab con Ctrl, Alt o Meta (scorciatoie del browser)", () => {
    render(twoFields);
    byTestId("footer-close").focus();
    expect(press("Tab", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(byTestId("footer-close"));
  });

  it("salta i campi spenti, quelli nascosti e quelli dentro un gruppo spento", () => {
    render(() =>
      createElement(
        "div",
        null,
        createElement("input", { "data-testid": "on", "aria-label": "Acceso" }),
        createElement("button", { type: "button", disabled: true, "data-testid": "off" }, "Spento"),
        createElement("input", { hidden: true, "data-testid": "hidden-field", "aria-label": "Nascosto" }),
        createElement(
          "fieldset",
          { disabled: true },
          createElement("button", { type: "button", "data-testid": "in-fieldset" }, "Nel gruppo"),
        ),
      ),
    );
    const reachable = getTabbableElements(dialog()!).map(
      (element) => element.getAttribute("data-testid") ?? element.className,
    );
    // Solo ✕, il campo acceso e «Chiudi»: spento, nascosto e gruppo spento restano fuori dal giro.
    expect(reachable).toEqual(["fa-btn fa-btn--ghost fa-btn--sm fa-modal__close", "on", "footer-close"]);
  });

  it("con una sola scelta (radio) per gruppo il giro conta la scelta accesa, non tutte", () => {
    render(() =>
      createElement(
        "fieldset",
        null,
        createElement("input", { type: "radio", name: "f", value: "a", "data-testid": "r-a", defaultChecked: false }),
        createElement("input", { type: "radio", name: "f", value: "b", "data-testid": "r-b", defaultChecked: true }),
        createElement("input", { type: "radio", name: "f", value: "c", "data-testid": "r-c" }),
      ),
    );
    // Il Tab dal radio acceso (l'unico raggiungibile del gruppo) a «Chiudi» lo fa il browser.
    byTestId("r-b").focus();
    expect(press("Tab").defaultPrevented).toBe(false);
    // «Chiudi» resta l'ultimo: da lì si torna alla ✕; e Maiusc+Tab dalla ✕ arriva a «Chiudi» (non al radio spento).
    byTestId("footer-close").focus();
    press("Tab");
    expect(document.activeElement).toBe(container.querySelector(".fa-modal__close"));
    press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(byTestId("footer-close"));
  });

  it("Esc chiude la finestra, anche con il focus sul corpo della pagina", () => {
    const onClose = vi.fn();
    render(twoFields, onClose);
    act(() => {
      (document.activeElement as HTMLElement).blur();
    });
    expect(document.activeElement).toBe(document.body);

    const event = press("Escape", {}, document.body);

    expect(event.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
  });

  it("alla chiusura il focus torna al pulsante che aveva aperto la finestra", () => {
    const opener = render(twoFields);
    expect(document.activeElement).toBe(dialog());

    press("Escape");

    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("il velo scuro si clicca ma non si raggiunge con Tab", () => {
    render(twoFields);
    const backdrop = container.querySelector<HTMLButtonElement>(".fa-modal__backdrop")!;
    expect(backdrop.tabIndex).toBe(-1);
    expect(backdrop.getAttribute("aria-hidden")).toBe("true");

    act(() => backdrop.click());
    expect(dialog()).toBeNull();
  });

  describe("una finestra sopra l'altra («Sei sicuro?»)", () => {
    function Stacked() {
      const [outer, setOuter] = useState(false);
      const [inner, setInner] = useState(false);
      return createElement(
        "div",
        null,
        createElement("button", { type: "button", "data-testid": "open-outer", onClick: () => setOuter(true) }, "Apri"),
        <Modal open={outer} title="Prima" onClose={() => setOuter(false)}>
          <button type="button" data-testid="open-inner" onClick={() => setInner(true)}>
            Conferma
          </button>
        </Modal>,
        <Modal open={inner} title="Seconda" onClose={() => setInner(false)}>
          <button type="button" data-testid="inner-action">
            Sì
          </button>
        </Modal>,
      );
    }

    function openBoth() {
      act(() => {
        root.render(createElement(Stacked));
      });
      act(() => byTestId("open-outer").click());
      const openInner = byTestId("open-inner");
      act(() => {
        openInner.focus();
        openInner.click();
      });
      return openInner;
    }

    it("il focus resta nella seconda e Esc chiude solo la seconda; poi il focus torna dov'era", () => {
      const openInner = openBoth();
      const dialogs = container.querySelectorAll<HTMLElement>('[role="dialog"]');
      expect(dialogs).toHaveLength(2);
      expect(document.activeElement).toBe(dialogs[1]);

      // Il focusin della seconda non viene strappato dalla prima.
      act(() => byTestId("inner-action").focus());
      expect(document.activeElement).toBe(byTestId("inner-action"));

      press("Escape");

      expect(container.querySelectorAll('[role="dialog"]')).toHaveLength(1);
      expect(document.activeElement).toBe(openInner);
      expect(container.querySelector("[data-testid='open-inner']")).not.toBeNull();
    });

    it("con la seconda aperta il Tab gira nella seconda, non nella prima", () => {
      openBoth();
      const inner = container.querySelectorAll<HTMLElement>('[role="dialog"]')[1]!;
      const innerAction = byTestId("inner-action");
      innerAction.focus();
      press("Tab");
      expect(inner.contains(document.activeElement)).toBe(true);
      press("Tab");
      expect(inner.contains(document.activeElement)).toBe(true);
    });
  });
});
