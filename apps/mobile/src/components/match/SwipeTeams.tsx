import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { useRef, useState, type ReactNode } from "react";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { HIT_SLOP_CHIP } from "../../layout/touchTarget";
import { selectedChipStyle } from "../../theme/brandGradient";
import { lazyStyles } from "../../theme/lazyStyles";
import { GradientFill } from "../GradientFill";

const { colors, typography } = theme;

/**
 * Le due squadre di una partita (scontro tra fantallenatori o partita dei turni europei):
 * selettore in alto e due pagine che si sfogliano di lato. Ogni pagina occupa tutta la
 * larghezza, come se ci fosse una sola formazione: niente pezzo dell'altra squadra in vista.
 */
export function SwipeTeams({
  labels,
  pages,
  testID = "swipe-teams",
  tabTestIDs,
}: {
  labels: readonly [string, string];
  pages: readonly [ReactNode, ReactNode];
  testID?: string;
  /** testID dei due tab (per mantenere quelli già usati dalla schermata). */
  tabTestIDs?: readonly [string, string];
}) {
  const listRef = useRef<FlatList<number>>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState(0);

  const go = (index: number) => {
    setActive(index);
    if (width > 0) {
      listRef.current?.scrollToOffset({ offset: index * width, animated: true });
    }
  };

  const onEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (width <= 0) {
      return;
    }
    setActive(Math.round(event.nativeEvent.contentOffset.x / width) === 1 ? 1 : 0);
  };

  return (
    <View
      style={styles.wrap}
      onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
      testID={testID}
    >
      <View style={styles.tabBar} accessibilityRole="tablist">
        {labels.map((label, index) => (
          <Pressable
            hitSlop={HIT_SLOP_CHIP}
            key={index}
            accessibilityRole="tab"
            accessibilityState={{ selected: active === index }}
            onPress={() => go(index)}
            style={[styles.tab, active === index ? styles.tabActive : null]}
            testID={tabTestIDs?.[index] ?? `${testID}-tab-${index}`}
          >
            {active === index ? <GradientFill /> : null}
            <Text
              style={[styles.tabText, active === index ? styles.tabTextActive : null]}
              numberOfLines={1}
            >
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
      {width > 0 ? (
        <FlatList
          ref={listRef}
          data={[0, 1]}
          keyExtractor={(item) => String(item)}
          horizontal
          pagingEnabled
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={onEnd}
          getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
          renderItem={({ item }) => <View style={{ width }}>{pages[item]}</View>}
          testID={`${testID}-pages`}
        />
      ) : null}
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    wrap: { gap: theme.spacing.sm },
    tabBar: {
      flexDirection: "row",
      gap: 4,
      padding: 4,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tab: { flex: 1, alignItems: "center", paddingVertical: 8, paddingHorizontal: 6, borderRadius: 999, overflow: "hidden" },
    tabActive: { ...selectedChipStyle(getActiveColorScheme()), borderColor: "transparent" },
    tabText: {
      color: colors.foreground,
      fontWeight: "600",
      fontSize: typography.fontSize.sm,
      textAlign: "center",
    },
    tabTextActive: { color: colors.onBrand },
  }),
);
