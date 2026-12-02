/**
 * Colore degli avatar senza immagine (scelta di stile 8 di Rosario, 2/12/2026): iniziali + un
 * colore che dipende SOLO dal nome, uguale su sito e app e in ogni schermata («QA Agente 8» ha
 * sempre lo stesso colore). Le otto tinte fanno almeno 4,5:1 con il testo bianco.
 *
 * Nessun import: i test `node:test` dell'app caricano direttamente questo file.
 */

export const AVATAR_COLORS = [
  "#2b4fc7",
  "#5b36c9",
  "#0b6b52",
  "#a3361f",
  "#8a5a00",
  "#006d86",
  "#a1306b",
  "#4a5568",
] as const;

/** Colore fisso per un nome (senza distinguere maiuscole e spazi attorno). Nome vuoto: l'ultima tinta (grigio). */
export function avatarColorForName(name: string | null | undefined): string {
  const key = (name ?? "").trim().toLowerCase();
  if (key.length === 0) {
    return AVATAR_COLORS[AVATAR_COLORS.length - 1]!;
  }
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

/** Testo sopra l'avatar: sempre bianco (le tinte sono scelte per questo). */
export const AVATAR_TEXT_COLOR = "#ffffff";
