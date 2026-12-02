import { MOVED_FIXTURES_TEXTS } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { StyleSheet, Text, View } from "react-native";
import { lazyStyles } from "../theme/lazyStyles";

const { colors, spacing, radius } = theme;

/**
 * Avviso ai membri in Formazione e Turni (1.6): alcune partite del turno sono state spostate e
 * l'admin della lega sta decidendo cosa fare. Stesso aspetto degli altri avvisi della Formazione
 * (bordo arancio, testo normale). Il testo è quello del patto dei dati.
 */
export function MovedFixturesNotice({ testID = "moved-fixtures-notice" }: { testID?: string }) {
  return (
    <View style={styles.notice} testID={testID}>
      <Text style={styles.text} testID={`${testID}-text`}>
        {MOVED_FIXTURES_TEXTS.memberNotice}
      </Text>
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    notice: {
      borderWidth: 1,
      borderColor: colors.warning,
      borderRadius: radius.md,
      padding: spacing.sm,
      overflow: "hidden",
    },
    text: { color: colors.foreground },
  }),
);
