import type { RatingVariant } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { lazyStyles } from "../theme/lazyStyles";

const { colors, spacing, typography, radius } = theme;

type Props = {
  variants: readonly RatingVariant[];
  value: string | null;
  onChange: (code: string) => void;
  disabled?: boolean;
  /** Prefisso dei `testID` (es. «create-league-variant»). */
  testIDPrefix: string;
};

/**
 * Scelta della variante del calcolo voti: una riga per variante con nome e sintesi; la scelta
 * mostra spiegazione e «cosa cambia». Tutti i testi arrivano dalla tabella del server.
 */
export function RatingVariantPicker({ variants, value, onChange, disabled = false, testIDPrefix }: Props) {
  return (
    <View style={styles.group} accessibilityRole="radiogroup" testID={`${testIDPrefix}-picker`}>
      {variants.map((variant) => {
        const checked = variant.code === value;
        return (
          <View key={variant.code}>
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ checked, disabled }}
              accessibilityLabel={`${variant.name}. ${variant.summary}`}
              disabled={disabled}
              onPress={() => onChange(variant.code)}
              style={[styles.option, checked && styles.optionChecked]}
              testID={`${testIDPrefix}-option-${variant.code}`}
            >
              <View style={[styles.radio, checked && styles.radioChecked]}>
                {checked ? <View style={styles.radioDot} /> : null}
              </View>
              <View style={styles.optionText}>
                <Text style={styles.name}>{variant.name}</Text>
                <Text style={styles.summary}>{variant.summary}</Text>
              </View>
            </Pressable>
            {checked ? (
              <View style={styles.details} testID={`${testIDPrefix}-details-${variant.code}`}>
                <Text style={styles.body}>{variant.description}</Text>
                {variant.details.length > 0 ? (
                  <>
                    <Text style={styles.detailsTitle}>Cosa cambia</Text>
                    {variant.details.map((item) => (
                      <Text key={item} style={styles.body}>
                        {"•"} {item}
                      </Text>
                    ))}
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    group: { gap: spacing.sm },
    option: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: spacing.sm,
      minHeight: 48,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      backgroundColor: colors.backgroundElevated,
    },
    optionChecked: { borderColor: colors.accent },
    radio: {
      width: 22,
      height: 22,
      borderRadius: 11,
      borderWidth: 2,
      borderColor: colors.border,
      alignItems: "center",
      justifyContent: "center",
      marginTop: 2,
    },
    radioChecked: { borderColor: colors.accent },
    radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
    optionText: { flexShrink: 1, gap: 2 },
    name: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
    summary: { color: colors.foregroundMuted, fontSize: typography.fontSize.xs },
    details: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, gap: spacing.xs },
    detailsTitle: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
      marginTop: spacing.xs,
    },
    body: { color: colors.foreground, fontSize: typography.fontSize.sm },
  }),
);
