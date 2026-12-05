import { initialRatingVariantCode, leagueBadgeUrl } from "@fantappero/contracts";
import { lazyStyles } from "../theme/lazyStyles";
import type { CompetitionSummary, RatingVariantList } from "@fantappero/contracts";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { switchTrackColors } from "../theme/switchColors";
import { useNavigation } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { AppTextInput as TextInput } from "../components/AppTextInput";
import { createLeague, fetchAvailableCompetitions, fetchCompetitions } from "../api/leagues";
import { fetchRatingVariants } from "../api/ratingVariants";
import { RatingVariantPicker } from "../components/RatingVariantPicker";
import { LeaguesBreadcrumb } from "../components/PageBreadcrumb";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { PageContainer } from "../layout/PageContainer";
import type { RootStackParamList } from "../navigation/types";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { AvatarImage } from "../components/AvatarImage";

const { colors, spacing, typography, radius } = theme;

/** Anno di avvio stagione corrente (API: singolo intero; UI: YYYY-YYYY+1). */
export function currentSeasonYear(now = new Date()): number {
  return now.getFullYear();
}

export function formatSeasonLabel(seasonYear: number): string {
  return `${seasonYear}-${seasonYear + 1}`;
}

/** Creazione lega privata in bozza (EP03-01). */
export function CreateLeagueScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { can, accessToken, registerLeague, refreshMemberships } = useAuthSession();
  const seasonYear = useMemo(() => currentSeasonYear(), []);
  const seasonLabel = useMemo(() => formatSeasonLabel(seasonYear), [seasonYear]);

  const [competitions, setCompetitions] = useState<CompetitionSummary[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  // Varianti del calcolo voti (dalla tabella del server). Se non si leggono, la lega nasce con la
  // variante di partenza scelta dal server e si può cambiare dopo in Amministrazione.
  const [variantList, setVariantList] = useState<RatingVariantList | null>(null);
  const [variantCode, setVariantCode] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const selectableCompetitions = competitions.filter((row) => row.selectable !== false);
  const selectedCount = selectableCompetitions.filter((row) => selected[row.id]).length;
  const allSelected = selectableCompetitions.length > 0 && selectedCount === selectableCompetitions.length;

  const loadCatalog = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!accessToken) {
        setCatalogError("Sessione non disponibile. Accedi di nuovo.");
        setLoadingCatalog(false);
        return;
      }
      if (!options?.silent) {
        setLoadingCatalog(true);
      }
      setCatalogError(null);
      try {
        let rows: CompetitionSummary[];
        try {
          rows = await fetchAvailableCompetitions(accessToken, seasonYear);
        } catch {
          rows = await fetchCompetitions(accessToken);
        }
        setCompetitions(rows);
        setSelected((current) => {
          const next = { ...current };
          for (const row of rows) {
            if (row.selectable === false) {
              delete next[row.id];
            }
          }
          return next;
        });
      } catch (error) {
        setCatalogError(getApiErrorMessage(error, "Impossibile caricare i campionati."));
      } finally {
        setLoadingCatalog(false);
      }
    },
    [accessToken, seasonYear],
  );

  const { refreshing, onRefresh } = useScreenData(loadCatalog);

  useEffect(() => {
    if (!accessToken) {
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
  }, [accessToken]);

  if (!can(["league:view"])) {
    return (
      <PageContainer title="Crea lega" header={<LeaguesBreadcrumb page="Crea lega" />} testID="screen-create-league">
        <UiStatePanel
          state="forbidden"
          title="Accesso negato"
          message="Non hai i permessi per creare una lega."
          testID="create-league-forbidden"
        />
      </PageContainer>
    );
  }

  function toggleCompetition(id: string) {
    if (competitions.find((row) => row.id === id)?.selectable === false) {
      return;
    }
    setSelected((current) => ({ ...current, [id]: !current[id] }));
  }

  function toggleSelectAll() {
    if (allSelected) {
      setSelected({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const row of selectableCompetitions) {
      next[row.id] = true;
    }
    setSelected(next);
  }

  async function handleSubmit() {
    setFormError(null);
    if (!name.trim()) {
      setFormError("Inserisci un nome per la lega.");
      return;
    }
    const selectedIds = competitions.filter((row) => selected[row.id]).map((row) => row.id);
    if (selectedIds.length < 3) {
      setFormError("Seleziona almeno 3 campionati.");
      return;
    }

    if (!accessToken) {
      setFormError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }

    setSubmitting(true);
    try {
      const created = await createLeague(accessToken, {
        name: name.trim(),
        seasonYear,
        competitionIds: selectedIds,
        ...(variantCode ? { ratingVariantCode: variantCode } : {}),
      });
      registerLeague({
        id: created.id,
        name: created.name,
        role: created.viewerRole === "league_admin" ? "league_admin" : "member",
        state: created.state,
        marketOpen: created.marketOpen,
      });
      try {
        await refreshMemberships();
      } catch {
        // Creazione già riuscita; registerLeague ha aggiornato lo stato locale.
      }
      navigation.replace("LeagueAdmin", { leagueId: created.id });
    } catch (error) {
      setFormError(getApiErrorMessage(error, "Impossibile creare la lega."));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <PageContainer
      title="Crea lega"
      header={<LeaguesBreadcrumb page="Crea lega" />}
      testID="screen-create-league"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      {loadingCatalog ? (
        <UiStatePanel
          state="loading"
          title="Caricamento campionati"
          message="Recupero del catalogo in corso…"
          testID="create-league-catalog-loading"
        />
      ) : null}
      {catalogError ? (
        <UiStatePanel
          state="error"
          title="Catalogo non disponibile"
          message={catalogError}
          testID="create-league-catalog-error"
        />
      ) : null}
      {formError ? (
        <UiStatePanel state="error" title="Errore" message={formError} testID="create-league-error" />
      ) : null}

      {!loadingCatalog && !catalogError ? (
        <View style={styles.section} testID="create-league-form">
          <Text style={styles.label}>Nome lega</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            style={styles.input}
            placeholder="Es. Lega degli amici"
            placeholderTextColor={colors.foregroundMuted}
            accessibilityLabel="Nome lega"
            testID="create-league-name"
          />

          <Text style={styles.label}>Stagione</Text>
          <View style={styles.seasonReadonly} testID="create-league-season">
            <Text style={styles.seasonReadonlyLabel}>{seasonLabel}</Text>
            <Text style={styles.seasonHint}>Stagione sportiva corrente</Text>
          </View>

          <View style={styles.competitionHeader}>
            <Text style={styles.label}>Campionati (minimo 3)</Text>
            <Pressable
              accessibilityRole="button"
              onPress={toggleSelectAll}
              testID="create-league-select-all"
              hitSlop={8}
            >
              <Text style={styles.selectAllLabel}>
                {allSelected ? "Deseleziona tutto" : "Seleziona tutto"}
              </Text>
            </Pressable>
          </View>
          <Text style={styles.competitionCount}>
            {selectedCount} di {selectableCompetitions.length} selezionati
          </Text>
          {competitions.map((competition) => {
            const isSelected = Boolean(selected[competition.id]);
            const blocked = competition.selectable === false;
            return (
              <Pressable
                key={competition.id}
                disabled={blocked}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: isSelected }}
                onPress={() => toggleCompetition(competition.id)}
                // Niente opacità sulla riga: «girone di ritorno già iniziato» scendeva a 2,2:1
                // (QA 19-20/11). Come sul web, il blocco si vede dall'interruttore disattivato.
                style={[styles.competitionRow, isSelected && styles.competitionRowSelected]}
                testID={`create-league-competition-${competition.id}`}
              >
                <Switch
                  value={isSelected}
                  disabled={blocked}
                  onValueChange={() => toggleCompetition(competition.id)}
                  trackColor={switchTrackColors(getActiveColorScheme(), colors, colors.accent)}
                  pointerEvents="none"
                />
                <AvatarImage uri={leagueBadgeUrl(competition.name)} size={30} />
                <View style={styles.competitionText}>
                  <Text style={styles.competitionLabel}>{competition.name}</Text>
                  <Text style={styles.competitionCountry}>
                    {blocked ? `${competition.country} · girone di ritorno già iniziato` : competition.country}
                  </Text>
                </View>
              </Pressable>
            );
          })}

          {variantList && variantList.variants.length > 0 ? (
            <>
              <Text style={styles.label}>Calcolo dei voti</Text>
              <RatingVariantPicker
                variants={variantList.variants}
                value={variantCode}
                onChange={setVariantCode}
                disabled={submitting}
                testIDPrefix="create-league-variant"
              />
            </>
          ) : null}

          <Pressable
            accessibilityRole="button"
            disabled={submitting}
            onPress={() => void handleSubmit()}
            style={[styles.primaryButton, submitting && styles.disabled]}
            testID="create-league-submit"
          >
            <Text style={styles.primaryButtonLabel}>
              {submitting ? "Creazione…" : "Crea lega privata"}
            </Text>
          </Pressable>
        </View>
      ) : null}
    </PageContainer>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  section: {
    gap: spacing.sm,
  },
  label: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
    marginTop: spacing.sm,
  },
  input: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.foreground,
    backgroundColor: colors.backgroundElevated,
  },
  seasonReadonly: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.backgroundElevated,
    gap: 2,
  },
  seasonReadonlyLabel: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.semibold,
  },
  seasonHint: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
  },
  competitionHeader: {
    marginTop: spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  selectAllLabel: {
    color: colors.accent,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
  },
  competitionCount: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
    marginBottom: spacing.xs,
  },
  competitionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    marginBottom: spacing.xs,
    minHeight: 48,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.backgroundElevated,
  },
  competitionRowSelected: {
    borderColor: colors.accent,
  },
  competitionText: {
    flexShrink: 1,
    gap: 2,
  },
  competitionLabel: {
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.semibold,
  },
  competitionCountry: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
  },
  primaryButton: {
    marginTop: spacing.md,
    minHeight: 44,
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    paddingVertical: spacing.md,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonLabel: {
    color: colors.onBrand,
    fontWeight: typography.fontWeight.semibold,
    fontSize: typography.fontSize.md,
  },
  footerActions: {
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  disabled: {
    opacity: 0.6,
  },
}));
