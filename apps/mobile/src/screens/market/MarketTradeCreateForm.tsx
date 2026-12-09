import type { AthleteMarketFields, FantasyRosterSlot, TeamRosterPlayer } from "@fantappero/contracts";
import { countWithNoun } from "@fantappero/contracts";
import { GradientFill } from "../../components/GradientFill";
import { DateTimeField, formatDateTimeValue } from "../../components/DateTimeField";
import { AthleteMarketTags } from "../../market/AthleteMarketTags";
import { Pressable, Text, View } from "react-native";
import { AthleteName } from "../../athletes/AthleteCard";
import { AppTextInput as TextInput } from "../../components/AppTextInput";
import { HScroll } from "../../components/HScroll";
import type { OptionPickerOption } from "../../components/OptionPicker";
import { UiStatePanel } from "../../components/UiStatePanel";
import { marketUiStyles as styles } from "../../market/marketUiStyles";
import { roleBadgeColors } from "../roster/rosterHelpers";
import { useState } from "react";
import { HIT_SLOP_CHIP } from "../../layout/touchTarget";

/** Ruolo, squadra e (1.3) Valore e media stagionale dal listone della lega. */
export type TradeAthleteMeta = { role: string | null; club: string | null } & AthleteMarketFields;

/** Riga selezionabile con pallino del ruolo, squadra e prezzo di acquisto. */
function AthleteCheckRow({
  label,
  athleteId,
  checked,
  onToggle,
  disabled = false,
  meta,
  price,
  testID,
}: {
  label: string;
  athleteId?: string | null;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
  meta?: TradeAthleteMeta;
  price?: number | null;
  testID?: string;
}) {
  const dot = roleBadgeColors(meta?.role);
  return (
    <Pressable
      style={[styles.pickRow, checked && styles.pickRowActive, disabled && styles.disabled]}
      onPress={onToggle}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ disabled, checked }}
      testID={testID}
    >
      <View style={[styles.checkBox, checked && styles.checkBoxActive]}>
        {checked ? <Text style={styles.pillLabelActive}>✓</Text> : null}
      </View>
      <View style={[styles.proposalAvatar, { width: 30, height: 30, borderRadius: 15, backgroundColor: dot.backgroundColor }]}>
        <Text style={[styles.proposalAvatarLabel, { color: dot.color }]}>{meta?.role ?? "?"}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <AthleteName athleteId={athleteId} style={styles.optionLabel} numberOfLines={1} plain>
          {label}
        </AthleteName>
        {meta?.club ? <Text style={styles.meta}>{meta.club}</Text> : null}
        <AthleteMarketTags fields={meta} testID={testID ? `${testID}-tags` : undefined} />
      </View>
      {price != null ? <Text style={styles.heroValue}>{price}</Text> : null}
    </Pressable>
  );
}

const PREVIEW_LIMIT = 6;

/**
 * Pannello di scelta giocatori (tuoi o dell'altra squadra) con ricerca e filtro per ruolo.
 * Esportato: lo riusa anche il form della controproposta in MarketTradeList.tsx, per la
 * stessa esperienza di selezione dell'invio di una nuova proposta (non più checkbox).
 */
