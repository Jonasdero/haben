import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { buildEInvoice } from "@haben/dokumente";
import type postgres from "postgres";
import { testClient } from "../src/server/test-db-client.ts";
import { sampleDocument } from "../../../packages/dokumente/src/samples.ts";
import { day } from "./daten.ts";
import { axeVerstoesse, CUSTOMERS, durchlaufSeite, einrichten, kontaktAnlegen, kundeWaehlen } from "./einrichtung.ts";
import { databaseUrlFuer } from "./durchlaeufe.ts";
import { datei, formularOeffnen, fremdesPdf, uebernehmen } from "./fremdrechnung-formular.ts";
import { sitzungAuffrischen } from "./frische-sitzung.ts";
import { gehe } from "./warten.ts";

/**
 * Eigener Durchlauf zur Karte „Zu übernehmen“, damit fremdrechnung unter der Grenze der Dauer bleibt (e2e/dauern.ts): PDFs,
 * die der Abruf aus dem Ordner für Ausgangsrechnungen geholt oder ein Fremdsystem über die REST-API eingeliefert hat
 * (inbox.test.ts, fremdrechnungen.test.ts), prüfen, verwerfen und übernehmen, eindeutige gesammelt nach einer Rückfrage (#2628).
 */
test.describe.configure({ mode: "serial" });

let page: Page;
let pageErrors: string[] = [];

test.beforeAll(async ({ browser }) => {
  ({ page, pageErrors } = await durchlaufSeite(browser));
});

test.afterAll(async () => {
  await page.context().close();
});

const KUNDE = `${CUSTOMERS[0]!.name} · ${CUSTOMERS[0]!.city}`;

async function angabenEintragen(nummer: string): Promise<void> {
  await page.getByLabel("Rechnungsnummer").fill(nummer);
  await page.getByLabel("Rechnungsdatum").fill(day(-20));
  await page.getByLabel("Fällig am").fill(day(-6));
  await page.getByLabel("Netto 1 (€)").fill("4.000,00");
  await page.getByLabel("Steuer 1 (€)").fill("760,00");
}

test("Einrichtung mit einem Kunden", async () => {
  await einrichten(page);
  await kontaktAnlegen(page, CUSTOMERS[0]!);
});

/** Ein PDF so ablegen, wie es der Abruf aus dem Ausgangsordner des Postfachs tut: Datei unter ihrem Hash und eine Zeile als wartend */
async function imPostfachAblegen(sql: postgres.Sql, nummer: string, vorhanden?: Buffer): Promise<void> {
  const pdf = vorhanden ?? (await fremdesPdf(page, nummer));
  const sha256 = createHash("sha256").update(pdf).digest("hex");
  const verzeichnis = join(`${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}-fremdrechnung-eingang`, sha256.slice(0, 2));
  await mkdir(verzeichnis, { recursive: true });
  await writeFile(join(verzeichnis, sha256), pdf);
  await sql`
    insert into inbox_outgoing (sha256, filename, mime_type, size, sender, subject, received_at)
    values (${sha256}, ${`Rechnung-${nummer}.pdf`}, 'application/pdf', ${pdf.byteLength}, 'Webshop <rechnung@shop.example>', ${`Rechnung ${nummer}`}, now())`;
}

