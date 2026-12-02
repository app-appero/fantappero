import { CommonActions, useNavigation } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { theme } from "@fantappero/ui/theme";
import { Fragment, useCallback } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  BREADCRUMB_ROW_HEIGHT_DP,
  adminBreadcrumbItems,
  breadcrumbHitSlop,
  breadcrumbIsLink,
  breadcrumbTargetRoute,
  crumbShrink,
  leagueBreadcrumbItems,
  leaguesBreadcrumbItems,
  type BreadcrumbTarget,
  type PageCrumb,
} from "../navigation/pageBreadcrumb";
import type { RootStackParamList } from "../navigation/types";
import { useAuthSession } from "../session/DemoSessionContext";
import { lazyStyles } from "../theme/lazyStyles";

const { colors, spacing, typography } = theme;

/**
 * Percorso in alto («dove sono», scelta di stile 2): «Leghe › nome lega › pagina», «Operazioni ›
 * pagina», come sul sito. Le voci prima dell'ultima si toccano (area di tocco di 44 dp con
 * `hitSlop`, la riga resta bassa); la pagina corrente è l'ultima e non si tocca. Su schermi stretti
 * la riga non va a capo: il nome della lega (e, se serve, le altre voci) si accorcia con i puntini.
 */
export function PageBreadcrumb({ items }: { items: readonly PageCrumb[] }) {
  const open = useBreadcrumbNavigation();
  if (items.length === 0) {
    return null;
  }
  return (
    <View style={styles.row} testID="page-breadcrumb">
      {items.map((item, index) => {
        const last = index === items.length - 1;
        const shrink = crumbShrink(index, items.length);
        return (
          <Fragment key={`${item.label}-${index}`}>
            {breadcrumbIsLink(items, index) ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={`Vai a ${item.label}`}
                hitSlop={breadcrumbHitSlop()}
                onPress={() => open(item.target!)}
                style={[styles.crumb, { flexShrink: shrink }]}
                testID={`page-breadcrumb-link-${index}`}
              >
                <Text style={styles.link} numberOfLines={1} ellipsizeMode="tail">
                  {item.label}
                </Text>
              </Pressable>
            ) : (
              <View style={[styles.crumb, { flexShrink: shrink }]}>
                <Text
                  style={last ? styles.current : styles.link}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  accessibilityLabel={last ? `Pagina corrente: ${item.label}` : undefined}
                  testID={last ? "page-breadcrumb-current" : undefined}
                >
                  {item.label}
                </Text>
              </View>
            )}
            {!last ? (
              <Text
                style={styles.separator}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                ›
              </Text>
            ) : null}
          </Fragment>
        );
      })}
    </View>
  );
}

/** Percorso di una pagina di una lega: «Leghe › nome lega › pagina» (come `LeagueBreadcrumb` del sito). */
export function LeagueBreadcrumb({
  trail = [],
  leagueName,
}: {
  /** Le voci dopo il nome della lega (l'ultima è la pagina corrente, senza tocco). */
  trail?: readonly PageCrumb[];
  /** Nome della lega, se la pagina lo conosce meglio della lega attiva. */
  leagueName?: string | null;
}) {
  const { activeLeague } = useAuthSession();
  return <PageBreadcrumb items={leagueBreadcrumbItems(leagueName ?? activeLeague?.name ?? null, trail)} />;
}

/** Pagina senza lega: «Leghe › pagina» (Crea lega, Inviti ricevuti, Invito). */
export function LeaguesBreadcrumb({ page }: { page: string }) {
  return <PageBreadcrumb items={leaguesBreadcrumbItems(page)} />;
}

/** Pannello operatore: «Operazioni › pagina». */
export function AdminBreadcrumb({ page, current = false }: { page: string; current?: boolean }) {
  return <PageBreadcrumb items={adminBreadcrumbItems(page, { current })} />;
}

/**
 * Cosa fa il tocco su una voce: porta a una schermata già aperta (tornando indietro) oppure la apre.
 * «Leghe» → «Le mie leghe»; il nome della lega → Home lega della lega attiva.
 */
function useBreadcrumbNavigation(): (target: BreadcrumbTarget) => void {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return useCallback(
    (target: BreadcrumbTarget) => {
      const route = breadcrumbTargetRoute(target);
      // `pop: true`: se la schermata è già aperta sotto questa ci si torna (niente pila che cresce a
      // ogni tocco), altrimenti si apre sopra. Il comando risale da solo dalle schede ai navigatori sopra.
      navigation.dispatch(CommonActions.navigate(route.name, route.params, { pop: true }));
    },
    [navigation],
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    // Una sola riga, mai a capo: il nome lungo della lega si accorcia con i puntini.
    row: {
      flexDirection: "row",
      alignItems: "center",
      flexWrap: "nowrap",
      minWidth: 0,
    },
    crumb: {
      minHeight: BREADCRUMB_ROW_HEIGHT_DP,
      minWidth: 0,
      justifyContent: "center",
    },
    link: {
      color: colors.accent,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
    current: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
    separator: {
      color: colors.foregroundSubtle,
      fontSize: typography.fontSize.sm,
      paddingHorizontal: spacing.sm,
      flexShrink: 0,
    },
  }),
);
