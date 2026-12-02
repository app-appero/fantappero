import { type ReactNode, type SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function IconBase({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...props}
    >
      {children}
    </svg>
  );
}

export function IconTrophy(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M8 21h8M12 17v4M7 4h10M17 4v3a5 5 0 0 1-10 0V4" />
      <path d="M5 5H3v1a4 4 0 0 0 4 4M19 5h2v1a4 4 0 0 1-4 4" />
    </IconBase>
  );
}

export function IconLayout(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="3" width="7" height="9" />
      <rect x="14" y="3" width="7" height="5" />
      <rect x="14" y="12" width="7" height="9" />
      <rect x="3" y="16" width="7" height="5" />
    </IconBase>
  );
}

export function IconUsers(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </IconBase>
  );
}

export function IconCart(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="9" cy="21" r="1" />
      <circle cx="20" cy="21" r="1" />
      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
    </IconBase>
  );
}

export function IconShield(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </IconBase>
  );
}

export function IconUser(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </IconBase>
  );
}

export function IconMessage(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </IconBase>
  );
}

/** Cerchio con il punto di domanda: «Domande frequenti». */
export function IconHelp(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" />
    </IconBase>
  );
}

export function IconMenu(props: IconProps) {
  return (
    <IconBase width={24} height={24} {...props}>
      <path d="M3 6h18M3 12h18M3 18h18" />
    </IconBase>
  );
}

export function IconBell(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </IconBase>
  );
}

/** Casa: «Lega» (la home della lega). */
export function IconHome(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M3 11.5 12 4l9 7.5" />
      <path d="M5 10v10h14V10" />
      <path d="M10 20v-6h4v6" />
    </IconBase>
  );
}

/** Calendario: «Turni». */
export function IconCalendar(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="4.5" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M8 3v3M16 3v3" />
    </IconBase>
  );
}

/** Busta: «Inviti». */
export function IconMail(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 6.5 8.5-6.5" />
    </IconBase>
  );
}

/** Campo da calcio visto dall'alto: «Formazione». */
export function IconPitch(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="4" width="18" height="16" rx="1.5" />
      <path d="M12 4v16" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M3 9.5h2.5v5H3M21 9.5h-2.5v5H21" />
    </IconBase>
  );
}

/** Mondo: «Leghe globali» (pannello operatore). */
export function IconGlobe(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.4 5.6 12 3z" />
    </IconBase>
  );
}

/** Persona con il segno di spunta: «Utenti» (pannello operatore). */
export function IconUserCheck(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="8.5" cy="7" r="4" />
      <path d="m16 11 2 2 4-4" />
    </IconBase>
  );
}

/** Elenco: «Listone» (pannello operatore). */
export function IconList(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M9 6h12M9 12h12M9 18h12" />
      <path d="M4 6h.01M4 12h.01M4 18h.01" />
    </IconBase>
  );
}

/** Calendario con la spunta: «Turni» del pannello operatore. */
export function IconCalendarCheck(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="3" y="4.5" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M8 3v3M16 3v3" />
      <path d="m9 15 2 2 4-4" />
    </IconBase>
  );
}

/** Ingranaggio: «Job automatici» (pannello operatore). */
export function IconGear(props: IconProps) {
  return (
    <IconBase {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </IconBase>
  );
}

/** Aeroplano di carta: «Email» (pannello operatore). */
export function IconSend(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="m22 2-11 11" />
      <path d="M22 2 15 22l-4-9-9-4 20-7z" />
    </IconBase>
  );
}

/** Bandierina: «Segnalazioni» (pannello operatore). */
export function IconFlag(props: IconProps) {
  return (
    <IconBase {...props}>
      <path d="M5 21V4" />
      <path d="M5 4h13l-2.5 4L18 12H5" />
    </IconBase>
  );
}

/** Telefono: «Versione app» (pannello operatore). */
export function IconSmartphone(props: IconProps) {
  return (
    <IconBase {...props}>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.5" />
      <path d="M11 18.5h2" />
    </IconBase>
  );
}

/**
 * Un'icona propria a linea per ogni voce del menù (Stile n. 1), uguale nel cassetto, nel menù
 * laterale e in alto. Nessuna emoji e nessuna icona usata da due voci.
 */
export const NAV_ICON_BY_ID: Record<string, (props: IconProps) => ReactNode> = {
  // Menù dell'app
  "league-hub": IconHome,
  matchday: IconCalendar,
  "manager-directory": IconUsers,
  "received-invites": IconMail,
  standings: IconTrophy,
  "market-hub": IconCart,
  formation: IconPitch,
  feedback: IconMessage,
  faq: IconHelp,
  profile: IconUser,
  // Pannello operatore
  "admin-home": IconLayout,
  "admin-leagues": IconGlobe,
  "admin-users": IconUserCheck,
  "admin-listone": IconList,
  "admin-turni": IconCalendarCheck,
  "admin-jobs": IconGear,
  "admin-notifications": IconBell,
  "admin-email": IconSend,
  "admin-feedback": IconFlag,
  "admin-app-version": IconSmartphone,
};

/** L'icona della voce di menù `id` (nulla se la voce non ne ha). */
export function NavIcon({ id }: { id: string }) {
  const Icon = NAV_ICON_BY_ID[id];
  return Icon ? <Icon /> : null;
}
