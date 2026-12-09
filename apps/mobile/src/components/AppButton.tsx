import { StyleSheet, Pressable, Text, type StyleProp, type ViewStyle } from "react-native";
import { getActiveColorScheme } from "@fantappero/ui/theme";
import { lazyStyles } from "../theme/lazyStyles";
import { selectedChipStyle } from "../theme/brandGradient";
import {
  dangerButtonStyle,
  dangerLabelStyle,
  primaryButtonStyle,
  primaryLabelStyle,
  secondaryButtonStyle,
  secondaryLabelStyle,
} from "../theme/buttonStyle";
import { GradientFill } from "./GradientFill";

export type AppButtonVariant = "primary" | "secondary" | "danger";

/**
 * Pulsante dell'app (scelta di stile 3): principale (sfumatura indaco → viola come sul sito),
 * secondario o pericolo; sempre alto almeno 44 dp. Per i pulsanti nuovi; quelli dichiarati a mano
 * usano gli stessi stili (`theme/buttonStyle.ts`).
 */
export function AppButton({
  label,
  onPress,
  variant = "primary",
  disabled = false,
  accessibilityLabel,
  testID,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: AppButtonVariant;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles[variant], disabled && styles.disabled, style]}
      testID={testID}
    >
      {variant === "primary" ? <GradientFill /> : null}
      <Text style={styles[`${variant}Label` as const]}>{label}</Text>
    </Pressable>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    primary: { ...primaryButtonStyle(), ...selectedChipStyle(getActiveColorScheme()) },
    primaryLabel: primaryLabelStyle(),
    secondary: secondaryButtonStyle(),
    secondaryLabel: secondaryLabelStyle(),
    danger: dangerButtonStyle(),
    dangerLabel: dangerLabelStyle(),
    disabled: { opacity: 0.5 },
  }),
);
