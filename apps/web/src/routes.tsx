import { useEffect } from "react";
import { RequireAuth } from "./auth/RequireAuth";
import { RequireGlobalOperator, RequirePermissions } from "./auth/RequirePermissions";
import { AdminLayout, AppLayout } from "./layout/AppLayout";
import {
  AdminAppVersionPage,
  AdminDashboardPage,
  AdminFeedbackPage,
  AdminLeaguesPage,
  AdminListonePage,
  AdminJobsPage,
  AdminEmailPage,
  AdminNotificationsPage,
  AdminTurniPage,
  AdminUsersPage,
  AuthForgotPasswordPage,
  AuthGoogleAppPage,
  AuthLoginPage,
  AuthRegisterPage,
  AuthResetPasswordPage,
  AuthVerifyEmailPage,
  CreateLeaguePage,
  FeedbackPage,
  FormationPage,
  LeagueHubPage,
  JoinLeaguePage,
  MarketHubPage,
  MatchdayPage,
  MatchupDetailPage,
  ManagerDirectoryPage,
  CoachProfilePage,
  NotFoundPage,
  ProfilePage,
  ReceivedInvitesPage,
  StandingsPage,
} from "./pages/AppPages";
import { DevShowcasePage } from "./pages/DevShowcasePage";
import { FaqPage } from "./pages/FaqPage";
import { MyLeaguesPage } from "./pages/MyLeaguesPage";
import { FixtureDetailPage } from "./pages/FixtureDetailPage";
import { PrivacyPage } from "./pages/PrivacyPage";
import { WireframesHubPage } from "./pages/WireframesHubPage";
import { useLocation, useNavigate } from "./router/simpleRouter";
import { leagueAdminAliasLeagueId, leagueAdminAliasTarget } from "./routes/leagueAdminAlias";

function AppSection({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <AppLayout>{children}</AppLayout>
    </RequireAuth>
  );
}

function AdminSection({ children }: { children: React.ReactNode }) {
  return (
    <RequireAuth>
      <RequireGlobalOperator>
        <AdminLayout>{children}</AdminLayout>
      </RequireGlobalOperator>
    </RequireAuth>
  );
}

export function AppRoutes() {
  const { pathname } = useLocation();

  if (pathname === "/accedi") {
    return <AuthLoginPage />;
  }

  if (pathname === "/privacy") {
    return <PrivacyPage />;
  }

  if (pathname === "/accedi/google-app") {
    return <AuthGoogleAppPage />;
  }

  if (pathname === "/accedi/registrati") {
    return <AuthRegisterPage />;
  }

  if (pathname === "/accedi/recupera") {
    return <AuthForgotPasswordPage />;
  }

  if (pathname === "/accedi/reimposta-password") {
    return <AuthResetPasswordPage />;
  }

  if (pathname === "/accedi/verifica") {
    return <AuthVerifyEmailPage />;
  }

  if (pathname === "/" || pathname === "/leghe" || pathname === "/lega/home" || pathname === "/lega/amministrazione") {
    return (
      <AppSection>
        <RequirePermissions required={["league:view"]}>
          <LeagueHubPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/leghe/elenco") {
    return (
      <AppSection>
        <RequirePermissions required={["league:view"]}>
          <MyLeaguesPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/leghe/crea") {
    return (
      <AppSection>
        <RequirePermissions required={["league:view"]}>
          <CreateLeaguePage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/leghe/invito") {
    return (
      <AppSection>
        <RequirePermissions required={["league:view"]}>
          <JoinLeaguePage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/fantallenatori") {
    return (
      <AppSection>
        <RequirePermissions required={["league:admin"]}>
          <ManagerDirectoryPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname.startsWith("/fantallenatori/")) {
    const userId = pathname.slice("/fantallenatori/".length);
    return (
      <AppSection>
        <RequirePermissions required={["league:admin"]}>
          <CoachProfilePage userId={userId} />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/inviti") {
    return (
      <AppSection>
        <RequirePermissions required={["league:view"]}>
          <ReceivedInvitesPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/turni") {
    return (
      <AppSection>
        <RequirePermissions required={["matchday:view"]}>
          <MatchdayPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname.startsWith("/turni/scontro/")) {
    return (
      <AppSection>
        <RequirePermissions required={["matchday:view"]}>
          <MatchupDetailPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname.startsWith("/turni/") && pathname.includes("/partite/")) {
    return (
      <AppSection>
        <RequirePermissions required={["matchday:view"]}>
          <FixtureDetailPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/classifica") {
    return (
      <AppSection>
        <RequirePermissions required={["matchday:view"]}>
          <StandingsPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (
    pathname === "/rosa" ||
    pathname === "/asta" ||
    pathname === "/asta-live" ||
    pathname === "/svincoli" ||
    pathname === "/svincolati" ||
    pathname === "/mercato"
  ) {
    return (
      <AppSection>
        <RequirePermissions required={["roster:view"]}>
          <MarketHubPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/formazione") {
    return (
      <AppSection>
        <RequirePermissions required={["roster:view"]}>
          <FormationPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/profilo") {
    return (
      <AppSection>
        <RequirePermissions required={["profile:view"]}>
          <ProfilePage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/feedback") {
    return (
      <AppSection>
        <RequirePermissions required={["profile:view"]}>
          <FeedbackPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/domande-frequenti") {
    return (
      <AppSection>
        <RequirePermissions required={["profile:view"]}>
          <FaqPage />
        </RequirePermissions>
      </AppSection>
    );
  }

  if (pathname === "/dev/design-system") {
    if (!import.meta.env.DEV) {
      return <NotFoundPage />;
    }
    return (
      <AppSection>
        <DevShowcasePage />
      </AppSection>
    );
  }

  if (pathname === "/dev/wireframes") {
    if (!import.meta.env.DEV) {
      return <NotFoundPage />;
    }
    return (
      <AppSection>
        <WireframesHubPage />
      </AppSection>
    );
  }

  if (pathname === "/admin") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminDashboardPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/leghe") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminLeaguesPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/utenti") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminUsersPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/listone") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminListonePage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/turni") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminTurniPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/job") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminJobsPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/email") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminEmailPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/feedback") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminFeedbackPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/versione-app") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminAppVersionPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  if (pathname === "/admin/notifiche") {
    return (
      <AdminSection>
        <RequirePermissions required={["global:operate"]}>
          <AdminNotificationsPage />
        </RequirePermissions>
      </AdminSection>
    );
  }

  // `/leghe/<id>/amministrazione` (link con la lega nel percorso) apre l'Amministrazione di quella lega.
  const aliasLeagueId = leagueAdminAliasLeagueId(pathname);
  if (aliasLeagueId) {
    return <LeagueAdminAlias leagueId={aliasLeagueId} />;
  }

  return <NotFoundPage />;
}

function LeagueAdminAlias({ leagueId }: { leagueId: string }) {
  const { search } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    navigate(leagueAdminAliasTarget(leagueId, search), { replace: true });
  }, [leagueId, navigate, search]);
  return null;
}
