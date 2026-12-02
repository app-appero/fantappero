import { contrastRatio } from "@fantappero/ui";
import tokensCss from "../../../../packages/ui/src/css/tokens.css?raw";

/**
 * Aiuto per i test di contrasto sui fogli di stile del sito: risolve i token del tema (chiaro o scuro)
 * come li vede il browser e calcola il colore finale di `var(...)`, `#rrggbb`, `rgba(...)` e
 * `color-mix(in srgb, A p%, B)` (B può essere `transparent`, e allora si stende sul fondo dato).
 */

export type Scheme = "light" | "dark";

function customProperties(block: string): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(/(--fa-[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], (match[2] ?? "").trim()]),
  );
}

const BASE = customProperties(/\[data-theme="fantappero"\]\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? "");
const LIGHT = customProperties(/\[data-color-scheme="light"\]\s*\{([^}]*)\}/.exec(tokensCss)?.[1] ?? "");

/** Valore (grezzo) di un token nel tema dato: nel chiaro prima il blocco chiaro, poi quello di base. */
export function tokenValue(name: string, scheme: Scheme): string {
  const value = (scheme === "light" ? LIGHT[name] : undefined) ?? BASE[name];
  if (value === undefined) {
    throw new Error(`token ${name} non trovato`);
  }
  return value;
}

type Rgba = { r: number; g: number; b: number; a: number };

function hexToRgba(hex: string): Rgba {
  const full = hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : hex;
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => Number.parseInt(full.slice(i, i + 2), 16));
  return { r, g, b, a: 1 };
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  return parts;
}

function parseColor(expression: string, scheme: Scheme): Rgba {
  const text = expression.trim();
  const reference = /^var\((--fa-[\w-]+)(?:,\s*(.+))?\)$/.exec(text);
  if (reference) {
    return parseColor(tokenValue(reference[1] as string, scheme), scheme);
  }
  if (/^#[0-9a-fA-F]{3}$|^#[0-9a-fA-F]{6}$/.test(text)) {
    return hexToRgba(text);
  }
  if (text === "transparent") {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  const rgba = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(text);
  if (rgba) {
    return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: rgba[4] === undefined ? 1 : Number(rgba[4]) };
  }
  const mix = /^color-mix\(\s*in srgb\s*,\s*(.+)\)$/.exec(text);
  if (mix) {
    const [first = "", second = ""] = splitTopLevel(mix[1] as string);
    const part = (item: string): { color: Rgba; share: number | null } => {
      const percent = /\s(\d+(?:\.\d+)?)%$/.exec(item);
      const colorText = percent ? item.slice(0, item.length - (percent[0] as string).length) : item;
      return { color: parseColor(colorText, scheme), share: percent ? Number(percent[1]) / 100 : null };
    };
    const one = part(first);
    const two = part(second);
    const shareOne = one.share ?? (two.share === null ? 0.5 : 1 - two.share);
    const shareTwo = two.share ?? 1 - shareOne;
    const alphaOne = one.color.a * shareOne;
    const alphaTwo = two.color.a * shareTwo;
    const alpha = alphaOne + alphaTwo;
    const mixChannel = (a: number, b: number) => (alpha === 0 ? 0 : (a * alphaOne + b * alphaTwo) / alpha);
    return {
      r: mixChannel(one.color.r, two.color.r),
      g: mixChannel(one.color.g, two.color.g),
      b: mixChannel(one.color.b, two.color.b),
      a: alpha,
    };
  }
  throw new Error(`colore non riconosciuto: ${expression}`);
}

const toHex = (value: number) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0");

/** `#rrggbb` finale di un colore CSS sul fondo `ground` (anche lui un colore CSS o un token). */
export function resolveColor(expression: string, scheme: Scheme, ground?: string): string {
  const color = parseColor(expression, scheme);
  const base = ground ? parseColor(ground, scheme) : { r: 255, g: 255, b: 255, a: 1 };
  // Il fondo di appoggio è pieno: se non lo è, lo si stende su bianco (non serve oltre).
  const flatBase = base.a >= 1 ? base : { r: base.r * base.a + 255 * (1 - base.a), g: base.g * base.a + 255 * (1 - base.a), b: base.b * base.a + 255 * (1 - base.a), a: 1 };
  const a = color.a;
  return `#${toHex(color.r * a + flatBase.r * (1 - a))}${toHex(color.g * a + flatBase.g * (1 - a))}${toHex(color.b * a + flatBase.b * (1 - a))}`;
}

/** Contrasto fra il testo e il suo fondo (colore CSS, anche trasparente) steso sul fondo della pagina o della scheda. */
export function textContrast(text: string, background: string, scheme: Scheme, ground: string): number {
  const pill = resolveColor(background, scheme, ground);
  return contrastRatio(resolveColor(text, scheme, pill), pill);
}

/** I tre fondi su cui si scrive il testo, come token. */
export const TEXT_GROUNDS = ["--fa-color-background", "--fa-color-background-subtle", "--fa-color-background-elevated"] as const;

/** I corpi di TUTTE le regole col selettore esatto (anche in una lista di selettori), uno dopo l'altro nell'ordine del foglio. */
export function cssRuleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\>~]/g, "\\$&").replace(/\s+/g, "\\s+");
  const pattern = new RegExp(`(?:^|[}\\n/])\\s*(?:[^{}]*,\\s*)?${escaped}\\s*(?:,[^{}]*)?\\{([^}]*)\\}`, "gm");
  const bodies = [...css.matchAll(pattern)].map((match) => match[1] ?? "");
  if (bodies.length === 0) {
    throw new Error(`regola «${selector}» non trovata`);
  }
  return bodies.join("\n");
}

/** Valore di una proprietà dentro uno o più corpi di regola: vale l'ultima dichiarazione (come nel browser), senza `!important`. */
export function declared(body: string, property: string): string {
  const matches = [...body.matchAll(new RegExp(`(?:^|[;\\s])${property}\\s*:\\s*([^;]+);?`, "g"))];
  const last = matches[matches.length - 1];
  if (!last) {
    throw new Error(`proprietà ${property} non trovata in: ${body}`);
  }
  return (last[1] as string).replace(/\s*!important\s*$/, "").trim();
}
