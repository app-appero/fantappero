import type { OperatorWatchTarget } from "@fantappero/contracts";
import type { AdminStackParamList } from "./types";

/**
 * Voce del menù operatore → schermata dello stack. Usata dal menù (`AdminNavigator`) e dalle
 * righe di «Da guardare» del Riepilogo, che portano alla stessa sezione del menù.
 */
export const ADMIN_SCREEN_BY_ID: Record<string, keyof AdminStackParamList> = {
  "admin-home": "AdminHome",
  "admin-leagues": "AdminLeagues",
  "admin-users": "AdminUsers",
  "admin-listone": "AdminListone",
  "admin-turni": "AdminTurni",
  "admin-jobs": "AdminJobs",
  "admin-notifications": "AdminNotifications",
  "admin-email": "AdminEmail",
  "admin-feedback": "AdminFeedback",
  "admin-app-version": "AdminAppVersion",
};

/** Schermata dello stack → voce del menù da evidenziare. */
export const ADMIN_NAV_ID_BY_ROUTE: Record<string, string> = Object.fromEntries(
  Object.entries(ADMIN_SCREEN_BY_ID).map(([id, screen]) => [screen, id]),
);

/** Etichetta del tasto che sta in cima a ogni schermata del pannello operatore (1.5). */
export const ADMIN_BACK_LABEL = "Indietro";

/** Radice del percorso nel pannello: sul sito è «Operazioni / pagina» (scelta di stile 2, 2/12/2026). */
export const ADMIN_BREADCRUMB_ROOT = "Operazioni";

/**
 * «Dove sono» nel pannello operatore, con gli stessi nomi del sito: «Operazioni › Segnalazioni».
 * `pageLabel` è il nome della voce di menù della sezione (`NAV_LABELS`).
 */
export function adminBreadcrumb(pageLabel: string | null | undefined): string {
  const page = (pageLabel ?? "").trim();
  return page ? `${ADMIN_BREADCRUMB_ROOT} › ${page}` : ADMIN_BREADCRUMB_ROOT;
}

/**
 * Dove porta «Indietro» nel pannello operatore (1.5): indietro nella pila se c'è una schermata
 * prima, altrimenti al Riepilogo; dal Riepilogo si esce dal pannello e si torna all'app.
 */
export function adminBackTarget(input: {
  screen: keyof AdminStackParamList;
  canGoBack: boolean;
}): "back" | "home" | "app" {
  if (input.screen === "AdminHome") {
    return "app";
  }
  return input.canGoBack ? "back" : "home";
}

/** Schermata a cui porta una riga di «Da guardare». */
export function adminScreenForWatchTarget(
  target: OperatorWatchTarget,
): keyof AdminStackParamList {
  return ADMIN_SCREEN_BY_ID[target] ?? "AdminHome";
}
