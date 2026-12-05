import { initialRatingVariantCode, leagueBadgeUrl } from "@fantappero/contracts";
import type {
  CompetitionSummary,
  LeagueDetail,
  LeagueRules,
  RatingVariantList,
} from "@fantappero/contracts";
import {
  Breadcrumb,
  Button,
  Input,
  PageContainer,
  UiStatePanel,
} from "@fantappero/ui";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createLeague, fetchAvailableCompetitions, fetchCompetitions } from "../api/leagues";
import { fetchRatingVariants } from "../api/ratingVariants";
import { RatingVariantPicker } from "../components/RatingVariantPicker";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { ManagerDirectory } from "../components/ManagerDirectory";
import { loadStoredSession } from "../auth/sessionStorage";
import { Link, useLocation } from "../router/simpleRouter";
import { parseWireframeStateFromSearch } from "../wireframes/useWireframeState";

const DEMO_COMPETITIONS: CompetitionSummary[] = [
  { id: "demo-39", providerId: 39, name: "Premier League", country: "England" },
  { id: "demo-140", providerId: 140, name: "La Liga", country: "Spain" },
  { id: "demo-135", providerId: 135, name: "Serie A", country: "Italy" },
  { id: "demo-78", providerId: 78, name: "Bundesliga", country: "Germany" },
  { id: "demo-61", providerId: 61, name: "Ligue 1", country: "France" },
];

/** Anno di avvio stagione corrente (API: singolo intero; UI: YYYY-YYYY+1). */
export function currentSeasonYear(now = new Date()): number {
  return now.getFullYear();
}

export function formatSeasonLabel(seasonYear: number): string {
  return `${seasonYear}-${seasonYear + 1}`;
}

const DEMO_CREATED_RULES: LeagueRules = {
  presetName: "standard",
  participantCount: 8,
  participantMin: 4,
  participantMax: 10,
  roster: {
    rosterSize: 35,
    goalkeepers: 3,
    defenders: 11,
    midfielders: 11,
    forwards: 10,
  },
  totalCredits: 1000,
  minFixturesPerRound: 25,
  turnCoverageThreshold: 0.75,
  lineupLockMarginMinutes: 15,
  minutesThreshold: 15,
  voluntaryReleaseRefundPercent: 50,
  leagueExitRefundPercent: 100,
  maxActiveTradeProposalsPerTeam: 10,
  options: {
    allowTrades: true,
    allowManualInvites: true,
    requireTradeApproval: false,
  },
};

function buildDemoCreatedLeague(
  name: string,
  seasonYear: number,
  competitions: CompetitionSummary[],
): LeagueDetail {
  return {
    id: "demo-created-league",
    name,
    seasonYear,
    state: "draft",
    viewerRole: "league_admin",
    marketOpen: true,
    competitions,
    rules: DEMO_CREATED_RULES,
  };
}

type CreateLeagueSuccessProps = {
  league: LeagueDetail;
  isDemoMode: boolean;
  search: string;
};

/** Schermata post-creazione: conferma + inviti facoltativi, pensata anche per viewport stretti. */
export function CreateLeagueSuccess({ league, isDemoMode, search }: CreateLeagueSuccessProps) {
  return (
    <PageContainer
      className="fa-create-league-success"
      density="compact"
      title="Lega creata"
      header={
        <Breadcrumb
          items={[
            { label: "Leghe", href: "/leghe" },
            { label: "Crea lega" },
          ]}
        />
      }
    >
      <UiStatePanel
        state="success"
        title="Fase 1 completata: lega salvata"
        message={`«${league.name}» è pronta per la configurazione. Sei amministratore della lega.`}
        testId="create-league-success"
      />
      <ManagerDirectory
        leagueId={league.id}
        isDemoMode={isDemoMode}
        search={search}
        title="Invita fantallenatori"
        compact
        memberCount={1}
        participantCount={league.rules?.participantCount ?? null}
      />
      <p className="fa-create-league-success__hint">
        Fase 2 facoltativa: puoi invitare ora o farlo dopo dalla tab Invitati.
      </p>
      <div className="fa-create-league-success__actions">
        <Link to={`/lega/amministrazione${search}`}>
          <Button variant="primary" data-testid="create-league-go-admin">
            Configura la lega
          </Button>
        </Link>
        <Link to={`/leghe${search}`}>
          <Button type="button" variant="ghost" data-testid="create-league-done">
            Più tardi
          </Button>
        </Link>
      </div>
    </PageContainer>
  );
}

