import {
  firstGrapheme,
  LOGIN_CARDS,
  LOGIN_SHOWCASE_FEATURES,
  LOGIN_SHOWCASE_LEAGUES,
  LOGIN_SHOWCASE_PITCH,
} from "@fantappero/contracts";
import { AuthFormLayout, BrandLogo, Button, PageContainer, UiStatePanel } from "@fantappero/ui";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  forgotPassword,
  resetPassword,
  startGoogleHandoff,
  verifyEmail,
} from "../../api/auth";
import { getApiErrorMessage, useAuth } from "../../auth/AuthContext";
import { googleAppHandoffUrl, googleAppReturnUrl } from "../../auth/googleAppReturn";
import { renderGoogleButton } from "../../auth/googleIdentity";
import { EmailAuthPanel, type EmailAuthTab } from "./EmailAuthPanel";
import { TesterRequestPanel, testerGateFromError, type TesterGateInfo } from "./TesterRequestPanel";
import { clearLastUser, initialsOf, readLastUser, writeLastUser, type LastUser } from "../../auth/lastUser";
import { loadStoredSession } from "../../auth/sessionStorage";
import { type AuthOptionsState, useAuthOptions } from "../../auth/useAuthOptions";
import { getWebEnv } from "../../config/env";
import { Link, useLocation, useNavigate } from "../../router/simpleRouter";

/** "Continua con Google" — hidden when VITE_GOOGLE_CLIENT_ID is unset. */
function GoogleSignInButton({
  onError,
  onCredential,
  onTesterGate,
}: {
  onError: (message: string) => void;
  /** Quando c'è, la richiesta di accesso la mostra la pagina intera (non questa colonna). */
  onTesterGate?: (info: TesterGateInfo) => void;
  /** When set, the token is handed to the caller instead of starting a web session. */
  onCredential?: (idToken: string) => void;
}) {
  const { loginWithGoogle } = useAuth();
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const { viteGoogleClientId } = getWebEnv();
  const [testerGate, setTesterGate] = useState<TesterGateInfo | null>(null);

  useEffect(() => {
    if (!viteGoogleClientId || !containerRef.current) {
      return;
    }
    const container = containerRef.current;
    const render = () => {
      renderGoogleButton(container, viteGoogleClientId, (idToken) => {
        if (onCredential) {
          onCredential(idToken);
          return;
        }
        loginWithGoogle(idToken)
          .then(() => navigate("/leghe"))
          .catch((error: unknown) => {
            // Pilota in modalità test: chi non è tester può chiedere di partecipare.
            const gate = testerGateFromError(error);
            if (gate) {
              if (onTesterGate) {
                onTesterGate(gate);
              } else {
                setTesterGate(gate);
              }
              return;
            }
            onError(getApiErrorMessage(error, "Accesso con Google non riuscito."));
          });
      }).catch(() => {
        onError("Impossibile caricare l'accesso con Google.");
      });
    };
    render();
    // Il bottone è un iframe di Google: al cambio tema va ridisegnato con il tema giusto.
    const observer = new MutationObserver(render);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-color-scheme"],
    });
    return () => observer.disconnect();
  }, [viteGoogleClientId, loginWithGoogle, navigate, onError, onCredential, onTesterGate]);

  if (!viteGoogleClientId) {
    return null;
  }

  return (
    <div className="fa-auth-layout__google fa-auth-layout__google--main">
      {testerGate ? (
        <TesterRequestPanel info={testerGate} onBack={() => setTesterGate(null)} />
      ) : null}
      <div
        ref={containerRef}
        className="fa-auth-layout__google-button"
        data-testid="auth-google-button"
        hidden={testerGate !== null}
      />
    </div>
  );
}

/**
 * Accesso con Apple: per ora nascosto (arriverà con la versione iPhone, Fase 2).
 * Per rimetterlo come segnaposto «Presto» basta impostare `true`.
 */
const SHOW_APPLE_SIGN_IN = false;

