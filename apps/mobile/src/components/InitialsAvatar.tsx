import { AVATAR_TEXT_COLOR, avatarColorForName, avatarInitialsText } from "@fantappero/contracts";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";

/**
 * Avatar senza immagine (scelta di stile 8 di Rosario, 2/12/2026): le iniziali del nome
 * (`avatarInitialsText`: sempre due caratteri, la stessa regola del sito) su un cerchio il cui
 * colore dipende SOLO dal nome (`avatarColorForName`), con testo bianco (AVATAR_TEXT_COLOR, almeno
 * 4,5:1 su tutte le tinte). Lo stesso nome ha sempre lo stesso colore, qui e sul sito.
 *
 * È l'UNICO punto dell'app che disegna un cerchio con le iniziali di una lega, squadra,
 * fantallenatore o partecipante (selettore lega, classifica, Home lega, liste, scambi…): nessuna
 * schermata ne disegna uno suo (lo controlla `avatarUniform.test.ts`). Dove c'è una foto, questo è
 * il ripiego (`AvatarWithFallback`, `TeamAvatar`).
 */
export function InitialsAvatar({
  name,
  size = 44,
  style,
  testID,
}: {
  /** Nome della lega, della squadra o del fantallenatore. */
  name: string | null | undefined;
  /** Lato del cerchio in dp. */
  size?: number;
  /** Bordo, ombra o margini del punto in cui si usa. Il colore di fondo viene sempre dal nome. */
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: avatarColorForName(name),
          alignItems: "center",
          justifyContent: "center",
        },
        style,
      ]}
      testID={testID}
    >
      <Text
        allowFontScaling={false}
        style={{
          color: AVATAR_TEXT_COLOR,
          fontSize: Math.round(size * 0.38),
          fontWeight: "800",
          fontStyle: "italic",
          textAlign: "center",
          paddingHorizontal: 3,
        }}
      >
        {avatarInitialsText(name)}
      </Text>
    </View>
  );
}
