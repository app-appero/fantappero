import { AvatarInitials, Button, PageContainer, UiStatePanel } from "@fantappero/ui";
import { Breadcrumb } from "@fantappero/ui";
import { useAuth } from "../auth/AuthContext";
import { LEAGUE_PAGE_PATH } from "../components/PageBreadcrumbs";
import { leagueStateLabel } from "../leagues/leagueLabels";
import { Link, useNavigate } from "../router/simpleRouter";

/**
 * «Le mie leghe» (Stile n. 2): l'elenco vero delle leghe dell'utente, a cui porta «Leghe» nel
 * percorso in alto di ogni pagina. Chi amministra più leghe non finisce più in Amministrazione:
 * sceglie la lega da qui. Stesse schede e stessi pulsanti del resto del sito.
 */
export function MyLeaguesPage() {
  const { leagues, activeLeagueId, setActiveLeagueId, leaguesError } = useAuth();
  const navigate = useNavigate();

  function openLeague(leagueId: string) {
    setActiveLeagueId(leagueId);
    navigate(LEAGUE_PAGE_PATH);
  }

  return (
    <PageContainer title="Le mie leghe" header={<Breadcrumb items={[{ label: "Leghe" }]} />}>
      {leaguesError ? (
        <UiStatePanel state="error" title="Impossibile caricare le tue leghe" message={leaguesError} testId="my-leagues-error" />
      ) : null}
      {!leaguesError && leagues.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Non fai ancora parte di nessuna lega"
          message="Crea una lega o unisciti a una lega con il codice invito."
          testId="my-leagues-empty"
        />
      ) : null}
      {leagues.length > 0 ? (
        <ul className="fa-my-leagues" data-testid="my-leagues-list">
          {leagues.map((league) => {
            const isActive = league.id === activeLeagueId;
            return (
              <li key={league.id} className="fa-my-leagues__item" data-testid={`my-leagues-item-${league.id}`}>
                <AvatarInitials name={league.name} className="fa-my-leagues__avatar" />
                <div className="fa-my-leagues__text">
                  <strong className="fa-my-leagues__name">{league.name}</strong>
                  <span className="fa-my-leagues__meta">
                    {league.role === "league_admin" ? "Amministratore" : "Partecipante"}
                    {league.state ? ` · ${leagueStateLabel(league.state)}` : ""}
                    {isActive ? " · lega attiva" : ""}
                  </span>
                </div>
                <Button
                  type="button"
                  variant={isActive ? "secondary" : "primary"}
                  onClick={() => openLeague(league.id)}
                  data-testid={`my-leagues-open-${league.id}`}
                >
                  Entra
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="fa-my-leagues__actions">
        <Link to="/leghe/crea" className="fa-btn fa-btn--secondary" data-testid="my-leagues-create">
          Crea lega
        </Link>
        <Link to="/leghe/invito" className="fa-btn fa-btn--secondary" data-testid="my-leagues-join">
          Unisciti con codice
        </Link>
      </div>
    </PageContainer>
  );
}
