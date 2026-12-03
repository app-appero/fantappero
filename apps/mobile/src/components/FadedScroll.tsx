import { useId, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  type ScrollViewProps,
} from "react-native";
import type { Ref } from "react";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { theme } from "@fantappero/ui/theme";
import { SCROLL_FADE_WIDTH_DP, scrollFadeState } from "../layout/scrollFade";

/**
 * Sfumatura su un bordo della riga (scelta di stile 9): dal colore della pagina (o `color`) al
 * trasparente. Non riceve tocchi: sta sopra i chip senza cambiare altezza né area di tocco.
 */
function EdgeFade({ side, color, testID }: { side: "left" | "right"; color: string; testID: string }) {
  const id = `fa-fade-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  // A destra il colore pieno sta sul bordo (x = 1); a sinistra sul bordo sinistro (x = 0).
  const solidAt = side === "right" ? "1" : "0";
  const clearAt = side === "right" ? "0" : "1";
  return (
    <View
      pointerEvents="none"
      style={[styles.fade, side === "right" ? styles.fadeRight : styles.fadeLeft]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1={clearAt} y1="0" x2={solidAt} y2="0">
            <Stop offset="0" stopColor={color} stopOpacity="0" />
            <Stop offset="1" stopColor={color} stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/**
 * `ScrollView` orizzontale per le file di filtri, tab e pillole, con la sfumatura sul bordo destro
 * (e su quello sinistro, quando si è scorsi) SOLO se il contenuto è più largo del contenitore.
 * Si usa come una `ScrollView horizontal`: `style` (margini compresi) va al contenitore esterno,
 * `contentContainerStyle` e le altre proprietà alla `ScrollView`. Le misure restano quelle di
 * prima: nessun cambio di altezza e di area di tocco.
 */
export function FadedScroll({
  style,
  fadeColor,
  testID,
  onLayout,
  onContentSizeChange,
  onScroll,
  children,
  ...rest
}: Omit<ScrollViewProps, "horizontal" | "ref"> & {
  /** Per scorrere da codice (es. centrare il chip attivo). */
  ref?: Ref<ScrollViewInstance>;
  /** Colore su cui sta la riga (di serie quello della pagina). */
  fadeColor?: string;
}) {
  const [container, setContainer] = useState(0);
  const [content, setContent] = useState(0);
  const [offset, setOffset] = useState(0);
  const fade = scrollFadeState({ containerWidth: container, contentWidth: content, offsetX: offset });
  const color = fadeColor ?? theme.colors.background;
  return (
    <View style={style}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        {...rest}
        testID={testID}
        onLayout={(event: LayoutChangeEvent) => {
          setContainer(event.nativeEvent.layout.width);
          onLayout?.(event);
        }}
        onContentSizeChange={(width, height) => {
          setContent(width);
          onContentSizeChange?.(width, height);
        }}
        onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
          setOffset(event.nativeEvent.contentOffset.x);
          onScroll?.(event);
        }}
      >
        {children}
      </ScrollView>
      {fade.left ? <EdgeFade side="left" color={color} testID={testID ? `${testID}-fade-left` : "scroll-fade-left"} /> : null}
      {fade.right ? <EdgeFade side="right" color={color} testID={testID ? `${testID}-fade-right` : "scroll-fade-right"} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fade: { position: "absolute", top: 0, bottom: 0, width: SCROLL_FADE_WIDTH_DP },
  fadeLeft: { left: 0 },
  fadeRight: { right: 0 },
});
