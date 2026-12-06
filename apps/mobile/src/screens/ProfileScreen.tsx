import type { RootStackParamList } from "../navigation/types";
import { dangerButtonStyle, dangerLabelStyle } from "../theme/buttonStyle";
import { InitialsAvatar } from "../components/InitialsAvatar";
import { cardShape } from "../theme/cardStyle";
import { lazyStyles } from "../theme/lazyStyles";
import {
  DELETE_ACCOUNT_CONFIRMATION_PHRASE,
  PROFILE_LANGUAGE_OPTIONS,
  PROFILE_TIMEZONE_OPTIONS,
  type UserProfile,
} from "@fantappero/contracts";
import { getActiveColorScheme, theme } from "@fantappero/ui/theme";
import { switchTrackColors } from "../theme/switchColors";
import * as ImagePicker from "expo-image-picker";
import { useCallback, useMemo, useRef, useState } from "react";
import { useNavigation } from "@react-navigation/core";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from "react-native";
import { AppTextInput as TextInput } from "../components/AppTextInput";
import { AvatarWithFallback } from "../components/AvatarWithFallback";
import { deleteAccount } from "../api/privacy";
import {
  AVATAR_MAX_BYTES,
  fetchProfile,
  removeAvatar,
  updateInviteAvailability,
  updateProfile,
  uploadAvatar,
} from "../api/profile";
import { NotificationEventSettings } from "../components/NotificationEventSettings";
import { PageBreadcrumb } from "../components/PageBreadcrumb";
import { ScreenTabs } from "../components/ScreenTabs";
import { UiStatePanel } from "../components/UiStatePanel";
import { useScreenData } from "../hooks/useScreenData";
import { PROFILE_TABS } from "../layout/notificationLabels";
import { PageContainer } from "../layout/PageContainer";
import { deleteAccountAndForget } from "../session/accountDeletion";
import { getApiErrorMessage, useAuthSession } from "../session/DemoSessionContext";
import { clearLastUser } from "../session/lastUser";
import { useAppTheme } from "../theme/AppTheme";
import { THEME_OPTIONS } from "../theme/themePreference";
import {
  clearThemeScroll,
  pendingThemeScroll,
  rememberScrollBeforeThemeChange,
  themeScrollTarget,
} from "../theme/themeScrollRestore";
import { resolveAvatarUrl } from "../utils/avatar";

const { colors, spacing, typography, radius } = theme;

function parseQuietHour(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (trimmed === "") {
    return null;
  }
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const parsed = Number(trimmed);
  if (parsed < 0 || parsed > 23) {
    return undefined;
  }
  return parsed;
}

