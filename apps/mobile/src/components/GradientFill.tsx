import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { getActiveColorScheme } from "@fantappero/ui/theme";
import { brandGradientFor } from "../theme/brandGradient";

/**
 * Sfumatura indaco → viola (scelta di stile 4 di Rosario) che riempie il contenitore, da mettere
 * come PRIMO figlio di un `Pressable`/`View` con `overflow: "hidden"` e angoli arrotondati
 * (`selectedChipStyle`): il testo che viene dopo resta sopra. Usa `react-native-svg`, già
 * nell'app: nessuna dipendenza nativa nuova. Non riceve tocchi e non è visibile al lettore di
 * schermo.
 *
 * Il guscio `fill` (assoluto, 0 su tutti i lati) prende l'intero riquadro, padding compreso; l'Svg
 * dentro è al 100% del guscio, che non ha padding. Prima l'Svg era lui stesso assoluto al 100%:
 * su Android la percentuale si calcolava sull'area interna (riquadro meno padding) e restava un
 * rettangolo più piccolo, con una striscia di tinta piatta sotto e a destra (segnalato da
 * Rosario l'11/12 sul riquadro squadra della sfida).
 */
export function GradientFill({ testID }: { testID?: string }) {
  const id = `fa-gradient-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { start, end } = brandGradientFor(getActiveColorScheme());
  return (
    <View style={styles.fill} pointerEvents="none" testID={testID}>
      <Svg width="100%" height="100%" preserveAspectRatio="none" pointerEvents="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={start} />
            <Stop offset="1" stopColor={end} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, padding: 0 },
});
