import { avatarColorForName } from "@fantappero/contracts";
import { lazyStyles } from "../theme/lazyStyles";
import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { InitialsAvatar } from "./InitialsAvatar";
import { resolveAvatarUrl } from "../utils/avatar";
import { visibleAvatarSrc } from "../utils/avatarFallback";

/**
 * Avatar tondo per squadre, leghe e partecipanti: la foto, se c'è; altrimenti (o se non si carica,
 * es. 404) le iniziali su un cerchio col colore del nome (`InitialsAvatar`, scelta di stile 8).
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
  const src = visibleAvatarSrc(resolvedSrc, failedSrc);
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {src ? (
        <View
          style={[styles.photo, { width: size, height: size, borderRadius: size / 2, backgroundColor: avatarColorForName(name) }]}
        >
          <Image source={{ uri: src }} style={styles.image} onError={() => setFailedSrc(src)} />
        </View>
      ) : (
        <InitialsAvatar name={name} size={size} />
      )}
    </View>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  photo: {
    overflow: "hidden",
  },
  image: {
    width: "100%",
    height: "100%",
    borderRadius: 999,
  },
}));
