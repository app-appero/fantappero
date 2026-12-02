import { NotificationEventSettings } from "../notifications/NotificationEventSettings";
import {
  DELETE_ACCOUNT_CONFIRMATION_PHRASE,
  PROFILE_LANGUAGE_OPTIONS,
  PROFILE_TIMEZONE_OPTIONS,
  type UserProfile,
} from "@fantappero/contracts";
import {
  AvatarInitials,
  AvatarWithFallback,
  Breadcrumb,
  BrandLogo,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  PageContainer,
  Select,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  UiStatePanel,
} from "@fantappero/ui";
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useState } from "react";
import {
  fetchProfile,
  removeAvatar,
  updateInviteAvailability,
  updateProfile,
  uploadAvatar,
} from "../api/profile";
import { deleteAccount } from "../api/privacy";
import { getApiErrorMessage, useAuth } from "../auth/AuthContext";
import { loadStoredSession } from "../auth/sessionStorage";
import { Link } from "../router/simpleRouter";
import { resolveAvatarUrl } from "../utils/avatar";
import { writeThemePreference } from "../theme/colorScheme";
import { useThemePreference } from "../theme/useThemePreference";

const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

function compressAvatarFile(file: File): Promise<File | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const maxSide = 1280;
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        URL.revokeObjectURL(url);
        resolve(null);
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(url);
          resolve(blob ? new File([blob], "avatar.jpg", { type: "image/jpeg" }) : null);
        },
        "image/jpeg",
        0.85,
      );
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    image.src = url;
  });
}

async function prepareAvatarFile(file: File): Promise<File> {
  const supported = file.type === "image/jpeg" || file.type === "image/png" || file.type === "image/webp";
  if (supported && file.size <= AVATAR_MAX_BYTES) {
    return file;
  }
  const compressed = await compressAvatarFile(file);
  if (!compressed || compressed.size > AVATAR_MAX_BYTES) {
    throw new Error("size");
  }
  return compressed;
}

const DEMO_PROFILE: UserProfile = {
  email: "demo@fantappero.local",
  displayName: "Marco Rossi",
  avatarUrl: null,
  language: "it",
  timezone: "Europe/Rome",
  notificationsEmail: true,
  notificationsPush: true,
  quietHoursStartHour: null,
  quietHoursEndHour: null,
  policyConsentAt: "2026-01-15T10:00:00.000Z",
  policyVersion: "2026-01",
  currentPolicyVersion: "2026-01",
  userType: "human",
  availableForInvites: true,
};

const THEME_OPTIONS = [
  { value: "light", label: "Chiaro" },
  { value: "dark", label: "Scuro" },
  { value: "system", label: "Sistema" },
] as const;

function profileInviteAvailability(profile: UserProfile): boolean {
  return profile.availableForInvites;
}