/** Configurazione iniziale di una lega privata in bozza (EP03-01). */
export function CreateLeaguePage() {
  const { isDemoMode, registerLeague } = useAuth();
  const { search } = useLocation();
  const demoState = isDemoMode ? parseWireframeStateFromSearch(search) : null;
  const seasonYear = useMemo(() => currentSeasonYear(), []);
  const seasonLabel = useMemo(() => formatSeasonLabel(seasonYear), [seasonYear]);

  const [competitions, setCompetitions] = useState<CompetitionSummary[]>(() =>
    isDemoMode && demoState !== "empty" ? DEMO_COMPETITIONS : [],
  );
  const [loadingCatalog, setLoadingCatalog] = useState(() =>
    isDemoMode ? demoState === "loading" : true,
  );
  const [catalogError, setCatalogError] = useState<string | null>(() =>
    isDemoMode && demoState === "error" ? "Impossibile caricare i campionati (demo)." : null,
  );

  // Varianti del calcolo voti (dalla tabella del server). Se non si leggono, la lega nasce con la
  // variante di partenza scelta dal server e si può cambiare dopo in Amministrazione.
  const [variantList, setVariantList] = useState<RatingVariantList | null>(null);
  const [variantCode, setVariantCode] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [createdLeague, setCreatedLeague] = useState<LeagueDetail | null>(null);
  const allSelected =
    competitions.filter((row) => row.selectable !== false).length > 0 &&
    selectedIds.size === competitions.filter((row) => row.selectable !== false).length;

  const loadCatalog = useCallback(async () => {
    if (isDemoMode) {
      if (demoState === "loading") {
        setLoadingCatalog(true);
        setCatalogError(null);
        setCompetitions([]);
        return;
      }
      if (demoState === "error") {
        setLoadingCatalog(false);
        setCatalogError("Impossibile caricare i campionati (demo).");
        setCompetitions([]);
        return;
      }
      if (demoState === "empty") {
        setLoadingCatalog(false);
        setCatalogError(null);
        setCompetitions([]);
        return;
      }
      setCompetitions(DEMO_COMPETITIONS);
      setLoadingCatalog(false);
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setCatalogError("Sessione non disponibile. Accedi di nuovo.");
      setLoadingCatalog(false);
      return;
    }

    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      let rows: CompetitionSummary[];
      try {
        rows = await fetchAvailableCompetitions(stored.accessToken, seasonYear);
      } catch {
        rows = await fetchCompetitions(stored.accessToken);
      }
      setCompetitions(rows);
      setSelectedIds((current) => {
        const blocked = new Set(rows.filter((row) => row.selectable === false).map((row) => row.id));
        return new Set([...current].filter((id) => !blocked.has(id)));
      });
    } catch (error) {
      setCatalogError(getApiErrorMessage(error, "Impossibile caricare i campionati."));
    } finally {
      setLoadingCatalog(false);
    }
  }, [demoState, isDemoMode, seasonYear]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    const accessToken = loadStoredSession()?.accessToken;
    if (isDemoMode || !accessToken) {
      return;
    }
    let cancelled = false;
    fetchRatingVariants(accessToken)
      .then((list) => {
        if (cancelled) {
          return;
        }
        setVariantList(list);
        setVariantCode((current) => current ?? initialRatingVariantCode(list));
      })
      .catch(() => {
        // Senza elenco la lega nasce con la variante di partenza del server.
      });
    return () => {
      cancelled = true;
    };
  }, [isDemoMode]);

  const selectableCompetitions = competitions.filter((row) => row.selectable !== false);

  function toggleCompetition(competitionId: string) {
    if (competitions.find((row) => row.id === competitionId)?.selectable === false) {
      return;
    }
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(competitionId)) {
        next.delete(competitionId);
      } else {
        next.add(competitionId);
      }
      return next;
    });
  }

  function toggleSelectAll() {
    setSelectedIds((current) => {
      if (selectableCompetitions.length > 0 && current.size === selectableCompetitions.length) {
        return new Set();
      }
      return new Set(selectableCompetitions.map((row) => row.id));
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    if (!name.trim()) {
      setFormError("Inserisci un nome per la lega.");
      return;
    }
    if (selectedIds.size < 3) {
      setFormError("Seleziona almeno 3 campionati.");
      return;
    }

    if (isDemoMode) {
      registerLeague({
        id: "demo-created-league",
        name: name.trim(),
        role: "league_admin",
        marketOpen: true,
      });
      setCreatedLeague(
        buildDemoCreatedLeague(
          name.trim(),
          seasonYear,
          competitions.filter((row) => selectedIds.has(row.id)),
        ),
      );
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setFormError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }

    setSubmitting(true);
    try {
      const created = await createLeague(stored.accessToken, {
        name: name.trim(),
        seasonYear,
        competitionIds: [...selectedIds],
        ...(variantCode ? { ratingVariantCode: variantCode } : {}),
      });
      registerLeague({
        id: created.id,
        name: created.name,
        role: created.viewerRole === "league_admin" ? "league_admin" : "member",
        marketOpen: created.marketOpen,
      });
      setCreatedLeague(created);
    } catch (error) {
      setFormError(getApiErrorMessage(error, "Impossibile creare la lega."));
    } finally {
      setSubmitting(false);
    }
  }

  if (createdLeague) {
    return (
      <CreateLeagueSuccess league={createdLeague} isDemoMode={isDemoMode} search={search} />
    );
  }

  return (
    <PageContainer
      className="fa-create-league-page"
      density="compact"
      title="Crea lega"
      header={
        <Breadcrumb
          items={[
            { label: "Leghe", href: "/leghe" },
            { label: "Crea lega" },
          ]}
        />
      }
    >
      {loadingCatalog ? (
        <UiStatePanel
          state="loading"
          title="Caricamento campionati"
          message="Recupero del catalogo MVP in corso…"
          testId="create-league-loading"
        />
      ) : null}

      {!loadingCatalog && catalogError ? (
        <UiStatePanel
          state="error"
          title="Errore di caricamento"
          message={catalogError}
          testId="create-league-catalog-error"
        />
      ) : null}

      {!loadingCatalog && !catalogError && competitions.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Nessun campionato disponibile"
          message="Il catalogo campionati non è al momento disponibile."
          testId="create-league-empty"
        />
      ) : null}

      {!loadingCatalog && !catalogError && competitions.length > 0 ? (
        <form data-testid="create-league-form" onSubmit={(event) => void handleSubmit(event)}>
          <Input
            label="Nome lega"
            name="league-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            required
          />
          <Input
            label="Stagione"
            name="season-year"
            value={seasonLabel}
            readOnly
            hint="La lega viene creata per la stagione sportiva corrente."
            data-testid="create-league-season"
          />

          <fieldset className="fa-competition-picker" data-testid="create-league-competitions">
            <legend className="fa-competition-picker__legend">Campionati (minimo 3)</legend>
            <div className="fa-competition-picker__toolbar">
              <p className="fa-competition-picker__count" aria-live="polite">
                {selectedIds.size} di {competitions.length} selezionati
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={toggleSelectAll}
                data-testid="create-league-select-all"
              >
                {allSelected ? "Deseleziona tutto" : "Seleziona tutto"}
              </Button>
            </div>
            <ul className="fa-competition-picker__list">
              {competitions.map((competition) => {
                const checked = selectedIds.has(competition.id);
                return (
                  <li key={competition.id}>
                    <label
                      className={
                        checked
                          ? "fa-competition-picker__option fa-competition-picker__option--checked"
                          : "fa-competition-picker__option"
                      }
                    >
                      <input
                        type="checkbox"
                        name="competition"
                        value={competition.id}
                        checked={checked}
                        disabled={competition.selectable === false}
                        onChange={() => toggleCompetition(competition.id)}
                      />
                      <img className="fa-league-badge" src={leagueBadgeUrl(competition.name)} alt="" aria-hidden="true" />
                      <span className="fa-competition-picker__label">
                        <span className="fa-competition-picker__name">{competition.name}</span>
                        <span className="fa-competition-picker__country">
                          {competition.selectable === false
                            ? `${competition.country} · girone di ritorno già iniziato`
                            : competition.country}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>

          {variantList && variantList.variants.length > 0 ? (
            <RatingVariantPicker
              variants={variantList.variants}
              value={variantCode}
              onChange={setVariantCode}
              disabled={submitting}
              testIdPrefix="create-league-variant"
              legend="Calcolo dei voti"
            />
          ) : null}

          {formError ? (
            <UiStatePanel
              state="error"
              title="Impossibile creare la lega"
              message={formError}
              testId="create-league-error"
            />
          ) : null}

          <div className="fa-create-league-page__actions">
            <Button
              type="submit"
              variant="primary"
              disabled={submitting}
              data-testid="create-league-submit"
            >
              {submitting ? "Creazione in corso…" : "Crea lega privata"}
            </Button>
            <Link to="/leghe">
              <Button type="button" variant="ghost">
                Annulla
              </Button>
            </Link>
          </div>
        </form>
      ) : null}

      {!loadingCatalog && catalogError ? (
        <Button variant="ghost" onClick={() => void loadCatalog()} data-testid="create-league-retry">
          Ricarica campionati
        </Button>
      ) : null}
    </PageContainer>
  );
}
