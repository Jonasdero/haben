import { createHash } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { SESSION } from "./daten.ts";
import { HANDY, kopfUnterkante } from "./kopfzeile.ts";
import { bezeichnungFeld } from "./positionen.ts";
import { aufgeklappt, gehe, warteAufHydrierung } from "./warten.ts";

/*
 * Einstellungen → Firma: Knopf „Bei der Bundesbank abrufen“, Prüfung von Basiszinssatz und Privatanteilen, Grenze der Gebühren (docs/einrichtung.md), abweichende Postanschrift (#923), Zahlungssatz (#1211), Zahlungslink (#1912). Die echte Bundesbank fragt hier
 * niemand ab: Der Aufruf der Server-Funktion wird im Browser abgefangen und mit einem festen Ergebnis beantwortet, im Format,
 * das TanStack Start selbst schickt (seroval-JSON, Kopfzeile x-tss-serialized). Abruf und CSV prüfen die Vitest-Tests.
 */

test.use({ storageState: SESSION });
// Die Tests teilen sich eine Firma; einer, der sie speichert, darf keinem anderen dazwischenfunken
test.describe.configure({ mode: "serial" });

/** Ergebnis von fetchBaseRateFn, wie der Server es serialisiert */
const serverFnResult = (month: string, basisPoints: number, current: boolean) =>
  JSON.stringify({
    t: 10,
    i: 0,
    p: {
      k: ["result"],
      v: [
        {
          t: 10,
          i: 1,
          p: {
            k: ["month", "basisPoints", "current"],
            v: [
              { t: 1, s: month },
              { t: 0, s: basisPoints },
              { t: 2, s: current ? 2 : 3 },
            ],
          },
          o: 0,
        },
      ],
    },
    o: 0,
  });

/** Laufender Monat in Europe/Berlin, JJJJ-MM: gehört immer zum laufenden Halbjahr */
const thisMonth = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit" }).format(new Date());

/** Name, unter dem TanStack Start die Server-Funktion fetchBaseRateFn (src/server/functions/dunning.ts) übersetzt */
const BASE_RATE_FN = { file: "src/server/functions/dunning.ts", export: "fetchBaseRateFn_createServerFn_handler" };

/**
 * Ist dieser Aufruf fetchBaseRateFn? Im gebauten Server ist die ID sha256(„<Datei>--<Export>“), im Entwicklungsserver
 * Base64url-JSON mit Datei und Export (start-plugin-core, start-compiler/compiler.js).
 */
function isBaseRateFn(url: string): boolean {
  const id = new URL(url).pathname.split("/").pop() ?? "";
  if (id === createHash("sha256").update(`${BASE_RATE_FN.file}--${BASE_RATE_FN.export}`).digest("hex")) return true;
  try {
    const fn = JSON.parse(Buffer.from(id, "base64url").toString("utf8")) as { file?: string; export?: string };
    return fn.export === BASE_RATE_FN.export && (fn.file ?? "").includes(BASE_RATE_FN.file);
  } catch {
    return false;
  }
}

/** Knopf drücken; nur der Aufruf von fetchBaseRateFn geht an die Attrappe, alles andere an den Server */
async function lookUp(page: Page, body: string) {
  let calls = 0;
  await page.route("**/_serverFn/**", (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !isBaseRateFn(request.url())) return route.continue();
    calls += 1;
    return route.fulfill({ status: 200, headers: { "content-type": "application/json", "x-tss-serialized": "true" }, body });
  });
  await page.getByRole("button", { name: "Bei der Bundesbank abrufen" }).click();
  // Ruft der Knopf eine andere Server-Funktion auf, bleibt calls bei 0 und der Test schlägt hier fehl
  await expect.poll(() => calls).toBe(1);
  await page.unroute("**/_serverFn/**");
}

/** Klappt den Abschnitt der Firmendaten mit dieser Überschrift auf, falls er zu ist (#1253) */
async function aufklappen(page: Page, titel: string) {
  const abschnitt = page.locator("details", { has: page.getByRole("heading", { name: titel, exact: true }) });
  if (!(await abschnitt.evaluate((d) => (d as HTMLDetailsElement).open))) await abschnitt.locator("summary").click();
  await aufgeklappt(abschnitt);
  return abschnitt;
}

