import { type ReactNode } from "react";
import { classNames } from "../utils/classNames.js";

export type WireframeSectionProps = {
  /** Region label shown to PO reviewers (Italian copy from apps). */
  label: string;
  children: ReactNode;
  className?: string;
  testId?: string;
  /**
   * Non scrive il titoletto sopra la regione (resta `data-wireframe-region`): serve quando il titolo
   * della pagina dice già la stessa cosa (la Classifica diceva «Classifica» due volte).
   */
  hideLabel?: boolean;
};

/** Annotated wireframe region for PO validation (EPUI-04). */
export function WireframeSection({ label, children, className, testId, hideLabel = false }: WireframeSectionProps) {
  return (
    <section
      className={classNames("fa-wireframe-section", className)}
      data-wireframe-region={label}
      data-testid={testId}
    >
      {hideLabel ? null : <header className="fa-wireframe-section__label">{label}</header>}
      <div className="fa-wireframe-section__body">{children}</div>
    </section>
  );
}
