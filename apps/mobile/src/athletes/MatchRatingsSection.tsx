import type { AthleteCardMatchRating } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { MIN_TOUCH_TARGET_DP } from "../layout/touchTarget";
import { lazyStyles } from "../theme/lazyStyles";
import { MATCH_RATINGS_TEXTS, matchRatingsModel } from "./matchRatings";

const { colors, spacing, radius, typography } = theme;

/**
 * «Voti per partita» della scheda calciatore (1.6): data, voto e fantavoto di ogni partita, dalla
 * più recente. Le ultime 8 righe, poi «Mostra tutte». Senza voti la sezione non c'è. Regole e
 * testi in `matchRatings.ts` (uguali al sito).
 */
export function MatchRatingsSection({ ratings }: { ratings: readonly AthleteCardMatchRating[] | null | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const model = matchRatingsModel(ratings, { expanded });
  if (!model) {
    return null;
  }
  return (
    <View testID="athlete-card-match-ratings">
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {MATCH_RATINGS_TEXTS.title}
      </Text>
      <View style={styles.table}>
        <View style={styles.headRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={[styles.headText, styles.dateHead]}>{MATCH_RATINGS_TEXTS.dateHeader}</Text>
          <Text style={[styles.headText, styles.numberCol]}>{MATCH_RATINGS_TEXTS.ratingHeader}</Text>
          <Text style={[styles.headText, styles.numberCol]}>{MATCH_RATINGS_TEXTS.fantasyHeader}</Text>
        </View>
        {model.rows.map((row, index) => (
          <View
            key={row.key}
            style={[styles.row, index === model.rows.length - 1 ? styles.rowLast : null]}
            accessible
            accessibilityLabel={row.accessibilityLabel}
            testID="athlete-card-match-rating-row"
          >
            <View style={styles.dateCell}>
              <Text style={styles.dateText}>{row.dateText}</Text>
              {row.newFormula ? (
                <View style={styles.tag} testID="athlete-card-match-rating-new-formula">
                  <Text style={styles.tagText}>{MATCH_RATINGS_TEXTS.newFormulaLabel}</Text>
                </View>
              ) : null}
            </View>
            <Text style={[styles.valueText, styles.numberCol]}>{row.ratingText}</Text>
            <Text style={[styles.valueText, styles.numberCol]}>{row.fantasyText}</Text>
          </View>
        ))}
      </View>
      {model.showAllVisible ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={model.showAllA11yLabel}
          onPress={() => setExpanded(true)}
          style={styles.showAll}
          testID="athlete-card-match-ratings-show-all"
        >
          <Text style={styles.showAllText}>{MATCH_RATINGS_TEXTS.showAllLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    sectionTitle: {
      color: colors.foreground,
      fontWeight: "700",
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
    },
    table: {
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundSubtle,
      paddingHorizontal: spacing.sm,
    },
    headRow: {
      flexDirection: "row",
      alignItems: "center",
      columnGap: spacing.xs,
      paddingVertical: spacing.xs,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headText: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.xs,
      fontWeight: "600",
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      columnGap: spacing.xs,
      paddingVertical: spacing.xs,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    rowLast: {
      borderBottomWidth: 0,
    },
    dateHead: {
      flex: 1.4,
    },
    dateCell: {
      flex: 1.4,
      alignItems: "flex-start",
      gap: 2,
    },
    numberCol: {
      flex: 1,
      textAlign: "right",
    },
    dateText: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      fontVariant: ["tabular-nums"],
    },
    valueText: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    // Piccola etichetta sotto la data: testo e bordo dai colori del tema (chiaro e scuro).
    tag: {
      alignSelf: "flex-start",
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: radius.sm,
      borderWidth: 1,
      borderColor: colors.accentMuted,
    },
    tagText: {
      color: colors.accentMuted,
      fontSize: 11,
    },
    showAll: {
      minHeight: MIN_TOUCH_TARGET_DP,
      alignItems: "center",
      justifyContent: "center",
      marginTop: spacing.xs,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
    },
    showAllText: {
      color: colors.accent,
      fontWeight: "600",
      fontSize: typography.fontSize.sm,
    },
  }),
);