async function openDunning(page: Page, ...weitere: string[]) {
  await gehe(page, "/einstellungen");
  await aufklappen(page, "Mahnwesen");
  for (const titel of weitere) await aufklappen(page, titel);
  const field = page.getByLabel("Basiszinssatz in %");
  await expect(field).toBeVisible();
  return field;
}

test("trägt den Satz des laufenden Halbjahrs ins Feld ein, gespeichert wird erst mit dem Formular", async ({ page }) => {
  const field = await openDunning(page);
  const before = await field.inputValue();
  const month = thisMonth();

  await lookUp(page, serverFnResult(month, 987, true));
  await expect(field).toHaveValue("9,87");
  await expect(
    page.getByText(`Basiszinssatz 9,87 % eingetragen (Bundesbank, Stand ${month.slice(5)}/${month.slice(0, 4)}). Gilt nach dem Speichern.`),
  ).toBeVisible();

  // Ohne Speichern bleibt der alte Wert
  await openDunning(page);
  await expect(field).toHaveValue(before);
});

test("lässt das Feld unverändert, solange die Bundesbank nur den Satz des vorigen Halbjahrs meldet", async ({ page }) => {
  const field = await openDunning(page);
  const before = await field.inputValue();
  const lastYear = `${Number(thisMonth().slice(0, 4)) - 1}-12`;

  await lookUp(page, serverFnResult(lastYear, 987, false));
  await expect(page.getByText(/^Die Bundesbank meldet 9,87 % mit Stand 12\/\d{4}, der Satz für das neue Halbjahr steht noch nicht/)).toBeVisible();
  await expect(field).toHaveValue(before);
});

test("Basiszinssatz: Unlesbares und Sätze außerhalb von −10 % bis 20 % stehen am Feld, gespeichert wird nichts (#1143)", async ({ page }) => {
  const field = await openDunning(page);
  const vorher = await field.inputValue();
  const speichern = page.getByRole("form", { name: "Firmendaten" }).getByRole("button", { name: "Speichern" });
  await field.fill("1,275");
  await speichern.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(/etwa 1,27 oder -0,88/);
  await field.fill("25 %");
  await speichern.click();
  await expect(field).toHaveAccessibleDescription(/von -10\s% bis 20\s%/);
  await expect(page.getByText("Firmendaten gespeichert.")).toHaveCount(0);
  await openDunning(page);
  await expect(page.getByLabel("Basiszinssatz in %")).toHaveValue(vorher);
});

