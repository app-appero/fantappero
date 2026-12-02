import type { ReactNode } from "react";
import { ScrollView, StyleSheet, type AccessibilityRole } from "react-native";
import { theme } from "@fantappero/ui/theme";
import { scrollRowTouchStyles } from "../layout/touchTarget";

/**
 * Riga di filtri/tab che non va mai a capo: si scorre di lato.
 *
 * Area di tocco: `hitSlop` sui chip qui dentro non basta, perché il contenitore che scorre taglia i
 * tocchi fuori dal proprio bordo. Per questo il contenuto ha un padding verticale e il contenitore
 * un margine negativo uguale (`scrollRowTouchStyles`): l'aspetto e la spaziatura sono quelli di
 * prima, ma la zona che risponde arriva a 44 dp. `chipHeight` è l'altezza dei chip, se la si sa;
 * senza, si suppone il caso più basso (sempre ≥ 44 dp di tocco).
 */
export function HScroll({
  children,
  testID,
  accessibilityRole,
  chipHeight,
}: {
  children: ReactNode;
  testID?: string;
  accessibilityRole?: AccessibilityRole;
  /** Altezza visibile dei chip in dp (es. 37 per i chip di Turni). */
  chipHeight?: number;
}) {
  const touch = scrollRowTouchStyles(chipHeight);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={[styles.scroll, touch.scroll]}
      contentContainerStyle={[styles.content, touch.content]}
      testID={testID}
      accessibilityRole={accessibilityRole}
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  content: { flexDirection: "row", alignItems: "center", gap: theme.spacing.xs, paddingRight: theme.spacing.md },
});