export function PickPanel({
  title,
  hint,
  rows,
  selected,
  onToggle,
  meta,
  disabled,
  emptyText,
  testID,
}: {
  title: string;
  hint: string;
  rows: Array<{ athleteId: string; name: string; price: number | null }>;
  selected: string[];
  onToggle: (athleteId: string) => void;
  meta: Map<string, TradeAthleteMeta>;
  disabled?: boolean;
  emptyText: string;
  testID: string;
}) {
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<"all" | "P" | "D" | "C" | "A">("all");
  const [showAll, setShowAll] = useState(false);
  const needle = query.trim().toLocaleLowerCase("it-IT");
  const filtered = rows.filter((row) => {
    const m = meta.get(row.athleteId);
    if (role !== "all" && m?.role !== role) {
      return false;
    }
    return !needle || `${row.name} ${m?.club ?? ""}`.toLocaleLowerCase("it-IT").includes(needle);
  });
  // I selezionati restano sempre visibili anche con l'elenco ridotto.
  const ordered = [...filtered].sort((a, b) => Number(selected.includes(b.athleteId)) - Number(selected.includes(a.athleteId)));
  const visible = showAll || needle || role !== "all" ? ordered : ordered.slice(0, PREVIEW_LIMIT);
  return (
    <View style={styles.proposalCard} testID={testID}>
      <View style={styles.proposalHead}>
        <View style={{ flex: 1 }}>
          <Text style={styles.sectionTitle}>{title}</Text>
          <Text style={styles.meta}>{hint}</Text>
        </View>
        {selected.length > 0 ? (
          <View style={styles.creditsChip}>
            <Text style={styles.creditsChipLabel}>{countWithNoun(selected.length, "scelto", "scelti")}</Text>
          </View>
        ) : null}
      </View>
      {rows.length === 0 ? (
        <Text style={styles.meta}>{emptyText}</Text>
      ) : (
        <>
          <TextInput
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="Cerca per nome o squadra"
            autoCapitalize="none"
            autoCorrect={false}
          />
          <HScroll>
            {(["all", "P", "D", "C", "A"] as const).map((value) => (
              <Pressable hitSlop={HIT_SLOP_CHIP} key={value} style={[styles.pill, role === value && styles.pillActive]} onPress={() => setRole(value)}>
                {role === value ? <GradientFill /> : null}
                <Text style={[styles.pillLabel, role === value && styles.pillLabelActive]}>{value === "all" ? "Tutti" : value}</Text>
              </Pressable>
            ))}
          </HScroll>
          <View style={{ gap: 6 }}>
            {visible.map((row) => (
              <AthleteCheckRow
                key={row.athleteId}
                label={row.name}
                athleteId={row.athleteId}
                checked={selected.includes(row.athleteId)}
                disabled={disabled}
                onToggle={() => onToggle(row.athleteId)}
                meta={meta.get(row.athleteId)}
                price={row.price}
                testID={`${testID}-${row.athleteId}`}
              />
            ))}
            {filtered.length === 0 ? <Text style={styles.meta}>Nessun giocatore trovato.</Text> : null}
          </View>
          {!showAll && !needle && role === "all" && ordered.length > PREVIEW_LIMIT ? (
            <Pressable hitSlop={HIT_SLOP_CHIP} style={styles.secondaryButton} onPress={() => setShowAll(true)}>
              <Text style={styles.secondaryButtonLabel}>{`Mostra tutti (${ordered.length})`}</Text>
            </Pressable>
          ) : null}
        </>
      )}
    </View>
  );
}

export type CreditsDirection = "offer" | "request";

/**
 * Un solo campo numerico "Crediti" + un verso (offri/chiedi): la proposta ha quasi
 * sempre credito in un verso solo, avere due campi "che dai"/"che ricevi" impilati
 * era confusionario quando uno dei due restava sempre a 0. Stesso componente usato
 * anche dal form della controproposta (MarketTradeList.tsx).
 */
export function CreditsDirectionField({
  direction,
  amount,
  disabled,
  onDirectionChange,
  onAmountChange,
  testIDPrefix,
}: {
  direction: CreditsDirection;
  amount: string;
  disabled?: boolean;
  onDirectionChange: (direction: CreditsDirection) => void;
  onAmountChange: (amount: string) => void;
  testIDPrefix: string;
}) {
  return (
    <>
      <Text style={styles.fieldLabel}>Crediti</Text>
      <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 8, marginBottom: 6 }}>
        <Pressable
          hitSlop={HIT_SLOP_CHIP}
          style={[styles.pill, direction === "offer" && styles.pillActive]}
          disabled={disabled}
          onPress={() => onDirectionChange("offer")}
          accessibilityRole="radio"
          accessibilityState={{ selected: direction === "offer" }}
          testID={`${testIDPrefix}-credits-direction-offer`}
        >
          {direction === "offer" ? <GradientFill /> : null}
          <Text style={[styles.pillLabel, direction === "offer" && styles.pillLabelActive]}>Offri</Text>
        </Pressable>
        <Pressable
          hitSlop={HIT_SLOP_CHIP}
          style={[styles.pill, direction === "request" && styles.pillActive]}
          disabled={disabled}
          onPress={() => onDirectionChange("request")}
          accessibilityRole="radio"
          accessibilityState={{ selected: direction === "request" }}
          testID={`${testIDPrefix}-credits-direction-request`}
        >
          {direction === "request" ? <GradientFill /> : null}
          <Text style={[styles.pillLabel, direction === "request" && styles.pillLabelActive]}>Chiedi</Text>
        </Pressable>
      </View>
      <TextInput
        style={[styles.input, disabled && styles.disabled]}
        value={amount}
        onChangeText={onAmountChange}
        keyboardType="numeric"
        editable={!disabled}
        testID={`${testIDPrefix}-credits-amount`}
      />
    </>
  );
}

