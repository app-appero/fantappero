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
 * selettore in alto (stemma o avatar sopra il nome intero, senza modulo) e due pagine che si sfogliano di lato. Ogni pagina occupa tutta la
 * larghezza, come se ci fosse una sola formazione: niente pezzo dell'altra squadra in vista.
 */
export function SwipeTeams({
  teams,
  pages,
  testID = "swipe-teams",
  tabTestIDs,
}: {
  /** Nome intero (mai tagliato) e stemma o avatar sopra, per ciascuna delle due squadre. */
  teams: readonly [{ label: string; icon: ReactNode }, { label: string; icon: ReactNode }];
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
        {teams.map(({ label, icon }, index) => (
          <Pressable
            hitSlop={HIT_SLOP_CHIP}
            key={index}
            accessibilityRole="tab"
            accessibilityState={{ selected: active === index }}
            accessibilityLabel={label}
            onPress={() => go(index)}
            style={[styles.tab, active === index ? styles.tabActive : null]}
            testID={tabTestIDs?.[index] ?? `${testID}-tab-${index}`}
          >
            {active === index ? <GradientFill /> : null}
            {icon}
            <Text style={[styles.tabText, active === index ? styles.tabTextActive : null]}>{label}</Text>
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
      borderRadius: 26,
      borderWidth: 1,
      borderColor: colors.border,
    },
    // Scelta del 7/12: stemma o avatar sopra e nome intero sotto (va a capo, mai tagliato).
    tab: { flex: 1, alignItems: "center", gap: 4, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 22, overflow: "hidden" },
    tabActive: { ...selectedChipStyle(getActiveColorScheme()), borderColor: "transparent" },
    tabText: {
      color: colors.foreground,
      fontWeight: "600",
      fontSize: typography.fontSize.sm,
      lineHeight: 18,
      textAlign: "center",
    },
    tabTextActive: { color: colors.onBrand },
  }),
);
