import { lazyStyles } from "../theme/lazyStyles";
import { dangerButtonStyle, dangerLabelStyle } from "../theme/buttonStyle";
import { cardShape } from "../theme/cardStyle";
import { selectedChipStyle } from "../theme/brandGradient";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { StyleSheet } from "react-native";

const { colors, spacing, typography, radius } = theme;

/** Shared styles for the global operator panel screens (mobile port of apps/web admin pages). */
export const adminUiStyles = lazyStyles(() => StyleSheet.create({
  section: {
    padding: spacing.md,
    ...cardShape(),
    backgroundColor: colors.backgroundElevated,
    gap: spacing.sm,
  },
  sectionTitle: {
    fontSize: typography.fontSize.lg,
    fontWeight: typography.fontWeight.semibold,
    color: colors.foreground,
  },
  meta: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.foreground,
    backgroundColor: colors.background,
    minHeight: 44,
  },
  button: {
    minHeight: 44,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.brand,
  },
  buttonLabel: {
    color: colors.onBrand,
    fontWeight: typography.fontWeight.semibold,
  },
  secondaryButton: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.background,
  },
  secondaryButtonLabel: {
    color: colors.foreground,
    fontWeight: typography.fontWeight.semibold,
  },
  // Pericolo (scelta di stile 3): «Elimina» è sempre rosso, uguale ovunque.
  dangerButton: dangerButtonStyle(),
  dangerButtonLabel: dangerLabelStyle(),
  disabled: {
    opacity: 0.5,
  },
  // Pulsante spento (1.6, verifica grafica del 2/12): colori espliciti al posto della trasparenza.
  // Con `opacity: 0.5` testo e fondo si fondevano («grigio su grigio», 3:1 nel tema chiaro);
  // qui il testo `foregroundMuted` sul fondo `backgroundSubtle` resta sopra 4,5:1 in entrambi i temi.
  // Si usa insieme a `buttonLabelDisabled` sull'etichetta, sia per `button` sia per `secondaryButton`.
  buttonDisabled: {
    backgroundColor: colors.backgroundSubtle,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  buttonLabelDisabled: {
    color: colors.foregroundMuted,
  },
  rowActions: {
    flexDirection: "row",
    gap: spacing.sm,
    flexWrap: "wrap",
  },
  linkCard: {
    borderWidth: 1,
    borderColor: colors.border,
    ...cardShape(),
    padding: spacing.md,
    backgroundColor: colors.background,
    gap: 2,
  },
  linkCardTitle: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.semibold,
  },
  linkCardHint: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  listRow: {
    padding: spacing.md,
    ...cardShape(),
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  identityRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  name: {
    color: colors.foreground,
    fontSize: typography.fontSize.md,
    fontWeight: typography.fontWeight.semibold,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.xs,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: "center",
  },
  chipActive: selectedChipStyle(getActiveColorScheme()),
  chipLabel: {
    color: colors.foregroundMuted,
    fontSize: typography.fontSize.sm,
  },
  chipLabelActive: {
    color: colors.onBrand,
    fontWeight: typography.fontWeight.semibold,
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: spacing.xs,
  },
  tableHeaderRow: {
    backgroundColor: colors.backgroundElevated,
  },
  tableCell: {
    flex: 1,
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
  },
  tableHeaderCell: {
    fontWeight: typography.fontWeight.semibold,
    color: colors.foregroundMuted,
  },
  confirmBox: {
    borderWidth: 1,
    borderColor: colors.warning,
    ...cardShape(),
    padding: spacing.md,
    gap: spacing.sm,
    backgroundColor: colors.backgroundElevated,
  },
  confirmOverlay: {
    flex: 1,
    justifyContent: "center",
    padding: spacing.lg,
    backgroundColor: "rgba(0,0,0,0.55)",
  },
}));
