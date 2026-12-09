import { useEffect, type RefObject } from "react";

/**
 * Quali bordi di una fila che scorre di lato hanno altro contenuto nascosto: «start» (a sinistra,
 * quando si è già scorsi) e/o «end» (a destra). Stringa vuota = il contenuto ci sta tutto.
 */
export function scrollFadeEdges(box: {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
  scrollable: boolean;
}): string {
  const max = box.scrollWidth - box.clientWidth;
  if (!box.scrollable || max <= 1) {
    return "";
  }
  const edges: string[] = [];
  if (box.scrollLeft > 1) {
    edges.push("start");
  }
  if (box.scrollLeft < max - 1) {
    edges.push("end");
  }
  return edges.join(" ");
}

/**
 * Sfumatura sul bordo delle file di filtri che scorrono di lato (Stile n. 9). Imposta
 * `data-fade="end"`, `"start"` o `"start end"` sull'elemento, solo se il contenuto è più largo del
 * contenitore e il contenitore scorre davvero; la classe condivisa `fa-scroll-fade` (components.css)
 * disegna la sfumatura con una maschera. Non aggiunge nessuna barra di scorrimento.
 */
export function useScrollFade(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return undefined;
    }
    const update = () => {
      const overflowX = typeof getComputedStyle === "function" ? getComputedStyle(element).overflowX : "auto";
      const edges = scrollFadeEdges({
        scrollLeft: element.scrollLeft,
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
        scrollable: overflowX === "auto" || overflowX === "scroll",
      });
      if (edges) {
        element.setAttribute("data-fade", edges);
      } else {
        element.removeAttribute("data-fade");
      }
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    resizeObserver?.observe(element);
    const mutationObserver = typeof MutationObserver === "undefined" ? null : new MutationObserver(update);
    mutationObserver?.observe(element, { childList: true, subtree: true });
    return () => {
      element.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      resizeObserver?.disconnect();
      mutationObserver?.disconnect();
    };
  }, [ref]);
}
