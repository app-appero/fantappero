import { lazyStyles } from "../../theme/lazyStyles";
import { GradientFill } from "../../components/GradientFill";
import { HScroll } from "../../components/HScroll";
import type {
  AdminListoneEntry,
  AdminListoneProviderRolesResult,
  FantasyRole,
  ListoneRefreshMode,
} from "@fantappero/contracts";
import {
  LISTONE_REFRESH_BUTTON_LABEL,
  LISTONE_ROLES_KEPT_MESSAGE,
  listoneRefreshSummary,
  listoneRolesAppliedMessage,
  providerPositionLabel,
} from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AppTextInput as TextInput } from "../../components/AppTextInput";
import { useListoneRefresh } from "../../admin/ListoneRefreshContext";
import { fetchAdminListone } from "../../api/admin";
import { ApiError } from "../../api/client";
import { adminUiStyles as styles } from "../../admin/adminUiStyles";
import { StatusBadge } from "../../components/StatusBadge";
import { UiStatePanel } from "../../components/UiStatePanel";
import { AthleteName } from "../../athletes/AthleteCard";
import { PageContainer } from "../../layout/PageContainer";
import { foldSearchText } from "../roster/listoneFilter";
import { getApiErrorMessage, useAuthSession } from "../../session/DemoSessionContext";
import { AdminMarketValueDetailCard } from "./AdminMarketValueDetailCard";
import {
  ListoneRefreshChoiceModal,
  ListoneRolePreviewCard,
  ListoneRoleRestoreCard,
} from "./AdminListoneRoles";
import { AdminSeasonHistoryCard } from "./AdminSeasonHistoryCard";
import { HIT_SLOP_CHIP } from "../../layout/touchTarget";

const { colors } = theme;

type RoleTab = "all" | FantasyRole;

const ROLE_TABS: Array<{ value: RoleTab; label: string }> = [
  { value: "all", label: "Tutti" },
  { value: "P", label: "Portieri" },
  { value: "D", label: "Difensori" },
  { value: "C", label: "Centrocampisti" },
  { value: "A", label: "Attaccanti" },
];

const ROLE_LABEL: Record<FantasyRole, string> = {
  P: "Portiere",
  D: "Difensore",
  C: "Centrocampista",
  A: "Attaccante",
};

function roleBadgeColor(role: FantasyRole): string {
  if (role === "P") {
    return colors.success;
  }
  if (role === "D") {
    return colors.warning;
  }
  if (role === "C") {
    return colors.accent;
  }
  return colors.danger;
}

function filterEntries(
  entries: AdminListoneEntry[],
  tab: RoleTab,
  query: string,
): AdminListoneEntry[] {
  const normalized = foldSearchText(query);
  return entries.filter((entry) => {
    if (tab !== "all" && entry.officialRole !== tab) {
      return false;
    }
    if (!normalized) {
      return true;
    }
    const haystack = foldSearchText(`${entry.canonicalName} ${entry.clubName ?? ""}`);
    return haystack.includes(normalized);
  });
}

const CURRENT_YEAR = new Date().getFullYear();

// The global listone can hold thousands of athletes across every
// competition. This screen scrolls inside a plain ScrollView (no
// FlatList/virtualization available here — see
// apps/mobile/src/screens/roster/RosterAdminManualCard.tsx for the same
// constraint), so mounting every row as a native View at once gets the app
// killed for excessive memory use on a real device. Paginate client-side
// instead of rendering everything.
const LISTONE_PAGE_SIZE = 20;

