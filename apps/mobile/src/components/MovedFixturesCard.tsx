import {
  movedFixtureTurnName,
  movedFixturesConfirmation,
  movedFixturesSummary,
} from "@fantappero/contracts";
import type { MovedFixturePolicy, MovedFixturesCase } from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import {
  movedFixtureOptionViews,
  movedFixtureRows,
  movedFixturesConfirmCopy,
  movedFixturesStatusLine,
} from "../leagues/movedFixtures";
import { MOVED_FIXTURES_COPY } from "../leagues/movedFixturesCopy";
import { cardShape } from "../theme/cardStyle";
import { dangerColor } from "../theme/buttonStyle";
import { lazyStyles } from "../theme/lazyStyles";
import { formatRomeDateTime } from "../utils/romeTime";
import { AppButton } from "./AppButton";
import { ConfirmDialog } from "./ConfirmDialog";

const { colors, spacing, typography, radius } = theme;

type PendingChoice = {
  roundId: string;
  roundNumber: number;
  leagueRoundNumber?: number | null;
  policy: MovedFixturePolicy;
};

export type MovedFixturesCardProps = {
  cases: readonly MovedFixturesCase[];
  /** Testo dell'errore di caricamento: si vede solo se non c'è nessun caso da mostrare. */
  loadError: string | null;
  /** Errore del server (in italiano) dopo una scelta che non è passata. */
  decideError: string | null;
  /** Caso per cui una scelta sta partendo: i suoi pulsanti sono spenti. */
  busyRoundId: string | null;
  /** Applica la scelta (dopo il «Sei sicuro?»). */
  onDecide: (roundId: string, policy: MovedFixturePolicy) => void | Promise<unknown>;
  testID?: string;
};

/**
 * «Partite spostate» in Amministrazione lega (solo admin, 1.6): per ogni turno con partite
 * spostate fuori dalle sue date, le partite con la nuova data e ora (ora di Roma), lo stato e le
 * due scelte con nome e spiegazione («Schiera subito» non si usa per ora). Una scelta non
 * disponibile resta visibile, spenta, con il motivo. Prima di applicare si chiede «Sei sicuro?»; un caso già deciso mostra solo la scelta.
 * Si vede solo se ci sono casi. Testi e funzioni dal patto dei dati (`@fantappero/contracts`).
 */
