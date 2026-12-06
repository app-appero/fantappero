import { HIT_SLOP_LINK, HIT_SLOP_NAME } from "../layout/touchTarget";
import { closeButtonStyle, secondaryLabelStyle } from "../theme/buttonStyle";
import type { AthleteCard } from "@fantappero/contracts";
import { athleteAverageView, avatarInitials, formatFantasyPoints,
  LOCKED_CARD_LABEL,
  matchupSummary,
  playerAvatarUrl,
  providerPositionLabel,
  REPLACE_IN_LINEUP_LABEL,
} from "@fantappero/contracts";
import { theme } from "@fantappero/ui/theme";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { fetchAthleteCard } from "../api/leagues";
import { AppButton } from "../components/AppButton";
import { UiStatePanel } from "../components/UiStatePanel";
import { AthleteMarketTags } from "../market/AthleteMarketTags";
import {
  careerRowModels,
  currentSeasonAverage,
  currentSeasonSummary,
  isGoalkeeperRole,
  seasonStatsFacts,
} from "./athleteCareer";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { lazyStyles } from "../theme/lazyStyles";
import { AvatarImage } from "../components/AvatarImage";
import { MatchRatingsSection } from "./MatchRatingsSection";

const { colors, spacing, radius, typography } = theme;

const ROLE_LABEL: Record<string, string> = {
  P: "Portiere",
  D: "Difensore",
  C: "Centrocampista",
  A: "Attaccante",
};

/** In fondo alla scheda: «Sostituisci in formazione» o la dicitura «Bloccato» (1.7). */
export type AthleteCardFooterSpec = { kind: "replace"; onPress: () => void } | { kind: "locked" };

export type AthleteCardOpenOptions = {
  /** Turno di riferimento per «Contro chi gioca»; senza, la riga non c'è. */
  roundId?: string | null;
  footer?: AthleteCardFooterSpec | null;
};

type AthleteCardContextValue = {
  open: (athleteId: string, options?: AthleteCardOpenOptions) => void;
};

const AthleteCardContext = createContext<AthleteCardContextValue | null>(null);
const AthleteCardRoundContext = createContext<string | null>(null);

/** Le schede aperte qui dentro (Formazione, Turni fantallenatori) usano questo turno. */
export function AthleteCardRoundScope({
  roundId,
  children,
}: {
  roundId: string | null | undefined;
  children: ReactNode;
}) {
  return <AthleteCardRoundContext.Provider value={roundId ?? null}>{children}</AthleteCardRoundContext.Provider>;
}

export function useAthleteCard(): AthleteCardContextValue | null {
  const card = useContext(AthleteCardContext);
  const scopeRoundId = useContext(AthleteCardRoundContext);
  return useMemo(
    () =>
      card
        ? {
            open: (athleteId: string, options?: AthleteCardOpenOptions) =>
              card.open(athleteId, { ...options, roundId: options?.roundId ?? scopeRoundId }),
          }
        : null,
    [card, scopeRoundId],
  );
}

/** Nome cliccabile. Senza provider resta testo normale. */
export function AthleteName({
  athleteId,
  children,
  style,
  containerStyle,
  numberOfLines,
  plain,
  fit,
}: {
  athleteId?: string | null;
  children: string;
  /** Senza sottolineatura né colore link: il nome resta toccabile ma si legge come testo. */
  plain?: boolean;
  /** Riduce il carattere pur di mostrare il nome intero su una riga. */
  fit?: boolean;
  style?: StyleProp<TextStyle>;
  /** Layout della cella: applicato al Pressable, o al testo se la scheda non è disponibile. */
  containerStyle?: StyleProp<ViewStyle>;
  numberOfLines?: number;
}) {
  const card = useAthleteCard();
  if (!card || !athleteId) {
    return (
      <Text style={[style, containerStyle as StyleProp<TextStyle>]} numberOfLines={numberOfLines}>
        {children}
      </Text>
    );
  }
  return (
    <Pressable
      style={containerStyle}
      accessibilityRole="button"
      accessibilityLabel={`Apri scheda di ${children}`}
      hitSlop={HIT_SLOP_NAME}
      onPress={() => card.open(athleteId)}
    >
      <Text
        style={[style, plain ? null : styles.link]}
        numberOfLines={numberOfLines}
        adjustsFontSizeToFit={fit}
        minimumFontScale={fit ? 0.6 : undefined}
      >
        {children}
      </Text>
    </Pressable>
  );
}