/** Listone ufficiale globale — mobile port of `apps/web/src/pages/AdminListonePage.tsx` (EP11-05). */
export function AdminListoneScreen() {
  const { accessToken } = useAuthSession();

  const [seasonYear, setSeasonYear] = useState(String(CURRENT_YEAR));
  const [entries, setEntries] = useState<AdminListoneEntry[]>([]);
  const [activeTab, setActiveTab] = useState<RoleTab>("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { refreshing: refreshingListone, progress: refreshProgress, startRefresh } =
    useListoneRefresh();
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshSuccess, setRefreshSuccess] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // «Aggiorna listone dal provider» apre prima la scelta (1.5): niente parte da solo.
  const [refreshModalOpen, setRefreshModalOpen] = useState(false);
  const [refreshMode, setRefreshMode] = useState<ListoneRefreshMode>("keep_roles");
  const [rolePreview, setRolePreview] = useState<AdminListoneProviderRolesResult | null>(null);

  const load = useCallback(
    async (options?: { silent?: boolean }) => {
      const year = Number(seasonYear);
      if (!Number.isInteger(year) || year < 2000) {
        setError("Inserisci un anno stagione valido.");
        setLoading(false);
        return;
      }
      if (!options?.silent) {
        setLoading(true);
      }
      setError(null);
      if (!accessToken) {
        setError("Sessione non disponibile. Accedi di nuovo.");
        setLoading(false);
        return;
      }
      try {
        setEntries(await fetchAdminListone(accessToken, year));
      } catch (loadError) {
        if (loadError instanceof ApiError && loadError.status === 403) {
          setError("Non hai i permessi per consultare il listone.");
        } else {
          setError(getApiErrorMessage(loadError, "Impossibile caricare il listone."));
        }
        setEntries([]);
      } finally {
        setLoading(false);
      }
    },
    [accessToken, seasonYear],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await load({ silent: true });
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  function openRefreshModal() {
    setRefreshMode("keep_roles");
    setRefreshModalOpen(true);
  }

  async function onRefreshListone(mode: ListoneRefreshMode) {
    setRefreshModalOpen(false);
    const year = Number(seasonYear);
    if (!Number.isInteger(year) || year < 2000) {
      setRefreshError("Inserisci un anno stagione valido.");
      return;
    }
    if (!accessToken) {
      setRefreshError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    const updateRoles = mode === "update_roles";
    setRefreshError(null);
    setRefreshSuccess(null);
    setRolePreview(null);
    try {
      const result = await startRefresh(accessToken, year, { updateRoles });
      const { counters } = result;
      setRefreshSuccess(
        listoneRefreshSummary(
          result.message,
          counters.listoneCreated,
          counters.listoneUpdated,
          updateRoles ? 0 : (counters.roleChangesSkipped ?? 0),
        ),
      );
      if (updateRoles && result.roleChanges && result.roleChanges.counts.changes > 0) {
        setRolePreview(result.roleChanges);
      }
      await load();
    } catch (refreshErr) {
      setRefreshError(getApiErrorMessage(refreshErr, "Aggiornamento listone non riuscito."));
    }
  }

  function onRolePreviewDone(applied: AdminListoneProviderRolesResult | null) {
    setRolePreview(null);
    if (applied === null) {
      setRefreshSuccess(LISTONE_ROLES_KEPT_MESSAGE);
      return;
    }
    setRefreshSuccess(listoneRolesAppliedMessage(applied.counts));
    void load({ silent: true });
  }

  const visibleEntries = useMemo(
    () => filterEntries(entries, activeTab, query),
    [activeTab, entries, query],
  );
  useEffect(() => {
    setPage(1);
  }, [activeTab, query, entries]);
  const pageCount = Math.max(1, Math.ceil(visibleEntries.length / LISTONE_PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pagedEntries = visibleEntries.slice(
    (safePage - 1) * LISTONE_PAGE_SIZE,
    safePage * LISTONE_PAGE_SIZE,
  );

  return (
    <PageContainer
      title="Listone ufficiale"
      testID="screen-admin-listone"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      {/* Stesso ordine del sito (1.5): prima il listone, poi storico, Valore e ripristino ruoli. */}
      <View style={styles.section} testID="admin-listone-card">
        <View style={seasonStyles.row}>
          <View style={seasonStyles.field}>
            <Text style={styles.meta}>Stagione</Text>
            <TextInput
              style={styles.input}
              value={seasonYear}
              onChangeText={setSeasonYear}
              keyboardType="numeric"
              testID="admin-listone-season-year"
            />
          </View>
          <Pressable
            style={[styles.button, seasonStyles.button, refreshingListone && styles.disabled]}
            disabled={refreshingListone}
            onPress={openRefreshModal}
            testID="admin-listone-refresh"
          >
            <Text style={styles.buttonLabel}>{LISTONE_REFRESH_BUTTON_LABEL}</Text>
          </Pressable>
        </View>

        {refreshingListone ? (
          <UiStatePanel
            state="loading"
            title="Aggiornamento in corso"
            message={
              refreshProgress
                ? `${refreshProgress.message} (${refreshProgress.percent}%)`
                : "Avvio in corso…"
            }
            testID="admin-listone-refresh-progress"
          />
        ) : null}
        {!refreshingListone && refreshError ? (
          <UiStatePanel
            state="error"
            title="Aggiornamento non riuscito"
            message={refreshError}
            testID="admin-listone-refresh-error"
          />
        ) : null}
        {!refreshingListone && refreshSuccess ? (
          <UiStatePanel
            state="success"
            title="Listone aggiornato"
            message={refreshSuccess}
            testID="admin-listone-refresh-success"
          />
        ) : null}

        {loading ? (
          <UiStatePanel
            state="loading"
            title="Caricamento listone"
            message="Recupero calciatori e ruoli…"
            testID="admin-listone-loading"
          />
        ) : null}
        {!loading && error ? (
          <UiStatePanel
            state={error.includes("permessi") ? "forbidden" : "error"}
            title="Listone non disponibile"
            message={error}
            testID="admin-listone-error"
          />
        ) : null}

        {!loading && !error && entries.length === 0 ? (
          <UiStatePanel
            state="empty"
            title="Nessun calciatore"
            message="Il listone è vuoto per questa stagione. Aggiornalo dal provider."
            testID="admin-listone-empty-all"
          />
        ) : null}

        {!loading && !error && entries.length > 0 ? (
          <View>
            <TextInput
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              placeholder="Cerca per nome o club…"
              autoCapitalize="none"
              autoCorrect={false}
              testID="admin-listone-search"
            />

            <HScroll testID="admin-listone-tabs">
              {ROLE_TABS.map((tab) => (
                <Pressable
                  hitSlop={HIT_SLOP_CHIP}
                  key={tab.value}
                  style={[styles.chip, activeTab === tab.value && styles.chipActive]}
                  onPress={() => setActiveTab(tab.value)}
                  testID={`admin-listone-tab-${tab.value}`}
                >
                  {activeTab === tab.value ? <GradientFill /> : null}
                  <Text
                    style={[
                      styles.chipLabel,
                      activeTab === tab.value && styles.chipLabelActive,
                    ]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              ))}
            </HScroll>

            {visibleEntries.length === 0 ? (
              <UiStatePanel
                state="empty"
                title="Nessun calciatore"
                message={
                  query.trim()
                    ? "Nessun risultato per la ricerca corrente."
                    : "Nessun calciatore in questo ruolo."
                }
                testID={`admin-listone-empty-${activeTab}`}
              />
            ) : (
              <View testID={`admin-listone-table-${activeTab}`}>
                {pagedEntries.map((entry) => (
                  <View key={entry.athleteId} style={styles.listRow}>
                    <View style={styles.identityRow}>
                      <AthleteName athleteId={entry.athleteId} style={styles.name} numberOfLines={1}>
                        {entry.canonicalName}
                      </AthleteName>
                      <StatusBadge
                        label={entry.officialRole}
                        color={roleBadgeColor(entry.officialRole)}
                        textColor={colors.accentContrast}
                      />
                    </View>
                    <Text style={styles.meta}>{ROLE_LABEL[entry.officialRole]}</Text>
                    <Text style={styles.meta}>Club: {entry.clubName ?? "—"}</Text>
                    <Text style={styles.meta}>
                      Posizione del fornitore: {entry.providerPositionRaw ? providerPositionLabel(entry.providerPositionRaw) : "—"}
                    </Text>
                  </View>
                ))}
                {pageCount > 1 ? (
                  <View style={styles.rowActions} testID="admin-listone-pagination">
                    <Pressable
                      hitSlop={HIT_SLOP_CHIP}
                      style={[styles.secondaryButton, safePage <= 1 && styles.disabled]}
                      disabled={safePage <= 1}
                      onPress={() => setPage((current) => Math.max(1, current - 1))}
                      testID="admin-listone-prev-page"
                    >
                      <Text style={styles.secondaryButtonLabel}>Precedente</Text>
                    </Pressable>
                    <Text style={styles.meta}>
                      Pagina {safePage} di {pageCount} ({visibleEntries.length} calciatori)
                    </Text>
                    <Pressable
                      hitSlop={HIT_SLOP_CHIP}
                      style={[styles.secondaryButton, safePage >= pageCount && styles.disabled]}
                      disabled={safePage >= pageCount}
                      onPress={() => setPage((current) => Math.min(pageCount, current + 1))}
                      testID="admin-listone-next-page"
                    >
                      <Text style={styles.secondaryButtonLabel}>Successiva</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            )}
          </View>
        ) : null}
      </View>
      {rolePreview ? (
        <ListoneRolePreviewCard
          preview={rolePreview}
          accessToken={accessToken}
          onDone={onRolePreviewDone}
        />
      ) : null}
      <ListoneRefreshChoiceModal
        visible={refreshModalOpen}
        mode={refreshMode}
        onModeChange={setRefreshMode}
        onCancel={() => setRefreshModalOpen(false)}
        onStart={(mode) => void onRefreshListone(mode)}
      />
      <AdminSeasonHistoryCard />
      {/* 1.4: come si arriva al Valore di un calciatore (cerca nel listone caricato qui sopra). */}
      <AdminMarketValueDetailCard
        entries={entries}
        seasonYear={
          Number.isInteger(Number(seasonYear)) && Number(seasonYear) >= 2000 ? Number(seasonYear) : null
        }
      />
      <ListoneRoleRestoreCard
        seasonYear={Number.isInteger(Number(seasonYear)) ? Number(seasonYear) : null}
        accessToken={accessToken}
        onRestored={() => void load({ silent: true })}
      />
    </PageContainer>
  );
}

const seasonStyles = lazyStyles(() => StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: theme.spacing.sm,
  },
  field: {
    width: 88,
    flexGrow: 0,
    flexShrink: 0,
    gap: theme.spacing.xs,
  },
  button: {
    justifyContent: "center",
    minHeight: 44,
    flexGrow: 0,
    flexShrink: 1,
  },
}));
