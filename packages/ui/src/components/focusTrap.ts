/**
 * Trappola del focus delle finestre (`Modal`): con Tab e Maiusc+Tab il focus gira dentro la
 * finestra (da «Chiudi» alla ✕ e ritorno) e non finisce sulla pagina dietro.
 *
 * Qui solo logica piccola e senza React: la decisione («dove va il focus?») è una funzione pura,
 * facile da provare; il resto cerca gli elementi che si raggiungono con Tab dentro una finestra.
 */

/** Quello che il Tab può raggiungere (poi si tolgono spenti, nascosti e tabindex negativo). */
const FOCUSABLE_SELECTOR = [
  "a[href]",
  "area[href]",
  "button",
  "input:not([type='hidden'])",
  "select",
  "textarea",
  "summary",
  "iframe",
  "audio[controls]",
  "video[controls]",
  "[contenteditable]:not([contenteditable='false'])",
  "[tabindex]",
].join(",");

export type FocusMove = "first" | "last" | "none";

/**
 * Dove deve andare il focus premendo Tab (`shift` = Maiusc+Tab).
 *
 * - `index` è la posizione dell'elemento col focus fra quelli raggiungibili, `-1` se il focus non è
 *   su nessuno di loro (sulla finestra stessa, sulla pagina o su un elemento fuori);
 * - «first» / «last» = il focus va al primo / all'ultimo elemento; «none» = lascia fare al browser.
 */
export function nextFocusMove(count: number, index: number, shift: boolean): FocusMove {
  if (count <= 0) {
    return "none";
  }
  if (index < 0) {
    return shift ? "last" : "first";
  }
  if (shift && index === 0) {
    return "last";
  }
  if (!shift && index === count - 1) {
    return "first";
  }
  return "none";
}

function isHidden(element: HTMLElement, boundary: HTMLElement): boolean {
  const view = element.ownerDocument.defaultView;
  if (!view) {
    return false;
  }
  if (view.getComputedStyle(element).visibility === "hidden") {
    return true;
  }
  for (let node: HTMLElement | null = element; node && node !== boundary.parentElement; node = node.parentElement) {
    if (node.hidden || node.hasAttribute("inert") || view.getComputedStyle(node).display === "none") {
      return true;
    }
  }
  return false;
}

/** Di un gruppo di scelte (radio) si raggiunge con Tab solo quella accesa, o la prima se nessuna lo è. */
function isTabbableRadio(radio: HTMLInputElement, scope: HTMLElement): boolean {
  if (!radio.name) {
    return true;
  }
  const group = Array.from(scope.querySelectorAll<HTMLInputElement>("input[type='radio']")).filter(
    (item) => item.name === radio.name && item.form === radio.form && !item.disabled,
  );
  const checked = group.find((item) => item.checked);
  return checked ? checked === radio : group[0] === radio;
}

/** Gli elementi che il Tab raggiunge dentro `scope`, nell'ordine della pagina. */
export function getTabbableElements(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.tabIndex < 0 || element.matches(":disabled") || isHidden(element, scope)) {
      return false;
    }
    if (element instanceof HTMLInputElement && element.type === "radio") {
      return isTabbableRadio(element, scope);
    }
    return true;
  });
}

/**
 * Gestisce un Tab dentro (o fuori) la finestra `dialog`: se il focus deve rientrare o girare,
 * lo sposta e ferma l'evento. Ritorna `true` se ha spostato il focus; `false` = va bene il Tab del browser.
 */
export function trapTabKey(dialog: HTMLElement, event: KeyboardEvent): boolean {
  if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) {
    return false;
  }
  const tabbables = getTabbableElements(dialog);
  if (tabbables.length === 0) {
    // Niente da raggiungere: il focus resta sulla finestra.
    event.preventDefault();
    dialog.focus({ preventScroll: true });
    return true;
  }
  const first = tabbables[0] as HTMLElement;
  const last = tabbables[tabbables.length - 1] as HTMLElement;
  const active = dialog.ownerDocument.activeElement;
  const current = active instanceof HTMLElement ? active : null;
  const index = current ? tabbables.indexOf(current) : -1;
  let target: HTMLElement;

  if (index >= 0) {
    // Su un elemento raggiungibile: il browser va bene, tranne ai due bordi dove si fa il giro.
    const move = nextFocusMove(tabbables.length, index, event.shiftKey);
    if (move === "none") {
      return false;
    }
    target = move === "first" ? first : last;
  } else if (current && current !== dialog && dialog.contains(current)) {
    // Dentro la finestra ma su qualcosa che il Tab non raggiunge (per esempio il riquadro dell'esito):
    // si va al vicino raggiungibile e, se non c'è, si fa il giro.
    const following = Node.DOCUMENT_POSITION_FOLLOWING;
    const preceding = Node.DOCUMENT_POSITION_PRECEDING;
    target = event.shiftKey
      ? ([...tabbables].reverse().find((item) => current.compareDocumentPosition(item) & preceding) ?? last)
      : (tabbables.find((item) => current.compareDocumentPosition(item) & following) ?? first);
  } else {
    // Sulla finestra stessa o fuori (la pagina dietro): si rientra dal bordo giusto.
    target = nextFocusMove(tabbables.length, -1, event.shiftKey) === "last" ? last : first;
  }
  event.preventDefault();
  target.focus();
  return true;
}

/** `true` se `node` sta dentro `container` (o è `container`). Senza nodo, `false`. */
export function isInside(container: HTMLElement | null, node: EventTarget | null): boolean {
  return !!container && node instanceof Node && container.contains(node);
}
