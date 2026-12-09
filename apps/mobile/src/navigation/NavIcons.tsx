import Feather from "@expo/vector-icons/Feather";
import type { ComponentProps } from "react";

export type NavIconProps = {
  color: string;
  size?: number;
};

type FeatherName = ComponentProps<typeof Feather>["name"];

/**
 * Una icona a linea per ogni voce di menù, mai la stessa per due voci diverse (scelta di stile 1 di
 * Rosario, 2/12/2026: sul sito Lega = Classifica, Turni = Formazione, Fantallenatori = Inviti).
 * `navIcons.test.ts`/`stileScelte.test.ts` controllano che nessun nome Feather compaia due volte.
 */
export const NAV_ICON_MAP: Record<string, FeatherName> = {
  "league-hub": "award",
  "manager-directory": "users",
  "received-invites": "mail",
  matchday: "calendar",
  standings: "bar-chart-2",
  "market-hub": "repeat",
  formation: "grid",
  feedback: "message-circle",
  faq: "help-circle",
  profile: "user",
  more: "menu",
  // Voci in fondo al menù: «Notifiche» e «Torna all'app» avevano le icone di «Pannello globale» e di «Lega».
  notifications: "bell",
  "back-to-app": "corner-up-left",
  "admin-home": "shield",
  "admin-leagues": "layers",
  "admin-users": "user-check",
  "admin-listone": "clipboard",
  "admin-turni": "list",
  "admin-jobs": "clock",
  "admin-notifications": "radio",
  "admin-email": "send",
  "admin-feedback": "alert-circle",
  "admin-app-version": "smartphone",
};

export function NavIcon({ id, color, size = 22 }: { id: string; color: string; size?: number }) {
  const name = NAV_ICON_MAP[id];
  if (!name) {
    return null;
  }
  return <Feather name={name} size={size} color={color} />;
}
