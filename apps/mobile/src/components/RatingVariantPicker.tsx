import type { RatingVariant } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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
 * Scelta della variante del calcolo voti: una riga per variante con nome e sintesi; spiegazione e
 * «cosa cambia» stanno in una finestra che si apre dal tastino «i» (Rosario, 5/12: la descrizione
 * sotto la scelta occupava troppo spazio). Tutti i testi arrivano dalla tabella del server.
 */
export function RatingVariantPicker({ variants, value, onChange, disabled = false, testIDPrefix }: Props) {
  const [infoCode, setInfoCode] = useState<string | null>(null);
  const infoVariant = variants.find((variant) => variant.code === infoCode) ?? null;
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Informazioni su ${variant.name}`}
              onPress={() => setInfoCode(variant.code)}
              style={styles.infoButton}
              testID={`${testIDPrefix}-info-${variant.code}`}
            >
              <View style={styles.infoCircle}>
                <Text style={styles.infoGlyph}>i</Text>
              </View>
            </Pressable>
          </View>
        );
      })}
      <Modal
        transparent
        animationType="fade"
        visible={infoVariant !== null}
        onRequestClose={() => setInfoCode(null)}
      >
        <View style={styles.overlay}>
          <View style={styles.sheet} accessibilityViewIsModal testID={`${testIDPrefix}-info-modal`}>
            <Text style={styles.sheetTitle} accessibilityRole="header">
              {infoVariant?.name ?? ""}
            </Text>
            <ScrollView contentContainerStyle={styles.details}>
              <Text style={styles.body}>{infoVariant?.description ?? ""}</Text>
              {infoVariant && infoVariant.details.length > 0 ? (
                <>
                  <Text style={styles.detailsTitle}>Cosa cambia</Text>
                  {infoVariant.details.map((item) => (
                    <Text key={item} style={styles.body}>
                      {"•"} {item}
                    </Text>
                  ))}
                </>
              ) : null}
            </ScrollView>
            <Pressable
              accessibilityRole="button"
              onPress={() => setInfoCode(null)}
              style={styles.closeButton}
              testID={`${testIDPrefix}-info-close`}
            >
              <Text style={styles.closeLabel}>Chiudi</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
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
      paddingRight: 52,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.md,
      backgroundColor: colors.backgroundElevated,
    },
    optionChecked: { borderColor: colors.accent },
    infoButton: {
      position: "absolute",
      top: 0,
      bottom: 0,
      right: 0,
      width: 48,
      alignItems: "center",
      justifyContent: "center",
    },
    infoCircle: {
      width: 26,
      height: 26,
      borderRadius: 13,
      borderWidth: 2,
      borderColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    infoGlyph: { color: colors.accent, fontSize: 14, fontWeight: "700", fontStyle: "italic" },
    overlay: {
      flex: 1,
      justifyContent: "center",
      padding: spacing.lg,
      backgroundColor: "rgba(0,0,0,0.55)",
    },
    sheet: {
      maxHeight: "85%",
      gap: spacing.md,
      padding: spacing.lg,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundElevated,
    },
    sheetTitle: {
      color: colors.foreground,
      fontSize: typography.fontSize.lg,
      fontWeight: typography.fontWeight.semibold,
    },
    closeButton: {
      minHeight: 44,
      alignSelf: "flex-end",
      paddingHorizontal: spacing.lg,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: radius.pill,
      alignItems: "center",
      justifyContent: "center",
    },
    closeLabel: { color: colors.foreground, fontWeight: typography.fontWeight.semibold },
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
