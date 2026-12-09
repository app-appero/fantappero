import {
  NO_LISTONE_PLACE_FILTERS,
  hasListonePlaceFilters,
  listonePlayerCountLabel,
  listoneQuotaNotice,
  normalizeListonePlaceFilters,
  playerAvatarUrl,
  roleQuotaBlockReason,
  roleQuotaBlockedLabel,
  roleQuotaCountLabel,
  rosterRoleQuota,
  sortBySeasonAverageDesc,
} from "@fantappero/contracts";
import type {
  FantasyRole,
  FantasyTeam,
  FantasyTeamSummary,
  LeagueListoneEntry,
  ListonePlaceFilters,
} from "@fantappero/contracts";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  PlayerPhotoBadge,
  Skeleton,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
  TabList,
  TabPanel,
  Tabs,
  UiStatePanel,
} from "@fantappero/ui";
import { AthleteName } from "../../athletes/AthleteCard";
import { useEffect, useMemo, useState } from "react";
import { AthleteMarketTags, MarketPriceHint } from "../../market/AthleteValueTags";
import { hasMarketData, manualPriceMinimum, marketValuePrefill } from "../../market/athleteValue";
import { ListoneFilterControls } from "./ListoneFilterControls";
import { RosterActionButton, RosterColLabel } from "./RosterActionButton";
import {
  LISTONE_PAGE_SIZE,
  ROLE_LABEL,
  ROLE_TABS,
  filterListone,
  roleBadgeVariant,
  type AthleteOwnership,
  type RoleTab,
} from "./rosterHelpers";

