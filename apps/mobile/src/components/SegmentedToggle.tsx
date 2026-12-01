import { lazyStyles } from "../theme/lazyStyles";
import { theme } from "@fantappero/ui/theme";
import { Pressable, StyleSheet, Text, View } from "react-native";

const { colors, spacing, typography, radius } = theme;

export type SegmentOption<T extends string> = { id: T; label: string };

/** Selettore a due o tre voci (es. Pagine · Lista), stile pillola come Campo/Affiancata. */
export function SegmentedToggle<T extends string>({
  options,
  activeId,
  onSelect,
  accessibilityLabel,
  testID = "segmented-toggle",
}: {
  options: readonly SegmentOption<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  return (
    <View
      style={styles.wrap}
      accessibilityRole="radiogroup"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      {options.map((option) => {
        const selected = option.id === activeId;
        return (
          <Pressable
            key={option.id}
            onPress={() => onSelect(option.id)}
            style={[styles.btn, selected ? styles.btnActive : null]}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            testID={`${testID}-${option.id}`}
          >
            <Text style={[styles.label, selected ? styles.labelActive : null]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    wrap: {
      flexDirection: "row",
      alignSelf: "flex-start",
      gap: 4,
      padding: 4,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.border,
    },
    btn: {
      minHeight: 40,
      paddingHorizontal: spacing.md,
      borderRadius: radius.pill,
      justifyContent: "center",
    },
    btnActive: { backgroundColor: colors.brand },
    label: { color: colors.foregroundMuted, fontSize: typography.fontSize.sm, fontWeight: "700" },
    labelActive: { color: colors.onBrand },
  }),
);
