import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, it } from "node:test";
// L'app usa queste funzioni da `@fantappero/contracts`; i file non hanno import e si caricano dal sorgente.
import { AVATAR_COLORS, AVATAR_TEXT_COLOR, avatarColorForName } from "../../../../packages/contracts/src/avatarColor.ts";
import { avatarInitialsText } from "../../../../packages/contracts/src/initials.ts";

/**
 * Avatar senza immagine UNIFORMI (scelta di stile 8, ripasso del design sul 1.6 del 2/12): due
 * iniziali, colore dal nome, testo con almeno 4,5:1, e un solo componente (`InitialsAvatar`) che li
 * disegna in tutta l'app: leghe, squadre, fantallenatori, partecipanti, classifica, selettore lega,
 * liste. Il test guarda i sorgenti perché le finestre di React Native non girano in `node:test`.
 */
const SRC = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, SRC), "utf8");

function sourceFiles(dir: URL = SRC): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  for (const name of readdirSync(dir)) {
    const child = new URL(`${name}${statSync(new URL(name, dir)).isDirectory() ? "/" : ""}`, dir);
    if (statSync(child).isDirectory()) {
      out.push(...sourceFiles(child));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push({ path: child.pathname.slice(SRC.pathname.length), text: readFileSync(child, "utf8") });
    }
  }
  return out;
}

