import { Breadcrumb, PageContainer } from "@fantappero/ui";
import { useAuth } from "../auth/AuthContext";
import { ManagerDirectory } from "../components/ManagerDirectory";
import { useLocation } from "../router/simpleRouter";

export function ManagerDirectoryPage() {
  const { activeLeagueId, isDemoMode } = useAuth();
  const { search } = useLocation();

  return (
    <PageContainer
      title="Fantallenatori"
      header={<Breadcrumb items={[{ label: "Leghe", href: "/leghe" }, { label: "Fantallenatori" }]} />}
    >
      <ManagerDirectory
        leagueId={activeLeagueId}
        isDemoMode={isDemoMode}
        search={search}
      />
    </PageContainer>
  );
}
