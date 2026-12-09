import { lazyStyles } from "../theme/lazyStyles";
import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { InitialsAvatar } from "./InitialsAvatar";
import { resolveAvatarUrl } from "../utils/avatar";
import { avatarPhotoUsable, visibleAvatarSrc } from "../utils/avatarFallback";

/**
 * Avatar tondo per squadre, leghe e partecipanti: la foto, se c'è; altrimenti le iniziali su un
 * cerchio col colore del nome (`InitialsAvatar`, scelta di stile 8).
 *
 * Le iniziali restano visibili finché la foto non è davvero caricata (`onLoad`): se l'indirizzo non
 * risponde, è lento o non si carica (es. 404), non resta mai un cerchio colorato vuoto (ripasso del
 * design sul 1.6: «QA Agente 8» in Classifica e nella Lega). La foto sta sopra, a tutta misura.
 */
export function TeamAvatar({
  name,
  size = 44,
  avatarUrl,
}: {
  name: string;
  size?: number;
  avatarUrl?: string | null;
}) {
  const resolvedSrc = resolveAvatarUrl(avatarUrl ?? null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const src = visibleAvatarSrc(resolvedSrc, failedSrc);
  const photoLoaded = src !== null && src === loadedSrc;
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {/* Le iniziali restano sempre sotto la foto (mai tolte): se la foto è lenta, vuota o rotta si vedono. */}
      <InitialsAvatar name={name} size={size} />
      {src ? (
        <Image
          source={{ uri: src }}
          style={[
            styles.photo,
            { width: size, height: size, borderRadius: size / 2, opacity: photoLoaded ? 1 : 0 },
          ]}
          onLoad={(event) => {
            if (avatarPhotoUsable(event.nativeEvent?.source)) {
              setLoadedSrc(src);
            } else {
              setFailedSrc(src);
            }
          }}
          onError={() => setFailedSrc(src)}
        />
      ) : null}
    </View>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  photo: {
    position: "absolute",
    top: 0,
    left: 0,
  },
}));
