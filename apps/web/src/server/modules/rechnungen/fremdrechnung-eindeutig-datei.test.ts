import { ACCOUNTS } from "@haben/core";
import { buildEInvoice } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sampleDocument } from "../../../../../../packages/dokumente/src/samples.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/*
 * „Alle eindeutigen übernehmen“ mit einem Sammelkontakt (#3442): Ein Webshop liefert Rechnungen an Privatkunden ein und nennt in
 * den Angaben der REST-API die `contactId` des Sammelkontakts „Webshop-Kunden“. Eindeutig ist das nur ohne USt-IdNr. des Käufers;
 * Unternehmen gehören an ihren eigenen Kontakt. Alle Namen und Beträge sind erfunden.
 */
describe.skipIf(!testDatabaseUrl)("Eindeutige Fremdrechnung mit Sammelkontakt (Postgres)", () => {
  let sql: postgres.Sql;
  let company: typeof import("../stammdaten/company.ts");
  let guard: typeof import("../auswertungen/settings-guard.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let invoices: typeof import("./index.ts");
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
  const actor = "test:sammelkontakt";

  beforeAll(async () => {
    sql = await setupTestDb();
    company = await import("../stammdaten/company.ts");
    guard = await import("../auswertungen/settings-guard.ts");
    contacts = await import("../stammdaten/contacts.ts");
    invoices = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate write_offs, allocations, cash_entries, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, vat_return_submissions, vat_returns, einrichtung, company, seals, audit_log,
      audit_chain cascade`;
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist", kleinunternehmer = false) {
    const input = company.companySchema.parse({
      ...(await company.loadCompany()),
      name: "Musterbetrieb Test",
      strasse: "Musterstraße 1",
      plz: "93047",
      ort: "Regensburg",
      email: "rechnung@example.com",
      steuernummer: "198/113/10010",
      bundesland: "BY",
      iban: "DE89370400440532013000",
      kleinunternehmer,
      kontenrahmen,
      versteuerung,
    });
    await guard.saveCompany(actor, input, today);
  }

  const kontakt = (name: string, rest: Record<string, unknown> = {}) =>
    contacts.createContact(actor, {
      kundennummer: "",
      name,
      strasse: "Beispielweg 2",
      plz: "93047",
      ort: "Regensburg",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
      ...rest,
    });

  /** E-Rechnung über 29,90 € brutto an einen Käufer, wie ein Webshop sie schickt */
  async function datei(nummer: string, buyer: { name: string; ustId?: string }, steuer: { taxRate: 1900 | 0; kleinunternehmer?: boolean } = { taxRate: 1900 }) {
    const ohneUst = { taxTreatment: "kleinunternehmer" as const, exemptionReason: "Gemäß § 19 UStG wird keine Umsatzsteuer berechnet." };
    const gebaut = await buildEInvoice({
      ...sampleDocument({
        number: nummer,
        buyer: { strasse: "Beispielweg 2", plz: "93047", ort: "Regensburg", land: "DE", email: "kunde@example.com", ...buyer },
        lines: [{ description: "Kaffeemühle", quantity: 1000, unit: "Stk.", unitPrice: 2_513, taxRate: steuer.taxRate }],
        ...(steuer.taxRate === 0 ? ohneUst : {}),
      }),
      issueDate: today,
      dueDate: today,
      serviceFrom: today,
      serviceTo: today,
    });
    return { bytes: gebaut.pdf, filename: `${nummer}.pdf`, mimeType: "application/pdf" };
  }

  it("Sammelkontakt aus den Angaben, Käufer ohne USt-IdNr.: eindeutig, Kunde und Betrag stehen in der Rückfrage", async () => {
    await firma();
    const sammel = await kontakt("Webshop-Kunden", { isSammelkontakt: true });
    const ergebnis = await invoices.eindeutigeFremdrechnung(await datei("SHOP-1001", { name: "Erika Beispiel" }), { contactId: sammel.id });
    expect(ergebnis).toMatchObject({ eindeutig: true, nummer: "SHOP-1001", kunde: "Webshop-Kunden", steuer: "19 % USt", brutto: 2_990 });
    expect(ergebnis.eindeutig && ergebnis.angaben.contactId).toBe(sammel.id);
  });

  it("ohne contactId wählt Haben den Sammelkontakt nie von selbst", async () => {
    await firma();
    await kontakt("Webshop-Kunden", { isSammelkontakt: true });
    expect(await invoices.eindeutigeFremdrechnung(await datei("SHOP-1002", { name: "Erika Beispiel" }), null)).toMatchObject({
      eindeutig: false,
      grund: "Zu „Erika Beispiel“ gibt es keinen eindeutigen Kunden.",
    });
  });

  it("Käufer mit USt-IdNr.: bleibt bei der Prüfung auf den Käufer und dem bisherigen Hinweis", async () => {
    await firma();
    const sammel = await kontakt("Webshop-Kunden", { isSammelkontakt: true });
    expect(
      await invoices.eindeutigeFremdrechnung(await datei("SHOP-1003", { name: "Hafenkontor GmbH", ustId: "DE987654321" }), { contactId: sammel.id }),
    ).toMatchObject({
      eindeutig: false,
      grund: "Der Kunde „Webshop-Kunden“ aus den Angaben der REST-API passt nicht zum Käufer auf der E-Rechnung.",
    });
  });

  it("Kontakt ohne Kennzeichen: bleibt bei dem bisherigen Hinweis", async () => {
    await firma();
    const gewoehnlich = await kontakt("Webshop-Kunden");
    expect(await invoices.eindeutigeFremdrechnung(await datei("SHOP-1004", { name: "Erika Beispiel" }), { contactId: gewoehnlich.id })).toMatchObject({
      eindeutig: false,
      grund: "Der Kunde „Webshop-Kunden“ aus den Angaben der REST-API passt nicht zum Käufer auf der E-Rechnung.",
    });
  });

  it("archivierter Sammelkontakt: der Kunde wird im Formular gewählt", async () => {
    await firma();
    const sammel = await kontakt("Webshop-Kunden", { isSammelkontakt: true });
    await contacts.setContactArchived(actor, sammel.id, true);
    expect(await invoices.eindeutigeFremdrechnung(await datei("SHOP-1005", { name: "Erika Beispiel" }), { contactId: sammel.id })).toMatchObject({
      eindeutig: false,
      grund: expect.stringContaining("archiviert"),
    });
  });

  it("Unternehmen mit eigenem Kontakt bleibt an diesem, auch wenn die Angaben den Sammelkontakt nennen", async () => {
    await firma();
    const sammel = await kontakt("Webshop-Kunden", { isSammelkontakt: true });
    const eigener = await kontakt("Hafenkontor GmbH", { ustId: "DE987654321" });
    const ergebnis = await invoices.eindeutigeFremdrechnung(await datei("SHOP-1006", { name: "Hafenkontor GmbH", ustId: "DE987654321" }), {
      contactId: sammel.id,
    });
    expect(ergebnis).toMatchObject({ eindeutig: false });
    expect(
      await invoices.eindeutigeFremdrechnung(await datei("SHOP-1007", { name: "Hafenkontor GmbH", ustId: "DE987654321" }), { contactId: eigener.id }),
    ).toMatchObject({
      eindeutig: true,
      kunde: "Hafenkontor GmbH",
    });
  });

  it("mehrere eigene Kontakte zum Käufernamen: der Sammelkontakt gilt nicht, der Mensch wählt im Formular", async () => {
    await firma();
    const sammel = await kontakt("Webshop-Kunden", { isSammelkontakt: true });
    await kontakt("Erika Beispiel");
    await kontakt("Erika Beispiel", { plz: "10115", ort: "Berlin" });
    expect(await invoices.eindeutigeFremdrechnung(await datei("SHOP-1008", { name: "Erika Beispiel" }), { contactId: sammel.id })).toMatchObject({
      eindeutig: false,
      grund: "Zu „Erika Beispiel“ gibt es eigene Kontakte; wähle den Kunden im Formular statt des Sammelkontakts „Webshop-Kunden“.",
    });
  });

  // Gebucht wie nach dem Formular: Die Buchung hängt nicht am Kontakt, also muss ein Sammelkontakt dieselben Konten treffen wie ein
  // gewöhnlicher Kunde (mit gleichem Namen wie der Käufer); der offene Posten gehört dem Sammelkontakt
  it.each([
    ["SKR03", "ist", false],
    ["SKR04", "soll", false],
    ["SKR03", "soll", true],
    ["SKR04", "ist", true],
  ] as const)(
    "%s, %s, Kleinunternehmer %s: gebucht wie an einen gewöhnlichen Kunden, offener Posten am Sammelkontakt",
    async (kontenrahmen, versteuerung, kleinunternehmer) => {
      await firma(kontenrahmen, versteuerung, kleinunternehmer);
      const steuer = kleinunternehmer ? { taxRate: 0 as const } : { taxRate: 1900 as const };
      const sammel = await kontakt("Webshop-Kunden", { isSammelkontakt: true });

      const uebernehmen = async (nummer: string, contactId: string, buyer: string) => {
        const file = await datei(nummer, { name: buyer }, steuer);
        const ergebnis = await invoices.eindeutigeFremdrechnung(file, { contactId });
        if (!ergebnis.eindeutig) throw new Error(ergebnis.grund);
        expect(ergebnis.steuer).toBe(kleinunternehmer ? "§ 19 UStG" : "19 % USt");
        return invoices.adoptForeignInvoiceFile(actor, ergebnis.angaben, file, kleinunternehmerStand);
      };
      const salden = async (id: string): Promise<Record<string, number>> =>
        Object.fromEntries(
          (
            await sql`select account, sum(debit - credit)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id where e.source_id = ${id} group by account order by 1`
          ).map((r) => [r.account, r.saldo]),
        );

      const ersteId = (await uebernehmen("SHOP-2001", sammel.id, "Erika Beispiel")).id;
      // Erst jetzt gibt es einen Kontakt zum Käufer; sonst gälte dieser, und die contactId des Sammelkontakts bliebe ein Hinweis
      const gewoehnlich = await kontakt("Erika Beispiel");
      const zweiteId = (await uebernehmen("SHOP-2002", gewoehnlich.id, "Erika Beispiel")).id;
      const a = ACCOUNTS[kontenrahmen];
      const buchung = await salden(ersteId);
      expect(buchung).toEqual(await salden(zweiteId));
      expect(Object.keys(buchung).length).toBeGreaterThan(1);
      expect(Object.values<number>(buchung).reduce((summe, v) => summe + v, 0)).toBe(0);
      // Die Steuer steht bei Ist zunächst auf dem Konto „nicht fällig“, bei Soll auf dem der Umsatzsteuer; verglichen wird mit dem gewöhnlichen Kunden
      if (!kleinunternehmer) expect(buchung).toMatchObject({ [a.erloese[1900]]: -2_513 });

      const [rechnung] = await sql`select contact_id, status from invoices where id = ${ersteId}`;
      expect(rechnung).toMatchObject({ contact_id: sammel.id, status: "final" });
    },
  );
});
