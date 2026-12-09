import { lazyStyles } from "../theme/lazyStyles";
import { InitialsAvatar } from "../components/InitialsAvatar";
import { cardShape } from "../theme/cardStyle";
import { formatFantasyPoints } from "@fantappero/contracts";
import type { FantasyCoachProfile } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useNavigation, useRoute, type RouteProp } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { fetchCoachProfile } from "../api/managerInvites";
import { AvatarWithFallback } from "../components/AvatarWithFallback";
import { LeagueBreadcrumb } from "../components/PageBreadcrumb";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { PageContainer } from "../layout/PageContainer";
import { visibleCoachEmail } from "../leagues/coachEmail";
import type { RootStackParamList } from "../navigation/types";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { resolveAvatarUrl } from "../utils/avatar";

const { colors, spacing, typography, radius } = theme;

/** Profilo storico limitato di un fantallenatore — porting mobile di CoachProfilePage (EP13-P06). */
export function CoachProfileScreen() {
  const route = useRoute<RouteProp<RootStackParamList, "CoachProfile">>();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { accessToken, activeLeagueId } = useAuthSession();
  const userId = route.params.userId;
  const leagueId = route.params.leagueId ?? activeLeagueId;

  const [profile, setProfile] = useState<FantasyCoachProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!leagueId) {
      setLoading(false);
      setLoadError("Seleziona una lega amministrata per consultare il profilo.");
      return;
    }
    if (!accessToken) {
      setLoading(false);
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      setProfile(await fetchCoachProfile(accessToken, leagueId, userId));
    } catch (error) {
      setLoadError(getApiErrorMessage(error, "Impossibile caricare il profilo."));
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, [accessToken, leagueId, userId]);

  const { refreshing, onRefresh } = useScreenData(load);

  const avatarSrc = profile ? resolveAvatarUrl(profile.avatarUrl) : null;
  // Arriva solo all'admin della lega e all'operatore: per gli altri è null.
  const email = profile ? visibleCoachEmail(profile) : null;

  return (
    <PageContainer
      title={profile?.nickname?.trim() || profile?.displayName || "Profilo fantallenatore"}
      header={
        <LeagueBreadcrumb
          trail={[
            route.params.from === "classifica"
              ? { label: "Classifica", target: "standings" }
              : { label: "Fantallenatori", target: "manager-directory" },
            { label: profile?.displayName ?? "Profilo" },
          ]}
        />
      }
      testID="screen-coach-profile"
      refreshing={refreshing}
      onRefresh={onRefresh}
    >
      {loading ? (
        <UiStatePanel
          state="loading"
          title="Caricamento profilo"
          message="Recupero dei dati in corso…"
          testID="coach-profile-loading"
        />
      ) : null}

      {!loading && loadError ? (
        <UiStatePanel
          state="error"
          title="Profilo non disponibile"
          message={loadError}
          testID="coach-profile-error"
        />
      ) : null}

      {!loading && !loadError && profile ? (
        <View style={styles.card} testID="coach-profile">
          <View style={styles.header}>
            {/* Se la foto non si carica (es. 404) restano le iniziali, non un cerchio vuoto. */}
            <AvatarWithFallback
              src={avatarSrc}
              style={styles.avatarImage}
              fallback={
                <InitialsAvatar name={profile.displayName} size={56} />
              }
            />
            <View style={styles.headerText}>
              <Text style={styles.name}>{profile.nickname?.trim() || profile.displayName}</Text>
              {profile.nickname?.trim() ? (
                <Text style={styles.realName}>{profile.displayName}</Text>
              ) : null}
              {email ? (
                <Text style={styles.realName} testID="coach-profile-email">
                  {email}
                </Text>
              ) : null}
              <View style={styles.badgeRow}>
                <View style={styles.badge}>
                  <Text style={styles.badgeLabel}>
                    {profile.userType === "ai" ? "IA" : "Manuale"}
                  </Text>
                </View>
                <View style={[styles.badge, profile.availableForInvites && styles.badgeSuccess]}>
                  <Text style={styles.badgeLabel}>
                    {profile.availableForInvites ? "Disponibile" : "Non disponibile"}
                  </Text>
                </View>
                {profile.memberSince ? (
                  <Text style={styles.meta}>iscritto da {profile.memberSince}</Text>
                ) : null}
              </View>
            </View>
          </View>

          <Text style={styles.summary} testID="coach-profile-summary">
            {profile.historySummary}
          </Text>

          {profile.placements.length === 0 ? (
            <Text style={styles.meta} testID="coach-profile-empty">
              Nessuna lega conclusa: questo fantallenatore non ha ancora uno storico.
            </Text>
          ) : (
            <View testID="coach-profile-placements">
              {profile.placements.map((item) => (
                <Text
                  key={`${item.seasonYear}-${item.position}-${item.participantCount}`}
                  style={styles.placementRow}
                >
                  {item.seasonYear}: {item.position}º su {item.participantCount} ·{" "}
                  {item.played} partite · {item.points} punti ·{" "}
                  {formatFantasyPoints(item.fantasyPoints)} fantapunti
                </Text>
              ))}
            </View>
          )}

          <Text style={styles.hint}>
            Lo storico mostra solo leghe concluse. I nomi delle leghe non sono visibili.
          </Text>

          <Pressable
            accessibilityRole="button"
            onPress={() => navigation.goBack()}
            style={styles.button}
            testID="coach-profile-close"
          >
            <Text style={styles.buttonLabel}>Torna alla directory</Text>
          </Pressable>
        </View>
      ) : null}
    </PageContainer>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  card: {
    gap: spacing.sm,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    padding: spacing.lg,
    ...cardShape(),
    borderWidth: 2,
    borderColor: colors.accentSecondary,
    backgroundColor: colors.backgroundElevated,
  },
  avatarImage: {
    width: 56,
    height: 56,
    borderRadius: 28,
  },
  headerText: {
    flex: 1,
    gap: spacing.xs,
  },
  realName: { color: colors.foregroundMuted, fontSize: typography.fontSize.sm },
  name: {
    color: colors.foreground,
    fontSize: typography.fontSize.xl,
    fontWeight: "800",
    fontStyle: "italic",
    textTransform: "uppercase",
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: spacing.xs,
  },
  badge: {
    backgroundColor: colors.backgroundElevated,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
  },
  badgeSuccess: {
    borderColor: colors.success,
  },
  badgeLabel: {
    fontSize: typography.fontSize.xs,
    fontWeight: typography.fontWeight.semibold,
    color: colors.foreground,
  },
  meta: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  summary: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.semibold,
  },
  placementRow: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
    marginTop: spacing.xs,
  },
  hint: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.xs,
  },
  button: {
    justifyContent: "center",
    minHeight: 44,
    marginTop: spacing.sm,
    alignSelf: "flex-start",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  buttonLabel: {
    color: colors.foreground,
    fontWeight: typography.fontWeight.semibold,
  },
}));
