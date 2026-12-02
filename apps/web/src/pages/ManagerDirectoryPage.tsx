import { PageContainer } from "@fantappero/ui";
import { LeagueBreadcrumb } from "../components/PageBreadcrumbs";
import { useAuth } from "../auth/AuthContext";
import { ManagerDirectory } from "../components/ManagerDirectory";
import { useLocation } from "../router/simpleRouter";

export function ManagerDirectoryPage() {
  const { activeLeagueId, isDemoMode } = useAuth();
  const { search } = useLocation();

  return (
    <PageContainer
      title="Fantallenatori"
      header={<LeagueBreadcrumb trail={[{ label: "Fantallenatori" }]} />}
    >
      <ManagerDirectory
        leagueId={activeLeagueId}
        isDemoMode={isDemoMode}
        search={search}
      />
    </PageContainer>
  );
}