/** Accesso con Apple: visibile ma non ancora attivo (arriverà con la versione iPhone). */
function AppleSignInPlaceholder({ label }: { label: string }) {
  return (
    <button
      type="button"
      className="fa-auth-apple"
      disabled
      aria-disabled="true"
      data-testid="auth-apple-disabled"
    >
      <span className="fa-auth-apple__glyph" aria-hidden="true">
        {"\uF8FF"}
      </span>
      <span>{label}</span>
      <span className="fa-auth-apple__soon">Presto</span>
    </button>
  );
}

function SocialLogins({ onError, appleLabel, dividerLabel, onTesterGate }: { onError: (message: string) => void; appleLabel: string; dividerLabel: string | null; onTesterGate?: (info: TesterGateInfo) => void }) {
  return (
    <div className="fa-auth-social">
      <GoogleSignInButton onError={onError} onTesterGate={onTesterGate} />
      {SHOW_APPLE_SIGN_IN ? <AppleSignInPlaceholder label={appleLabel} /> : null}
      {dividerLabel ? <p className="fa-auth-layout__divider">{dividerLabel}</p> : null}
    </div>
  );
}

/** Layout a due colonne come login e registrazione: hero con titolo + pannello con il contenuto. */
function AuthSplit({
  title,
  accent,
  hint,
  children,
}: {
  title: string;
  accent: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="fa-auth-page fa-login">
      <section className="fa-login__hero">
        <BrandLogo variant="full" size="lg" />
        <div className="fa-login__greeting">
          <h1 className="fa-login__title">
            {title} <span className="fa-login__title-accent">{accent}</span>
          </h1>
          {hint ? <p className="fa-login__hint">{hint}</p> : null}
        </div>
      </section>
      <section className="fa-login__panel">{children}</section>
    </div>
  );
}

export function AuthRegisterPage() {
  const authOptions = useAuthOptions();
  // Con la registrazione con email accesa «Registrati» è una scheda della pagina di accesso:
  // si apre già sul modulo di registrazione.
  if (authOptions.loaded && authOptions.emailRegistrationEnabled) {
    return <LoginPage authOptions={authOptions} initialEmailTab="registrati" />;
  }
  // Finché il server non ha risposto (o se l'email è spenta, come nel pilota) solo Google.
  return <GoogleOnlyRegisterPage />;
}

function GoogleOnlyRegisterPage() {
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="fa-auth-page fa-login" data-testid="register-page">
      <section className="fa-login__hero">
        <BrandLogo variant="full" size="lg" />
        <div className="fa-login__greeting">
          <h1 className="fa-login__title">
            Crea la tua <span className="fa-login__title-accent">squadra</span>
          </h1>
        </div>
        <ol className="fa-login__steps" aria-label="Come funziona">
          {REGISTER_STEPS_GOOGLE.map((step, index) => (
            <li key={step.title} className="fa-login__step">
              <span className="fa-login__step-n" aria-hidden="true">
                {index + 1}
              </span>
              <span>
                <strong>{step.title}</strong>
                <small>{step.detail}</small>
              </span>
            </li>
          ))}
        </ol>
      </section>
      <section className="fa-login__panel">
        <SocialLogins onError={setError} appleLabel="Registrati con Apple" dividerLabel={null} />
        {/* Solo Google: con Google si accede e ci si registra nello stesso gesto, nessun testo aggiuntivo. */}
        <div data-testid="register-google-only">
          {error ? <UiStatePanel state="error" title="Registrazione non riuscita" message={error} testId="auth-register-error" /> : null}
        </div>
      </section>
    </div>
  );
}

const REGISTER_STEPS_GOOGLE = [
  { title: "Continua con Google", detail: "Un solo tocco, nessuna password" },
  { title: "Entra in lega", detail: "Crea la tua o usa un invito" },
] as const;

function LoginPitch({ variant }: { variant: "hero" | "panel" }) {
  return (
    <div className={`fa-login__mini-pitch fa-login__mini-pitch--${variant}`} aria-hidden="true">
      {LOGIN_SHOWCASE_PITCH.map((player) => (
        <span
          key={player.name}
          className={`fa-login__mini-player fa-login__mini-player--${player.role.toLowerCase()}${player.state ? ` fa-login__mini-player--${player.state}` : ""}`}
          style={{ left: `${player.x}%`, top: `${player.y}%` }}
        >
          <i>{firstGrapheme(player.name)}</i>
          <small>
            {player.name}
            <em>{player.code}</em>
          </small>
        </span>
      ))}
      <span className="fa-login__mini-badges">
        <b>⚽ Gol!</b>
        <b className="fa-login__mini-vote">8,0</b>
      </span>
    </div>
  );
}