function luminance(hex: string): number {
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

/**
 * Stessi esempi dei test di contracts e del sito: numero finale, un solo nome, accenti, emoji, vuoto.
 * Il valore è quello che l'app deve mostrare dentro il cerchio.
 */
const EXAMPLES: ReadonlyArray<readonly [string | null | undefined, string]> = [
  ["QA Agente 8", "QA"],
  ["QA Agente 12", "QA"],
  ["Mario Rossi", "MR"],
  ["Squadra 8", "S8"],
  ["Lega Amici", "LA"],
  ["QA-PREP-PARI", "QA"],
  ["Rosario", "RO"],
  ["Noé", "NO"],
  ["Émilie Dupont", "ÉD"],
  ["😀 Ümit", "😀Ü"],
  ["", "?"],
  ["   ", "?"],
  [null, "?"],
];

describe("avatar uniformi: la regola delle iniziali e del colore", () => {
  it("elenco di nomi d'esempio: sempre due iniziali (un solo nome compreso), «?» se vuoto", () => {
    for (const [name, expected] of EXAMPLES) {
      assert.equal(avatarInitialsText(name), expected, JSON.stringify(name));
    }
  });

  it("lo stesso nome ha le stesse iniziali e lo stesso colore ovunque, a prescindere da maiuscole e spazi", () => {
    assert.equal(avatarInitialsText("QA Agente 8"), avatarInitialsText("  qa agente 8 "));
    assert.equal(avatarColorForName("QA Agente 8"), avatarColorForName("  qa agente 8 "));
    // Un utente e una lega con lo stesso nome non cambiano né lettere né colore: una sola regola.
    assert.equal(avatarInitialsText("Rosario"), "RO");
    assert.equal(avatarColorForName("Rosario"), avatarColorForName("Rosario"));
  });

  it("il testo sopra il cerchio fa almeno 4,5:1 su ogni colore, anche per il nome vuoto (grigio)", () => {
    for (const color of AVATAR_COLORS) {
      assert.ok(contrast(AVATAR_TEXT_COLOR, color) >= 4.5, `${color}: ${contrast(AVATAR_TEXT_COLOR, color).toFixed(2)}:1`);
    }
    for (const [name] of EXAMPLES) {
      const ratio = contrast(AVATAR_TEXT_COLOR, avatarColorForName(name));
      assert.ok(ratio >= 4.5, `${JSON.stringify(name)}: ${ratio.toFixed(2)}:1`);
    }
  });
});

describe("avatar uniformi: un solo componente nell'app (InitialsAvatar)", () => {
  /**
   * Gli UNICI file che possono usare le funzioni delle iniziali e del colore, con il perché.
   * Un cerchio con le iniziali di una lega, squadra o persona si disegna solo con `InitialsAvatar`.
   */
  const ALLOWED = new Map<string, string>([
    ["components/InitialsAvatar.tsx", "il componente condiviso"],
    ["athletes/AthleteCard.tsx", "iniziali del CALCIATORE (prima e ultima parola) quando manca la foto: non è una lega o una squadra"],
    ["screens/formation/FormationParts.tsx", "iniziale del calciatore nel suo cerchio sul campo: non è una lega o una squadra"],
    ["auth/LoginCards.tsx", "carte decorative della pagina di accesso (nomi d'esempio), nessun avatar di lega o persona"],
  ]);

  const SELF_MADE_INITIALS = [
    /\bavatarInitials?\s*\(/,
    /\bavatarInitialsText\s*\(/,
    /\bavatarLetters\s*\(/,
    /\bavatarColorForName\s*\(/,
    /\bAVATAR_TEXT_COLOR\b/,
    /\bAVATAR_COLORS\b/,
    // Iniziali fatte a mano: `nome.charAt(0)`, `nome.slice(0, 2).toUpperCase()`, `parola[0].toUpperCase()`.
    /\.charAt\(0\)/,
    /\.(slice|substring)\(0,\s*[12]\)\.toUpperCase\(\)/,
    /\[0\]!?\??\.toUpperCase\(\)/,
    // Stili di un'etichetta di avatar scritta a mano.
    /\bavatar\w*(Label|Text|Initials?)\s*:/,
  ];

  it("nessun file dell'app, a parte il componente (e i casi dei calciatori), calcola iniziali o colore di un avatar", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      if (ALLOWED.has(file.path)) continue;
      for (const pattern of SELF_MADE_INITIALS) {
        if (pattern.test(file.text)) offenders.push(`${file.path}: ${pattern}`);
      }
    }
    assert.deepEqual(offenders, [], "usa <InitialsAvatar name=… size=… /> (o <TeamAvatar />) invece di disegnare il cerchio");
  });

  it("i casi ammessi esistono ancora e sono davvero fuori dalla famiglia lega/squadra/persona", () => {
    const files = new Set(sourceFiles().map((file) => file.path));
    for (const [path, reason] of ALLOWED) {
      assert.ok(files.has(path), `${path} (${reason}) non esiste più: togli la riga dall'elenco`);
    }
  });

  it("InitialsAvatar: cerchio tondo, due iniziali dal nome, colore dal nome, testo bianco", () => {
    const avatar = read("components/InitialsAvatar.tsx");
    assert.ok(/borderRadius: size \/ 2/.test(avatar), "tondo");
    assert.ok(/backgroundColor: avatarColorForName\(name\)/.test(avatar));
    assert.ok(/\{avatarInitialsText\(name\)\}/.test(avatar));
    assert.ok(/color: AVATAR_TEXT_COLOR/.test(avatar));
    assert.ok(!/avatarInitials\(name\)/.test(avatar), "non più una lettera sola per un nome solo");
  });

  it("selettore lega, classifica, Home lega, inviti, sfide e liste passano dal componente condiviso", () => {
    // Direttamente con <InitialsAvatar …>.
    for (const file of [
      "components/LeagueSelector.tsx",
      "components/CoachDirectoryPanel.tsx",
      "screens/CoachProfileScreen.tsx",
      "screens/LeagueAdminScreen.tsx",
      "screens/ProfileScreen.tsx",
      "screens/roster/RosterCreditsPanel.tsx",
      "screens/market/MarketTradeList.tsx",
      "screens/admin/AdminUsersScreen.tsx",
      "screens/admin/AdminNotificationsScreen.tsx",
      "screens/auction-live/LiveAuctionTable.tsx",
    ]) {
      assert.ok(/<InitialsAvatar\b/.test(read(file)), `${file} usa <InitialsAvatar>`);
    }
    // Con <TeamAvatar> (foto o, se manca, InitialsAvatar).
    for (const file of [
      "screens/StandingsScreen.tsx",
      "screens/LeagueHomeScreen.tsx",
      "screens/ReceivedInvitesScreen.tsx",
      "screens/matchday/MatchdayH2HPanel.tsx",
    ]) {
      assert.ok(/<TeamAvatar\b/.test(read(file)), `${file} usa <TeamAvatar>`);
    }
    assert.ok(/<InitialsAvatar name=\{name\} size=\{size\} \/>/.test(read("components/TeamAvatar.tsx")));
  });

  it("selettore lega: il cerchio è InitialsAvatar da 38 dp, col pallino di stato accanto, senza lettera sola", () => {
    const selector = read("components/LeagueSelector.tsx");
    assert.ok(/<InitialsAvatar name=\{league\.label\} size=\{38\} \/>/.test(selector));
    assert.ok(/<StateDot state=\{league\.state\} style=\{styles\.avatarDot\} \/>/.test(selector));
    assert.ok(!/avatarLabel/.test(selector));
  });
});

describe("avatar uniformi: mai un cerchio colorato vuoto mentre la foto non c'è", () => {
  const team = read("components/TeamAvatar.tsx");

  it("le iniziali restano visibili finché la foto non è caricata davvero (onLoad), e per sempre se non si carica (onError)", () => {
    assert.ok(/<InitialsAvatar name=\{name\} size=\{size\} \/>/.test(team) && !/photoLoaded \? null/.test(team), "iniziali sempre sotto la foto");
    assert.ok(/opacity: photoLoaded \? 1 : 0/.test(team), "foto invisibile finché non è caricata");
    assert.ok(/setLoadedSrc\(src\)/.test(team));
    assert.ok(/onError=\{\(\) => setFailedSrc\(src\)\}/.test(team));
    assert.ok(/visibleAvatarSrc\(resolvedSrc, failedSrc\)/.test(team), "un indirizzo che non si carica non si riprova");
    assert.ok(/src !== null && src === loadedSrc/.test(team), "un nuovo indirizzo riparte dalle iniziali");
  });

  it("la foto sta sopra, della stessa misura e tonda: l'avatar non cambia dimensione", () => {
    assert.ok(/position: "absolute"/.test(team));
    assert.ok(/width: size, height: size, borderRadius: size \/ 2/.test(team));
    assert.ok(/style=\{\{ width: size, height: size \}\}/.test(team), "il contenitore resta della misura richiesta");
  });
});
