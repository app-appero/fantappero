import { type ReactNode, useEffect, useId, useRef } from "react";
import { classNames } from "../utils/classNames.js";
import { Button } from "./Button.js";
import { isInside, trapTabKey } from "./focusTrap.js";

export type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  closeLabel?: string;
};

/**
 * Le finestre aperte, dall'ultima aperta alla prima: solo l'ultima (quella in cima) tiene il focus
 * e risponde a Esc. Serve quando una finestra ne apre un'altra (per esempio «Sei sicuro?»).
 */
const openModals: Array<{ id: symbol; dialog: () => HTMLElement | null }> = [];

function isTopmost(id: symbol): boolean {
  return openModals[openModals.length - 1]?.id === id;
}

function isInsideAnyModal(target: EventTarget | null): boolean {
  return openModals.some((entry) => isInside(entry.dialog(), target));
}

/**
 * Finestra di dialogo. Il focus non esce mai dalla finestra aperta: Tab e Maiusc+Tab girano fra i
 * suoi pulsanti e campi, Esc la chiude (anche se il focus è finito sul fondo), e alla chiusura il
 * focus torna al pulsante che l'aveva aperta.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  className,
  closeLabel = "Chiudi",
}: ModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  // Sempre l'ultima `onClose`, senza rifare i listener a ogni render della pagina.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    const id = Symbol("fa-modal");
    openModals.push({ id, dialog: () => dialogRef.current });
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopmost(id)) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        trapTabKey(dialogRef.current, event);
      }
    };

    // Il focus finito fuori (un clic sul fondo, uno script) rientra nella finestra in cima.
    const onFocusIn = (event: FocusEvent) => {
      const dialog = dialogRef.current;
      if (!dialog || !isTopmost(id) || isInsideAnyModal(event.target)) {
        return;
      }
      dialog.focus({ preventScroll: true });
    };

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      const index = openModals.findIndex((entry) => entry.id === id);
      if (index >= 0) {
        openModals.splice(index, 1);
      }
      const opener = previouslyFocused.current;
      if (opener && opener.isConnected) {
        opener.focus();
      }
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div className="fa-modal">
      {/* Il velo si clicca per chiudere, ma non si raggiunge con Tab (c'è già la ✕ e «Chiudi»). */}
      <button
        type="button"
        className="fa-modal__backdrop"
        aria-label={closeLabel}
        aria-hidden="true"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={classNames("fa-modal__dialog", className)}
      >
        <header className="fa-modal__header">
          <h2 className="fa-modal__title" id={titleId}>
            {title}
          </h2>
          <Button
            variant="ghost"
            size="sm"
            className="fa-modal__close"
            onClick={onClose}
            aria-label={closeLabel}
          >
            ×
          </Button>
        </header>
        <div className="fa-modal__body">{children}</div>
        {footer ? <footer className="fa-modal__footer">{footer}</footer> : null}
      </div>
    </div>
  );
}
