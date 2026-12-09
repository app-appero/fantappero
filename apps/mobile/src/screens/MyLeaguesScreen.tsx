import { theme } from "@fantappero/ui/theme";
import { useNavigation } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { AppButton } from "../components/AppButton";
import { InitialsAvatar } from "../components/InitialsAvatar";
import { PageBreadcrumb } from "../components/PageBreadcrumb";
import { UiStatePanel } from "../components/UiStatePanel";
import { PageContainer } from "../layout/PageContainer";
import { leagueStateLabel } from "../leagues/leagueLabels";
import { MY_LEAGUES_TITLE } from "../navigation/pageBreadcrumb";
import type { RootStackParamList } from "../navigation/types";
import { useAuthSession } from "../session/DemoSessionContext";
import { cardShape } from "../theme/cardStyle";
import { lazyStyles } from "../theme/lazyStyles";

const { colors, spacing, typography } = theme;

/**
 * «Le mie leghe» (scelta di stile 2): l'elenco vero delle leghe dell'utente, a cui porta «Leghe» nel
 * percorso in alto di ogni pagina; stessa pagina e stessi testi del sito (`MyLeaguesPage`). Chi
 * amministra più leghe sceglie da qui la lega e entra nella sua Home lega.
 */
export function MyLeaguesScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { leagues, activeLeagueId, setActiveLeagueId } = useAuthSession();
  // Telefoni stretti (360 dp): il pulsante «Entra» va sotto il nome, che altrimenti si spezzava a metà
  // parola quando non ha spazi (10.14, es. «QA-2026-11-19-01 / 53-B»). Soglia 380: i telefoni da
  // 390–393 dp restano com'erano (prova sull'emulatore del 8/12 con soglia 400: «Entra» scendeva anche lì).
  const compact = useWindowDimensions().width < 380;

  function openLeague(leagueId: string) {
    setActiveLeagueId(leagueId);
    navigation.navigate("LeagueHome", { leagueId });
  }

  return (
    <PageContainer
      title={MY_LEAGUES_TITLE}
      header={<PageBreadcrumb items={[{ label: "Leghe" }]} />}
      testID="screen-my-leagues"
    >
      {leagues.length === 0 ? (
        <UiStatePanel
          state="empty"
          title="Non fai ancora parte di nessuna lega"
          message="Crea una lega o unisciti a una lega con il codice invito."
          testID="my-leagues-empty"
        />
      ) : (
        <View style={styles.list} testID="my-leagues-list">
          {leagues.map((league) => {
            const isActive = league.id === activeLeagueId;
            return (
              <View
                key={league.id}
                style={[styles.card, compact && styles.cardCompact]}
                testID={`my-leagues-item-${league.id}`}
              >
                <View style={[styles.cardMain, !compact && styles.cardMainWide]}>
                  <InitialsAvatar name={league.name} size={44} />
                  <View style={styles.text}>
                    <Text style={styles.name} numberOfLines={2}>
                      {league.name}
                    </Text>
                    <Text style={styles.meta}>
                      {league.role === "league_admin" ? "Amministratore" : "Partecipante"}
                      {league.state ? ` · ${leagueStateLabel(league.state)}` : ""}
                      {isActive ? " · lega attiva" : ""}
                    </Text>
                  </View>
                </View>
                <AppButton
                  label="Entra"
                  accessibilityLabel={`Entra in ${league.name}`}
                  variant={isActive ? "secondary" : "primary"}
                  onPress={() => openLeague(league.id)}
                  testID={`my-leagues-open-${league.id}`}
                />
              </View>
            );
          })}
        </View>
      )}
      <View style={styles.actions}>
        <AppButton
          label="Crea lega"
          variant="secondary"
          onPress={() => navigation.navigate("CreateLeague")}
          testID="my-leagues-create"
          style={styles.action}
        />
        <AppButton
          label="Unisciti con codice"
          variant="secondary"
          onPress={() => navigation.navigate("JoinLeague")}
          testID="my-leagues-join"
          style={styles.action}
        />
      </View>
    </PageContainer>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    list: { gap: spacing.sm },
    card: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      ...cardShape(),
      backgroundColor: colors.backgroundElevated,
    },
    cardCompact: { flexDirection: "column", alignItems: "stretch" },
    cardMain: { flexDirection: "row", alignItems: "center", gap: spacing.md, minWidth: 0 },
    cardMainWide: { flex: 1 },
    text: { flex: 1, minWidth: 0, gap: 2 },
    name: {
      color: colors.foreground,
      fontSize: typography.fontSize.md,
      fontWeight: typography.fontWeight.semibold,
    },
    meta: { color: colors.foregroundMuted, fontSize: typography.fontSize.sm },
    actions: { gap: spacing.sm },
    action: { alignSelf: "stretch" },
  }),
);