export function MovedFixturesCard({
  cases,
  loadError,
  decideError,
  busyRoundId,
  onDecide,
  testID = "moved-fixtures-card",
}: MovedFixturesCardProps) {
  const [choice, setChoice] = useState<PendingChoice | null>(null);
  const { texts } = MOVED_FIXTURES_COPY;

  if (cases.length === 0 && !loadError) {
    return null;
  }

  const nowMs = Date.now();
  const anyPending = cases.some((moved) => moved.status === "pending");
  const confirmCopy = choice
    ? movedFixturesConfirmCopy(
        movedFixturesConfirmation({
          roundNumber: choice.roundNumber,
          leagueRoundNumber: choice.leagueRoundNumber,
          policy: choice.policy,
        }),
        MOVED_FIXTURES_COPY,
      )
    : null;

  return (
    <>
      <View style={styles.card} testID={testID}>
        <Text style={styles.title} accessibilityRole="header" testID={`${testID}-title`}>
          {texts.title}
        </Text>
        {anyPending ? (
          <Text style={styles.body} testID={`${testID}-intro`}>
            {texts.intro}
          </Text>
        ) : null}
        {cases.length === 0 && loadError ? (
          <Text style={styles.error} accessibilityRole="alert" testID={`${testID}-load-error`}>
            {loadError}
          </Text>
        ) : null}
        {decideError ? (
          <Text style={styles.error} accessibilityRole="alert" testID={`${testID}-error`}>
            {decideError}
          </Text>
        ) : null}
        {cases.map((moved) => {
          const status = movedFixturesStatusLine(moved, nowMs, MOVED_FIXTURES_COPY);
          const rows = movedFixtureRows(moved.fixtures, formatRomeDateTime);
          const busy = busyRoundId === moved.roundId;
          const options = movedFixtureOptionViews(moved, MOVED_FIXTURES_COPY, busy);
          const decidedText = moved.policy ? MOVED_FIXTURES_COPY.policyTexts[moved.policy] : null;
          const caseID = `${testID}-case-${moved.roundId}`;
          return (
            <View key={moved.roundId} style={styles.caseBox} testID={caseID}>
              <Text style={styles.caseTitle} accessibilityRole="header" testID={`${caseID}-title`}>
                {movedFixtureTurnName(moved)}
              </Text>
              <Text style={styles.summary} testID={`${caseID}-summary`}>
                {movedFixturesSummary(moved.fixtures)}
              </Text>
              {rows.map((row) => (
                <View key={row.fixtureId} style={styles.fixtureRow} testID={`${caseID}-fixture-${row.fixtureId}`}>
                  {row.names ? <Text style={styles.fixtureNames}>{row.names}</Text> : null}
                  <Text style={styles.body}>
                    Nuova data e ora: {row.when}
                    {row.competitionName ? ` · ${row.competitionName}` : ""}
                  </Text>
                </View>
              ))}
              <View
                style={[styles.statusBar, status.tone === "pending" ? styles.statusPending : styles.statusDecided]}
                testID={`${caseID}-status`}
              >
                <Text style={styles.statusText}>{status.text}</Text>
                {status.autoNote ? (
                  <Text style={styles.body} testID={`${caseID}-auto-note`}>
                    {status.autoNote}
                  </Text>
                ) : null}
              </View>
              {moved.status === "decided" && decidedText ? (
                <Text style={styles.body} testID={`${caseID}-decided-description`}>
                  {decidedText.description}
                </Text>
              ) : null}
              {options.map((option) => (
                <View key={option.policy} style={styles.option}>
                  <AppButton
                    label={option.label}
                    variant="secondary"
                    disabled={option.disabled}
                    accessibilityLabel={
                      option.unavailableReason ? `${option.label}. ${option.unavailableReason}` : option.label
                    }
                    onPress={() =>
                      setChoice({
                        roundId: moved.roundId,
                        roundNumber: moved.roundNumber,
                        leagueRoundNumber: moved.leagueRoundNumber,
                        policy: option.policy,
                      })
                    }
                    testID={`${caseID}-${option.policy}`}
                  />
                  <Text style={styles.body} testID={`${caseID}-${option.policy}-description`}>
                    {option.description}
                  </Text>
                  {option.unavailableReason ? (
                    <Text style={styles.reason} testID={`${caseID}-${option.policy}-reason`}>
                      {option.unavailableReason}
                    </Text>
                  ) : null}
                </View>
              ))}
            </View>
          );
        })}
      </View>
      <ConfirmDialog
        copy={confirmCopy}
        busy={busyRoundId !== null}
        onCancel={() => setChoice(null)}
        onConfirm={() => {
          const picked = choice;
          setChoice(null);
          if (picked) {
            void onDecide(picked.roundId, picked.policy);
          }
        }}
        testID={`${testID}-confirm-dialog`}
      />
    </>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    card: {
      gap: spacing.md,
      padding: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundElevated,
      ...cardShape(),
    },
    title: {
      color: colors.foreground,
      fontSize: typography.fontSize.xl,
      fontWeight: typography.fontWeight.semibold,
    },
    body: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
    },
    error: {
      color: dangerColor(),
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
    caseBox: {
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.background,
    },
    caseTitle: {
      color: colors.foreground,
      fontSize: typography.fontSize.lg,
      fontWeight: typography.fontWeight.semibold,
    },
    summary: {
      color: colors.foreground,
      fontSize: typography.fontSize.md,
    },
    fixtureRow: {
      gap: 2,
    },
    fixtureNames: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
    // Come lo «skipReason» di Turni: riquadro con una barra a sinistra (arancio = da decidere, verde = deciso).
    statusBar: {
      gap: 2,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderWidth: 1,
      borderLeftWidth: 4,
      borderRadius: radius.md,
    },
    statusPending: { borderColor: colors.warning },
    statusDecided: { borderColor: colors.success },
    statusText: {
      color: colors.foreground,
      fontSize: typography.fontSize.md,
      fontWeight: typography.fontWeight.semibold,
    },
    option: {
      gap: spacing.xs,
    },
    reason: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      fontWeight: typography.fontWeight.semibold,
    },
  }),
);