test("Firmendaten: Fehler stehen am Feld statt in der Blase des Browsers, der Fokus geht aufs erste", async ({ page }) => {
  await openDunning(page);
  const email = page.getByLabel("E-Mail", { exact: true });
  await email.fill("rechnung");
  await page.getByLabel("Gebühr Zahlungserinnerung (€)").fill("1.500,00");
  await page.getByRole("form", { name: "Firmendaten" }).getByRole("button", { name: "Speichern" }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription(/gültige E-Mail-Adresse/);
  await expect(page.getByLabel("Gebühr Zahlungserinnerung (€)")).toHaveAccessibleDescription(/höchstens 1\.000,00\s€/);
});

test("Zugeklappter Abschnitt: Ein Fehler darin klappt ihn auf, der Fokus geht ins Feld (#1253)", async ({ page }) => {
  await openDunning(page, "Privatanteile");
  const telefon = page.getByLabel("Privatanteil Telefon in %");
  const vorher = await telefon.inputValue();
  await telefon.fill("150");
  for (const titel of ["Mahnwesen", "Privatanteile"]) await (await aufklappen(page, titel)).locator("summary").click();
  await expect(page.getByLabel("Privatanteil Telefon in %")).toBeHidden();
  await page.getByRole("form", { name: "Firmendaten" }).getByRole("button", { name: "Speichern" }).click();
  await expect(telefon).toBeVisible();
  await expect(telefon).toBeFocused();
  await expect(telefon).toHaveAccessibleDescription(/Trag einen Wert von 0 bis 100 mit höchstens zwei Nachkommastellen ein\./);
  await expect(page.getByText("Firmendaten gespeichert.")).toHaveCount(0);
  await openDunning(page, "Privatanteile");
  await expect(page.getByLabel("Privatanteil Telefon in %")).toHaveValue(vorher);
});

test("Zugeklappter Abschnitt: Der Wert steht in der Überschrift (#1253)", async ({ page }) => {
  await openDunning(page);
  // Nur die Überschrift prüfen, nichts speichern: Die Mahngebühr lesen andere Specs
  await page.getByLabel("Gebühr Zahlungserinnerung (€)").fill("2,50");
  const abschnitt = await aufklappen(page, "Mahnwesen");
  await abschnitt.locator("summary").click();
  await expect(abschnitt.locator("summary")).toContainText("Gebühren 2,50");
  await abschnitt.locator("summary").click();
  await page.getByLabel("Basiszinssatz in %").fill("0,25");
  await expect(abschnitt.locator("summary")).toContainText("Basiszinssatz 0,25 %");
});

const speichern = (page: Page) => page.getByRole("form", { name: "Firmendaten" }).getByRole("button", { name: "Speichern" });

test("Felder zugeklappter Abschnitte (Frist, Auto-Abruf, Privatanteil) gehen beim Speichern mit (#1253)", async ({ page }) => {
  const abschnitte = ["Mahnwesen", "Privatanteile"];
  const frist = page.getByLabel("Zahlungsfrist in Mahnungen (Tage)");
  const auto = page.getByRole("checkbox", { name: "Basiszinssatz automatisch abrufen" });
  const telefon = page.getByLabel("Privatanteil Telefon in %");
  const lesen = async () => ({
    frist: await frist.inputValue(),
    auto: await auto.isChecked(),
    telefon: await telefon.inputValue(),
  });
  const laden = async () => {
    await gehe(page, "/einstellungen");
    for (const titel of abschnitte) await aufklappen(page, titel);
  };
  await laden();
  const alt = await lesen();
  try {
    await frist.fill("17");
    await auto.setChecked(!alt.auto);
    await telefon.fill("33");
    for (const titel of abschnitte) await (await aufklappen(page, titel)).locator("summary").click();
    await expect(frist).toBeHidden();
    await speichern(page).click();
    await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
    await laden();
    expect(await lesen()).toEqual({ frist: "17", auto: !alt.auto, telefon: "33" });
  } finally {
    // Den Ausgangswert verlässlich zurückschreiben, auch wenn eine Prüfung oben scheitert
    await laden();
    await frist.fill(alt.frist);
    await auto.setChecked(alt.auto);
    await telefon.fill(alt.telefon);
    await speichern(page).click();
    await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
    await laden();
    expect(await lesen()).toEqual(alt);
  }
});

/*
 * Der Tageskurs (§ 16 Abs. 6 UStG) steht seit #2459 unter Einstellungen › Fremdwährung und gehört nicht mehr zum Formular der
 * Firmendaten: Deren Speichern darf ihn nicht ändern. Der Haken speichert sofort und wird danach zurückgesetzt.
 */
const TAGESKURS = { name: /^Tageskurs statt/ };

test("Der Tageskurs bleibt, wie er ist, wenn die Firmendaten gespeichert werden (#2459)", async ({ page }) => {
  const kasten = page.getByRole("checkbox", TAGESKURS);
  const laden = async () => {
    await gehe(page, "/einstellungen?bereich=waehrung");
  };
  await laden();
  const alt = await kasten.isChecked();
  try {
    // Eingeschaltet und wieder ausgeschaltet: Das Speichern der Firmendaten ändert keins von beiden
    for (const wert of [!alt, alt]) {
      await kasten.setChecked(wert);
      await expect(page.getByText(wert ? "Tageskurs eingeschaltet." : "Tageskurs ausgeschaltet.")).toBeVisible();
      await gehe(page, "/einstellungen?bereich=firma");
      await expect(page.getByRole("checkbox", TAGESKURS)).toHaveCount(0);
      await speichern(page).click();
      await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
      await laden();
      await expect(kasten).toBeChecked({ checked: wert });
    }
  } finally {
    await laden();
    if ((await kasten.isChecked()) !== alt) {
      await kasten.setChecked(alt);
      await expect(page.getByText(alt ? "Tageskurs eingeschaltet." : "Tageskurs ausgeschaltet.")).toBeVisible();
    }
  }
});

/*
 * Alle Tests, die den Haken des Tageskurses umschalten, stehen in dieser Datei: Die Firma hat nur eine Zeile, und diese Datei
 * läuft in sich nacheinander (serial). Läge einer davon in einer anderen Gruppe, schriebe er dem Test oben dazwischen
 * (Fund des Reviews zu #2459). Barrierefreiheit prüft den Haken in barrierefreiheit.spec.ts nur lesend.
 */
const TAGESKURS_NAME = "Tageskurs statt USt-Umrechnungskurs (vom Finanzamt gestattet)";

async function oeffnen(p: Page, pfad: string) {
  const response = await p.goto(pfad);
  expect(response?.status(), `${pfad} lädt`).toBeLessThan(400);
  await warteAufHydrierung(p);
  await expect(p.getByRole("heading", { level: 1 }).first()).toBeVisible();
}

/** Stellt den Haken auf den Wert und wartet, bis der Server ihn gespeichert hat; für das Zurückschreiben nach dem Umschalten */
async function tageskursSetzen(page: Page, wert: boolean) {
  await oeffnen(page, "/einstellungen?bereich=waehrung");
  const kasten = page.getByRole("checkbox", { name: TAGESKURS_NAME, exact: true });
  if ((await kasten.isChecked()) === wert) return;
  await kasten.setChecked(wert);
  await expect(page.getByText(wert ? "Tageskurs eingeschaltet." : "Tageskurs ausgeschaltet.")).toBeVisible();
}

test("Tageskurs: Der Name ist nur die Beschriftung, der Hinweis die Beschreibung, der Text schaltet um und speichert (#2459)", async ({ page }) => {
  await oeffnen(page, "/einstellungen?bereich=waehrung");
  const tageskurs = page.getByRole("checkbox", { name: TAGESKURS_NAME, exact: true });
  await expect(tageskurs).toHaveCount(1);
  await expect(tageskurs).toHaveAccessibleDescription(/^Ohne Gestattung rechnet Haben Fremdwährung/);
  await expect(tageskurs).not.toHaveAccessibleDescription(new RegExp(TAGESKURS_NAME.slice(0, 12)));
  const vorher = await tageskurs.isChecked();
  try {
    // Der Beschriftungstext schaltet um; Tageskurs ist nie gesperrt, der Haken wird gespeichert
    await page.getByText(TAGESKURS_NAME, { exact: true }).click();
    await expect(tageskurs).toBeChecked({ checked: !vorher });
    await expect(page.getByText(vorher ? "Tageskurs ausgeschaltet." : "Tageskurs eingeschaltet.")).toBeVisible();
    await oeffnen(page, "/einstellungen?bereich=waehrung");
    await expect(page.getByRole("checkbox", { name: TAGESKURS_NAME, exact: true })).toBeChecked({ checked: !vorher });
  } finally {
    // Den Ausgangswert verlässlich zurückschreiben, auch wenn eine Prüfung oben scheitert
    await tageskursSetzen(page, vorher);
  }
});

test("Tageskurs: Der Fokus bleibt nach dem Umschalten mit der Tastatur am Haken (#2459)", async ({ page }) => {
  await oeffnen(page, "/einstellungen?bereich=waehrung");
  const kasten = page.getByRole("checkbox", { name: TAGESKURS_NAME, exact: true });
  const vorher = await kasten.isChecked();
  try {
    await kasten.focus();
    await page.keyboard.press("Space");
    await expect(page.getByText(vorher ? "Tageskurs ausgeschaltet." : "Tageskurs eingeschaltet.")).toBeVisible();
    // Ein deaktiviertes Kästchen verlöre den Fokus: Wer mit der Tastatur schaltet, bleibt an dieser Stelle
    await expect(kasten).toBeFocused();
    await expect(kasten).toBeChecked({ checked: !vorher });
  } finally {
    await tageskursSetzen(page, vorher);
  }
});

test("Kontrollkästchen mit Hinweis: Ein Klick auf den Hinweis schaltet nicht um", async ({ page }) => {
  await oeffnen(page, "/einstellungen?bereich=waehrung");
  const kasten = page.getByRole("checkbox", { name: TAGESKURS_NAME, exact: true });
  const vorher = await kasten.isChecked();
  const block = page.locator(".checkbox-hinted", { has: kasten });
  try {
    await block.locator(".field-hint").click();
    await expect(kasten).toBeChecked({ checked: vorher });
    // Gegenprobe: derselbe Klick auf den Beschriftungstext schaltet um
    await block.locator("label.checkbox > span").click();
    await expect(kasten).toBeChecked({ checked: !vorher });
  } finally {
    // Der Haken wird gespeichert: den Ausgangswert zurückschreiben
    await tageskursSetzen(page, vorher);
  }
});

test("Ein alter Link mit #company-currency führt in den Bereich Fremdwährung (#2459)", async ({ page }) => {
  await page.goto("/einstellungen?bereich=firma#company-currency");
  await expect(page).toHaveURL(/\/einstellungen\?bereich=waehrung$/);
  await expect(page.getByRole("checkbox", TAGESKURS)).toBeVisible();
  await expect(page.getByRole("form", { name: "Firmendaten" })).toHaveCount(0);
  // Auch ohne ?bereich, wie ihn ein Lesezeichen auf den Abschnitt der Firma haben konnte
  await page.goto("/einstellungen#company-currency");
  await expect(page).toHaveURL(/\/einstellungen\?bereich=waehrung$/);
  // Die anderen Anker der Firmendaten bleiben, wie sie waren
  await page.goto("/einstellungen?bereich=firma#company-dunning");
  await expect(page.getByLabel("Basiszinssatz in %")).toBeVisible();
  await expect(page).toHaveURL(/bereich=firma#company-dunning$/);
});

test("Der Link aus dem Mahnwesen öffnet per Navigation den Abschnitt (#1253)", async ({ page }) => {
  await gehe(page, "/rechnungen/mahnwesen");
  await page.locator("p.small").getByRole("link", { name: "Einstellungen", exact: true }).click();
  await expect(page).toHaveURL(/#company-dunning/);
  await expect(page.getByLabel("Basiszinssatz in %")).toBeVisible();
});

test("Der zugeklappte Abschnitt öffnet und schließt mit Enter und Leertaste (#1253)", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=firma");
  const summary = page.locator("details", { has: page.getByRole("heading", { name: "Mahnwesen", exact: true }) }).locator("summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Basiszinssatz in %")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByLabel("Basiszinssatz in %")).toBeHidden();
  await page.keyboard.press("Space");
  await expect(page.getByLabel("Basiszinssatz in %")).toBeVisible();
});

test("Der Name des Schalters zum Aufklappen enthält kein Pfeilzeichen (#1253)", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=firma");
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const namen = nodes.filter((n) => n.role?.value === "DisclosureTriangle").map((n) => String(n.name?.value));
  expect(namen.length).toBeGreaterThanOrEqual(3);
  expect(namen.filter((n) => n.includes("›"))).toEqual([]);
});

