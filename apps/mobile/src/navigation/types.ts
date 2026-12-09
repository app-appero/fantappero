import type { WireframeUiState } from "@fantappero/contracts";
import type { DirectoryDemoState } from "../screens/directoryDemo";

export type WireframeParams = {
  stato?: WireframeUiState;
};

export type JoinLeagueParams = WireframeParams & {
  code?: string;
  token?: string;
};

export type LeagueHomeParams = {
  leagueId?: string;
};

export type LeagueAdminParams = WireframeParams & {
  leagueId?: string;
  stagione?: WireframeUiState;
  calendario?: WireframeUiState;
  directory?: DirectoryDemoState;
};

export type CreateLeagueParams = WireframeParams & {
  directory?: DirectoryDemoState;
};

export type ReceivedInvitesParams = {
  stato?: DirectoryDemoState;
};

export type MatchupDetailParams = {
  slotId: string;
};

/** Apertura da una notifica di scambio: evidenzia la proposta invece di lasciarla cercare a mano. */
export type MarketParams = WireframeParams & {
  scambio?: string;
};

/** Apertura da una notifica d'asta: sceglie la scheda «Buste chiuse» o «Live». */
export type AuctionParams = WireframeParams & {
  modalita?: "buste" | "live";
};

/** Dettaglio partita del turno europeo (EP13-P04). */
export type FixtureDetailParams = {
  turnId: string;
  fixtureId: string;
  /** «formazioni»: dalla notifica «Formazioni ufficiali», scorre alle formazioni in campo. */
  vai?: "formazioni";
};

/** Apertura dalla notifica «Scegli il sostituto dopo lo scambio» (1.5): apre la scelta. */
export type RosterParams = WireframeParams & {
  sostituto?: string;
};

export type AppTabParamList = {
  Matchday: WireframeParams | undefined;
  Standings: WireframeParams | undefined;
  Roster: RosterParams | undefined;
  Formation: WireframeParams | undefined;
  Auction: AuctionParams | undefined;
  Waiver: WireframeParams | undefined;
  Market: MarketParams | undefined;
  Profile: undefined;
};

export type RootStackParamList = {
  MainTabs: undefined | { screen?: keyof AppTabParamList; params?: Record<string, string> };
  Auth: WireframeParams | undefined;
  AuthRegister: undefined;
  AuthForgotPassword: undefined;
  AuthResetPassword: { token?: string } | undefined;
  AuthVerifyEmail: { token?: string } | undefined;
  CreateLeague: CreateLeagueParams | undefined;
  /** «Le mie leghe» (scelta di stile 2): l'elenco delle leghe dell'utente, dove porta «Leghe» nel percorso in alto. */
  MyLeagues: undefined;
  LeagueHome: LeagueHomeParams | undefined;
  LeagueAdmin: LeagueAdminParams | undefined;
  JoinLeague: JoinLeagueParams | undefined;
  ReceivedInvites: ReceivedInvitesParams | undefined;
  Notifications: undefined;
  Feedback: undefined;
  /** «Domande frequenti» (1.4); `domanda` apre subito quella risposta. */
  Faq: { domanda?: string } | undefined;
  Privacy: undefined;
  ManagerDirectory: undefined;
  /** `from: "classifica"`: arriva dalla Classifica, il percorso in alto dice «Classifica» e non «Fantallenatori». */
  CoachProfile: { userId: string; leagueId?: string; from?: "classifica" };
  AdminPanel: undefined;
  MatchupDetail: MatchupDetailParams;
  FixtureDetail: FixtureDetailParams;
};

export type AdminStackParamList = {
  AdminHome: WireframeParams | undefined;
  AdminLeagues: WireframeParams | undefined;
  AdminUsers: WireframeParams | undefined;
  AdminListone: WireframeParams | undefined;
  AdminTurni: WireframeParams | undefined;
  AdminJobs: WireframeParams | undefined;
  AdminNotifications: WireframeParams | undefined;
  AdminEmail: WireframeParams | undefined;
  AdminFeedback: WireframeParams | undefined;
  AdminAppVersion: WireframeParams | undefined;
};

declare global {
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
