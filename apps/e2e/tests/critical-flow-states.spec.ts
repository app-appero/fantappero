import { expect, test } from "@playwright/test";
import { waitForVerificationLink } from "../helpers/mailpit";
import { runSeedStage } from "../helpers/seed";

/**
 * EP12-01 — copre i 3 stati UI mancanti dei "Test minimi richiesti" (vuoto,
 * errore, permessi insufficienti), complementari al flusso positivo coperto
 * da `registration-to-league.spec.ts`. Gira contro lo stesso stack Docker
 * Compose reale (nessun mock). Dettagli in
 * docs/operations/beta_readiness/ep12-01_suite_e2e.md ("Stato implementazione").
 */

function uniqueEmail(prefix: string): string {
  return `${prefix}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}@example.com`;
}

/**
 * L'accesso con email sta in un pannello sotto «Continua con Google»: chiuso se Google è
 * configurato, già aperto altrimenti (come nello stack e2e). Lo apre se serve.
 */
async function openEmailPanel(page: import("@playwright/test").Page) {
  const toggle = page.getByTestId("auth-email-toggle");
  const panel = page.getByTestId("auth-email-panel");
  await expect(toggle.or(panel)).toBeVisible();
  if (await toggle.isVisible()) {
    await toggle.click();
  }
  await expect(panel).toBeVisible();
}

async function registerVerifyLogin(
  page: import("@playwright/test").Page,
  { displayName, email, password }: { displayName: string; email: string; password: string },
) {
  // /accedi/registrati apre già il pannello sulla scheda «Registrati».
  await page.goto("/accedi/registrati");
  await expect(page.getByTestId("auth-email-tab-register")).toHaveAttribute("aria-selected", "true");
  await page.getByLabel("Nome visualizzato").fill(displayName);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Crea account" }).click();
  // Lo stack e2e richiede la verifica email (default): si entra dopo il link di Mailpit.
  await expect(page.getByTestId("auth-register-success")).toBeVisible();

  const verificationLink = await waitForVerificationLink(email);
  await page.goto(verificationLink);
  await expect(page.getByTestId("auth-verify-success")).toBeVisible();

  await login(page, { email, password });
}

async function login(
  page: import("@playwright/test").Page,
  { email, password }: { email: string; password: string },
) {
  await page.goto("/accedi");
  await openEmailPanel(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Accedi", exact: true }).click();
  await expect(page).toHaveURL(/\/(leghe|lega\/home)/);
}

async function createLeague(page: import("@playwright/test").Page, leagueName: string) {
  await page.goto("/leghe/crea");
  await expect(page.getByTestId("create-league-form")).toBeVisible();
  await page.getByLabel("Nome lega").fill(leagueName);
  await page.getByTestId("create-league-select-all").click();
  await page.getByTestId("create-league-submit").click();

  await expect(page.getByTestId("create-league-success")).toBeVisible();
  await page.getByTestId("create-league-go-admin").click();
  await expect(page).toHaveURL(/\/lega\/amministrazione/);
  await expect(page.getByTestId("league-admin-form")).toBeVisible();
}

test("un utente crea una lega senza rosa e vede lo stato vuoto in formazione", async ({ page }) => {
  test.setTimeout(60_000);
  const email = uniqueEmail("e2e.state-empty");
  const password = "Password123!";
  const leagueName = `Lega E2E Vuota ${Date.now()}`;

  await test.step("registrazione, verifica, login, creazione lega", async () => {
    await registerVerifyLogin(page, { displayName: "Tester E2E Vuoto", email, password });
    await createLeague(page, leagueName);
  });

  await test.step("formazione: nessun turno disponibile (nessuna rosa/asta seedata)", async () => {
    await page.goto("/formazione");
    await expect(page.getByTestId("formation-empty")).toBeVisible();
  });
});

test("un utente prova a salvare una formazione incompleta e vede l'errore di validazione", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const email = uniqueEmail("e2e.state-error");
  const password = "Password123!";
  const leagueName = `Lega E2E Errore ${Date.now()}`;

  await test.step("registrazione, verifica, login, creazione lega", async () => {
    await registerVerifyLogin(page, { displayName: "Tester E2E Errore", email, password });
    await createLeague(page, leagueName);
  });

  await test.step("seed rosa + turno (bypass asta reale — EP12-01 decisione rosa)", async () => {
    await runSeedStage("roster", { leagueName, ownerEmail: email });
  });

  await test.step("formazione: salvataggio con titolari incompleti mostra l'errore di validazione", async () => {
    await page.goto("/formazione");
    await expect(page.getByTestId("formation-round")).toBeVisible();

    // Riempie solo 10 degli 11 slot titolari (lascia vuoto l'ultimo): la
    // formazione è client-side invalida (starter_count_invalid) e il
    // salvataggio viene impedito prima di raggiungere il backend: l'errore
    // compare in «Da correggere prima di salvare» e «Salva formazione» resta
    // spento.
    for (let index = 0; index < 10; index += 1) {
      const trigger = page.getByTestId(`formation-starter-${index}`);
      await trigger.click();
      const options = page.getByTestId(`formation-starter-${index}-options`);
      await expect(options).toBeVisible();
      await options.locator('button[role="option"]').first().click();
    }

    await expect(page.getByTestId("formation-issues")).toContainText(
      "La formazione deve avere esattamente 11 titolari (attuali: 10).",
    );
    await expect(page.getByTestId("formation-save")).toBeDisabled();
    // L'esito di un salvataggio è un avviso (toast, role="status"): qui non deve comparire.
    await expect(page.getByRole("status").filter({ hasText: "Formazione salvata." })).toHaveCount(0);
  });
});

