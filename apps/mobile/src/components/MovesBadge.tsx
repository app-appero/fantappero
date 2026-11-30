import { movesBadgeLabel, movesBadgeTone } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { lazyStyles } from "../theme/lazyStyles";

const { colors, spacing, radius } = theme;

/**
 * Mosse tattiche usate da un allenatore: pallini + «2/3». Solo informativo (non si tocca).
 * L'informazione non dipende dal colore: c'è sempre il numero e i pallini pieni.
 */
export function MovesBadge({
  used,
  max,
  variant = "dots",
  style,
}: {
  used: number;
  max: number;
  variant?: "dots" | "text";
  style?: StyleProp<ViewStyle>;
}) {
  const tone = movesBadgeTone(used, max);
  const bg = tone === "danger" ? colors.danger : tone === "warning" ? colors.warning : colors.border;
  const fg = tone === "danger" ? "#ffffff" : tone === "warning" ? "#06121f" : colors.foreground;
  return (
    <View
      style={[styles.badge, { backgroundColor: bg }, style]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={movesBadgeLabel(used, max)}
      testID="moves-badge"
    >
      {variant === "dots" ? (
        <View style={styles.dots} importantForAccessibility="no-hide-descendants">
          {Array.from({ length: max }, (_, index) => (
            <View
              key={index}
              style={[
                styles.dot,
                { borderColor: fg },
                index < used ? { backgroundColor: fg } : null,
              ]}
            />
          ))}
        </View>
      ) : null}
      <Text style={[styles.label, { color: fg }]} importantForAccessibility="no">
        {variant === "text" ? `Mosse ${used}/${max}` : `${used}/${max}`}
      </Text>
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    badge: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 6,
      paddingHorizontal: spacing.sm,
      paddingVertical: 2,
      borderRadius: radius.pill ?? 999,
    },
    dots: { flexDirection: "row", gap: 3 },
    dot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1.5 },
    label: { fontSize: 12, fontWeight: "700" },
  }),
);