function ListoneAssignRow({
  entry,
  owner,
  canAssign,
  quotaReason,
  canRelease,
  adminBusy,
  showMarket,
  remainingCredits,
  priceMinimum,
  onReleaseAthlete,
  onAssignAthlete,
}: {
  entry: LeagueListoneEntry;
  owner: AthleteOwnership | undefined;
  canAssign: boolean;
  /** Ruolo al completo: il motivo (stesso testo dell'app), `null` se il ruolo ha posto. */
  quotaReason: string | null;
  canRelease: boolean;
  adminBusy: boolean;
  /** Colonna Valore e media (1.3): solo se il backend manda Valore o medie. */
  showMarket: boolean;
  /** Crediti rimasti della squadra a cui si assegna (`null` se non noti). */
  remainingCredits: number | null;
  /** Partecipante almeno 1, admin anche 0 (regole di oggi). */
  priceMinimum: number;
  onReleaseAthlete: (athleteId: string) => void | Promise<void>;
  onAssignAthlete: (athleteId: string, purchaseCredits: number) => void | Promise<void>;
}) {
  // Il prezzo parte dal Valore, o dai crediti rimasti se sono meno; senza Valore da 1, come
  // prima. Finché non lo tocchi segue Valore e crediti aggiornati; poi resta il tuo.
  const prefill = owner
    ? null
    : marketValuePrefill({ marketValue: entry.marketValue, remainingCredits, minimum: priceMinimum });
  const [editedDraft, setEditedDraft] = useState<string | null>(null);
  const draft = editedDraft ?? (prefill ? String(prefill.price) : "1");
  const parsed = Number.parseInt(draft, 10);
  const isValid = Number.isFinite(parsed) && parsed >= priceMinimum;
  const suggested = editedDraft === null && prefill !== null;

  return (
    <TableRow>
      <TableCell className="fa-roster-col fa-roster-col--name">
        <span className="fa-auction-player">
          {entry.athleteId ? (
            <PlayerPhotoBadge
              className="fa-auction-player__role"
              photoUrl={playerAvatarUrl(entry.athleteId, entry.clubName)}
              role={entry.effectiveRole}
            />
          ) : null}
          <AthleteName className="fa-auction-player__name" athleteId={entry.athleteId}>
            {entry.canonicalName}
          </AthleteName>
        </span>
      </TableCell>
      <TableCell className="fa-roster-col fa-roster-col--role">
        <Badge variant={roleBadgeVariant(entry.effectiveRole)}>{entry.effectiveRole}</Badge>
        <span className="fa-roster-role-label"> {ROLE_LABEL[entry.effectiveRole]}</span>
      </TableCell>
      <TableCell className="fa-roster-col fa-roster-col--club">{entry.clubName ?? "—"}</TableCell>
      <TableCell className="fa-roster-col fa-roster-col--status">
        {owner ? (
          <Badge variant="warning">
            <RosterColLabel full={`In rosa: ${owner.teamName}`} short={owner.teamName} />
          </Badge>
        ) : (
          <Badge variant="success">Libero</Badge>
        )}
      </TableCell>
      {showMarket ? (
        <TableCell
          className="fa-roster-col fa-roster-col--value"
          data-testid={`roster-admin-listone-value-${entry.athleteId}`}
        >
          <AthleteMarketTags marketValue={entry.marketValue} seasonAverage={entry.seasonAverage} />
          {prefill?.notice ? (
            <span
              className="fa-market-hint fa-market-hint--row"
              data-testid={`roster-admin-listone-capped-${entry.athleteId}`}
            >
              {prefill.notice}
            </span>
          ) : null}
        </TableCell>
      ) : null}
      <TableCell className="fa-roster-col fa-roster-col--price">
        {!owner ? (
          <Input
            className={
              suggested
                ? "fa-roster-price-input fa-roster-price-input--suggested"
                : "fa-roster-price-input"
            }
            type="number"
            min={priceMinimum}
            aria-label={`Prezzo acquisto ${entry.canonicalName}`}
            value={draft}
            disabled={adminBusy || !canAssign}
            onChange={(event) => setEditedDraft(event.target.value)}
            data-testid={`roster-admin-listone-price-${entry.athleteId}`}
          />
        ) : (
          "—"
        )}
      </TableCell>
      <TableCell className="fa-roster-col fa-roster-col--action">
        {owner && canRelease ? (
          <RosterActionButton
            action="release"
            disabled={adminBusy}
            testId={`roster-admin-release-${entry.athleteId}`}
            label={`Rimuovi ${entry.canonicalName}`}
            onClick={() => void onReleaseAthlete(entry.athleteId)}
          />
        ) : !owner ? (
          <RosterActionButton
            action="assign"
            disabled={adminBusy || !canAssign || !isValid}
            testId={`roster-admin-assign-${entry.athleteId}`}
            label={
              quotaReason
                ? roleQuotaBlockedLabel(entry.canonicalName, quotaReason)
                : `Assegna ${entry.canonicalName}`
            }
            title={quotaReason ?? undefined}
            onClick={() => void onAssignAthlete(entry.athleteId, parsed)}
          />
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function ListoneTable({
  tabValue,
  rows,
  ownership,
  canReleaseAthlete,
  emptySlotsCount,
  quotaReasonByRole,
  adminBusy,
  listoneQuery,
  onlyFree,
  sortByAverage,
  placeKey,
  showMarket,
  remainingCredits,
  priceMinimum,
  onReleaseAthlete,
  onAssignAthlete,
}: {
  tabValue: RoleTab;
  rows: LeagueListoneEntry[];
  ownership: Map<string, AthleteOwnership>;
  canReleaseAthlete: (ownerTeamId: string) => boolean;
  emptySlotsCount: number;
  quotaReasonByRole: Record<FantasyRole, string | null>;
  adminBusy: boolean;
  listoneQuery: string;
  onlyFree: boolean;
  /** «Ordina per media»: cambiando l'ordine si torna a pagina 1. */
  sortByAverage: boolean;
  /** Campionato e squadra scelti: cambiandoli si torna a pagina 1, come con testo e ruolo. */
  placeKey: string;
  showMarket: boolean;
  remainingCredits: number | null;
  priceMinimum: number;
  onReleaseAthlete: (athleteId: string) => void | Promise<void>;
  onAssignAthlete: (athleteId: string, purchaseCredits: number) => void | Promise<void>;
}) {
  const [page, setPage] = useState(0);
  const availabilityKey = listoneQuery.trim() ? "search" : onlyFree ? "free" : "all";
  useEffect(() => {
    setPage(0);
  }, [listoneQuery, tabValue, availabilityKey, placeKey, sortByAverage]);
  const pageCount = Math.max(1, Math.ceil(rows.length / LISTONE_PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pagedRows = rows.slice(
    safePage * LISTONE_PAGE_SIZE,
    safePage * LISTONE_PAGE_SIZE + LISTONE_PAGE_SIZE,
  );

  return (
    <>
      <Table
        compact
        className={
          showMarket
            ? "fa-roster-table fa-roster-table--listone fa-roster-table--with-value"
            : "fa-roster-table fa-roster-table--listone"
        }
        data-testid={`roster-admin-listone-table-${tabValue}`}
      >
        <TableHead>
          <TableRow>
            <TableHeaderCell className="fa-roster-col fa-roster-col--name">
              <RosterColLabel full="Calciatore" short="Nome" />
            </TableHeaderCell>
            <TableHeaderCell className="fa-roster-col fa-roster-col--role">
              <RosterColLabel full="Ruolo" short="" />
            </TableHeaderCell>
            <TableHeaderCell className="fa-roster-col fa-roster-col--club">Club</TableHeaderCell>
            <TableHeaderCell className="fa-roster-col fa-roster-col--status">Stato</TableHeaderCell>
            {showMarket ? (
              <TableHeaderCell className="fa-roster-col fa-roster-col--value">
                <RosterColLabel full="Valore e media" short="Valore" />
              </TableHeaderCell>
            ) : null}
            <TableHeaderCell className="fa-roster-col fa-roster-col--price">
              <RosterColLabel full="Prezzo acquisto" short="Cr" />
            </TableHeaderCell>
            <TableHeaderCell className="fa-roster-col fa-roster-col--action">
              <RosterColLabel full="Azione" short="" />
            </TableHeaderCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {pagedRows.map((entry) => {
            const owner = ownership.get(entry.athleteId);
            const quotaReason = owner ? null : (quotaReasonByRole[entry.effectiveRole] ?? null);
            const canAssign = !owner && emptySlotsCount > 0 && !quotaReason;
            const canRelease = owner ? canReleaseAthlete(owner.teamId) : false;
            return (
              <ListoneAssignRow
                key={entry.athleteId}
                entry={entry}
                owner={owner}
                canAssign={canAssign}
                quotaReason={quotaReason}
                canRelease={canRelease}
                adminBusy={adminBusy}
                showMarket={showMarket}
                remainingCredits={remainingCredits}
                priceMinimum={priceMinimum}
                onReleaseAthlete={onReleaseAthlete}
                onAssignAthlete={onAssignAthlete}
              />
            );
          })}
        </TableBody>
      </Table>
      {pageCount > 1 ? (
        <div
          className="fa-roster-role-section__pagination"
          data-testid={`roster-admin-listone-pagination-${tabValue}`}
        >
          <Button
            type="button"
            variant="ghost"
            disabled={safePage === 0}
            onClick={() => setPage((current) => Math.max(0, current - 1))}
          >
            Precedente
          </Button>
          <span>
            Pagina {safePage + 1} di {pageCount} · {rows.length} calciatori
          </span>
          <Button
            type="button"
            variant="ghost"
            disabled={safePage >= pageCount - 1}
            onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
          >
            Successiva
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function RosterAdminManualCard({
  isAdmin,
  adminLoadError,
  adminLoading = false,
  leagueTeams,
  targetTeam,
  ownTeamId = null,
  emptySlotsCount,
  adminMessage,
  adminError,
  listone,
  listoneQuery,
  onListoneQueryChange,
  roleTab,
  onRoleTabChange,
  ownership,
  canReleaseAthlete,
  adminBusy,
  remainingCredits = null,
  onReleaseAthlete,
  onAssignAthlete,
  onRetryLoad,
}: {
  isAdmin: boolean;
  adminLoadError: string | null;
  /**
   * Listone e squadre stanno arrivando dal server. Finché mancano, la scheda è «in caricamento»
   * (spinner e righe fantasma) e NON dice «Nessuna squadra» né «Listone vuoto»: non sono vuoti,
   * non sono ancora arrivati (verifica grafica 2/12, voce 48).
   */
  adminLoading?: boolean;
  /** «Riprova» dopo un errore di caricamento: rilancia il caricamento di listone e squadre. */
  onRetryLoad?: () => void;
  leagueTeams: FantasyTeamSummary[];
  targetTeam: FantasyTeam | null;
  /** Squadra di chi guarda: se l'admin assegna a un'altra, gli avvisi di quota la nominano. */
  ownTeamId?: string | null;
  emptySlotsCount: number;
  adminMessage: string | null;
  adminError: string | null;
  listone: LeagueListoneEntry[];
  listoneQuery: string;
  onListoneQueryChange: (value: string) => void;
  roleTab: RoleTab;
  onRoleTabChange: (value: RoleTab) => void;
  ownership: Map<string, AthleteOwnership>;
  canReleaseAthlete: (ownerTeamId: string) => boolean;
  adminBusy: boolean;
  /**
   * Crediti rimasti della squadra a cui si assegna (1.3): il prezzo parte dal Valore, ma non
   * oltre questi crediti. `null` se non noti.
   */
  remainingCredits?: number | null;
  onReleaseAthlete: (athleteId: string) => void | Promise<void>;
  onAssignAthlete: (athleteId: string, purchaseCredits: number) => void | Promise<void>;
}) {
  const [onlyFree, setOnlyFree] = useState(false);
  // «Ordina per media» (Rosario, 22-23/11): prima le medie della stagione in corso, poi quelle
  // della scorsa, ognuna dalla più alta; chi non ha media in fondo (contracts).
  const [sortByAverage, setSortByAverage] = useState(false);
  const showMarket = useMemo(() => hasMarketData(listone), [listone]);
  const priceMinimum = manualPriceMinimum(isAdmin);
  const [chosenPlace, setChosenPlace] = useState<ListonePlaceFilters>(NO_LISTONE_PLACE_FILTERS);
  // Un listone ricaricato può non avere più il campionato o la squadra scelti: si torna a «tutti».
  const place = useMemo(
    () => normalizeListonePlaceFilters(listone, chosenPlace),
    [listone, chosenPlace],
  );
  const placeKey = `${place.competitionId ?? ""}|${place.clubId ?? ""}`;
  const placeActive = hasListonePlaceFilters(place);
  const ownedAthleteIds = new Set(ownership.keys());
  const rowsByTab = new Map(
    ROLE_TABS.map((tab) => {
      const rows = filterListone(listone, tab.value, listoneQuery, onlyFree, ownedAthleteIds, place);
      return [tab.value, sortByAverage ? sortBySeasonAverageDesc(rows) : rows] as const;
    }),
  );
  // Quota per ruolo della squadra a cui si assegna: stessa regola del server (contracts).
  const quota = useMemo(() => rosterRoleQuota(targetTeam), [targetTeam]);
  const quotaContext = {
    emptySlotsCount,
    teamName: isAdmin && targetTeam && targetTeam.id !== ownTeamId ? targetTeam.name : null,
  };
  const quotaReasonByRole: Record<FantasyRole, string | null> = {
    P: roleQuotaBlockReason(quota, "P", quotaContext),
    D: roleQuotaBlockReason(quota, "D", quotaContext),
    C: roleQuotaBlockReason(quota, "C", quotaContext),
    A: roleQuotaBlockReason(quota, "A", quotaContext),
  };
  return (
    <Card data-testid="roster-admin-manual">
      <CardHeader>
        <div className="fa-auction-listone__header">
          <div>
            <h2 className="fa-auction-listone__title">Inserimento manuale rose</h2>
            <p className="fa-auction-listone__subtitle">
              {isAdmin
                ? "Assegna o rimuovi calciatori dal listone sulla squadra target selezionata sopra."
                : "Assegna o rimuovi calciatori dal listone sulla tua rosa."}
            </p>
          </div>
        </div>
      </CardHeader>
      <CardBody>
        {adminLoadError ? (
          // Con l'errore solo il messaggio e «Riprova»: «Listone vuoto» e «Nessuna squadra» dicevano il
          // contrario (verifica grafica 1/12), perché i dati non sono arrivati, non mancano.
          <>
            <UiStatePanel
              state="error"
              title="Caricamento non riuscito"
              message={adminLoadError}
              testId="roster-admin-manual-error"
            />
            {onRetryLoad ? (
              <Button type="button" variant="secondary" onClick={onRetryLoad} data-testid="roster-admin-manual-retry">
                Riprova
              </Button>
            ) : null}
          </>
        ) : adminLoading && (listone.length === 0 || (isAdmin && leagueTeams.length === 0)) ? (
          // Prima arrivo dei dati: un riquadro «in caricamento» con righe fantasma. Se i dati ci sono già
          // (si sta solo rileggendo dopo un'operazione) la scheda resta com'è, senza lampeggiare.
          <div data-testid="roster-admin-manual-loading-wrap">
            <UiStatePanel
              state="loading"
              title="Caricamento listone"
              message="Recupero le squadre e i calciatori…"
              testId="roster-admin-manual-loading"
            />
            <div className="fa-roster-listone__skeleton" aria-hidden="true" data-testid="roster-admin-manual-skeleton">
              {[0, 1, 2].map((row) => (
                <Skeleton key={row} variant="text" height={44} />
              ))}
            </div>
          </div>
        ) : isAdmin && leagueTeams.length === 0 ? (
          <UiStatePanel
            state="empty"
            title="Nessuna squadra"
            message="Assicura prima le squadre dei partecipanti."
            testId="roster-admin-manual-empty"
          />
        ) : !isAdmin && !targetTeam ? (
          <UiStatePanel
            state="empty"
            title="Nessuna squadra"
            message="La tua rosa non è ancora disponibile."
            testId="roster-admin-manual-empty"
          />
        ) : (
          <>
            {targetTeam ? (
              <p data-testid="roster-admin-team-summary">
                {targetTeam.name}: {targetTeam.filledSlots}/{targetTeam.rosterSize} slot ·{" "}
                {emptySlotsCount} liberi
              </p>
            ) : null}

            {adminMessage ? (
              <UiStatePanel
                state="success"
                title="Operazione riuscita"
                message={adminMessage}
                testId="roster-admin-ok"
              />
            ) : null}
            {adminError ? (
              <UiStatePanel
                state="error"
                title="Operazione non riuscita"
                message={adminError}
                testId="roster-admin-assign-error"
              />
            ) : null}

            {listone.length === 0 ? (
              <UiStatePanel
                state="empty"
                title="Listone vuoto"
                message="Il listone ufficiale non è ancora disponibile. Verrà popolato dagli operatori della piattaforma."
                testId="roster-admin-listone-empty"
              />
            ) : (
              <>
                <div className="fa-roster-listone__search">
                  <Input
                    label="Cerca calciatore"
                    name="roster-listone-query"
                    value={listoneQuery}
                    placeholder="Nome o club…"
                    onChange={(event) => onListoneQueryChange(event.target.value)}
                    data-testid="roster-admin-listone-search"
                  />
                  <ListoneFilterControls
                    listone={listone}
                    place={place}
                    onChange={setChosenPlace}
                    onResetAll={() => {
                      // «Solo disponibili» resta com'è (Rosario, 22/11); l'ordine torna quello di prima.
                      setSortByAverage(false);
                      onRoleTabChange("all");
                    }}
                  />
                  <div className="fa-listone-filters__free-row">
                    <div className="fa-listone-filters__checks">
                      <label className="fa-roster-listone__free">
                        <input
                          type="checkbox"
                          checked={onlyFree}
                          onChange={(event) => setOnlyFree(event.target.checked)}
                          data-testid="roster-listone-only-free"
                        />
                        Solo disponibili
                      </label>
                      <label className="fa-roster-listone__free">
                        <input
                          type="checkbox"
                          checked={sortByAverage}
                          onChange={(event) => setSortByAverage(event.target.checked)}
                          data-testid="roster-listone-sort-average"
                        />
                        Ordina per media
                      </label>
                    </div>
                    <span className="fa-listone-filters__count" data-testid="roster-listone-count">
                      {listonePlayerCountLabel(rowsByTab.get(roleTab)?.length ?? 0)}
                    </span>
                  </div>
                  {showMarket ? (
                    <MarketPriceHint testId="roster-listone-value-hint">
                      Il prezzo parte dal Valore: puoi cambiarlo prima di assegnare.
                    </MarketPriceHint>
                  ) : null}
                </div>
                <Tabs
                  value={roleTab}
                  onValueChange={(value) => onRoleTabChange(value as RoleTab)}
                  aria-label="Filtra listone per ruolo"
                >
                  <TabList>
                    {ROLE_TABS.map((tab) => {
                      const stat = tab.value === "all" ? null : quota?.roles[tab.value];
                      return (
                        <Tab key={tab.value} value={tab.value}>
                          {tab.label}
                          {stat ? (
                            <span
                              className={`fa-roster-quota-tab__count${stat.full ? " fa-roster-quota-tab__count--full" : ""}`}
                              data-testid={`roster-admin-quota-count-${tab.value}`}
                            >
                              {" "}
                              {roleQuotaCountLabel(stat)}
                            </span>
                          ) : null}
                        </Tab>
                      );
                    })}
                  </TabList>
                  {ROLE_TABS.map((tab) => {
                    const rows = rowsByTab.get(tab.value) ?? [];
                    const quotaNotice = listoneQuotaNotice(quota, tab.value, quotaContext);
                    return (
                      <TabPanel key={tab.value} value={tab.value}>
                        {quotaNotice ? (
                          <p
                            className="fa-roster-quota-notice"
                            role="status"
                            data-testid={`roster-admin-quota-notice-${tab.value}`}
                          >
                            {quotaNotice}
                          </p>
                        ) : null}
                        {rows.length === 0 ? (
                          <UiStatePanel
                            state="empty"
                            title="Nessun calciatore"
                            message={
                              listoneQuery.trim()
                                ? "Nessun risultato per la ricerca corrente."
                                : placeActive
                                  ? "Nessun calciatore con i filtri scelti."
                                  : onlyFree
                                    ? "Nessun calciatore libero."
                                    : tab.value === "all"
                                      ? "Il listone è vuoto."
                                      : `Nessun ${ROLE_LABEL[tab.value as FantasyRole].toLowerCase()} nel listone.`
                            }
                            testId={`roster-admin-listone-empty-${tab.value}`}
                          />
                        ) : (
                          <ListoneTable
                            tabValue={tab.value}
                            rows={rows}
                            ownership={ownership}
                            canReleaseAthlete={canReleaseAthlete}
                            emptySlotsCount={emptySlotsCount}
                            quotaReasonByRole={quotaReasonByRole}
                            adminBusy={adminBusy}
                            listoneQuery={listoneQuery}
                            onlyFree={onlyFree}
                            sortByAverage={sortByAverage}
                            placeKey={placeKey}
                            showMarket={showMarket}
                            remainingCredits={remainingCredits}
                            priceMinimum={priceMinimum}
                            onReleaseAthlete={onReleaseAthlete}
                            onAssignAthlete={onAssignAthlete}
                          />
                        )}
                      </TabPanel>
                    );
                  })}
                </Tabs>
              </>
            )}
          </>
        )}
      </CardBody>
    </Card>
  );
}
