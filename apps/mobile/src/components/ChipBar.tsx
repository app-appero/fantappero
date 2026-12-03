import { lazyStyles } from "../theme/lazyStyles";
import { theme } from "@fantappero/ui/theme";
import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, Text, type LayoutChangeEvent, type ScrollViewInstance } from "react-native";
import { scrollRowChipHitSlop, scrollRowTouchStyles } from "../layout/touchTarget";
import { FadedScroll } from "./FadedScroll";

const { colors, spacing, typography, radius } = theme;

const CHIP_HEIGHT = 44;

export type ChipItem = {
  id: string;
  label: string;
  /** Numero o testo piccolo accanto all'etichetta (es. 11 giocatori). */
  count?: number | string;
  accessibilityLabel?: string;
};

/**
 * Striscia di chip che scorre di lato: sostituisce menu a tendina e liste lunghe di sezioni
 * (giornate, reparti, stati). Il chip attivo si centra da solo; area di tocco di almeno 44.
 */
export function ChipBar({
  items,
  activeId,
  onSelect,
  testID = "chip-bar",
}: {
  items: readonly ChipItem[];
  activeId: string;
  onSelect: (id: string) => void;
  testID?: string;
}) {
  const scrollRef = useRef<ScrollViewInstance>(null);
  const positions = useRef<Record<string, { x: number; width: number }>>({});
  const viewWidth = useRef(0);
  // Chip alti 44 dp: nessun padding in più, ma il tocco di lato si allarga come nelle altre file.
  const touch = scrollRowTouchStyles(CHIP_HEIGHT);

  useEffect(() => {
    const pos = positions.current[activeId];
    if (pos && scrollRef.current) {
      scrollRef.current.scrollTo({
        x: Math.max(0, pos.x - (viewWidth.current - pos.width) / 2),
        animated: false,
      });
    }
  }, [activeId, items.length]);

  return (
    <FadedScroll
      ref={scrollRef}
      keyboardShouldPersistTaps="handled"
      style={touch.scroll}
      onLayout={(event) => {
        viewWidth.current = event.nativeEvent.layout.width;
      }}
      contentContainerStyle={[styles.row, touch.content]}
      testID={testID}
    >
      {items.map((item) => {
        const selected = item.id === activeId;
        return (
          <Pressable
            key={item.id}
            onLayout={(event: LayoutChangeEvent) => {
              positions.current[item.id] = {
                x: event.nativeEvent.layout.x,
                width: event.nativeEvent.layout.width,
              };
            }}
            onPress={() => onSelect(item.id)}
            hitSlop={scrollRowChipHitSlop(CHIP_HEIGHT)}
            style={[styles.chip, selected ? styles.chipActive : null]}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={item.accessibilityLabel ?? item.label}
            testID={`${testID}-${item.id}`}
          >
            <Text style={[styles.label, selected ? styles.labelActive : null]}>{item.label}</Text>
            {item.count != null ? (
              <Text style={[styles.count, selected ? styles.labelActive : null]}>{item.count}</Text>
            ) : null}
          </Pressable>
        );
      })}
    </FadedScroll>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    row: { gap: spacing.sm, paddingVertical: 2, paddingRight: spacing.md },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 44,
      paddingHorizontal: spacing.md,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundElevated,
    },
    chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
    label: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
      fontWeight: "700",
    },
    labelActive: { color: colors.onBrand },
    count: { color: colors.foregroundMuted, fontSize: 12, fontWeight: "600", opacity: 0.8 },
  }),
);
