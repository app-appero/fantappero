import { lazyStyles } from "../theme/lazyStyles";
import { theme } from "@fantappero/ui/theme";
import { Children, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";

const { colors, spacing } = theme;

const GAP = 12;

/**
 * Pagine affiancate che si sfogliano di lato (una per volta, con un pezzo della prossima
 * in vista) e puntini che seguono lo scorrimento. Ogni figlio è una pagina.
 */
export function PagedStrip({
  children,
  pageRatio = 0.86,
  onIndexChange,
  targetIndex,
  hideDots = false,
  testID = "paged-strip",
}: {
  children: ReactNode;
  /** Larghezza di una pagina rispetto allo spazio disponibile. */
  pageRatio?: number;
  onIndexChange?: (index: number) => void;
  /** Se cambia, la striscia scorre a quella pagina (es. un selettore esterno). */
  targetIndex?: number;
  hideDots?: boolean;
  testID?: string;
}) {
  const pages = Children.toArray(children);
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const pageWidth = width > 0 ? Math.round(width * pageRatio) : 0;
  const step = pageWidth + GAP;
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    if (targetIndex != null && step > 0) {
      scrollRef.current?.scrollTo({ x: targetIndex * step, animated: true });
    }
  }, [targetIndex, step]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (step <= 0) {
      return;
    }
    const next = Math.max(
      0,
      Math.min(pages.length - 1, Math.round(event.nativeEvent.contentOffset.x / step)),
    );
    if (next !== index) {
      setIndex(next);
      onIndexChange?.(next);
    }
  };

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} testID={testID}>
      {pageWidth > 0 ? (
        <ScrollView
          ref={scrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          snapToInterval={step}
          snapToAlignment="start"
          decelerationRate="fast"
          disableIntervalMomentum
          onScroll={onScroll}
          scrollEventThrottle={32}
          contentContainerStyle={{ gap: GAP, paddingRight: width - pageWidth }}
        >
          {pages.map((page, i) => (
            <View key={i} style={{ width: pageWidth }}>
              {page}
            </View>
          ))}
        </ScrollView>
      ) : null}
      {pages.length > 1 && !hideDots ? (
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {pages.map((_, i) => (
            <View key={i} style={[styles.dot, i === index ? styles.dotOn : null]} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    dots: { flexDirection: "row", justifyContent: "center", gap: 6, marginTop: spacing.sm },
    dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.border },
    dotOn: { width: 20, backgroundColor: colors.brand },
  }),
);
