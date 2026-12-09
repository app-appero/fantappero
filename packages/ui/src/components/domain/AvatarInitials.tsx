import { AVATAR_TEXT_COLOR, avatarColorForName, avatarInitialsText as contractsInitialsText } from "@fantappero/contracts";
import type { CSSProperties, HTMLAttributes } from "react";
import { classNames } from "../../utils/classNames.js";

/**
 * Le due iniziali di un avatar senza immagine: sempre due lettere, anche per un nome di una parola
 * sola. La regola sta in `@fantappero/contracts` (`avatarInitialsText`) ed è la stessa dell'app.
 */
export function avatarInitialsText(name: string | null | undefined): string {
  return contractsInitialsText(name);
}

/**
 * Colore dell'avatar senza immagine (Stile n. 8): dipende SOLO dal nome (`avatarColorForName`), quindi
 * lo stesso nome ha lo stesso colore in ogni schermata e sull'app; testo bianco (`AVATAR_TEXT_COLOR`).
 * Usa «background» (non «background-color») per azzerare gli sfondi a sfumatura dei vecchi avatar.
 */
export function avatarColorStyle(name: string | null | undefined): CSSProperties {
  return { background: avatarColorForName(name), color: AVATAR_TEXT_COLOR };
}

export type AvatarInitialsProps = Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  /** Nome della lega, della squadra o della persona: dà le iniziali e il colore. */
  name: string | null | undefined;
};

/**
 * Avatar senza immagine: due iniziali su un cerchio colorato dal nome. La misura la dà la classe
 * che lo usa (ogni schermata ha la sua); questo componente mette solo forma, iniziali e colore.
 */
export function AvatarInitials({ name, className, style, ...rest }: AvatarInitialsProps) {
  return (
    <span
      className={classNames("fa-avatar-initials", className)}
      style={{ ...avatarColorStyle(name), ...style }}
      aria-hidden="true"
      {...rest}
    >
      {avatarInitialsText(name)}
    </span>
  );
}
