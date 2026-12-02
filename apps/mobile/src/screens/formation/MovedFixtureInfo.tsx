import { MOVED_FIXTURES_TEXTS } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { MIN_TOUCH_TARGET_DP } from "../../layout/touchTarget";
import { lazyStyles } from "../../theme/lazyStyles";
import { movedFixtureInfoLabel } from "./movedFixtureReasons";

const { colors, spacing, typography, radius } = theme;

/** Il cerchio visibile della «i»: piccolo, ma l'area di tocco è `MIN_TOUCH_TARGET_DP` (44 dp). */
const INFO_GLYPH_DP = 22;

/**
 * La «i» accanto al nome di un calciatore non inseribile perché la partita del suo club è stata
 * spostata fuori dal turno (1.6). Il cerchio è di 22 dp, l'area di tocco di 44 dp (come il «?»
 * delle Domande frequenti). Un tocco apre/chiude il piccolo testo `MovedFixtureInfoText`, che chi
 * usa la «i» mette sotto la riga; lo stato aperto lo tiene chi la usa.
 */
export function MovedFixtureInfoButton({
  athleteName,
  open,
  onPress,
  testID,
}: {
  athleteName: string;
  open: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={movedFixtureInfoLabel(athleteName)}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => [styles.touch, pressed ? styles.pressed : null]}
      testID={testID}
    >
      <View style={[styles.glyph, open ? styles.glyphOpen : null]}>
        <Text style={styles.glyphText} importantForAccessibility="no" accessibilityElementsHidden>
          i
        </Text>
      </View>
    </Pressable>
  );
}

/** Il testo che spiega perché non si può schierare (lo stesso del sito, dal patto dei dati). */
export function MovedFixtureInfoText({ testID }: { testID?: string }) {
  return (
    <View style={styles.box} accessibilityLiveRegion="polite" testID={testID}>
      <Text style={styles.text}>{MOVED_FIXTURES_TEXTS.unavailableInfo}</Text>
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    touch: {
      minWidth: MIN_TOUCH_TARGET_DP,
      minHeight: MIN_TOUCH_TARGET_DP,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: { opacity: 0.7 },
    glyph: {
      width: INFO_GLYPH_DP,
      height: INFO_GLYPH_DP,
      borderRadius: INFO_GLYPH_DP / 2,
      borderWidth: 1.5,
      borderColor: colors.accent,
      alignItems: "center",
      justifyContent: "center",
    },
    glyphOpen: { backgroundColor: colors.backgroundSubtle },
    glyphText: {
      color: colors.accent,
      fontSize: 12,
      lineHeight: 14,
      fontWeight: "700",
      // Il cerchio è fisso: la «i» non cresce con il testo grande (resta il nome accessibile).
      includeFontPadding: false,
    },
    box: {
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs,
      borderWidth: 1,
      borderLeftWidth: 4,
      borderColor: colors.warning,
      borderRadius: radius.md,
      backgroundColor: colors.background,
    },
    text: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
    },
  }),
);