test("Zugeklappt rückwärts tabben am Handy: auch die Überschriften zum Aufklappen liegen nicht unter dem Kopf (#1253)", async ({ page }) => {
  await page.setViewportSize(HANDY);
  await gehe(page, "/einstellungen?bereich=firma");
  const felder = page.locator(".settings-content").locator("input:not([type=hidden]), select, textarea, summary");
  await felder.last().focus();
  let geprueft = 0;
  let summaries = 0;
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Shift+Tab");
    const focus = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el?.closest(".settings-content")) return "ende";
      return { tag: el.tagName, name: (el.textContent ?? "").trim().slice(0, 30), top: el.getBoundingClientRect().top };
    });
    if (focus === "ende") break;
    if (focus.tag === "SUMMARY") summaries++;
    expect(focus.top, `„${focus.name}“ liegt unter dem Kopf`).toBeGreaterThanOrEqual((await kopfUnterkante(page)) - 1);
    geprueft++;
  }
  expect(summaries).toBeGreaterThanOrEqual(3);
  expect(geprueft).toBeGreaterThan(8);
});

for (const [geraet, viewport] of [
  ["Laptop", { width: 1470, height: 800 }],
  ["Handy", HANDY],
] as const) {
  test(`Der Anker #company-dunning am ${geraet}: Die Überschrift liegt nach dem Sprung nicht unter dem Kopf (#1253)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await gehe(page, "/einstellungen?bereich=firma#company-dunning");
    await expect(page.getByLabel("Basiszinssatz in %")).toBeVisible();
    const ueberschrift = page.locator("#company-dunning");
    const kopf = await kopfUnterkante(page);
    // Der Sprung rollt noch, bis die Seite aufgeklappt ist: abwarten, bis die Überschrift steht
    await expect.poll(async () => (await ueberschrift.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(kopf - 1);
    await expect(ueberschrift).toBeInViewport();
  });
}

test("Abweichende Postanschrift: zugeklappt, nur ganz, mit den Firmendaten gespeichert und wieder geleert (#923)", async ({ page }) => {
  await gehe(page, "/einstellungen?bereich=firma");
  const formular = page.getByRole("form", { name: "Firmendaten" });
  const zu = page.locator("details", { has: page.getByRole("heading", { name: "Abweichende Postanschrift", exact: true }) });
  await expect(zu.locator("summary")).toContainText("keine");
  const abschnitt = await aufklappen(page, "Abweichende Postanschrift");
  const felder = {
    zusatz: abschnitt.getByLabel("Adresszusatz"),
    strasse: abschnitt.getByLabel("Straße und Hausnummer oder Postfach"),
    plz: abschnitt.getByLabel("PLZ"),
    ort: abschnitt.getByLabel("Ort"),
  };
  await felder.zusatz.fill("c/o Musterbüro#12");
  await felder.strasse.fill("Hafenweg 3");
  await felder.ort.fill("Hamburg");
  // Ein Fehler im zugeklappten Abschnitt klappt ihn auf, der Fokus geht ins Feld
  await abschnitt.locator("summary").click();
  await formular.getByRole("button", { name: "Speichern" }).click();
  await expect(felder.strasse).toBeFocused();
  await expect(felder.strasse).toHaveAccessibleDescription(/Straße, PLZ und Ort angeben oder alle drei leer lassen/);
  await expect(page.getByText("Firmendaten gespeichert.")).toHaveCount(0);
  await felder.plz.fill("20457");
  await expect(abschnitt).toContainText("Absenderzeile auf den Belegen:");
  await expect(abschnitt).toContainText("c/o Musterbüro#12 · Hafenweg 3 · 20457 Hamburg");
  await formular.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  await page.reload();
  await expect(zu.locator("summary")).toContainText("c/o Musterbüro#12 · Hafenweg 3 · 20457 Hamburg");
  await aufklappen(page, "Abweichende Postanschrift");
  await expect(felder.strasse).toHaveValue("Hafenweg 3");
  // Die anderen Specs lesen die Firma ohne abweichende Postanschrift
  for (const feld of Object.values(felder)) await feld.fill("");
  await formular.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
  await page.reload();
  await expect(zu.locator("summary")).toContainText("keine");
});

test("Namenszusatz: mit den Firmendaten gespeichert, in der Fußzeile unter dem Namen und wieder geleert (#1361)", async ({ page }) => {
  const formular = page.getByRole("form", { name: "Firmendaten" });
  const feld = formular.getByLabel("Namenszusatz");
  const speichern = async (wert: string) => {
    await gehe(page, "/einstellungen?bereich=firma");
    await feld.fill(wert);
    await formular.getByRole("button", { name: "Speichern" }).click();
    await expect(page.getByText("Firmendaten gespeichert.")).toBeVisible();
    await page.reload();
    await expect(feld).toHaveValue(wert);
  };
  const fuss = page.getByRole("region", { name: "Fußzeile" });

  await speichern("Inh. Max Mustermann");
  try {
    // Die Absenderzeile über dem Anschriftfeld bleibt kurz
    const postanschrift = await aufklappen(page, "Abweichende Postanschrift");
    await expect(postanschrift).toContainText("Absenderzeile auf den Belegen:");
    await expect(postanschrift).not.toContainText("Inh. Max Mustermann");
    await gehe(page, "/einstellungen?bereich=gestaltung");
    await expect(fuss).toContainText("Inh. Max Mustermann");
    // Eine eigene Fußzeile bekommt ihn nur mit dem Platzhalter; ohne ihn weist die Karte darauf hin. Nichts davon wird gespeichert
    const hinweis = fuss.getByText("fehlt der Namenszusatz aus den Firmendaten in der Fußzeile.");
    await fuss.getByLabel("Eigene Fußzeile").check();
    await fuss.getByLabel("Spalte 1", { exact: true }).fill("{firma}");
    await expect(hinweis).toBeVisible();
    await fuss.getByLabel("Spalte 1", { exact: true }).fill("{firma}\n{namenszusatz}");
    await expect(hinweis).toBeHidden();
  } finally {
    // Die anderen Specs lesen die Firma ohne Namenszusatz
    await speichern("");
  }
  await gehe(page, "/einstellungen?bereich=gestaltung");
  await expect(fuss).not.toContainText("Inh. Max Mustermann");
});

test("Belegtext Zahlung: eigener Satz in der Vorschau der Rechnung, zurück zum Standard (#1211, #3630)", async ({ page }) => {
  const eigenerText = "Bitte zahle bis zum {faellig}.";
  const standardtext = "Bitte überweisen Sie den Betrag bis zum {faellig} unter Angabe der Rechnungsnummer.";
  const karte = page.getByRole("region", { name: "Belegtexte" });
  const ueberweisung = karte.getByRole("region", { name: "Zahlung per Überweisung" });
  const dialog = page.getByRole("dialog", { name: "Zahlung per Überweisung" });
  const bearbeiten = async () => {
    await gehe(page, "/einstellungen?bereich=belegtexte");
    await ueberweisung.getByRole("button", { name: "Text bearbeiten" }).click();
    return page.getByRole("region", { name: "Deutsch" });
  };
  const zuruecksetzen = async () => {
    const deutsch = await bearbeiten();
    await deutsch.getByRole("textbox", { name: "Deutsch" }).fill("");
    await dialog.getByRole("button", { name: "Speichern und schließen" }).click();
    await expect(ueberweisung).toContainText(standardtext);
  };

  const deutsch = await bearbeiten();
  try {
    await deutsch.getByRole("textbox", { name: "Deutsch" }).fill(eigenerText);
    await dialog.getByRole("button", { name: "Speichern und schließen" }).click();
    await expect(ueberweisung).toContainText(eigenerText);

    // Ohne Betrag stünde „Es ist keine Zahlung erforderlich.“: eine Position, gespeichert wird der Entwurf nicht
    await page.goto("/rechnungen/neu");
    await bezeichnungFeld(page, 1).fill("Wartung");
    await page.getByLabel("Menge Position 1").fill("1");
    await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
    await expect(page.getByLabel("Vorschau der Rechnung")).toContainText(/Bitte zahle bis zum \d{2}\.\d{2}\.\d{4}\./);
  } finally {
    // Die anderen Specs lesen die Firma mit dem Standardtext, auch wenn die Vorschau fehlschlägt.
    await zuruecksetzen();
  }
});

test("Zahlungslink: nur mit https://, gespeichert steht er in der Vorschau neben dem GiroCode (#1912)", async ({ page }) => {
  const form = page.getByRole("form", { name: "Firmendaten" });
  const link = form.getByRole("combobox", { name: "Zahlungslink", exact: true });
  const beschriftung = form.getByLabel("Beschriftung des Zahlungslinks");
  const speichern = async (vorlage: string, text: string) => {
    await gehe(page, "/einstellungen?bereich=firma");
    await link.fill(vorlage);
    await beschriftung.fill(text);
    await form.getByRole("button", { name: "Speichern" }).click();
  };

  await speichern("http://paypal.me/muster", "");
  await expect(link).toBeFocused();
  await expect(link).toHaveAccessibleDescription(/vollständige Adresse mit https:\/\//);

  try {
    await speichern("https://paypal.me/muster/{betrag}{waehrung}", "Bezahlen per PayPal");
    await expect(page.getByText("Gespeichert").first()).toBeVisible();
    await gehe(page, "/einstellungen?bereich=firma");
    await expect(link).toHaveValue("https://paypal.me/muster/{betrag}{waehrung}");

    await gehe(page, "/rechnungen/neu");
    await bezeichnungFeld(page, 1).fill("Wartung");
    await page.getByLabel("Menge Position 1").fill("1");
    await page.getByLabel(/Einzelpreis (?:netto |brutto )?Position 1/).fill("100");
    const vorschau = page.getByLabel("Vorschau der Rechnung");
    await expect(vorschau).toContainText("Bezahlen per PayPal");
    // Vorschau: nur Platzhalter, niemand soll einen Entwurf bezahlen
    await expect(vorschau).not.toContainText("paypal.me");
  } finally {
    // Die anderen Specs lesen die Firma ohne Zahlungslink
    await speichern("", "");
    await expect(page.getByText("Gespeichert").first()).toBeVisible();
  }
});
