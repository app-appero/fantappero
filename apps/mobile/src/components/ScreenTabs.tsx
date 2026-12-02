import { lazyStyles } from "../theme/lazyStyles";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { HIT_SLOP_CHIP, scrollRowTouchInsets } from "../layout/touchTarget";
import { selectedChipStyle } from "../theme/brandGradient";
import { GradientFill } from "./GradientFill";

const { colors, spacing, typography, radius } = theme;

/**
 * I tab sono alti circa 29 dp. `hitSlop` dentro una riga che scorre di lato non basta (il
 * contenitore taglia i tocchi fuori dal proprio bordo): il contenitore ha un padding verticale e
 * un margine negativo uguale, così l'area che risponde arriva a 44 dp e la pagina resta uguale.
 */
const TAB_CHIP_HEIGHT_DP = 29;
const tabTouch = scrollRowTouchInsets(TAB_CHIP_HEIGHT_DP);

export type ScreenTabItem = {
  id: string;
  label: string;
  /** Nome per il lettore di schermo, se il testo da solo si confonde con altro (es. il campanello). */
  accessibilityLabel?: string;
};

/**
 * Striscia di tab in cima a una schermata, per passare tra viste correlate
 * (es. Home lega / Amministrazione, Rosa / Asta / Svincolati / Mercato) senza
 * voci di drawer separate — equivalente mobile dei tab web (EP13-P01).
 */
export function ScreenTabs({
  items,
  activeId,
  onSelect,
  testID = "screen-tabs",
  disabledIds = [],
}: {
  items: readonly ScreenTabItem[];
  activeId: string;
  onSelect: (id: string) => void;
  testID?: string;
  /** Tab visibili ma non selezionabili (es. Invitati prima di salvare la configurazione). */
  disabledIds?: readonly string[];
}) {
  if (items.length < 2) {
    return null;
  }
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scroll} contentContainerStyle={styles.row} testID={testID}>
      {items.map((item) => {
        const selected = item.id === activeId;
        const disabled = disabledIds.includes(item.id);
        return (
          <Pressable
            hitSlop={HIT_SLOP_CHIP}
            key={item.id}
            accessibilityRole="tab"
            accessibilityLabel={item.accessibilityLabel}
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onSelect(item.id)}
            style={[styles.chip, selected && styles.chipSelected, disabled && styles.chipDisabled]}
            testID={`${testID}-${item.id}`}
          >
            {selected ? <GradientFill testID={`${testID}-${item.id}-gradient`} /> : null}
            <Text style={[styles.label, selected && styles.labelSelected]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  scroll: { flexGrow: 0, marginTop: tabTouch.margin, marginBottom: spacing.md + tabTouch.margin },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.xs,
    paddingRight: spacing.md,
    paddingVertical: tabTouch.padding,
  },
  chip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    backgroundColor: colors.background,
  },
  chipDisabled: {
    opacity: 0.45,
  },
  // Scelta di stile 4: la scheda selezionata ha la sfumatura indaco → viola (`GradientFill`).
  chipSelected: selectedChipStyle(getActiveColorScheme()),
  label: {
    fontSize: typography.fontSize.sm,
    color: colors.foreground,
  },
  labelSelected: {
    color: colors.onBrand,
    fontWeight: typography.fontWeight.semibold,
  },
}));
