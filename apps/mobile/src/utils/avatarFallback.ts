/**
 * Immagine da mostrare in un avatar, o `null` per mostrare le iniziali.
 *
 * `failedSrc` è l'ultimo indirizzo che non si è caricato (es. file in 404):
 * per quello si torna alle iniziali invece di lasciare un cerchio vuoto
 * (QA 19/11). Si confronta l'indirizzo e non un semplice flag, così un nuovo
 * avatar caricato dall'utente viene riprovato.
 */
export function visibleAvatarSrc(
  src: string | null | undefined,
  failedSrc: string | null | undefined,
): string | null {
  if (!src) {
    return null;
  }
  return src === failedSrc ? null : src;
}

/**
 * La foto caricata è davvero disegnabile? Un'immagine «caricata» di 0×0 pixel (o senza misure, come
 * certe risposte vuote o corrotte) non copre nulla: le iniziali devono restare. Le misure arrivano
 * da `onLoad` (`nativeEvent.source`); se il sistema non le dà, si considera valida.
 */
export function avatarPhotoUsable(
  source: { width?: number | null; height?: number | null } | null | undefined,
): boolean {
  if (!source || (source.width == null && source.height == null)) {
    return true;
  }
  return (source.width ?? 0) > 0 && (source.height ?? 0) > 0;
}