test("Zu übernehmen: eine wartende Ausgangsrechnung verwerfen, eine übernehmen, die dritte bleibt", async () => {
  const sql = testClient(databaseUrlFuer("fremdrechnung-eingang"), { max: 1, onnotice: () => {} });
  try {
    for (const nummer of ["PG-1", "PG-2", "PG-3"]) await imPostfachAblegen(sql, nummer);
    await gehe(page, "/rechnungen");
    const karte = page.getByRole("region", { name: "Zu übernehmen" });
    await expect(karte.getByText("3 offen")).toBeVisible();
    await expect(karte.getByText("Webshop").first()).toBeVisible();
    expect(await axeVerstoesse(page)).toEqual([]);

    // Verwerfen fragt nach, die Datei verschwindet aus der Liste
    await karte.getByRole("button", { name: "Weitere Aktionen zu PG-1" }).click();
    await page.getByRole("menuitem", { name: "Verwerfen" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Verwerfen" }).click();
    await expect(karte.getByText("2 offen")).toBeVisible();
    await expect(karte.getByText("PG-1", { exact: true })).toHaveCount(0);

    // Übernehmen öffnet das Formular mit dem PDF aus dem Postfach; gebucht wird erst nach der Bestätigung
    await karte.getByRole("button", { name: "Übernehmen PG-2" }).click();
    await expect(page.getByRole("form", { name: "Angaben zur Rechnung" })).toBeVisible();
    await expect(page.getByText("Per E-Mail von Webshop:")).toContainText("Rechnung-PG-2.pdf");
    await angabenEintragen("PG-2");
    await kundeWaehlen(page, KUNDE);
    await uebernehmen(page);
    await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Rechnung PG-2" })).toBeVisible();

    // Zurück in der Liste wartet nur noch PG-3; die beiden anderen stehen mit ihrem Ergebnis in der Tabelle
    await gehe(page, "/rechnungen");
    await expect(karte.getByText("1 offen")).toBeVisible();
    await expect(karte.getByText("PG-3", { exact: true })).toBeVisible();
    const zeilen = await sql`select filename, status, invoice_id is not null as rechnung from inbox_outgoing order by filename`;
    expect(zeilen.map((z) => ({ ...z }))).toEqual([
      { filename: "Rechnung-PG-1.pdf", status: "verworfen", rechnung: false },
      { filename: "Rechnung-PG-2.pdf", status: "uebernommen", rechnung: true },
      { filename: "Rechnung-PG-3.pdf", status: "offen", rechnung: false },
    ]);
  } finally {
    await sql.end();
  }
});

test("Zu übernehmen: ein Storno übernehmen erledigt den Eintrag", async () => {
  const leistung = { issueDate: day(-20), dueDate: day(-6), serviceFrom: day(-20), serviceTo: day(-20) };
  const rechnung = { ...sampleDocument({ number: "SHOP-R2" }), ...leistung };
  const storno = {
    ...sampleDocument({ kind: "storno", number: "SHOP-S2" }),
    ...leistung,
    issueDate: day(-5),
    corrects: { number: "SHOP-R2", issueDate: day(-20) },
  };
  await gehe(page, "/rechnungen");
  await formularOeffnen(page);
  await datei(page, "SHOP-R2.pdf", Buffer.from((await buildEInvoice(rechnung)).pdf));
  await kundeWaehlen(page, KUNDE);
  await uebernehmen(page);
  await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);

  const sql = testClient(databaseUrlFuer("fremdrechnung-eingang"), { max: 1, onnotice: () => {} });
  try {
    await imPostfachAblegen(sql, "SHOP-S2", Buffer.from((await buildEInvoice(storno)).pdf));
    await gehe(page, "/rechnungen");
    await page.getByRole("region", { name: "Zu übernehmen" }).getByRole("button", { name: "Übernehmen SHOP-S2" }).click();
    const form = page.getByRole("form", { name: "Storno aus dem Fremdsystem" });
    await expect(form).toBeVisible();
    await uebernehmen(page, "Storno übernehmen");
    await expect
      .poll(async () => (await sql`select status, invoice_id is not null as rechnung from inbox_outgoing where filename = 'Rechnung-SHOP-S2.pdf'`)[0])
      .toEqual({ status: "uebernommen", rechnung: true });
    expect(pageErrors).toEqual([]);
  } finally {
    await sql.end();
  }
});

/** Leere Liste, die genannten PDFs warten, und das Formular des ersten ist ausgefüllt, aber noch nicht abgeschickt */
async function postfachFormular(sql: postgres.Sql, seite: Page, nummern: string[], knopf: string): Promise<void> {
  await sql`delete from inbox_outgoing`;
  for (const nummer of nummern) await imPostfachAblegen(sql, nummer);
  await gehe(seite, "/rechnungen");
  await seite.getByRole("region", { name: "Zu übernehmen" }).getByRole("button", { name: knopf }).click();
  await expect(seite.getByRole("form", { name: "Angaben zur Rechnung" })).toBeVisible();
}

async function ausfuellen(seite: Page, nummer: string): Promise<void> {
  await seite.getByLabel("Rechnungsnummer").fill(nummer);
  await seite.getByLabel("Rechnungsdatum").fill(day(-20));
  await seite.getByLabel("Fällig am").fill(day(-6));
  await seite.getByLabel("Netto 1 (€)").fill("100,00");
  await seite.getByLabel("Steuer 1 (€)").fill("19,00");
  await kundeWaehlen(seite, KUNDE);
}

const absenden = (seite: Page) => uebernehmen(seite);

const mitDatenbank = async (run: (sql: postgres.Sql) => Promise<void>) => {
  const sql = testClient(databaseUrlFuer("fremdrechnung-eingang"), { max: 2, onnotice: () => {} });
  try {
    await run(sql);
  } finally {
    await sql.end();
  }
};

test("Zu übernehmen: lässt sich der Eintrag nicht als übernommen markieren, entsteht auch keine Rechnung", async () => {
  await mitDatenbank(async (sql) => {
    await postfachFormular(sql, page, ["AB-1"], "Übernehmen AB-1");
    await ausfuellen(page, "AB-1");
    // Abbruch zwischen Buchen und Markieren: das Markieren scheitert in der Datenbank
    await sql`alter table inbox_outgoing add constraint test_markieren check (status <> 'uebernommen')`;
    try {
      await absenden(page);
      await expect(page.getByRole("alert")).toBeVisible();
      const [rechnungen] = await sql`select count(*)::int as n from invoices where number = 'AB-1'`;
      expect(rechnungen!.n).toBe(0);
    } finally {
      await sql`alter table inbox_outgoing drop constraint test_markieren`;
    }
  });
});

test("Zu übernehmen: zwei Fenster übernehmen dieselbe Datei gleichzeitig, es entsteht nur eine Rechnung", async () => {
  await mitDatenbank(async (sql) => {
    await postfachFormular(sql, page, ["GL-1"], "Übernehmen GL-1");
    const zweite = await page.context().newPage();
    try {
      await gehe(zweite, "/rechnungen");
      await zweite.getByRole("region", { name: "Zu übernehmen" }).getByRole("button", { name: "Übernehmen GL-1" }).click();
      await ausfuellen(page, "GL-1a");
      await ausfuellen(zweite, "GL-1b");
      // Beide Anfragen kommen an der Prüfung vorbei und warten dann an der Sperre
      await sql.begin(async (tx) => {
        await tx`lock table invoices in exclusive mode`;
        await absenden(page);
        await absenden(zweite);
        await expect
          .poll(async () => (await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)[0]!.n)
          .toBeGreaterThanOrEqual(2);
      });
      const fertig = async (seite: Page) => /rechnungen\/[0-9a-f-]{36}$/.test(seite.url()) || (await seite.getByRole("alert").count()) > 0;
      await expect.poll(async () => (await fertig(page)) && (await fertig(zweite))).toBe(true);
      const rechnungen = await sql`select number from invoices where number in ('GL-1a', 'GL-1b')`;
      expect(rechnungen).toHaveLength(1);
    } finally {
      await zweite.close();
    }
  });
});

test("Zu übernehmen: wer eine Reihe abbricht, sieht die schon übernommene Rechnung in der Liste", async () => {
  await mitDatenbank(async (sql) => {
    await postfachFormular(sql, page, ["RH-1", "RH-2"], "Alle übernehmen");
    await ausfuellen(page, "RH-1");
    await absenden(page);
    await expect(page.getByText("Per E-Mail von Webshop:")).toContainText("Rechnung-RH-2.pdf");
    await page.getByRole("button", { name: "Abbrechen" }).click();
    await expect(page.getByRole("region", { name: "Zu übernehmen" }).getByText("1 offen")).toBeVisible();
    await expect(page.locator("a.table-row").filter({ hasText: /RH-1/ })).toBeVisible();
  });
});

test("Zu übernehmen: wartet die nächste Datei der Reihe nicht mehr, steht die Meldung da und das erledigte Formular ist zu", async () => {
  await mitDatenbank(async (sql) => {
    await postfachFormular(sql, page, ["RW-1", "RW-2", "RW-3"], "Alle übernehmen");
    await ausfuellen(page, "RW-1");
    // In einem anderen Fenster verworfen
    await sql`update inbox_outgoing set status = 'verworfen' where filename = 'Rechnung-RW-2.pdf'`;
    await absenden(page);
    await expect(page.getByRole("region", { name: "Zu übernehmen" })).toContainText("wartet nicht mehr");
    await expect(page.getByRole("form", { name: "Angaben zur Rechnung" })).toHaveCount(0);
  });
});

test("Zu übernehmen: ein Fremdsystem liefert über die REST-API ein, die Angaben stehen im Formular, übernommen wird in Haben (#297)", async () => {
  await mitDatenbank(async (sql) => {
    await sql`delete from inbox_outgoing`;
    await gehe(page, "/einstellungen?bereich=ki");
    const zugang = page.getByLabel("Zugang für KI-Assistenten und API einschalten");
    if (!(await zugang.isChecked())) await zugang.click();
    await expect(zugang).toBeChecked();
    const form = page.getByRole("form", { name: "Neues Token" });
    const rechte = form.getByRole("group", { name: "Rechte" });
    await form.getByLabel("Name").fill("Webshop-Anbindung");
    await rechte.getByRole("group", { name: "KI-Assistent (MCP)" }).getByRole("button", { name: "Aus" }).click();
    await rechte.getByText("Weitere Rechte", { exact: true }).click();
    await rechte.getByRole("checkbox", { name: /rechnungen:extern/ }).check();
    await sitzungAuffrischen("fremdrechnung-eingang");
    await form.getByRole("button", { name: "Token anlegen" }).click();
    const auth = { Authorization: `Bearer ${await page.getByLabel(/Token für „Webshop-Anbindung“/).inputValue()}` };

    const [kunde] = await sql`select id from contacts where name = ${CUSTOMERS[0]!.name}`;
    const angaben = {
      number: "API-1",
      issueDate: day(-20),
      dueDate: day(-6),
      contactId: kunde!.id,
      taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }],
      assetDisposal: true,
    };
    const antwort = await page.request.post("/api/v1/rechnungen/extern", {
      headers: auth,
      multipart: {
        datei: { name: "Rechnung-API-1.pdf", mimeType: "application/pdf", buffer: await fremdesPdf(page, "API-1") },
        angaben: JSON.stringify(angaben),
      },
    });
    expect(antwort.status()).toBe(201);
    const eintrag = (await antwort.json()) as { id: string; status: string };
    expect(eintrag.status).toBe("offen");

    // Die API bucht nichts: Die Datei wartet mit dem Namen des Tokens als Quelle
    await gehe(page, "/rechnungen");
    const karte = page.getByRole("region", { name: "Zu übernehmen" });
    await expect(karte.getByText("REST-API · Webshop-Anbindung")).toBeVisible();
    await karte.getByRole("button", { name: "Übernehmen API-1" }).click();
    await expect(page.getByText("Über die REST-API (Webshop-Anbindung):")).toContainText("Rechnung-API-1.pdf");
    await expect(page.getByLabel("Rechnungsnummer")).toHaveValue("API-1");
    await expect(page.getByLabel("Netto 1 (€)")).toHaveValue("100,00");
    // #2873: Verkauf aus dem Anlagevermögen aus den Angaben
    await expect(page.getByLabel("Verkauf aus dem Anlagevermögen", { exact: true })).toHaveText("Ja");
    await absenden(page);
    await page.waitForURL(/rechnungen\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Rechnung API-1" })).toBeVisible();

    const stand = (await (await page.request.get(`/api/v1/rechnungen/extern/${eintrag.id}`, { headers: auth })).json()) as {
      status: string;
      invoiceId: string;
    };
    expect(stand.status).toBe("uebernommen");
    expect(page.url()).toContain(stand.invoiceId);
  });
});

