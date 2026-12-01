import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

const PREFIX = "fantappero.view.";

/**
 * Preferenze di visualizzazione semplici (es. «Pagine» o «Lista» in Turni): si ricordano
 * sul dispositivo; se l'archivio non risponde si usa il valore predefinito.
 */
export async function loadViewPreference<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T,
): Promise<T> {
  try {
    const stored =
      Platform.OS === "web"
        ? typeof localStorage === "undefined"
          ? null
          : localStorage.getItem(PREFIX + key)
        : await SecureStore.getItemAsync(PREFIX + key);
    return allowed.includes(stored as T) ? (stored as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function saveViewPreference(key: string, value: string): Promise<void> {
  try {
    if (Platform.OS === "web") {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(PREFIX + key, value);
      }
      return;
    }
    await SecureStore.setItemAsync(PREFIX + key, value);
  } catch {
    /* preferenza solo comoda: senza archivio vale per questa sessione */
  }
}