function formatIsoDate(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) {
    return value;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function roleLabel(code: string | null): string | null {
  if (!code) {
    return null;
  }
  return ROLE_LABEL[code] ? `${ROLE_LABEL[code]} (${code})` : code;
}

function initials(name: string): string {
  return avatarInitials(name, { words: "first-last", singleWordLength: 2 });
}

function MatchupRows({ card }: { card: AthleteCard }) {
  const summary = matchupSummary(card.matchups);
  if (summary.kind === "hidden") {
    return null;
  }
  return (
    <View style={styles.matchups} testID="athlete-card-matchups">
      {summary.kind === "rest" ? (
        <Text style={styles.matchRest}>{summary.text}</Text>
      ) : (
        summary.lines.map((line) => (
          <View key={line.key} style={styles.matchRow} accessible accessibilityLabel={line.text}>
            <Text style={styles.matchChip}>{line.venue}</Text>
            <Text style={styles.matchText}>
              {line.opponent}
              {line.score ? ` · ${line.score}` : ""}
              {line.minute ? ` · ${line.minute}` : ""}
            </Text>
          </View>
        ))
      )}
    </View>
  );
}

function AthleteCardView({ card }: { card: AthleteCard }) {
  const facts: Array<{ label: string; value: string; note?: string | null }> = [];
  const birth = formatIsoDate(card.birthDate);
  if (birth) {
    facts.push({ label: "Nascita", value: card.age != null ? `${birth} · ${card.age} anni` : birth });
  } else if (card.age != null) {
    facts.push({ label: "Età", value: `${card.age} anni` });
  }
  if (card.nationality) {
    facts.push({ label: "Nazionalità", value: card.nationality });
  }
  if (card.height) {
    facts.push({ label: "Altezza", value: card.height });
  }
  if (card.weight) {
    facts.push({ label: "Peso", value: card.weight });
  }
  const role = roleLabel(card.effectiveRole ?? card.role);
  if (role) {
    facts.push({
      label: card.effectiveRole && card.role && card.effectiveRole !== card.role ? "Ruolo in lega" : "Ruolo",
      value: role,
    });
  }
  if (card.providerPositionRaw) {
    facts.push({ label: "Posizione del fornitore", value: providerPositionLabel(card.providerPositionRaw) });
  }
  if (card.shirtNumber != null) {
    facts.push({ label: "Maglia", value: String(card.shirtNumber) });
  }
  if (card.injured != null) {
    facts.push({ label: "Stato", value: card.injured ? "Infortunato" : "Disponibile" });
  }
  if (card.live) {
    facts.unshift({
      label: "Voto live",
      value: card.live.score != null ? `${formatFantasyPoints(card.live.score)}${card.live.isFantasy ? "" : " (voto provider)"}` : "In corso",
    });
  }
  // Carriera (1.3): con la stagione in corso nello storico, le sue caselle prendono il posto
  // delle statistiche del campionato; senza (backend più vecchio) resta tutto come prima.
  const goalkeeper = isGoalkeeperRole(card.effectiveRole ?? card.role);
  const careerRows = careerRowModels(card.career, { goalkeeper });
  // «Media voto»: quella di quest'anno; senza voti di quest'anno la media dell'ultima stagione con
  // voti («Media 25/26»); senza nessun voto «—» con «Nessun voto ancora» (Rosario 29/11, 1.5).
  // Stessa scelta del sito, per la griglia e per la casella della stagione in corso.
  const average = athleteAverageView({
    current: currentSeasonAverage(card.career) ?? card.seasonStats?.averageRating,
    seasonAverage: card.seasonAverage,
    career: card.career,
  });
  const currentSeason = currentSeasonSummary(card.career, { goalkeeper, average });
  if (!currentSeason) {
    facts.push(...seasonStatsFacts(card.seasonStats, average));
  }

  return (
    <View testID="athlete-card">
      <View style={styles.hero}>
        {card.athleteId ? (
          <View style={styles.photo}>
            <AvatarImage uri={playerAvatarUrl(card.athleteId, card.clubName)} style={styles.photo} size={72} />
          </View>
        ) : (
          <View style={[styles.photo, styles.photoEmpty]}>
            <Text style={styles.initials}>{initials(card.canonicalName)}</Text>
          </View>
        )}
        <View style={styles.heroText}>
          <Text style={styles.sub}>
            {[card.firstName, card.lastName].filter(Boolean).join(" ") || card.canonicalName}
          </Text>
          <Text style={styles.sub}>{card.clubName ?? "Club non disponibile"}</Text>
          {/* Come nel canvas: in alto solo il Valore; le medie sono nella stagione e nella carriera. */}
          <AthleteMarketTags fields={{ marketValue: card.marketValue }} testID="athlete-card-market-tags" />
        </View>
      </View>
      <MatchupRows card={card} />
      <View style={styles.facts}>
        {facts.map((fact) => (
          <View key={fact.label} style={styles.fact}>
            <Text style={styles.factLabel}>{fact.label}</Text>
            <Text style={styles.factValue}>{fact.value}</Text>
            {fact.note ? <Text style={styles.factNote}>{fact.note}</Text> : null}
          </View>
        ))}
      </View>
      {currentSeason ? (
        <View testID="athlete-card-current-season">
          <Text style={styles.sectionTitle}>{currentSeason.title}</Text>
          <View style={styles.tiles}>
            {currentSeason.tiles.map((tile) => (
              <View
                key={tile.key}
                style={styles.tile}
                accessible
                accessibilityLabel={`${tile.label}: ${tile.value}${tile.note ? `, ${tile.note}` : ""}`}
              >
                <Text style={styles.tileValue}>{tile.value}</Text>
                <Text style={styles.tileLabel} numberOfLines={2}>
                  {tile.label}
                </Text>
                {tile.note ? (
                  <Text style={styles.tileNote} numberOfLines={2}>
                    {tile.note}
                  </Text>
                ) : null}
              </View>
            ))}
          </View>
        </View>
      ) : null}
      {/* Voti per partita (1.6): prima della carriera; senza voti la sezione non c'è. */}
      <MatchRatingsSection ratings={card.seasonStats?.matchRatings} />
      {careerRows.length > 0 ? (
        <View testID="athlete-card-career">
          <Text style={styles.sectionTitle}>Carriera</Text>
          {careerRows.map((row) => (
            <View
              key={row.key}
              style={[styles.season, row.isCurrent ? styles.seasonCurrent : null]}
              accessible
              accessibilityLabel={row.accessibilityLabel}
              testID={row.isCurrent ? "athlete-card-career-current" : undefined}
            >
              <View style={styles.seasonHead}>
                <Text style={styles.seasonTitle}>
                  {row.title}
                  {row.isCurrent ? " ●" : ""}
                </Text>
                {row.competition ? <Text style={styles.seasonCompetition}>{row.competition}</Text> : null}
              </View>
              <View style={styles.seasonStats}>
                {row.stats.map((stat) => (
                  <Text key={stat.key} style={styles.seasonStat}>
                    <Text style={styles.seasonStatValue}>{stat.value}</Text> {stat.short}
                  </Text>
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : null}
      {careerRows.length > 0 ? null : <Text style={styles.sectionTitle}>Stagioni</Text>}
      {careerRows.length > 0 ? null : card.seasons.length === 0 ? (
        <Text style={styles.sub}>Nessuna stagione salvata dal provider.</Text>
      ) : (
        card.seasons.map((season) => (
          <Text key={`${season.seasonYear}-${season.clubName}-${season.shirtNumber ?? ""}`} style={styles.line}>
            {season.seasonYear} · {season.clubName}
            {season.shirtNumber != null ? ` · n. ${season.shirtNumber}` : ""}
            {season.positionRaw ? ` · ${season.positionRaw}` : ""}
            {season.isActive ? " · in rosa" : ""}
          </Text>
        ))
      )}
    </View>
  );
}

export function AthleteCardProvider({ children }: { children: ReactNode }) {
  const { accessToken, activeLeagueId } = useAuthSession();
  const [athleteId, setAthleteId] = useState<string | null>(null);
  const [options, setOptions] = useState<AthleteCardOpenOptions>({});
  const [card, setCard] = useState<AthleteCard | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback((nextId: string, nextOptions?: AthleteCardOpenOptions) => {
    setOptions(nextOptions ?? {});
    setAthleteId(nextId);
  }, []);
  const roundId = options.roundId ?? null;

  const close = useCallback(() => {
    setAthleteId(null);
  }, []);

  useEffect(() => {
    if (!athleteId) {
      setCard(null);
      setError(null);
      setLoading(false);
      return;
    }
    if (!activeLeagueId) {
      setCard(null);
      setLoading(false);
      setError("Seleziona una lega per aprire la scheda del calciatore.");
      return;
    }
    if (!accessToken) {
      setCard(null);
      setLoading(false);
      setError("Accedi per aprire la scheda del calciatore.");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCard(null);
    fetchAthleteCard(accessToken, activeLeagueId, athleteId, roundId)
      .then((result) => {
        if (!cancelled) {
          setCard(result);
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(getApiErrorMessage(loadError, "Impossibile caricare la scheda."));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, activeLeagueId, athleteId, roundId]);

  return (
    <AthleteCardContext.Provider value={{ open }}>
      {children}
      <Modal visible={athleteId != null} transparent animationType="fade" onRequestClose={close}>
        <View style={styles.backdrop}>
          <View style={styles.sheet} testID="athlete-card-modal">
            <View style={styles.header}>
              <Text style={styles.title}>{card?.canonicalName ?? "Calciatore"}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Chiudi" onPress={close} style={styles.closeButton}>
                <Text style={styles.close}>Chiudi</Text>
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.body}>
              {loading ? (
                <UiStatePanel
                  state="loading"
                  title="Caricamento scheda"
                  message="Recupero foto, anagrafica e rosa di lega…"
                  testID="athlete-card-loading"
                />
              ) : null}
              {!loading && error ? (
                <UiStatePanel
                  state="error"
                  title="Scheda non disponibile"
                  message={error}
                  testID="athlete-card-error"
                />
              ) : null}
              {!loading && !error && card ? <AthleteCardView card={card} /> : null}
            </ScrollView>
            {options.footer ? (
              <View style={styles.footer} testID="athlete-card-footer">
                {options.footer.kind === "replace" ? (
                  <AppButton
                    label={REPLACE_IN_LINEUP_LABEL}
                    onPress={() => {
                      const run = options.footer?.kind === "replace" ? options.footer.onPress : null;
                      close();
                      run?.();
                    }}
                    testID="athlete-card-replace"
                  />
                ) : (
                  <Text style={styles.lockedNote} testID="athlete-card-locked">
                    {LOCKED_CARD_LABEL}
                  </Text>
                )}
              </View>
            ) : null}
          </View>
        </View>
      </Modal>
    </AthleteCardContext.Provider>
  );
}

const styles = lazyStyles(() =>
  StyleSheet.create({
    matchups: {
      gap: spacing.xs,
      marginBottom: spacing.sm,
    },
    matchRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.xs,
    },
    matchChip: {
      color: colors.foreground,
      fontSize: typography.fontSize.xs,
      fontWeight: "700",
      paddingHorizontal: spacing.xs,
      paddingVertical: 2,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundSubtle,
      overflow: "hidden",
    },
    matchText: {
      flexShrink: 1,
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
    },
    matchRest: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
    },
    footer: {
      padding: spacing.md,
      borderTopWidth: 1,
      borderTopColor: colors.border,
    },
    lockedNote: {
      minHeight: 44,
      textAlign: "center",
      textAlignVertical: "center",
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
      fontWeight: "700",
    },
    link: {
      color: colors.accent,
      textDecorationLine: "underline",
    },
    backdrop: {
      flex: 1,
      backgroundColor: "rgba(6, 9, 16, 0.72)",
      justifyContent: "center",
      padding: spacing.md,
    },
    sheet: {
      maxHeight: "88%",
      backgroundColor: colors.backgroundElevated,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.border,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: spacing.sm,
      padding: spacing.md,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    title: {
      flex: 1,
      color: colors.foreground,
      fontSize: typography.fontSize.lg,
      fontWeight: "700",
    },
    // «Chiudi» è un pulsante secondario vero (scelta di stile 3), non più testo semplice.
    closeButton: closeButtonStyle(),
    close: secondaryLabelStyle(),
    body: {
      padding: spacing.md,
      gap: spacing.xs,
    },
    hero: {
      flexDirection: "row",
      alignItems: "center",
      gap: spacing.md,
      marginBottom: spacing.sm,
    },
    heroText: {
      flex: 1,
      gap: 2,
    },
    photo: {
      width: 72,
      height: 72,
      borderRadius: 36,
      backgroundColor: colors.backgroundSubtle,
    },
    photoEmpty: {
      alignItems: "center",
      justifyContent: "center",
    },
    initials: {
      color: colors.foregroundMuted,
      fontWeight: "700",
      fontSize: typography.fontSize.md,
    },
    sub: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.sm,
    },
    facts: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: spacing.sm,
      marginBottom: spacing.sm,
    },
    fact: {
      width: "47%",
      gap: 2,
    },
    factLabel: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.xs,
    },
    factValue: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
    },
    factNote: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.xs,
    },
    sectionTitle: {
      color: colors.foreground,
      fontWeight: "700",
      marginTop: spacing.sm,
      marginBottom: spacing.xs,
    },
    line: {
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      marginBottom: 2,
    },
    // Stagione in corso e carriera (1.3, canvas «Scheda calciatore»): caselle a 3 per riga e
    // una scheda per stagione che va a capo, niente scorrimento orizzontale sul telefono.
    tiles: {
      flexDirection: "row",
      flexWrap: "wrap",
      gap: spacing.xs,
      marginBottom: spacing.xs,
    },
    tile: {
      width: "31.5%",
      alignItems: "center",
      gap: 2,
      paddingVertical: spacing.xs,
      paddingHorizontal: 4,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundSubtle,
    },
    tileValue: {
      color: colors.foreground,
      fontSize: typography.fontSize.md,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    tileLabel: {
      color: colors.foregroundMuted,
      fontSize: 11,
      textAlign: "center",
    },
    tileNote: {
      color: colors.foregroundMuted,
      fontSize: 10,
      textAlign: "center",
    },
    season: {
      gap: 4,
      padding: spacing.sm,
      marginBottom: spacing.xs,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.backgroundSubtle,
    },
    seasonCurrent: {
      borderColor: colors.success,
    },
    seasonHead: {
      flexDirection: "row",
      flexWrap: "wrap",
      justifyContent: "space-between",
      columnGap: spacing.sm,
    },
    seasonTitle: {
      flexShrink: 1,
      color: colors.foreground,
      fontSize: typography.fontSize.sm,
      fontWeight: "700",
    },
    seasonCompetition: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.xs,
    },
    seasonStats: {
      flexDirection: "row",
      flexWrap: "wrap",
      columnGap: spacing.sm,
      rowGap: 2,
    },
    seasonStat: {
      color: colors.foregroundMuted,
      fontSize: typography.fontSize.xs,
    },
    seasonStatValue: {
      color: colors.foreground,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
  }),
);