test("Zu übernehmen: „Alle eindeutigen übernehmen“ übernimmt nach der Rückfrage die eindeutigen, das PDF ohne E-Rechnung öffnet im Formular (#2628)", async () => {
  await mitDatenbank(async (sql) => {
    await sql`delete from inbox_outgoing`;
    // ZUGFeRD aus einem Shop an den Kunden aus der Einrichtung: 25,13 € netto, 19 % USt 4,77 €, brutto 29,90 €
    const kunde = CUSTOMERS[0]!;
    const kaeufer = { name: kunde.name, strasse: kunde.street, plz: kunde.zip, ort: kunde.city, land: "DE" };
    const bestellung = async (nummer: string) =>
      Buffer.from(
        (
          await buildEInvoice({
            ...sampleDocument({
              number: nummer,
              buyer: kaeufer,
              lines: [{ description: "Bestellung", quantity: 1000, unit: "Stk.", unitPrice: 2_513, taxRate: 1900 }],
            }),
            issueDate: day(-3),
            dueDate: day(11),
            serviceFrom: day(-3),
            serviceTo: day(-3),
          })
        ).pdf,
      );
    await imPostfachAblegen(sql, "EI-1", await bestellung("EI-1"));
    await imPostfachAblegen(sql, "EI-2", await bestellung("EI-2"));
    await imPostfachAblegen(sql, "EI-3");

    await gehe(page, "/rechnungen");
    const karte = page.getByRole("region", { name: "Zu übernehmen" });
    const alleEindeutigen = karte.getByRole("button", { name: "Alle eindeutigen übernehmen" });
    const dialog = page.getByRole("dialog", { name: "2 Ausgangsrechnungen übernehmen?" });
    // Per Tastatur abgebrochen steht der Fokus wieder auf dem Knopf, nicht am Seitenanfang
    await alleEindeutigen.press("Enter");
    await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(alleEindeutigen).toBeFocused();

    await alleEindeutigen.click();
    // Wie beim Festschreiben: Anzahl, Summe und je Rechnung Nummer, Kunde und Betrag; gebucht ist noch nichts
    await expect(dialog).toContainText("59,80 €");
    await expect(dialog).toContainText(`EI-1 · ${kunde.name} · 19 % USt · 29,90 €`);
    await expect(dialog).toContainText("Eine weitere braucht das Formular");
    expect(await axeVerstoesse(page)).toEqual([]);
    expect(await sql`select count(*)::int as n from invoices where number like 'EI-%'`).toEqual([{ n: 0 }]);
    await dialog.getByRole("button", { name: "Übernehmen" }).click();

    // Danach öffnet nur das PDF ohne E-Rechnung im Formular
    await expect(page.getByRole("form", { name: "Angaben zur Rechnung" })).toBeVisible();
    await expect(page.getByText("Per E-Mail von Webshop:")).toContainText("Rechnung-EI-3.pdf");
    const rechnungen = await sql`select number, status, payment_reference from invoices where number like 'EI-%' order by number`;
    expect(rechnungen.map((r) => ({ ...r }))).toEqual([
      { number: "EI-1", status: "final", payment_reference: "EI-1" },
      { number: "EI-2", status: "final", payment_reference: "EI-2" },
    ]);
    await page.getByRole("button", { name: "Abbrechen" }).click();
    await expect(karte.getByRole("status")).toContainText("2 Ausgangsrechnungen übernommen. Im Formular:");
    await expect(karte.getByRole("status")).toContainText("EI-3: Das PDF enthält keine E-Rechnung.");
    await expect(karte.getByText("1 offen")).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});

const alsPdf = (name: string, buffer: Buffer) => ({ name, mimeType: "application/pdf", buffer });

/** Dateien auf die Dateiauswahl ziehen und dort ablegen */
async function hineinziehen(dateien: { name: string; buffer: Buffer }[]): Promise<void> {
  const dataTransfer = await page.evaluateHandle(
    (inhalt) => {
      const transfer = new DataTransfer();
      for (const { name, base64 } of inhalt) {
        const bytes = Uint8Array.from(atob(base64), (zeichen) => zeichen.charCodeAt(0));
        transfer.items.add(new File([bytes], name, { type: "application/pdf" }));
      }
      return transfer;
    },
    dateien.map(({ name, buffer }) => ({ name, base64: buffer.toString("base64") })),
  );
  await page.locator(".file-picker").dispatchEvent("drop", { dataTransfer });
}

test("Ausgangsrechnung hochladen: mehrere auf einmal warten unter „Zu übernehmen“, gebucht ist nichts (#4170)", async () => {
  await mitDatenbank(async (sql) => {
    await sql`delete from inbox_outgoing`;
    const rechnungen = async () => (await sql`select count(*)::int as n from invoices`)[0]!.n as number;
    const vorher = await rechnungen();
    const ohneXml = await fremdesPdf(page, "UP-1");
    // EI-1 ist im Test davor übernommen worden
    const vergeben = Buffer.from((await buildEInvoice(sampleDocument({ number: "EI-1" }))).pdf);
    await formularOeffnen(page);
    const karte = page.getByRole("region", { name: "Ausgangsrechnung hochladen" });
    const auswahl = page.locator("input[type=file]");

    await auswahl.setInputFiles(Array.from({ length: 51 }, (_, n) => alsPdf(`${n}.pdf`, ohneXml)));
    await expect(karte.getByRole("alert")).toContainText("Höchstens 50 Dateien auf einmal; gewählt sind 51.");

    await auswahl.setInputFiles([alsPdf("scan.pdf", ohneXml), alsPdf("kein.pdf", Buffer.from("kein PDF")), alsPdf("EI-1.pdf", vergeben)]);
    await expect(karte.getByRole("status")).toContainText("2 von 3 Dateien warten unter „Zu übernehmen“. Gebucht ist noch nichts.");
    await expect(karte.getByText("Abgelehnt")).toBeVisible();
    await expect(karte.getByText("Nummer gibt es schon")).toBeVisible();
    const liste = page.getByRole("region", { name: "Zu übernehmen" });
    await expect(liste.getByText("2 offen")).toBeVisible();
    expect(await rechnungen()).toBe(vorher);
    expect(await axeVerstoesse(page)).toEqual([]);

    const groesse = page.viewportSize()!;
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await axeVerstoesse(page)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.emulateMedia({ colorScheme: null, reducedMotion: null });
    await page.setViewportSize(groesse);

    await hineinziehen([
      { name: "scan.pdf", buffer: ohneXml },
      { name: "neu.pdf", buffer: await fremdesPdf(page, "UP-2") },
    ]);
    await expect(karte.getByText("wartet schon")).toBeVisible();
    await expect(liste.getByText("3 offen")).toBeVisible();

    // Eine hineingezogene Nicht-PDF-Datei lässt das Formular der vorher gewählten nicht stehen
    await auswahl.setInputFiles([alsPdf("UP-3.pdf", await fremdesPdf(page, "UP-3"))]);
    await expect(page.getByRole("form", { name: "Angaben zur Rechnung" })).toBeVisible();
    await hineinziehen([{ name: "foto.png", buffer: Buffer.from("kein PDF") }]);
    await expect(karte.getByRole("alert")).toContainText("foto.png: Ausgangsrechnungen übernimmt Haben nur als PDF.");
    await expect(page.getByRole("form", { name: "Angaben zur Rechnung" })).toBeHidden();

    // Eine Antwort, die nach einer neuen Auswahl kommt, zählt nicht mehr
    let lesen = () => {};
    const liest = new Promise<void>((resolve) => (lesen = resolve));
    let erste = true;
    await page.route("**/_serverFn/**", async (route) => {
      const warten = route.request().method() === "POST" && erste;
      if (warten) erste = false;
      if (warten) await liest;
      await route.continue();
    });
    await auswahl.setInputFiles([alsPdf("spaet.pdf", await fremdesPdf(page, "UP-4"))]);
    await expect.poll(() => erste).toBe(false);
    await auswahl.setInputFiles([alsPdf("scan.pdf", ohneXml), alsPdf("scan3.pdf", ohneXml)]);
    await expect(karte.getByRole("status")).toContainText("unter „Zu übernehmen“");
    const antwort = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("_serverFn"));
    lesen();
    await (await antwort).finished();
    await page.unroute("**/_serverFn/**");
    await expect(page.getByText("spaet.pdf")).toHaveCount(0);

    // Während des Hochladens abgelegt: Der Browser darf die Datei nicht öffnen
    let weiter = () => {};
    const gehalten = new Promise<void>((resolve) => (weiter = resolve));
    await page.route("**/_serverFn/**", async (route) => {
      if (route.request().method() === "POST") await gehalten;
      await route.continue();
    });
    await auswahl.setInputFiles([alsPdf("scan.pdf", ohneXml), alsPdf("scan2.pdf", ohneXml)]);
    await expect(auswahl).toBeDisabled();
    const abgefangen = await page
      .locator(".file-picker")
      .evaluate((flaeche) => ["dragover", "drop"].map((art) => !flaeche.dispatchEvent(new DragEvent(art, { bubbles: true, cancelable: true }))));
    weiter();
    await expect(auswahl).toBeEnabled();
    await page.unroute("**/_serverFn/**");
    expect(abgefangen).toEqual([true, true]);

    // Eine hochgeladene öffnet im Formular wie jede andere
    await liste.getByRole("button", { name: "Übernehmen scan" }).click();
    await expect(page.getByText("Hochgeladen:")).toContainText("scan.pdf");
    expect(pageErrors).toEqual([]);
  });
});

test("Keine Seitenfehler im ganzen Durchlauf", () => {
  expect(pageErrors).toEqual([]);
});