function ThemePreferenceSection({ onBeforeChange }: { onBeforeChange?: () => void } = {}) {
  const { preference, setPreference, resolvedColors } = useAppTheme();
  // Stili calcolati qui con useMemo, legati a resolvedColors (a sua volta
  // legato a `scheme` in AppTheme.tsx), invece di leggerli dall'oggetto
  // `colors` condiviso e mutato altrove (lazyStyles/styles.* più sotto): è
  // proprio questa sezione quella che restava con i colori vecchi nonostante
  // si colleghi già al contesto del tema — qui il colore arriva da React
  // stesso (props → render), non da una lettura al volo di uno stato esterno
  // mutabile, quindi non può restare incoerente col resto in nessun caso.
  const own = useMemo(
    () =>
      StyleSheet.create({
        section: {
          gap: spacing.sm,
          marginBottom: spacing.lg,
          padding: spacing.lg,
          ...cardShape(),
          borderWidth: 1,
          borderColor: resolvedColors.border,
          backgroundColor: resolvedColors.backgroundElevated,
        },
        sectionTitle: {
          fontSize: typography.fontSize.xl,
          fontStyle: "italic",
          fontWeight: "800",
          textTransform: "uppercase",
          color: resolvedColors.foreground,
        },
        label: {
          fontSize: typography.fontSize.sm,
          fontWeight: typography.fontWeight.medium,
          color: resolvedColors.foregroundMuted,
        },
        hint: {
          fontSize: typography.fontSize.sm,
          color: resolvedColors.foregroundMuted,
        },
        optionList: { gap: spacing.xs },
        option: {
          borderWidth: 1,
          borderColor: resolvedColors.border,
          borderRadius: radius.md,
          padding: spacing.sm,
        },
        optionSelected: {
          borderColor: resolvedColors.accent,
          backgroundColor: resolvedColors.backgroundElevated,
        },
        optionLabel: {
          color: resolvedColors.foreground,
          fontSize: typography.fontSize.sm,
        },
      }),
    [resolvedColors],
  );
  return (
    <View style={own.section} testID="profile-theme-section">
      <Text style={own.sectionTitle}>Aspetto</Text>
      <Text style={own.label}>Tema</Text>
      <Text style={own.hint}>Chiaro, scuro oppure lo stesso del sistema.</Text>
      <View style={own.optionList}>
        {THEME_OPTIONS.map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected: preference === option.value }}
            onPress={() => {
              if (option.value !== preference) {
                onBeforeChange?.();
              }
              setPreference(option.value);
            }}
            style={[own.option, preference === option.value && own.optionSelected]}
            testID={`profile-theme-${option.value}`}
          >
            <Text style={own.optionLabel}>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** Profilo utente — preferenze e privacy via API (EP02-02). */
export function ProfileScreen() {
  const [activeTab, setActiveTab] = useState<"utente" | "notifiche">("utente");
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { accessToken, logout, updateDisplayName } = useAuthSession();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [nickname, setNickname] = useState("");
  const [timezone, setTimezone] = useState("Europe/Rome");
  const [notificationsEmail, setNotificationsEmail] = useState(true);
  const [notificationsPush, setNotificationsPush] = useState(true);
  const [quietHoursStartHour, setQuietHoursStartHour] = useState("");
  const [quietHoursEndHour, setQuietHoursEndHour] = useState("");
  const [availableForInvites, setAvailableForInvites] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [deletePassword, setDeletePassword] = useState("");

  const applyProfile = useCallback((next: UserProfile) => {
    setProfile(next);
    setDisplayName(next.displayName);
    setNickname(next.nickname ?? "");
    setTimezone(next.timezone);
    setNotificationsEmail(next.notificationsEmail);
    setNotificationsPush(next.notificationsPush);
    setQuietHoursStartHour(next.quietHoursStartHour?.toString() ?? "");
    setQuietHoursEndHour(next.quietHoursEndHour?.toString() ?? "");
    setAvailableForInvites(next.availableForInvites);
  }, []);

  const loadProfile = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!accessToken) {
        setLoadError("Sessione non disponibile. Accedi di nuovo.");
        setLoading(false);
        return;
      }
      if (!options?.silent) {
        setLoading(true);
      }
      setLoadError(null);
      try {
        applyProfile(await fetchProfile(accessToken));
      } catch (error) {
        setLoadError(getApiErrorMessage(error, "Impossibile caricare il profilo."));
      } finally {
        setLoading(false);
      }
    },
    [accessToken, applyProfile],
  );

  const { refreshing, onRefresh } = useScreenData(loadProfile);

  // Cambio tema: la navigazione si rimonta (App.tsx) e la pagina ripartiva dall'alto (QA
  // 22/11). Prima del cambio si segna dove si era; la copia rimontata ci torna appena la
  // pagina è di nuovo completa (vedi theme/themeScrollRestore.ts).
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollYRef = useRef(0);
  const viewportHeightRef = useRef(0);
  const restoreYRef = useRef<number | null | undefined>(undefined);
  if (restoreYRef.current === undefined) {
    restoreYRef.current = pendingThemeScroll();
  }
  const rememberScroll = useCallback(() => {
    rememberScrollBeforeThemeChange(scrollYRef.current);
  }, []);
  const restoreScroll = useCallback((_width: number, contentHeight: number) => {
    const y = restoreYRef.current;
    if (y == null) {
      return;
    }
    restoreYRef.current = null;
    clearThemeScroll();
    scrollRef.current?.scrollTo({
      y: themeScrollTarget(y, contentHeight, viewportHeightRef.current),
      animated: false,
    });
  }, []);
  const pageScroll = {
    scrollRef,
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollYRef.current = event.nativeEvent.contentOffset.y;
    },
    onLayout: (event: LayoutChangeEvent) => {
      viewportHeightRef.current = event.nativeEvent.layout.height;
    },
  };

  async function handleSave() {
    setFormError(null);
    setSuccessMessage(null);
    if (!displayName.trim()) {
      setFormError("Inserisci un nome visualizzato.");
      return;
    }
    if (!accessToken || !profile) {
      setFormError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    if ((quietHoursStartHour.trim() === "") !== (quietHoursEndHour.trim() === "")) {
      setFormError("Imposta sia l'inizio sia la fine del silenzio, oppure lasciali entrambi vuoti.");
      return;
    }
    const parsedStartHour = parseQuietHour(quietHoursStartHour);
    const parsedEndHour = parseQuietHour(quietHoursEndHour);
    if (parsedStartHour === undefined || parsedEndHour === undefined) {
      setFormError("Le ore di silenzio devono essere comprese tra 0 e 23.");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateProfile(accessToken, {
        displayName: displayName.trim(),
        nickname: nickname.trim(),
        language: profile.language,
        timezone,
        notificationsEmail,
        notificationsPush,
        quietHoursStartHour: parsedStartHour,
        quietHoursEndHour: parsedEndHour,
      });
      applyProfile(updated);
      updateDisplayName(updated.displayName);
      setSuccessMessage("Preferenze salvate con successo.");
    } catch (error) {
      setFormError(getApiErrorMessage(error, "Salvataggio non riuscito."));
    } finally {
      setSaving(false);
    }
  }

  async function handlePickAvatar() {
    setFormError(null);
    setSuccessMessage(null);
    if (!accessToken) {
      setFormError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setFormError("Permesso di accesso alle foto negato.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      // Su iOS `compatible` converte HEIC in JPEG e applica la compressione.
      quality: 0.7,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    });
    if (result.canceled || !result.assets?.[0]) {
      return;
    }
    const asset = result.assets[0];
    if (asset.fileSize != null && asset.fileSize > AVATAR_MAX_BYTES) {
      setFormError("L'immagine supera la dimensione massima consentita (5 MB).");
      return;
    }
    const name = asset.fileName ?? asset.uri.split("/").pop() ?? "avatar.jpg";
    const type = asset.mimeType ?? "image/jpeg";
    setAvatarBusy(true);
    try {
      const updated = await uploadAvatar(accessToken, { uri: asset.uri, name, type });
      applyProfile(updated);
      setSuccessMessage("Avatar aggiornato.");
    } catch (error) {
      setFormError(getApiErrorMessage(error, "Caricamento avatar non riuscito."));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleRemoveAvatar() {
    setFormError(null);
    setSuccessMessage(null);
    if (!accessToken || !profile?.avatarUrl) {
      return;
    }
    setAvatarBusy(true);
    try {
      const updated = await removeAvatar(accessToken);
      applyProfile(updated);
      setSuccessMessage("Avatar rimosso.");
    } catch (error) {
      setFormError(getApiErrorMessage(error, "Rimozione avatar non riuscita."));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleInviteAvailabilityChange(next: boolean) {
    setFormError(null);
    setSuccessMessage(null);
    if (profile?.userType === "ai") {
      setFormError("Gli account IA sono sempre disponibili e non possono modificare questa preferenza.");
      return;
    }
    if (!accessToken) {
      setFormError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setSaving(true);
    try {
      const updated = await updateInviteAvailability(accessToken, next);
      applyProfile(updated);
      setSuccessMessage("Disponibilità agli inviti aggiornata.");
    } catch (error) {
      setFormError(getApiErrorMessage(error, "Aggiornamento disponibilità non riuscito."));
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAccount() {
    setFormError(null);
    setSuccessMessage(null);
    if (deletePhrase !== DELETE_ACCOUNT_CONFIRMATION_PHRASE) {
      setFormError(`Digita ${DELETE_ACCOUNT_CONFIRMATION_PHRASE} per confermare.`);
      return;
    }
    if (!accessToken) {
      setFormError("Sessione non disponibile. Accedi di nuovo.");
      return;
    }
    setSaving(true);
    try {
      // Account eliminato: si dimentica anche l'ultimo accesso, niente «Bentornato» (M1, 22/11).
      await deleteAccountAndForget({
        deleteAccount: () =>
          deleteAccount(accessToken, {
            confirmPhrase: deletePhrase,
            ...(deletePassword ? { password: deletePassword } : {}),
          }),
        forgetLastUser: clearLastUser,
        logout,
      });
    } catch (error) {
      setFormError(getApiErrorMessage(error, "Eliminazione non riuscita."));
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <PageContainer
        title="Profilo"
        header={<PageBreadcrumb items={[{ label: "Profilo" }]} />}
        testID="screen-profile"
        refreshing={refreshing}
        onRefresh={onRefresh}
        {...pageScroll}
      >
        <UiStatePanel
          state="loading"
          title="Caricamento profilo"
          message="Recupero preferenze…"
          testID="profile-loading"
        />
      </PageContainer>
    );
  }

  if (loadError || !profile) {
    return (
      <PageContainer
        title="Profilo"
        header={<PageBreadcrumb items={[{ label: "Profilo" }]} />}
        testID="screen-profile"
        refreshing={refreshing}
        onRefresh={onRefresh}
        {...pageScroll}
      >
        <UiStatePanel
          state="error"
          title="Profilo non disponibile"
          message={loadError ?? "Profilo non trovato."}
          testID="profile-load-error"
        />
        <ThemePreferenceSection />
        <Pressable accessibilityRole="button" onPress={() => void loadProfile()} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonLabel}>Ricarica</Text>
        </Pressable>
      </PageContainer>
    );
  }

  return (
    <PageContainer
      title="Profilo"
      header={<PageBreadcrumb items={[{ label: "Profilo" }]} />}
      testID="screen-profile"
      refreshing={refreshing}
      onRefresh={onRefresh}
      {...pageScroll}
      onContentSizeChange={restoreScroll}
    >
      {successMessage ? (
        <UiStatePanel
          state="success"
          title="Operazione completata"
          message={successMessage}
          testID="profile-success"
        />
      ) : null}

      {formError ? (
        <UiStatePanel state="error" title="Errore" message={formError} testID="profile-error" />
      ) : null}

      <ScreenTabs
        items={PROFILE_TABS}
        activeId={activeTab}
        onSelect={(id) => setActiveTab(id as "utente" | "notifiche")}
        testID="profile-tabs"
      />

      {activeTab === "utente" ? (
        <>
      <View style={styles.section} testID="profile-avatar-section">
        <Text style={styles.sectionTitle}>Avatar</Text>
        {/* Se la foto non si carica (es. 404) restano le iniziali, non un cerchio vuoto. */}
        <AvatarWithFallback
          key={profile.avatarUrl}
          src={resolveAvatarUrl(profile.avatarUrl)}
          cache="reload"
          style={styles.avatarImage}
          testID="profile-avatar-image"
          accessibilityLabel="Avatar profilo"
          fallback={
            <InitialsAvatar
              name={profile.displayName}
              size={88}
              style={styles.avatarPlaceholder}
              testID="profile-avatar-placeholder"
            />
          }
        />
        <Text style={styles.hint}>JPEG, PNG o WebP — massimo 5 MB.</Text>
        <Pressable
          accessibilityRole="button"
          disabled={avatarBusy}
          onPress={() => void handlePickAvatar()}
          style={[styles.secondaryButton, avatarBusy && styles.disabled]}
          testID="profile-avatar-pick"
        >
          <Text style={styles.secondaryButtonLabel}>
            {avatarBusy ? "Caricamento…" : "Cambia foto"}
          </Text>
        </Pressable>
        {profile.avatarUrl ? (
          <Pressable
            accessibilityRole="button"
            disabled={avatarBusy}
            onPress={() => void handleRemoveAvatar()}
            style={[styles.secondaryButton, avatarBusy && styles.disabled]}
            testID="profile-avatar-remove"
          >
            <Text style={styles.secondaryButtonLabel}>Rimuovi foto</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.section} testID="profile-form">
        <Text style={styles.label}>Nome visualizzato</Text>
        <TextInput
          value={displayName}
          onChangeText={setDisplayName}
          style={styles.input}
          accessibilityLabel="Nome visualizzato"
        />
        <Text style={styles.label}>Nickname</Text>
        <TextInput
          value={nickname}
          onChangeText={setNickname}
          style={styles.input}
          accessibilityLabel="Nickname"
          placeholder="Facoltativo, mostrato nei turni"
        />
        <Text style={styles.hint}>Deve essere univoco. Se vuoto, nei turni verrà mostrato il nome visualizzato.</Text>

        <Text style={styles.label}>Email</Text>
        <TextInput value={profile.email} editable={false} style={[styles.input, styles.readonly]} />

        <Text style={styles.label}>Lingua</Text>
        <Text style={styles.value}>{PROFILE_LANGUAGE_OPTIONS[0]?.label ?? "Italiano"}</Text>

        <Text style={styles.label}>Fuso orario</Text>
        <View style={styles.timezoneList}>
          {PROFILE_TIMEZONE_OPTIONS.map((option) => (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: timezone === option.value }}
              onPress={() => setTimezone(option.value)}
              style={[styles.timezoneOption, timezone === option.value && styles.timezoneSelected]}
              testID={`profile-timezone-${option.value}`}
            >
              <Text style={styles.timezoneLabel}>{option.label}</Text>
            </Pressable>
          ))}
        </View>

        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void handleSave()}
          style={[styles.primaryButton, saving && styles.disabled]}
          testID="profile-save"
        >
          <Text style={styles.primaryButtonLabel}>
            {saving ? "Salvataggio…" : "Salva preferenze"}
          </Text>
        </Pressable>
      </View>

      <ThemePreferenceSection onBeforeChange={rememberScroll} />

      <View style={styles.section} testID="profile-directory-availability-section">
        <Text style={styles.sectionTitle}>Fantallenatori</Text>
        <Text style={styles.hint}>
          Se attivo, gli amministratori di lega possono invitarti dall'elenco dei fantallenatori.
        </Text>
        <View style={styles.switchRow}>
          <Text style={styles.label}>
            {availableForInvites ? "Disponibile per inviti" : "Non disponibile"}
          </Text>
          <Switch
            trackColor={switchTrackColors(getActiveColorScheme(), colors, colors.brand)}
            value={availableForInvites}
            disabled={saving || profile.userType === "ai"}
            onValueChange={(available) => void handleInviteAvailabilityChange(available)}
            testID="profile-directory-availability"
          />
        </View>
      </View>

      <View style={styles.section} testID="profile-policy-accepted">
        <Text style={styles.sectionTitle}>Informativa privacy</Text>
        <Text style={styles.hint}>
          {profile.policyVersion === profile.currentPolicyVersion
            ? `Hai accettato l'informativa privacy (versione ${profile.policyVersion}) il ${
                profile.policyConsentAt
                  ? new Date(profile.policyConsentAt).toLocaleString("it-IT")
                  : "—"
              }.`
            : "L'informativa è stata aggiornata: accedendo di nuovo la accetti."}
        </Text>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Leggi l'informativa privacy"
          onPress={() => navigation.navigate("Privacy")}
          style={styles.secondaryButton}
          testID="profile-privacy-link"
        >
          <Text style={styles.secondaryButtonLabel}>Leggi l'informativa</Text>
        </Pressable>
      </View>

      <View style={styles.section} testID="profile-privacy-actions">
        <Text style={styles.sectionTitle}>I tuoi dati</Text>
        <Text style={styles.hint}>Puoi eliminare il tuo account in qualsiasi momento.</Text>
        <Text style={styles.hint}>
          Per eliminare l&apos;account digita {DELETE_ACCOUNT_CONFIRMATION_PHRASE} e conferma.
        </Text>
        <TextInput
          value={deletePhrase}
          onChangeText={setDeletePhrase}
          style={styles.input}
          autoCapitalize="characters"
          placeholder={DELETE_ACCOUNT_CONFIRMATION_PHRASE}
          placeholderTextColor={colors.foregroundMuted}
          testID="profile-delete-phrase"
        />
        <Text style={styles.hint}>
          Inserisci anche la tua password (lascia vuoto se accedi solo con Google).
        </Text>
        <TextInput
          value={deletePassword}
          onChangeText={setDeletePassword}
          style={styles.input}
          secureTextEntry
          autoCapitalize="none"
          placeholder="Password"
          placeholderTextColor={colors.foregroundMuted}
          testID="profile-delete-password"
        />
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void handleDeleteAccount()}
          style={styles.dangerButton}
          testID="profile-delete-submit"
        >
          <Text style={styles.dangerButtonLabel}>Elimina il mio account</Text>
        </Pressable>
      </View>
        </>
      ) : (
        <View style={styles.section} testID="profile-notifications-section">
        <View style={styles.switchRow}>
          <Text style={styles.label}>Notifiche email</Text>
          <Switch
            trackColor={switchTrackColors(getActiveColorScheme(), colors, colors.brand)}
            value={notificationsEmail}
            onValueChange={setNotificationsEmail}
            testID="profile-notifications-email"
          />
        </View>
        <View style={styles.switchRow}>
          <Text style={styles.label}>Notifiche push</Text>
          <Switch
            trackColor={switchTrackColors(getActiveColorScheme(), colors, colors.brand)}
            value={notificationsPush}
            onValueChange={setNotificationsPush}
            testID="profile-notifications-push"
          />
        </View>

        <Text style={styles.sectionTitle}>Centro notifiche</Text>
        <NotificationEventSettings />

        <Text style={styles.sectionTitle}>Silenzio notifiche (email/push)</Text>
        <Text style={styles.hint}>Ore 0-23. Lascia entrambi i campi vuoti per disattivare.</Text>
        <View style={styles.quietHoursRow}>
          <View style={styles.quietHoursField}>
            <Text style={styles.label}>Dalle ore</Text>
            <TextInput
              value={quietHoursStartHour}
              onChangeText={setQuietHoursStartHour}
              style={styles.input}
              keyboardType="number-pad"
              maxLength={2}
              accessibilityLabel="Silenzio notifiche dalle ore"
              testID="profile-quiet-hours-start"
            />
          </View>
          <View style={styles.quietHoursField}>
            <Text style={styles.label}>Alle ore</Text>
            <TextInput
              value={quietHoursEndHour}
              onChangeText={setQuietHoursEndHour}
              style={styles.input}
              keyboardType="number-pad"
              maxLength={2}
              accessibilityLabel="Silenzio notifiche alle ore"
              testID="profile-quiet-hours-end"
            />
          </View>
        </View>

        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => void handleSave()}
          style={[styles.primaryButton, saving && styles.disabled]}
          testID="profile-save"
        >
          <Text style={styles.primaryButtonLabel}>
            {saving ? "Salvataggio…" : "Salva preferenze"}
          </Text>
        </Pressable>
        </View>
      )}
    </PageContainer>
  );
}

const styles = lazyStyles(() => StyleSheet.create({
  section: {
    gap: spacing.sm,
    marginBottom: spacing.lg,
    padding: spacing.lg,
    ...cardShape(),
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.backgroundElevated,
  },
  sectionTitle: {
    fontSize: typography.fontSize.xl,
    fontStyle: "italic",
    fontWeight: "800",
    textTransform: "uppercase",
    color: colors.foreground,
  },
  label: {
    fontSize: typography.fontSize.sm,
    fontWeight: typography.fontWeight.medium,
    color: colors.foregroundMuted,
  },
  value: {
    fontSize: typography.fontSize.md,
    color: colors.foreground,
  },
  hint: {
    fontSize: typography.fontSize.sm,
    color: colors.foregroundMuted,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.foreground,
    backgroundColor: colors.backgroundElevated,
  },
  // Campo spento: niente trasparenza (nel tema scuro il testo non si leggeva), testo attenuato dai token.
  readonly: {
    color: colors.foregroundMuted,
    backgroundColor: colors.backgroundSubtle,
  },
  avatarImage: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: colors.backgroundElevated,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  // Solo il bordo: il colore di fondo e le iniziali vengono dal nome (`InitialsAvatar`).
  avatarPlaceholder: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  quietHoursRow: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  quietHoursField: {
    flex: 1,
    gap: spacing.xs,
  },
  timezoneList: {
    gap: spacing.xs,
  },
  timezoneOption: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  timezoneSelected: {
    borderColor: colors.accent,
    backgroundColor: colors.backgroundElevated,
  },
  timezoneLabel: {
    color: colors.foreground,
    fontSize: typography.fontSize.sm,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: spacing.sm,
  },
  primaryButton: {
    justifyContent: "center",
    minHeight: 44,
    marginTop: spacing.md,
    backgroundColor: colors.brand,
    borderRadius: radius.pill,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  primaryButtonLabel: {
    color: colors.onBrand,
    fontWeight: typography.fontWeight.semibold,
  },
  secondaryButton: {
    justifyContent: "center",
    minHeight: 44,
    marginTop: spacing.sm,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radius.pill,
    paddingVertical: spacing.md,
    alignItems: "center",
  },
  secondaryButtonLabel: {
    color: colors.accent,
    fontWeight: typography.fontWeight.semibold,
  },
  // Pericolo (scelta di stile 3): «Elimina il mio account» come tutti gli «Elimina».
  dangerButton: { ...dangerButtonStyle(), marginTop: spacing.sm },
  dangerButtonLabel: dangerLabelStyle(),
  disabled: {
    opacity: 0.6,
  },
}));
