import { useId } from "react";
import { StyleSheet } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { getActiveColorScheme } from "@fantappero/ui/theme";
import { brandGradientFor } from "../theme/brandGradient";

/**
 * Sfumatura indaco → viola (scelta di stile 4 di Rosario) che riempie il contenitore, da mettere
 * come PRIMO figlio di un `Pressable`/`View` con `overflow: "hidden"` e angoli arrotondati
 * (`selectedChipStyle`): il testo che viene dopo resta sopra. Usa `react-native-svg`, già
 * nell'app: nessuna dipendenza nativa nuova. Non riceve tocchi e non è visibile al lettore di
 * schermo.
 */
export function GradientFill({ testID }: { testID?: string }) {
  const id = `fa-gradient-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { start, end } = brandGradientFor(getActiveColorScheme());
  return (
    <Svg
      style={StyleSheet.absoluteFill}
      width="100%"
      height="100%"
      preserveAspectRatio="none"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID={testID}
    >
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={start} />
          <Stop offset="1" stopColor={end} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  );
}
