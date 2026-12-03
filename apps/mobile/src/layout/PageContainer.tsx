import { lazyStyles } from "../theme/lazyStyles";
import { theme } from "@fantappero/ui/theme";
import { DISPLAY_FONT } from "../theme/fonts";
import { requestLeagueListRefresh } from "../session/leagueListRefresh";
import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import {
  Keyboard,
  RefreshControl,
  ScrollView,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  View,
  TextInput,
  type ViewProps,
} from "react-native";
import { keyboardBottomInset, keyboardScrollDelta } from "./keyboardScroll";

const { colors, spacing, typography } = theme;

export type PageContainerProps = ViewProps & {
  title: string;
  /**
   * Titolo su una sola riga che si rimpicciolisce (fino a 0,55) invece di andare a capo a metà
   * parola: per i nomi lunghi di lega («QA-2026-11-25-2223-B» a 360 dp); oltre il minimo, puntini.
   */
  titleFit?: boolean;
  /** Sopra il titolo: il percorso in alto («Leghe › nome lega › pagina»), come `header` del sito. */
  header?: React.ReactNode;
  children: React.ReactNode;
  /** Pull-to-refresh handler; se assente lo scroll non mostra il refresh. */
  onRefresh?: () => void | Promise<void>;
  refreshing?: boolean;
  /**
   * Padding orizzontale del contenuto. Default `spacing.lg`.
   * La classifica lo abbassa per usare quasi tutta la larghezza dello schermo.
   */
  contentInsetHorizontal?: number;
  /** Scorrimento del contenuto (es. per far seguire la pagina a una barra fissa). */
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Lo ScrollView della pagina, per riportarla a un punto (es. il Profilo dopo il cambio tema). */
  scrollRef?: Ref<ScrollViewInstance>;
  onContentSizeChange?: (width: number, height: number) => void;
};

/** Scrollable page body with title — mobile equivalent of web PageContainer. */
export function PageContainer({
  title,
  titleFit = false,
  header,
  children,
  style,
  testID,
  onRefresh,
  refreshing = false,
  contentInsetHorizontal = spacing.lg,
  onScroll,
  scrollRef,
  onContentSizeChange,
  ...rest
}: PageContainerProps) {
  const { keyboardInset, setScrollRef, handleScroll } = useKeyboardAwareScroll(scrollRef, onScroll);
  return (
    <ScrollView
      ref={setScrollRef}
      onContentSizeChange={onContentSizeChange}
      style={[styles.scroll, style]}
      contentContainerStyle={[
        styles.content,
        { paddingHorizontal: contentInsetHorizontal },
        keyboardInset > 0 ? { paddingBottom: spacing.xl + keyboardInset } : null,
      ]}
      testID={testID}
      keyboardShouldPersistTaps="handled"
      onScroll={handleScroll}
      scrollEventThrottle={32}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              // Con la pagina si rilegge anche l'elenco delle leghe del selettore (M3, 22/11).
              requestLeagueListRefresh();
              void onRefresh();
            }}
            tintColor={colors.accent}
            colors={[colors.accent]}
            progressBackgroundColor={colors.backgroundElevated}
          />
        ) : undefined
      }
      {...rest}
    >
      {header ? <View style={styles.header}>{header}</View> : null}
      <Text
        style={styles.title}
        accessibilityRole="header"
        {...(titleFit ? { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.55 } : null)}
      >
        {title}
      </Text>
      <View style={styles.body}>{children}</View>
    </ScrollView>
  );
}

/**
 * Con la tastiera aperta: spazio in fondo alla pagina e scorrimento fino al campo con il fuoco
 * (la finestra non si ridimensiona da sola: vedi `keyboardScroll.ts`). Senza tastiera non cambia nulla.
 * Esportata perché anche le finestre a tutto schermo con campi (es. «Ricalcola turno») la usano.
 */
export function useKeyboardAwareScroll(
  forwardedRef: Ref<ScrollViewInstance> | undefined,
  onScroll: PageContainerProps["onScroll"],
) {
  const innerRef = useRef<ScrollViewInstance | null>(null);
  const offsetY = useRef(0);
  const [keyboardInset, setKeyboardInset] = useState(0);

  const setScrollRef = useCallback(
    (node: ScrollViewInstance | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === "function") {
        forwardedRef(node);
      } else if (forwardedRef) {
        (forwardedRef as { current: ScrollViewInstance | null }).current = node;
      }
    },
    [forwardedRef],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      offsetY.current = event.nativeEvent.contentOffset.y;
      onScroll?.(event);
    },
    [onScroll],
  );

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      setKeyboardInset(keyboardBottomInset(event.endCoordinates.height));
      const keyboardTop = event.endCoordinates.screenY;
      // Il campo con il fuoco non c'è subito: si aspetta un attimo che la pagina abbia il nuovo spazio.
      setTimeout(() => {
        const focused = TextInput.State.currentlyFocusedInput?.();
        if (!focused || typeof focused.measureInWindow !== "function") return;
        focused.measureInWindow((_x: number, y: number, _w: number, height: number) => {
          const delta = keyboardScrollDelta(y + height, keyboardTop);
          if (delta > 0) {
            innerRef.current?.scrollTo({ y: offsetY.current + delta, animated: true });
          }
        });
      }, 50);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardInset(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  return { keyboardInset, setScrollRef, handleScroll };
}

const styles = lazyStyles(() => StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingVertical: spacing.lg,
    paddingBottom: spacing.xl,
    backgroundColor: colors.background,
  },
  header: {
    marginBottom: spacing.xs,
  },
  title: {
    color: colors.foreground,
    fontFamily: DISPLAY_FONT,
    fontSize: 44,
    lineHeight: 46,
    textTransform: "uppercase",
    marginBottom: spacing.md,
  },
  body: {
    gap: spacing.md,
  },
}));