/** Nuova proposta di scambio: giocatori offerti/richiesti, crediti e scadenza (EP08-05/06). */
export function MarketTradeCreateForm({
  recipientOptions,
  recipientTeamId,
  onRecipientTeamIdChange,
  ownedSlots,
  offeredAthleteIds,
  onToggleOffered,
  recipientPlayers,
  recipientRosterLoading,
  recipientRosterError,
  onRetryRecipientRoster,
  requestedAthleteIds,
  onToggleRequested,
  creditsDirection,
  onCreditsDirectionChange,
  creditsAmount,
  onCreditsAmountChange,
  expiresAt,
  onExpiresAtChange,
  createError,
  creating,
  onSubmit,
  athleteMeta,
}: {
  recipientOptions: readonly OptionPickerOption[];
  recipientTeamId: string;
  onRecipientTeamIdChange: (teamId: string) => void;
  ownedSlots: FantasyRosterSlot[];
  offeredAthleteIds: string[];
  onToggleOffered: (athleteId: string) => void;
  recipientPlayers: TeamRosterPlayer[];
  recipientRosterLoading: boolean;
  recipientRosterError: string | null;
  onRetryRecipientRoster: () => void;
  requestedAthleteIds: string[];
  onToggleRequested: (athleteId: string) => void;
  creditsDirection: CreditsDirection;
  onCreditsDirectionChange: (direction: CreditsDirection) => void;
  creditsAmount: string;
  onCreditsAmountChange: (value: string) => void;
  expiresAt: string;
  onExpiresAtChange: (value: string) => void;
  createError: string | null;
  creating: boolean;
  onSubmit: () => void;
  /** Ruolo e squadra di ogni calciatore, dal listone della lega. */
  athleteMeta: Map<string, TradeAthleteMeta>;
}) {
  const canPropose = ownedSlots.length > 0;
  const recipientName = recipientOptions.find((row) => row.value === recipientTeamId)?.label ?? null;
  const nameOf = (id: string, fallback: string) =>
    ownedSlots.find((slot) => slot.athleteId === id)?.athleteName ??
    recipientPlayers.find((player) => player.athleteId === id)?.athleteName ??
    fallback;
  const creditsLabel = Number(creditsAmount) > 0 ? `${creditsAmount} cr.` : "";
  const giveText = [
    ...offeredAthleteIds.map((id) => nameOf(id, "Giocatore")),
    creditsDirection === "offer" ? creditsLabel : "",
  ]
    .filter(Boolean)
    .join(" + ");
  const getText = [
    ...requestedAthleteIds.map((id) => nameOf(id, "Giocatore")),
    creditsDirection === "request" ? creditsLabel : "",
  ]
    .filter(Boolean)
    .join(" + ");
  return (
    <View style={{ gap: 12 }} testID="market-trade-form-section">
      <Text style={styles.sectionTitle}>Nuova proposta</Text>
      {canPropose ? null : (
        <UiStatePanel
          state="empty"
          title="Nessun calciatore in rosa"
          message="Assegna almeno un calciatore alla rosa per proporre uno scambio."
          testID="market-trade-empty-roster"
        />
      )}
      <View style={styles.proposalCard} testID="market-trade-create-form">
        <Text style={styles.sideLabel}>1 · Con chi scambi</Text>
        <HScroll testID="market-trade-recipient">
          {recipientOptions.map((option) => (
            <Pressable
              hitSlop={HIT_SLOP_CHIP}
              key={option.value}
              style={[styles.pill, recipientTeamId === option.value && styles.pillActive]}
              disabled={!canPropose}
              onPress={() => onRecipientTeamIdChange(option.value)}
              testID={`market-trade-recipient-${option.value}`}
            >
              {recipientTeamId === option.value ? <GradientFill /> : null}
              <Text style={[styles.pillLabel, recipientTeamId === option.value && styles.pillLabelActive]}>{option.label}</Text>
            </Pressable>
          ))}
        </HScroll>
        {recipientOptions.length === 0 ? <Text style={styles.meta}>Non ci sono altre squadre in questa lega.</Text> : null}
      </View>

      <PickPanel
        testID="market-trade-offered-athletes"
        title="2 · Tu dai"
        hint="Scegli uno o più giocatori della tua rosa"
        rows={ownedSlots.map((slot) => ({ athleteId: slot.athleteId as string, name: slot.athleteName ?? "Giocatore", price: slot.purchaseCredits ?? null }))}
        selected={offeredAthleteIds}
        onToggle={onToggleOffered}
        meta={athleteMeta}
        disabled={!canPropose}
        emptyText="Nessun giocatore in rosa da offrire."
      />

      <View style={{ gap: 12 }} testID="market-trade-requested-athletes">
        {!recipientTeamId ? (
          <View style={styles.proposalCard}>
            <Text style={styles.sectionTitle}>3 · Tu ricevi</Text>
            <Text style={styles.meta}>Scegli prima la squadra: qui compaiono i suoi giocatori.</Text>
          </View>
        ) : recipientRosterLoading ? (
          <UiStatePanel state="loading" title="Caricamento rosa" message="Recupero i giocatori della squadra selezionata…" testID="market-trade-recipient-loading" />
        ) : recipientRosterError ? (
          <View style={{ gap: 8 }}>
            <UiStatePanel state="error" title="Rosa non disponibile" message={recipientRosterError} testID="market-trade-recipient-error" />
            <Pressable hitSlop={HIT_SLOP_CHIP} style={styles.secondaryButton} onPress={onRetryRecipientRoster}>
              <Text style={styles.secondaryButtonLabel}>Riprova</Text>
            </Pressable>
          </View>
        ) : (
          <PickPanel
            testID="market-trade-requested"
            title="3 · Tu ricevi"
            hint={`Scegli uno o più giocatori di ${recipientName ?? "questa squadra"}`}
            rows={recipientPlayers.map((player) => ({ athleteId: player.athleteId, name: player.athleteName, price: player.purchaseCredits ?? null }))}
            selected={requestedAthleteIds}
            onToggle={onToggleRequested}
            meta={athleteMeta}
            disabled={!canPropose}
            emptyText="Questa squadra non ha ancora giocatori in rosa."
          />
        )}
      </View>

      <View style={styles.proposalCard}>
        <Text style={styles.sideLabel}>4 · Crediti e scadenza (facoltativi)</Text>
        <CreditsDirectionField
          direction={creditsDirection}
          amount={creditsAmount}
          disabled={!canPropose}
          onDirectionChange={onCreditsDirectionChange}
          onAmountChange={onCreditsAmountChange}
          testIDPrefix="market-trade"
        />
        <DateTimeField
          label="Scadenza"
          value={expiresAt}
          onChange={onExpiresAtChange}
          placeholder="Scegli quando scade la proposta"
          min={formatDateTimeValue(new Date())}
          minHint="La scadenza deve essere futura"
          testID="market-trade-expires-at"
        />
      </View>

      {giveText || getText ? (
        <View style={styles.heroCard} testID="market-trade-summary">
          <Text style={styles.heroLabel}>Riepilogo</Text>
          <Text style={styles.modeTitle}>{`Dai: ${giveText || "—"}`}</Text>
          <Text style={styles.modeTitle}>{`Ricevi: ${getText || "—"}`}</Text>
        </View>
      ) : null}

      {createError ? (
        <Text style={styles.error} testID="market-trade-create-error">
          {createError}
        </Text>
      ) : null}

      <Pressable
        style={[styles.bigButton, (creating || !recipientTeamId || !canPropose) && styles.disabled]}
        disabled={creating || !recipientTeamId || !canPropose}
        onPress={onSubmit}
        testID="market-trade-create-submit"
      >
        <Text style={styles.bigButtonLabel}>{creating ? "Invio…" : "Invia proposta"}</Text>
      </Pressable>
    </View>
  );
}
