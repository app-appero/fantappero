import { lazyStyles } from "../theme/lazyStyles";
import { theme } from "@fantappero/ui/theme";
import { useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import { AppTextInput as TextInput } from "./AppTextInput";
import { optionPickerText } from "./optionPickerText";

const { colors, spacing, typography, radius } = theme;

// Some callers pass hundreds of options (e.g. every athlete in the
// listone). The menu's ScrollView clips overflow visually via maxHeight,
// but React Native still mounts every child view in memory regardless of
// what's scrolled into sight — rendering all of them at once can get the
// app killed for excessive memory use on a real device. Cap what's
// rendered and nudge the user toward the search box instead.
const OPTIONS_RENDER_LIMIT = 60;

export type OptionPickerOption = {
  value: string;
  label: string;
  /**
   * Parte secondaria, in carattere più piccolo sulla STESSA riga (es. «Turno europeo 13 · In corso»
   * accanto a «Giornata 2»). Facoltativa.
   */
  secondary?: string;
  disabled?: boolean;
};

export type OptionPickerProps = {
  label?: string;
  options: readonly OptionPickerOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** Shows an inline search box to filter long option lists (e.g. athlete rosters). */
  searchable?: boolean;
  /**
   * Option to scroll into view when the menu opens, instead of `value`. For
   * pickers where the selected option may be a past/historical entry (e.g.
   * a "giornata" round browser) while the menu should still land on the
   * upcoming/current one. Opt-in: omit to keep the previous no-scroll
   * behaviour (menu opens at the top of the list).
   */
  scrollToValue?: string;
  testID?: string;
};

/**
 * Mobile equivalent of the web `<Select>` — RN has no native dropdown, so this renders
 * a tap-to-expand trigger with an inline option list (same expand/collapse pattern as
 * `BenchOrderPicker` in FormationScreen and the roster admin listone search).
 */
export function OptionPicker({
  label,
  options,
  value,
  onChange,
  placeholder = "Scegli un'opzione…",
  disabled = false,
  searchable = false,
  scrollToValue,
  testID,
}: OptionPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const scrollRef = useRef<ScrollViewInstance>(null);
  const offsetsRef = useRef<Map<string, number>>(new Map());
  const selected = options.find((option) => option.value === value);
  const normalizedQuery = query.trim().toLocaleLowerCase("it-IT");
  const filtered =
    searchable && normalizedQuery
      ? options.filter((option) =>
          optionPickerText(option).toLocaleLowerCase("it-IT").includes(normalizedQuery),
        )
      : options;

  return (
    <View style={styles.field} testID={testID}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => setOpen((current) => !current)}
        style={[styles.trigger, disabled ? styles.disabled : null]}
        testID={testID ? `${testID}-trigger` : undefined}
      >
        <Text style={selected ? styles.triggerValue : styles.triggerPlaceholder} numberOfLines={2}>
          {selected ? selected.label : placeholder}
          {selected?.secondary ? (
            <Text style={styles.secondaryText}>{` ${selected.secondary}`}</Text>
          ) : null}
        </Text>
        <Text style={styles.triggerCaret}>{open ? "⌃" : "⌄"}</Text>
      </Pressable>
      {open && !disabled ? (
        <View style={styles.menu} testID={testID ? `${testID}-menu` : undefined}>
          {searchable ? (
            <TextInput
              style={styles.search}
              value={query}
              onChangeText={setQuery}
              placeholder="Cerca…"
              autoCapitalize="none"
              autoCorrect={false}
              testID={testID ? `${testID}-search` : undefined}
            />
          ) : null}
          <ScrollView
            ref={scrollRef}
            style={styles.menuScroll}
            nestedScrollEnabled
            // Oltre l'inizio/fine dell'elenco lo scorrimento non passa al contenitore (che
            // potrebbe ricaricare la schermata e chiudere il menù).
            bounces={false}
            overScrollMode="never"
            keyboardShouldPersistTaps="handled"
          >
            {options.length === 0 ? (
              <Text style={styles.empty}>Nessuna opzione disponibile.</Text>
            ) : filtered.length === 0 ? (
              <Text style={styles.empty}>Nessun risultato per la ricerca.</Text>
            ) : (
              <>
                {filtered.length > OPTIONS_RENDER_LIMIT ? (
                  <Text style={styles.empty}>
                    Mostrate le prime {OPTIONS_RENDER_LIMIT} di {filtered.length} opzioni. Affina
                    la ricerca per restringere l'elenco.
                  </Text>
                ) : null}
                {filtered.slice(0, OPTIONS_RENDER_LIMIT).map((option) => (
                <Pressable
                  key={option.value}
                  disabled={option.disabled}
                  accessibilityState={{ disabled: option.disabled }}
                  style={[
                    styles.option,
                    option.value === value ? styles.optionActive : null,
                    option.disabled ? styles.optionDisabled : null,
                  ]}
                  onPress={() => {
                    if (option.disabled) return;
                    onChange(option.value);
                    setOpen(false);
                    setQuery("");
                  }}
                  onLayout={(event) => {
                    const y = event.nativeEvent.layout.y;
                    offsetsRef.current.set(option.value, y);
                    // The menu (and this Pressable) only mounts while open,
                    // so this fires fresh on every open — scroll the target
                    // into view as soon as its position is known, no need
                    // to wait for the whole list to settle.
                    if (scrollToValue === option.value) {
                      scrollRef.current?.scrollTo({
                        y: Math.max(0, y - spacing.sm),
                        animated: false,
                      });
                    }
                  }}
                  testID={testID ? `${testID}-option-${option.value}` : undefined}
                >
                  <Text
                    style={[
                      styles.optionLabel,
                      option.value === value ? styles.optionLabelActive : null,
                      option.disabled ? styles.optionLabelDisabled : null,
                    ]}
                    // Al più due righe: «Turno saltato (Soglia non raggiunta: …)» non si taglia a metà.
                    numberOfLines={option.secondary ? 2 : undefined}
                  >
                    {option.label}
                    {option.secondary ? (
                      <Text
                        style={[
                          styles.secondaryText,
                          option.value === value ? styles.secondaryTextActive : null,
                        ]}
                      >{` ${option.secondary}`}</Text>
                    ) : null}
                  </Text>
                </Pressable>
                ))}
              </>
            )}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  field: {
    gap: spacing.xs,
  },
  label: {
    fontSize: typography.fontSize.sm,
    color: colors.foregroundMuted,
  },
  trigger: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.backgroundElevated,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  disabled: {
    opacity: 0.5,
  },
  triggerValue: {
    color: colors.foreground,
    fontWeight: typography.fontWeight.semibold,
    flexShrink: 1,
  },
  triggerPlaceholder: {
    color: colors.foregroundMuted,
    flexShrink: 1,
  },
  triggerCaret: {
    color: colors.accent,
    fontSize: typography.fontSize.lg,
    fontWeight: typography.fontWeight.semibold,
    lineHeight: typography.fontSize.lg,
  },
  menu: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    backgroundColor: colors.backgroundElevated,
    marginTop: spacing.xs,
    padding: spacing.xs,
    gap: spacing.xs,
  },
  search: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    color: colors.foreground,
    backgroundColor: colors.background,
    minHeight: 40,
  },
  menuScroll: {
    maxHeight: 240,
  },
  empty: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
    padding: spacing.sm,
  },
  option: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
  optionActive: {
    backgroundColor: colors.brand,
  },
  optionDisabled: {
    opacity: 0.4,
  },
  optionLabel: {
    color: colors.foreground,
    fontWeight: typography.fontWeight.medium,
    fontSize: typography.fontSize.sm,
  },
  optionLabelActive: {
    color: colors.onBrand,
    fontWeight: typography.fontWeight.semibold,
  },
  secondaryText: {
    fontSize: typography.fontSize.xs,
    fontWeight: typography.fontWeight.regular,
    color: colors.foregroundMuted,
  },
  secondaryTextActive: {
    color: colors.onBrand,
  },
  optionLabelDisabled: {
    color: colors.foregroundMuted,
  },
}));