/** Vetrina dell'accesso: top player dei cinque campionati (e, su schermi stretti, il campo). */
function LoginShowcase() {
  return (
    <div className="fa-login__showcase" data-testid="login-showcase">
      <p className="fa-login__tagline">5 campionati, una sola lega. I top player di tutta Europa, minuto per minuto.</p>
      <LoginPitch variant="hero" />
      <ul className="fa-login__leagues" aria-label="Campionati">
        {LOGIN_SHOWCASE_LEAGUES.map((league) => (
          <li key={league.name} className="fa-login__league">
            <span className="fa-login__league-head">
              <i className="fa-login__code">{league.code}</i>
              <strong>{league.name}</strong>
            </span>
            <span className="fa-login__league-players">
              {league.players.map((player) => (
                <span key={player.name} className="fa-login__pill">
                  <i className={`fa-login__pill-role fa-login__pill-role--${player.role.toLowerCase()}`}>{player.role}</i>
                  {player.name}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Solo desktop: le tre funzioni sotto il riquadro di accesso. */
function LoginFeatures() {
  return (
    <>
      <LoginPitch variant="panel" />
      <ul className="fa-login__features" aria-label="Funzioni">
      {LOGIN_SHOWCASE_FEATURES.map((feature) => (
        <li key={feature.title}>
          <span aria-hidden="true">{feature.glyph}</span>
          <div>
            <strong>{feature.title}</strong>
            <small>{feature.text}</small>
          </div>
        </li>
      ))}
      </ul>
    </>
  );
}

/** Alternativa con email sotto il tasto di Google (registrazione con email accesa). */
type LoginEmailOption = {
  open: boolean;
  onOpen: () => void;
  /** Il pannello con le schede «Accedi» e «Registrati», quando è aperto. */
  panel: ReactNode;
  /** Senza Google (es. in locale) niente «oppure»: il pannello è l'unica via. */
  googleConfigured: boolean;
};

/**
 * Accesso del pilota: carte giocatore + titolo + «Continua con Google». Con la registrazione con
 * email accesa, sotto Google c'è «oppure» e «Continua con email», che apre il pannello qui.
 */
function LoginCardsPage({
  firstName,
  error,
  onError,
  onTesterGate,
  emailOption = null,
}: {
  firstName: string;
  error: string | null;
  onError: (message: string) => void;
  onTesterGate: (info: TesterGateInfo) => void;
  emailOption?: LoginEmailOption | null;
}) {
  const emailOpen = emailOption?.open ?? false;
  return (
    <div className="fa-auth-page fa-login fa-login-cards" data-testid="login-page">
      <div className="fa-login-cards__pitch" aria-hidden="true" />
      <div className="fa-login-cards__stage" aria-hidden="true" data-testid="login-showcase">
        {LOGIN_CARDS.map((card) => (
          <div key={card.name} className={`fa-login-card fa-login-card--${card.tone}`}>
            <div className="fa-login-card__top">
              <b>{card.vote}</b>
              <span>{card.code}</span>
            </div>
            <div className="fa-login-card__initial">{firstGrapheme(card.name)}</div>
            <div className="fa-login-card__foot">
              <i>{card.role}</i>
              <strong>{card.name}</strong>
            </div>
          </div>
        ))}
      </div>
      <section className="fa-login-cards__content">
        <BrandLogo variant="full" size="lg" />
        <h1 className="fa-login__title">
          {firstName ? (
            <>
              Bentornato, <span className="fa-login__title-accent">{firstName}</span>
            </>
          ) : (
            <>
              Schiera i migliori <span className="fa-login__title-accent">d&apos;Europa</span>
            </>
          )}
        </h1>
        <p className="fa-login-cards__sub">Serie A, Premier, LaLiga, Bundesliga e Ligue 1 in una sola lega.</p>
        <ul className="fa-login-cards__codes" aria-label="Campionati">
          {LOGIN_SHOWCASE_LEAGUES.map((league) => (
            <li key={league.code}>{league.code}</li>
          ))}
        </ul>
        <div className="fa-login-cards__cta" data-testid={emailOption ? "login-email-option" : "login-google-only"}>
          <SocialLogins onError={onError} appleLabel="Continua con Apple" dividerLabel={null} onTesterGate={onTesterGate} />
          {error ? <UiStatePanel state="error" title="Accesso non riuscito" message={error} testId="auth-login-error" /> : null}
          {/* La nota parla di Google: con il pannello con email aperto si toglie. */}
          {emailOpen ? null : <p className="fa-login-cards__note">Niente password: un tocco e sei dentro</p>}
          {emailOption ? (
            <>
              {emailOption.googleConfigured ? (
                <p className="fa-auth-layout__divider" data-testid="auth-email-divider">
                  oppure
                </p>
              ) : null}
              {emailOption.open ? (
                emailOption.panel
              ) : (
                <Button
                  variant="secondary"
                  className="fa-login-cards__email-toggle"
                  onClick={emailOption.onOpen}
                  aria-expanded={false}
                  data-testid="auth-email-toggle"
                >
                  Continua con email
                </Button>
              )}
            </>
          ) : null}
          {/* Il pannello aperto ha la sua riga sull'informativa (cambia tra Accedi e Registrati). */}
          {emailOpen ? null : (
            <p className="fa-login-cards__note" data-testid="login-privacy-link">
              Accedendo accetti l&apos;<Link to="/privacy">informativa privacy</Link>.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export function AuthLoginPage() {
  const authOptions = useAuthOptions();
  return <LoginPage authOptions={authOptions} initialEmailTab="accedi" />;
}

/**
 * Pagina di accesso (anche `/accedi/registrati`, aperta sulla scheda «Registrati»).
 *
 * Sempre Google per primo. Con la registrazione con email accesa sotto c'è l'alternativa con
 * email, chiusa finché non la si apre; è già aperta se Google non è configurato (in locale), da
 * `/accedi/registrati` e da `/accedi?accesso=email`. Con la registrazione con email spenta la
 * pagina è solo Google; chi ha un account con password (es. un operatore) apre
 * `/accedi?accesso=email` e trova il modulo di sempre. Finché il server non risponde l'email non
 * si mostra; se la richiesta fallisce resta solo Google (salvo `?accesso=email`).
 */
function LoginPage({ authOptions, initialEmailTab }: { authOptions: AuthOptionsState; initialEmailTab: EmailAuthTab }) {
  const { search } = useLocation();
  const { viteGoogleClientId } = getWebEnv();
  const googleConfigured = Boolean(viteGoogleClientId);
  const emailEnabled = authOptions.loaded && authOptions.emailRegistrationEnabled;
  const passwordEntry = new URLSearchParams(search).get("accesso") === "email";
  const [remembered] = useState<LastUser | null>(() => readLastUser());
  const [emailOpen, setEmailOpen] = useState(
    () => !googleConfigured || initialEmailTab === "registrati" || passwordEntry,
  );
  const [emailTab, setEmailTab] = useState<EmailAuthTab>(initialEmailTab);
  const [error, setError] = useState<string | null>(null);
  const [testerGate, setTesterGate] = useState<TesterGateInfo | null>(null);

  const firstName = remembered?.displayName.trim().split(/\s+/)[0] ?? "";

  if (testerGate) {
    return <TesterRequestPanel info={testerGate} onBack={() => setTesterGate(null)} />;
  }

  if (passwordEntry && !emailEnabled) {
    return <PasswordLoginPage onTesterGate={setTesterGate} />;
  }

  const emailOption: LoginEmailOption | null = emailEnabled
    ? {
        open: emailOpen,
        onOpen: () => setEmailOpen(true),
        googleConfigured,
        panel: (
          <EmailAuthPanel
            tab={emailTab}
            onTabChange={setEmailTab}
            onClose={() => setEmailOpen(false)}
            onTesterGate={setTesterGate}
            verificationRequired={authOptions.emailVerificationRequired}
            initialEmail={remembered?.email ?? ""}
          />
        ),
      }
    : null;

  return (
    <LoginCardsPage
      firstName={firstName}
      error={error}
      onError={setError}
      onTesterGate={setTesterGate}
      emailOption={emailOption}
    />
  );
}

/**
 * Registrazione con email spenta: `/accedi?accesso=email` per chi ha un account con password
 * (es. un operatore). Con la registrazione accesa non compare: c'è il pannello sotto Google.
 */
function PasswordLoginPage({ onTesterGate }: { onTesterGate: (info: TesterGateInfo) => void }) {
  const { login } = useAuth();
  const navigate = useNavigate();
  const { search } = useLocation();
  const [remembered, setRemembered] = useState<LastUser | null>(() => readLastUser());
  const [email, setEmail] = useState(() => readLastUser()?.email ?? "");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await login(email, password);
      const sessionUser = loadStoredSession()?.user;
      if (sessionUser?.displayName && email.trim()) {
        writeLastUser({ displayName: sessionUser.displayName, email: email.trim() });
      }
      const params = new URLSearchParams(search);
      const returnTo = params.get("returnTo");
      navigate(returnTo ? decodeURIComponent(returnTo) : "/leghe");
    } catch (submitError) {
      // Pilota in modalità test: anche con la password un non tester può chiedere di entrare.
      const gate = testerGateFromError(submitError);
      if (gate) {
        onTesterGate({ ...gate, provider: "email" });
        return;
      }
      setError(getApiErrorMessage(submitError, "Accesso non riuscito."));
    } finally {
      setLoading(false);
    }
  }

  function switchAccount() {
    clearLastUser();
    setRemembered(null);
    setEmail("");
    setPassword("");
    setError(null);
  }

  const firstName = remembered?.displayName.trim().split(/\s+/)[0] ?? "";

  return (
    <div className="fa-auth-page fa-login fa-login--home" data-testid="login-page">
      <section className="fa-login__hero">
        <BrandLogo variant="full" size="lg" />
        {remembered ? (
          <div className="fa-login__greeting" data-testid="login-greeting">
            <div className="fa-login__avatar" aria-hidden="true">
              <div className="fa-login__avatar-kit">
                <span className="fa-login__avatar-initials">{initialsOf(remembered.displayName)}</span>
              </div>
            </div>
            <h1 className="fa-login__title">
              Bentornato,
              <br />
              <span className="fa-login__title-accent">{firstName}</span>
            </h1>
          </div>
        ) : (
          <div className="fa-login__greeting">
            <h1 className="fa-login__title">
              Il fantacalcio che si{" "}
              <span className="fa-login__title-accent">gioca davvero</span>
            </h1>
          </div>
        )}
        <LoginShowcase />
      </section>
      <section className="fa-login__panel">
        <SocialLogins onError={setError} appleLabel="Continua con Apple" dividerLabel={remembered ? "oppure con la password" : "oppure con email"} onTesterGate={onTesterGate} />
        <AuthFormLayout
          brand={null}
          hideBrand
          title="Accedi"
          submitLabel={remembered ? `Accedi come ${firstName}` : "Accedi con email"}
          email={email}
          password={password}
          onEmailChange={setEmail}
          onPasswordChange={setPassword}
          onSubmit={handleSubmit}
          loading={loading}
          error={error ?? undefined}
          emailSlot={
            remembered ? (
              <div className="fa-login__account" data-testid="login-remembered-account">
                <div>
                  <span className="fa-login__account-label">Account</span>
                  <strong className="fa-login__account-email">{remembered.email}</strong>
                </div>
                <button type="button" className="fa-login__account-switch" onClick={switchAccount}>
                  Cambia
                </button>
              </div>
            ) : undefined
          }
          forgotPasswordLink={
            <p className="fa-auth-layout__forgot">
              <Link to="/accedi/recupera">Password dimenticata?</Link>
            </p>
          }
          registerPrompt={
            <>
              <p className="fa-auth-layout__register">
                {remembered ? (
                  <>
                    <button type="button" className="fa-login__account-switch" onClick={switchAccount}>
                      Non sei {firstName}? Cambia account
                    </button>
                    <br />
                  </>
                ) : null}
                Non hai un account? <Link to="/accedi/registrati">Registrati</Link>
              </p>
              {/* Il rimando all'informativa vale anche per chi accede con email, non solo con Google. */}
              <p className="fa-auth-layout__register" data-testid="login-privacy-link">
                Accedendo accetti l&apos;<Link to="/privacy">informativa privacy</Link>.
              </p>
            </>
          }
        />
        <LoginFeatures />
      </section>
    </div>
  );
}

/** Shown after Google returns a credential, when the app did not open by itself. */
export function GoogleAppHandoffLink({ href }: { href: string }) {
  return (
    <div className="fa-auth-layout__google">
      <p>L'app dovrebbe aprirsi. Se resti qui, tocca il pulsante.</p>
      <a className="fa-btn fa-btn--primary" href={href} style={{ textDecoration: "none" }}>
        Apri FantApperò
      </a>
    </div>
  );
}

/**
 * Mobile handoff: Google button on this origin, then return a one-time pickup code to the app.
 *
 * The ID token never crosses the deep link: it is exchanged for a real session right here, in
 * the browser, over HTTPS (`startGoogleHandoff`), and only the resulting single-use code is
 * handed to `fantappero://...` — see `auth.mobile_handoff` on the backend for why.
 */
export function AuthGoogleAppPage() {
  const { search } = useLocation();
  const returnTo = googleAppReturnUrl(new URLSearchParams(search).get("return"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [handoffUrl, setHandoffUrl] = useState<string | null>(null);
  const [testerGate, setTesterGate] = useState<TesterGateInfo | null>(null);
  const busyRef = useRef(false);
  const handoff = useCallback(
    (idToken: string) => {
      if (!returnTo || busyRef.current) {
        return;
      }
      busyRef.current = true;
      setError(null);
      setBusy(true);
      startGoogleHandoff({ idToken })
        .then(({ code }) => {
          const next = googleAppHandoffUrl(returnTo, code);
          setHandoffUrl(next);
          window.location.replace(next);
        })
        .catch((handoffError: unknown) => {
          // Pilota in modalità test: lo stesso modulo dell'accesso web, qui nel browser del telefono.
          const gate = testerGateFromError(handoffError);
          if (gate) {
            setTesterGate(gate);
            return;
          }
          setError(getApiErrorMessage(handoffError, "Accesso con Google non riuscito."));
        })
        .finally(() => {
          busyRef.current = false;
          setBusy(false);
        });
    },
    [returnTo],
  );

  if (testerGate) {
    return <TesterRequestPanel info={testerGate} onBack={() => setTesterGate(null)} />;
  }

  return (
    <div className="fa-auth-page fa-surface-pitch">
      <PageContainer title="Accedi">
        {returnTo ? (
          <>
            <p>Continua con Google per tornare all'app.</p>
            {error ? (
              <UiStatePanel state="error" title="Accesso non riuscito" message={error} />
            ) : null}
            {testerGate ? (
              <TesterRequestPanel info={testerGate} onBack={() => setTesterGate(null)} />
            ) : handoffUrl ? (
              <GoogleAppHandoffLink href={handoffUrl} />
            ) : busy ? (
              <p>Accesso in corso…</p>
            ) : (
              <GoogleSignInButton onError={setError} onCredential={handoff} />
            )}
          </>
        ) : (
          <UiStatePanel
            state="error"
            title="Collegamento non valido"
            message="Apri di nuovo «Continua con Google» dall'app."
          />
        )}
      </PageContainer>
    </div>
  );
}

export function AuthForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const response = await forgotPassword({ email });
      setSuccessMessage(response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, "Richiesta non riuscita."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthSplit title="Recupera" accent="accesso" hint="Ti mandiamo un link per scegliere una nuova password.">
        {successMessage ? (
          <UiStatePanel
            state="success"
            title="Controlla la tua email"
            message={successMessage}
            testId="auth-forgot-success"
          />
        ) : (
          <AuthFormLayout
            brand={null}
            hideBrand
            title="Password dimenticata"
            submitLabel="Invia il link per la nuova password"
            showPassword={false}
            email={email}
            onEmailChange={setEmail}
            onSubmit={handleSubmit}
            loading={loading}
            error={error ?? undefined}
            registerPrompt={
              <p className="fa-auth-layout__register">
                <Link to="/accedi">Torna al login</Link>
              </p>
            }
          />
        )}
    </AuthSplit>
  );
}

export function AuthResetPasswordPage() {
  const { search } = useLocation();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const token = new URLSearchParams(search).get("token") ?? "";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!token) {
      setError("Link non valido. Richiedi un nuovo reset password.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Le password non coincidono.");
      return;
    }
    setLoading(true);
    try {
      const response = await resetPassword({ token, newPassword: password });
      setSuccessMessage(response.message);
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, "Reset password non riuscito."));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthSplit title="Nuova" accent="password" hint="Scegline una sicura: la usi per accedere a FantApperò.">
        {successMessage ? (
          <>
            <UiStatePanel
              state="success"
              title="Password aggiornata"
              message={successMessage}
              testId="auth-reset-success"
            />
            <p className="fa-auth-layout__register">
              <Link to="/accedi">Vai al login</Link>
            </p>
          </>
        ) : (
          <AuthFormLayout
            brand={null}
            hideBrand
            title="Scegli una nuova password"
            submitLabel="Salva password"
            showEmail={false}
            showConfirmPassword
            password={password}
            confirmPassword={confirmPassword}
            onPasswordChange={setPassword}
            onConfirmPasswordChange={setConfirmPassword}
            onSubmit={handleSubmit}
            loading={loading}
            error={error ?? undefined}
            registerPrompt={
              <p className="fa-auth-layout__register">
                <Link to="/accedi">Torna al login</Link>
              </p>
            }
          />
        )}
    </AuthSplit>
  );
}

export function AuthVerifyEmailPage() {
  const { search } = useLocation();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // The verification token is single-use: React's StrictMode double-invokes
  // effects in development (mount → cleanup → mount again, without a real
  // unmount), which would otherwise send the token twice and show the
  // harmless-but-confusing second (already-used) failure instead of the real
  // first success. `requestedRef` makes sure the request itself only ever
  // fires once. `liveRef` tracks whether *some* instance of this effect is
  // currently mounted — unlike a `cancelled` variable captured per effect
  // invocation, it gets set back to `true` by the second (StrictMode) mount,
  // so the first invocation's still-pending promise is correctly allowed to
  // apply its result instead of being permanently silenced by the
  // synthetic cleanup that ran in between.
  const requestedRef = useRef(false);
  const liveRef = useRef(true);

  useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
    };
  }, []);

  useEffect(() => {
    const token = new URLSearchParams(search).get("token") ?? "";
    if (!token) {
      setError("Link di verifica non valido.");
      setLoading(false);
      return;
    }
    if (requestedRef.current) {
      return;
    }
    requestedRef.current = true;

    verifyEmail({ token })
      .then((response) => {
        if (liveRef.current) {
          setSuccessMessage(response.message);
        }
      })
      .catch((verifyError) => {
        if (liveRef.current) {
          setError(getApiErrorMessage(verifyError, "Verifica email non riuscita."));
        }
      })
      .finally(() => {
        if (liveRef.current) {
          setLoading(false);
        }
      });
  }, [search]);

  if (loading) {
    return (
      <AuthSplit title="Verifica" accent="email">
        <UiStatePanel
          state="loading"
          title="Verifica in corso"
          message="Stiamo confermando il tuo indirizzo email…"
          testId="auth-verify-loading"
        />
      </AuthSplit>
    );
  }

  return (
    <AuthSplit title="Verifica" accent="email">
        {successMessage ? (
          <>
            <UiStatePanel
              state="success"
              title="Email verificata"
              message={successMessage}
              testId="auth-verify-success"
            />
            <p className="fa-auth-layout__register">
              <Link to="/accedi">Accedi ora</Link>
            </p>
          </>
        ) : (
          <UiStatePanel
            state="error"
            title="Verifica non riuscita"
            message={error ?? "Link non valido o scaduto."}
            testId="auth-verify-error"
          />
        )}
    </AuthSplit>
  );
}