test("un fantallenatore non amministratore tenta un'azione riservata e vede i permessi insufficienti", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const ownerEmail = uniqueEmail("e2e.state-forbidden-owner");
  const memberEmail = uniqueEmail("e2e.state-forbidden-member");
  const password = "Password123!";
  const leagueName = `Lega E2E Permessi ${Date.now()}`;
  const memberDisplayName = `Tester E2E Membro ${Date.now()}`;

  // Due browser context distinti (owner e membro) invece di login/logout
  // ripetuti sulla stessa pagina: simula due utenti/dispositivi reali e
  // dimezza il numero di login, che è soggetto al rate limit reale
  // dell'endpoint (5/minuto per IP — vedi backend/src/auth/service.py).
  const ownerContext = await browser.newContext();
  const memberContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  const memberPage = await memberContext.newPage();

  try {
    await test.step("owner: registrazione, verifica, login, creazione lega", async () => {
      await registerVerifyLogin(ownerPage, {
        displayName: "Tester E2E Owner",
        email: ownerEmail,
        password,
      });
      await createLeague(ownerPage, leagueName);
    });

    await test.step("membro: registrazione, verifica, login, disponibilità agli inviti", async () => {
      await registerVerifyLogin(memberPage, {
        displayName: memberDisplayName,
        email: memberEmail,
        password,
      });
      await memberPage.goto("/profilo");
      await expect(memberPage.getByTestId("profile-form")).toBeVisible();
      // Un fantallenatore nuovo è già disponibile agli inviti (default dalla migrazione
      // b6f1c8e3a729, 3/10/2026): niente da attivare, un clic lo renderebbe non invitabile.
      await expect(memberPage.getByTestId("profile-invite-availability")).toBeChecked();
    });

    await test.step("owner: invita il membro nella lega dalla directory fantallenatori", async () => {
      await ownerPage.goto("/fantallenatori");
      const filtered = ownerPage.waitForResponse(
        (response) =>
          response.url().includes("/amministrazione/fantallenatori") &&
          response.url().includes("search=") &&
          response.status() === 200,
      );
      await ownerPage.getByLabel("Cerca per nome").fill(memberDisplayName);
      await filtered;
      const list = ownerPage.getByTestId("manager-directory-list");
      await expect(list.getByRole("button", { name: "Invita" })).toHaveCount(1);
      await list.getByRole("button", { name: "Invita" }).click();
      await expect(ownerPage.getByTestId("manager-directory-success")).toBeVisible();
    });

    await test.step("membro: accetta l'invito nominativo", async () => {
      await memberPage.goto("/inviti");
      await memberPage.getByRole("button", { name: "Accetta" }).click();
      await expect(memberPage.getByTestId("received-invites-success")).toBeVisible();
    });

    await test.step("membro: tenta l'amministrazione della lega e vede i permessi insufficienti", async () => {
      await memberPage.goto("/lega/amministrazione");
      await expect(memberPage.getByTestId("route-forbidden")).toBeVisible();
    });
  } finally {
    await ownerContext.close();
    await memberContext.close();
  }
});
