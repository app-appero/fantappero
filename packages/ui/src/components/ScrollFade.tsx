import { type HTMLAttributes, useRef } from "react";
import { classNames } from "../utils/classNames.js";
import { useScrollFade } from "./useScrollFade.js";

export type ScrollFadeProps = HTMLAttributes<HTMLDivElement>;

/**
 * Fila di filtri o pillole che scorre di lato (Stile n. 9): con la sfumatura sul bordo, a destra e,
 * quando si è scorsi, anche a sinistra, solo se il contenuto è più largo del contenitore. Lo scorrimento
 * (`overflow-x: auto`) lo decide la classe che le si dà.
 */
export function ScrollFade({ className, children, ...rest }: ScrollFadeProps) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref);
  return (
    <div ref={ref} className={classNames("fa-scroll-fade", className)} {...rest}>
      {children}
    </div>
  );
}