/** Profilo utente — preferenze, avatar e consenso policy (EP02-02). */
export function ProfilePage() {
  const { isDemoMode, user, updateDisplayName, logout } = useAuth();

  const demoProfile = isDemoMode
    ? { ...DEMO_PROFILE, displayName: user?.displayName ?? DEMO_PROFILE.displayName }
    : null;

  const [profile, setProfile] = useState<UserProfile | null>(() => demoProfile);
  const [loading, setLoading] = useState(!isDemoMode);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savingInviteAvailability, setSavingInviteAvailability] = useState(false);
  const [availableForInvites, setAvailableForInvites] = useState(
    demoProfile ? profileInviteAvailability(demoProfile) : true,
  );
  const [deleteConfirmPhrase, setDeleteConfirmPhrase] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [privacyError, setPrivacyError] = useState<string | null>(null);
  const [privacySuccess, setPrivacySuccess] = useState<string | null>(null);

  const themePreference = useThemePreference();
  const [displayName, setDisplayName] = useState(demoProfile?.displayName ?? "");
  const [nickname, setNickname] = useState(demoProfile?.nickname ?? "");
  const [language, setLanguage] = useState(demoProfile?.language ?? "it");
  const [timezone, setTimezone] = useState(demoProfile?.timezone ?? "Europe/Rome");
  const [notificationsEmail, setNotificationsEmail] = useState(
    demoProfile?.notificationsEmail ?? true,
  );
  const [notificationsPush, setNotificationsPush] = useState(
    demoProfile?.notificationsPush ?? true,
  );
  const [quietHoursStartHour, setQuietHoursStartHour] = useState<string>(
    demoProfile?.quietHoursStartHour?.toString() ?? "",
  );
  const [quietHoursEndHour, setQuietHoursEndHour] = useState<string>(
    demoProfile?.quietHoursEndHour?.toString() ?? "",
  );

  const applyProfile = useCallback((next: UserProfile) => {
    setProfile(next);
    setDisplayName(next.displayName);
    setNickname(next.nickname ?? "");
    setLanguage(next.language);
    setTimezone(next.timezone);
    setNotificationsEmail(next.notificationsEmail);
    setNotificationsPush(next.notificationsPush);
    setQuietHoursStartHour(next.quietHoursStartHour?.toString() ?? "");
    setQuietHoursEndHour(next.quietHoursEndHour?.toString() ?? "");
    setAvailableForInvites(profileInviteAvailability(next));
  }, []);

  useEffect(() => {
    if (isDemoMode) {
      if (demoProfile) {
        applyProfile(demoProfile);
      }
      setLoading(false);
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setLoadError("Sessione non disponibile. Accedi di nuovo.");
      setLoading(false);
      return;
    }

    let cancelled = false;
    fetchProfile(stored.accessToken)
      .then((loaded) => {
        if (!cancelled) {
          applyProfile(loaded);
          setLoadError(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(getApiErrorMessage(error, "Impossibile caricare il profilo."));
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
  }, [applyProfile, demoProfile, isDemoMode, user?.displayName]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setSuccessMessage(null);

    if (isDemoMode) {
      setSuccessMessage("Modalità demo: le modifiche non vengono salvate.");
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setFormError("Sessione scaduta. Accedi di nuovo.");
      return;
    }

    if (
      (quietHoursStartHour.trim() === "") !== (quietHoursEndHour.trim() === "")
    ) {
      setFormError("Imposta sia l'inizio sia la fine del silenzio, oppure lasciali entrambi vuoti.");
      return;
    }

    setSaving(true);
    try {
      const updated = await updateProfile(stored.accessToken, {
        displayName,
        nickname,
        language,
        timezone,
        notificationsEmail,
        notificationsPush,
        quietHoursStartHour: quietHoursStartHour.trim() === "" ? null : Number(quietHoursStartHour),
        quietHoursEndHour: quietHoursEndHour.trim() === "" ? null : Number(quietHoursEndHour),
      });
      applyProfile(updated);
      updateDisplayName(updated.displayName);
      setSuccessMessage("Preferenze salvate con successo.");
    } catch (submitError) {
      setFormError(getApiErrorMessage(submitError, "Salvataggio non riuscito."));
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || isDemoMode) {
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setFormError("Sessione scaduta. Accedi di nuovo.");
      return;
    }

    setAvatarUploading(true);
    setFormError(null);
    setSuccessMessage(null);
    try {
      const prepared = await prepareAvatarFile(file);
      const updated = await uploadAvatar(stored.accessToken, prepared);
      applyProfile(updated);
      setSuccessMessage("Avatar aggiornato.");
    } catch (uploadError) {
      if (uploadError instanceof Error && uploadError.message === "size") {
        setFormError("L'immagine supera la dimensione massima consentita (5 MB).");
        return;
      }
      setFormError(getApiErrorMessage(uploadError, "Caricamento avatar non riuscito."));
    } finally {
      setAvatarUploading(false);
    }
  }

  async function handleRemoveAvatar() {
    if (isDemoMode || !profile?.avatarUrl) {
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setFormError("Sessione scaduta. Accedi di nuovo.");
      return;
    }

    setAvatarUploading(true);
    setFormError(null);
    try {
      const updated = await removeAvatar(stored.accessToken);
      applyProfile(updated);
      setSuccessMessage("Avatar rimosso.");
    } catch (removeError) {
      setFormError(getApiErrorMessage(removeError, "Rimozione avatar non riuscita."));
    } finally {
      setAvatarUploading(false);
    }
  }

  async function handleInviteAvailabilityChange(next: boolean) {
    setFormError(null);
    setSuccessMessage(null);
    if (profile?.userType === "ai") {
      setFormError("Gli account IA sono sempre disponibili e non possono modificare questa preferenza.");
      return;
    }
    if (isDemoMode) {
      setAvailableForInvites(next);
      setSuccessMessage("Disponibilità agli inviti aggiornata (demo).");
      return;
    }
    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setFormError("Sessione scaduta. Accedi di nuovo.");
      return;
    }
    setSavingInviteAvailability(true);
    try {
      const updated = await updateInviteAvailability(stored.accessToken, next);
      applyProfile(updated);
      setSuccessMessage("Disponibilità agli inviti aggiornata.");
    } catch (availabilityError) {
      setFormError(
        getApiErrorMessage(availabilityError, "Aggiornamento disponibilità non riuscito."),
      );
    } finally {
      setSavingInviteAvailability(false);
    }
  }

  async function handleDeleteAccount() {
    setPrivacyError(null);
    setPrivacySuccess(null);

    if (isDemoMode) {
      setPrivacySuccess("Modalità demo: eliminazione simulata.");
      return;
    }

    const stored = loadStoredSession();
    if (!stored?.accessToken) {
      setPrivacyError("Sessione scaduta. Accedi di nuovo.");
      return;
    }

    if (deleteConfirmPhrase.trim() !== DELETE_ACCOUNT_CONFIRMATION_PHRASE) {
      setPrivacyError(`Digita "${DELETE_ACCOUNT_CONFIRMATION_PHRASE}" per confermare.`);
      return;
    }

    setDeleting(true);
    try {
      const result = await deleteAccount(stored.accessToken, {
        confirmPhrase: deleteConfirmPhrase.trim(),
        ...(deletePassword ? { password: deletePassword } : {}),
      });
      setPrivacySuccess(result.message);
      setDeleteConfirmPhrase("");
      setDeletePassword("");
      await logout();
    } catch (deleteError) {
      setPrivacyError(getApiErrorMessage(deleteError, "Eliminazione account non riuscita."));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) {
    return (
      <PageContainer title="Profilo" header={<Breadcrumb items={[{ label: "Profilo" }]} />}>
        <UiStatePanel
          state="loading"
          title="Caricamento profilo"
          message="Stiamo recuperando le tue preferenze…"
          testId="profile-loading"
        />
      </PageContainer>
    );
  }

  if (loadError) {
    return (
      <PageContainer title="Profilo" header={<Breadcrumb items={[{ label: "Profilo" }]} />}>
        <UiStatePanel
          state="error"
          title="Profilo non disponibile"
          message={loadError}
          testId="profile-error"
        />
      </PageContainer>
    );
  }

  if (!profile) {
    return (
      <PageContainer title="Profilo" header={<Breadcrumb items={[{ label: "Profilo" }]} />}>
        <UiStatePanel
          state="empty"
          title="Nessun profilo"
          message="Non abbiamo trovato dati profilo per il tuo account."
          testId="profile-empty"
        />
      </PageContainer>
    );
  }

  const avatarSrc = resolveAvatarUrl(profile.avatarUrl);
  const needsPolicyConsent = profile.policyVersion !== profile.currentPolicyVersion;

  return (
    <PageContainer title="Profilo" header={<Breadcrumb items={[{ label: "Profilo" }]} />}>
      {successMessage ? (
        <UiStatePanel
          state="success"
          title="Operazione completata"
          message={successMessage}
          testId="profile-success"
        />
      ) : null}

      <Tabs defaultValue="utente" aria-label="Sezioni del profilo">
        <TabList>
          <Tab value="utente">Utente</Tab>
          <Tab value="notifiche">Notifiche</Tab>
        </TabList>

        <TabPanel value="utente">
          <div className="fa-profile-grid">
        <Card>
          <CardHeader title="Identità" />
          <CardBody>
            <div className="fa-profile-avatar">
              {/* Se la foto non si carica (es. 404) restano le iniziali, non un'immagine rotta;
                  un avatar nuovo ha un indirizzo nuovo (`?v=`) e viene riprovato. */}
              <AvatarWithFallback
                src={avatarSrc}
                className="fa-profile-avatar__image"
                testId="profile-avatar-image"
                fallback={
                  <AvatarInitials
                    name={profile.displayName}
                    className="fa-profile-avatar__placeholder"
                    data-testid="profile-avatar-placeholder"
                  />
                }
              />
              <div className="fa-profile-avatar__actions">
                <label className="fa-btn fa-btn--secondary" data-testid="profile-avatar-upload">
                  {avatarUploading ? "Caricamento…" : "Carica avatar"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    disabled={avatarUploading || isDemoMode}
                    onChange={handleAvatarChange}
                    data-testid="profile-avatar-input"
                  />
                </label>
                {profile.avatarUrl ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={avatarUploading || isDemoMode}
                    onClick={() => void handleRemoveAvatar()}
                    data-testid="profile-avatar-remove"
                  >
                    Rimuovi
                  </Button>
                ) : null}
              </div>
            </div>
            <p className="fa-field__hint">JPEG, PNG o WebP — massimo 5 MB.</p>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Preferenze" />
          <CardBody>
            <form className="fa-profile-form" onSubmit={handleSubmit} data-testid="profile-form">
              <Input
                label="Nome visualizzato"
                name="displayName"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                disabled={saving}
              />
              <Input
                label="Nickname"
                name="nickname"
                value={nickname}
                onChange={(event) => setNickname(event.target.value)}
                hint="Facoltativo: è il nome mostrato nei turni. Deve essere univoco."
                disabled={saving}
              />
              <Input
                label="Email"
                name="email"
                value={profile.email}
                readOnly
                disabled
                hint="L'email non è modificabile da questa schermata."
              />
              <Select
                label="Lingua"
                name="language"
                value={language}
                options={[...PROFILE_LANGUAGE_OPTIONS]}
                onChange={(event) => setLanguage(event.target.value)}
                disabled={saving}
              />
              <fieldset className="fa-profile-notifications" data-testid="profile-theme">
                <legend className="fa-field__label">Tema</legend>
                <p className="fa-field__hint">Chiaro, scuro oppure lo stesso del sistema.</p>
                {THEME_OPTIONS.map((option) => (
                  <label key={option.value} className="fa-profile-checkbox">
                    <input
                      type="radio"
                      name="color-scheme"
                      value={option.value}
                      checked={themePreference === option.value}
                      onChange={() => writeThemePreference(option.value)}
                      data-testid={`profile-theme-${option.value}`}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
              <Select
                label="Fuso orario"
                name="timezone"
                value={timezone}
                options={[...PROFILE_TIMEZONE_OPTIONS]}
                onChange={(event) => setTimezone(event.target.value)}
                disabled={saving}
              />
              <fieldset className="fa-profile-notifications">
                <legend className="fa-field__label">Inviti nominativi</legend>
                <label className="fa-profile-checkbox">
                  <input
                    type="checkbox"
                    checked={availableForInvites}
                    onChange={(event) => void handleInviteAvailabilityChange(event.target.checked)}
                    disabled={
                      savingInviteAvailability || profile?.userType === "ai"
                    }
                    data-testid="profile-invite-availability"
                  />
                  Disponibile a ricevere inviti alle leghe
                </label>
                <p className="fa-field__hint">
                  {profile?.userType === "ai"
                    ? "Gli account IA sono sempre disponibili e non possono modificare questa preferenza."
                    : "Se disattivato, risulterai non disponibile tra i fantallenatori e non potrai essere invitato."}
                </p>
              </fieldset>

              {formError ? (
                <p className="fa-field__error" role="alert" data-testid="profile-form-error">
                  {formError}
                </p>
              ) : null}

              <Button type="submit" disabled={saving} data-testid="profile-save">
                {saving ? "Salvataggio…" : "Salva preferenze"}
              </Button>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Privacy" />
          <CardBody>
            {privacySuccess ? (
              <UiStatePanel
                state="success"
                title="Operazione privacy completata"
                message={privacySuccess}
                testId="profile-privacy-success"
              />
            ) : null}

            {privacyError ? (
              <UiStatePanel
                state="error"
                title="Operazione non riuscita"
                message={privacyError}
                testId="profile-privacy-error"
              />
            ) : null}

            <div className="fa-profile-policy" data-testid="profile-policy-accepted">
              <h3 className="fa-profile-privacy-actions__title">Informativa privacy</h3>
              <p className="fa-field__hint">
                {needsPolicyConsent
                  ? "L'informativa è stata aggiornata: accedendo di nuovo la accetti."
                  : `Hai accettato l'informativa privacy (versione ${profile.policyVersion}) il ${profile.policyConsentAt ? new Date(profile.policyConsentAt).toLocaleString("it-IT") : "—"}.`}{" "}
                <Link to="/privacy" data-testid="profile-privacy-link">
                  Leggi l&apos;informativa
                </Link>
              </p>
            </div>

            <div className="fa-profile-privacy-actions" data-testid="profile-privacy-actions">
              <h3 className="fa-profile-privacy-actions__title fa-profile-privacy-actions__title--danger">
                Elimina account
              </h3>
              <p className="fa-field__hint">
                L&apos;eliminazione rimuove i dati personali e preserva gli storici di lega con un
                nome anonimo. L&apos;operazione è irreversibile.
              </p>
              <Input
                label={`Conferma digitando ${DELETE_ACCOUNT_CONFIRMATION_PHRASE}`}
                name="deleteConfirmPhrase"
                value={deleteConfirmPhrase}
                onChange={(event) => setDeleteConfirmPhrase(event.target.value)}
                disabled={deleting || isDemoMode}
              />
              <Input
                label="Password (lascia vuoto se accedi solo con Google)"
                name="deletePassword"
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={(event) => setDeletePassword(event.target.value)}
                disabled={deleting || isDemoMode}
              />
              <Button
                type="button"
                variant="danger"
                disabled={
                  deleting ||
                  isDemoMode ||
                  deleteConfirmPhrase.trim() !== DELETE_ACCOUNT_CONFIRMATION_PHRASE
                }
                onClick={() => void handleDeleteAccount()}
                data-testid="profile-delete-submit"
              >
                {deleting ? "Eliminazione…" : "Elimina il mio account"}
              </Button>
            </div>
          </CardBody>
        </Card>
          </div>
        </TabPanel>

        <TabPanel value="notifiche">
          <div className="fa-profile-grid">
        <Card>
          <CardHeader title="Centro notifiche" />
          <CardBody>
            <NotificationEventSettings />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Preferenze notifiche" />
          <CardBody>
            <form className="fa-profile-form" onSubmit={handleSubmit} data-testid="profile-notifications-form">
              <fieldset className="fa-profile-notifications">
                <legend className="fa-field__label">Notifiche</legend>
                <label className="fa-profile-checkbox">
                  <input
                    type="checkbox"
                    checked={notificationsEmail}
                    onChange={(event) => setNotificationsEmail(event.target.checked)}
                    disabled={saving}
                    data-testid="profile-notifications-email"
                  />
                  Email
                </label>
                <label className="fa-profile-checkbox">
                  <input
                    type="checkbox"
                    checked={notificationsPush}
                    onChange={(event) => setNotificationsPush(event.target.checked)}
                    disabled={saving}
                    data-testid="profile-notifications-push"
                  />
                  Push
                </label>
              </fieldset>

              <fieldset className="fa-profile-notifications">
                <legend className="fa-field__label">Silenzio notifiche (email/push)</legend>
                <Input
                  label="Dalle ore"
                  name="quietHoursStartHour"
                  type="number"
                  min={0}
                  max={23}
                  value={quietHoursStartHour}
                  onChange={(event) => setQuietHoursStartHour(event.target.value)}
                  disabled={saving}
                  data-testid="profile-quiet-hours-start"
                />
                <Input
                  label="Alle ore"
                  name="quietHoursEndHour"
                  type="number"
                  min={0}
                  max={23}
                  value={quietHoursEndHour}
                  onChange={(event) => setQuietHoursEndHour(event.target.value)}
                  disabled={saving}
                  data-testid="profile-quiet-hours-end"
                />
              </fieldset>

              {formError ? (
                <p className="fa-field__error" role="alert" data-testid="profile-form-error">
                  {formError}
                </p>
              ) : null}

              <Button type="submit" disabled={saving} data-testid="profile-save">
                {saving ? "Salvataggio…" : "Salva preferenze"}
              </Button>
            </form>
          </CardBody>
        </Card>
          </div>
        </TabPanel>
      </Tabs>
    </PageContainer>
  );
}

export function NotFoundPage() {
  return (
    // Margini di 16px come le altre pagine, e il logo in alto come le pagine di accesso (verifica grafica 1/12).
    <main className="fa-not-found" data-testid="not-found-page">
      <header className="fa-not-found__header">
        <Link to="/leghe" className="fa-not-found__brand" aria-label="FantApperò, vai alle tue leghe">
          <BrandLogo variant="full" size="md" />
        </Link>
      </header>
      <PageContainer title="Pagina non trovata">
        <UiStatePanel
          state="error"
          title="404"
          message="La pagina richiesta non esiste o è stata spostata."
          testId="not-found"
        />
        {/* Fuori dalla shell non c'è il menu: dall'app sulla schermata Home (senza il tasto Indietro di Safari) è l'unica via d'uscita. */}
        <p>
          <Link to="/leghe" className="fa-btn fa-btn--primary" data-testid="not-found-home">
            Torna alle tue leghe
          </Link>
        </p>
      </PageContainer>
    </main>
  );
}
