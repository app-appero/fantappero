import { MOVED_FIXTURES_TEXTS } from "@fantappero/contracts";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

export type MovedFixtureInfoProps = {
  /** Vero se il giocatore è non inseribile perché la sua partita è stata spostata fuori dal turno. */
  show: boolean;
  athleteName: string;
  /** La riga del giocatore (un pulsante): la «i» le sta accanto, mai dentro (niente pulsante in un pulsante). */
  children: ReactNode;
  /** Prefisso dei `data-testid`: `<prefisso>-info` (la «i») e `<prefisso>-info-text` (il testo). */
  testId?: string;
};

/**
 * La piccola «i» accanto a un giocatore che non si può schierare perché la partita del suo club è
 * stata spostata fuori dal turno. Un tocco (o Invio/Spazio) apre sotto la riga un breve testo, un
 * secondo tocco o Esc lo chiude. Lo stile è quello del «?» delle domande frequenti: cerchio da 22px,
 * area di tocco da 44px, solo colori del tema. Il testo sta nel flusso della pagina (non è un
 * fumetto): dentro gli elenchi a scorrimento di Formazione un fumetto verrebbe tagliato.
 *
 * Se `show` è falso rende solo la riga, come prima.
 */
export function MovedFixtureInfo({ show, athleteName, children, testId }: MovedFixtureInfoProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const textId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  if (!show) {
    return <>{children}</>;
  }

  const baseTestId = testId ?? "moved-fixture";

  return (
    <div className="fa-moved-info-wrap">
      <div className="fa-moved-info-wrap__row">
        {children}
        <button
          ref={buttonRef}
          type="button"
          className="fa-faq-help fa-moved-info"
          aria-label={`Perché ${athleteName} non si può schierare`}
          aria-expanded={open}
          aria-controls={open ? textId : undefined}
          onClick={() => setOpen((current) => !current)}
          data-testid={`${baseTestId}-info`}
        >
          <span className="fa-faq-help__glyph" aria-hidden="true">
            i
          </span>
        </button>
      </div>
      {open ? (
        <p
          id={textId}
          className="fa-moved-info__text"
          role="note"
          data-testid={`${baseTestId}-info-text`}
        >
          {MOVED_FIXTURES_TEXTS.unavailableInfo}
        </p>
      ) : null}
    </div>
  );
}
