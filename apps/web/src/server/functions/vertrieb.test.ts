import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { kleinunternehmerStand } from "../modules/auswertungen/test-umsatz-stand.ts";

// Führt den Handler selbst aus, ohne HTTP-Laufzeit und Middleware; der Kontext ist die Sitzung von „vertrieb“
vi.mock("@tanstack/react-start", async (orig) => {
  const chain = {
    middleware: () => chain,
    validator: () => chain,
    inputValidator: () => chain,
    server: () => chain,
    client: () => chain,
    handler: (h: unknown) => h,
  };
  return { ...(await orig<object>()), createServerFn: () => chain };
});

// biome-ignore lint/suspicious/noExplicitAny: die Antworten der Handler werden hier nur stichprobenartig gelesen
type Fn = (a: { data: unknown; context: unknown }) => Promise<any>;
const context = { user: { id: "vertrieb-user", role: "vertrieb", name: "V" } };

describe.skipIf(!testDatabaseUrl)("Was „vertrieb“ nicht erfährt (Postgres, #607)", () => {
  let bank: typeof import("../modules/bank/index.ts");
  let invoices: typeof import("../modules/rechnungen/index.ts");
  let contacts: typeof import("../modules/stammdaten/contacts.ts");
  let persons: typeof import("../modules/stammdaten/contact-persons.ts");
  let fns: typeof import("./invoices.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let contactId: string;
  const basisKontakt = {
    strasse: "Hafenstraße 5",
    plz: "20457",
    ort: "Hamburg",
    land: "DE",
    email: "",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("../modules/bank/index.ts");
    invoices = await import("../modules/rechnungen/index.ts");
    contacts = await import("../modules/stammdaten/contacts.ts");
    persons = await import("../modules/stammdaten/contact-persons.ts");
    fns = await import("./invoices.ts");
  }, 120_000);
  afterAll(async () => void (await sql?.end()));

  beforeEach(async () => {
    await leeren(sql)`truncate invoice_settlements, dunnings, journal_lines, journal_entries, allocations, write_offs,
      cash_entries, invoice_taxes, invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'r@example.com', '+49 941 1', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'soll', 'SKR03', 14)`;
    contactId = (await contacts.createContact(actor, { ...basisKontakt, kundennummer: "10001", name: "Nordwerk GmbH", email: "a@nordwerk.example" })).id;
  }, 60_000);

  const entwurf = (netto: number, correctsId?: string) =>
    invoices.createDraft(
      actor,
      {
        contactId,
        issueDate: "2026-09-01",
        serviceFrom: null,
        serviceTo: null,
        paymentTermDays: 14,
        format: "zugferd",
        note: "",
        skonto: [],
        lines: [{ description: "Beratung", quantity: 1000, unit: "Psch.", unitPrice: netto, taxRate: 1900 }],
      },
      correctsId ? { kind: "korrektur", correctsId } : {},
    );
  const fest = async () => (await invoices.finalizeInvoice(actor, (await entwurf(13_361)).id, kleinunternehmerStand)).id;
  const hole = (id: string) => (fns.getInvoiceDetail as unknown as Fn)({ data: id, context });

  it("verrät über den Korrekturentwurf nicht den ausgebuchten Betrag der festgeschriebenen Rechnung", async () => {
    const rechnung = await fest();
    await bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: rechnung, date: "2026-11-10", amount: 5_000 });
    const korrektur = await entwurf(-13_361, rechnung);
    const detail = await hole(korrektur.id);
    expect(detail.issues.join(" | ")).not.toMatch(/ausgebucht/);
  }, 60_000);

  it("verrät über den Korrekturentwurf nicht, ob die festgeschriebene Rechnung unbezahlt ist", async () => {
    const rechnung = await fest();
    const korrektur = await entwurf(-13_361, rechnung);
    const detail = await hole(korrektur.id);
    expect(detail.issues.join(" | ")).not.toMatch(/ist ein Storno/);
  }, 60_000);

  it("verrät über die Ersatzrechnung nichts zur ersetzten Rechnung", async () => {
    const rechnung = await fest();
    const ersatz = await entwurf(13_361);
    await sql`update invoices set replaces_invoice_id = ${rechnung} where id = ${ersatz.id}`;
    expect((await hole(ersatz.id)).issues).toEqual([]);
  }, 60_000);

  it("liefert keine Ansprechpartner von Lieferanten und darüber nicht deren Anschrift", async () => {
    const lieferant = await contacts.createContact(actor, {
      ...basisKontakt,
      kundennummer: "",
      name: "Geheimlieferant AG",
      strasse: "Lieferweg 9",
      isCustomer: false,
      isSupplier: true,
    });
    await persons.createContactPerson(actor, lieferant.id, { name: "Lisa Liefer", anrede: "" } as never);
    const neu = await (fns.getNewInvoice as unknown as Fn)({ data: undefined, context });
    expect(neu.kontext.contacts.map((c: { id: string }) => c.id)).not.toContain(lieferant.id);
    expect(JSON.stringify(neu.kontext.contactPersons)).not.toContain("Lisa Liefer");
  }, 60_000);

  const lieferantAnlegen = () =>
    contacts.createContact(actor, {
      ...basisKontakt,
      kundennummer: "",
      name: "Geheimlieferant AG",
      strasse: "Lieferweg 9",
      isCustomer: false,
      isSupplier: true,
    });
  /** Text der Blattvorschau, wie „vertrieb“ sie im Editor abruft */
  const vorschau = async (eingabe: { contactId: string; draftId?: string; corrects?: { number: string; issueDate: string } }) => {
    const { documentPreviewSchema } = await import("../modules/rechnungen/document-preview.ts");
    const data = documentPreviewSchema.parse({
      kind: "rechnung",
      number: "",
      issueDate: "2026-09-01",
      dueDate: "2026-09-15",
      validUntil: null,
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      buyerOrderReference: "",
      sellerOrderReference: "",
      despatchAdviceReference: "",
      lines: [],
      plan: [],
      intro: "",
      note: "",
      taxTreatment: "regulaer",
      exemptionReason: "",
      taxDetails: null,
      priceMode: "netto",
      language: "de",
      variant: null,
      corrects: null,
      currency: "EUR",
      skonto: [],
      sepaMandateId: null,
      design: {},
      ...eingabe,
    });
    const blatt: { text: { lines: string[] }[] } = await (fns.renderDocumentPreview as unknown as Fn)({ data, context });
    return blatt.text.flatMap((teil) => teil.lines).join("\n");
  };
  /** Entwurf einer Teilkorrektur zu einer Rechnung, deren Kunde danach umgezogen ist */
  const korrekturNachUmzug = async () => {
    const rechnung = await fest();
    await contacts.updateContact(actor, contactId, { ...basisKontakt, kundennummer: "10001", name: "Nordwerk GmbH", strasse: "Neue Straße 9" });
    return entwurf(-5_000, rechnung);
  };

  it("zeigt in der Vorschau nicht die Anschrift eines Lieferanten", async () => {
    const lieferant = await lieferantAnlegen();
    const text = await vorschau({ contactId: lieferant.id });
    expect(text).toContain("[Kunde wählen]");
    expect(text).not.toContain("Lieferweg 9");
  }, 60_000);

  it("zeigt in der Vorschau einer Korrektur die Anschrift der ursprünglichen Rechnung, die auch der Entwurf nennt (#4048)", async () => {
    const korrektur = await korrekturNachUmzug();
    expect((await hole(korrektur.id)).corrects.buyer.strasse).toBe("Hafenstraße 5");
    const text = await vorschau({ contactId, draftId: korrektur.id });
    expect(text).toContain("Hafenstraße 5");
    expect(text).not.toContain("Neue Straße 9");
  }, 60_000);

  it("liefert über die Vorschau keinen Käufer einer festgeschriebenen Korrektur und keinen zu einem Lieferanten (#4048)", async () => {
    const korrektur = await korrekturNachUmzug();
    expect(await vorschau({ contactId: (await lieferantAnlegen()).id, draftId: korrektur.id })).toContain("[Kunde wählen]");
    await invoices.finalizeInvoice(actor, korrektur.id, kleinunternehmerStand);
    const text = await vorschau({ contactId, draftId: korrektur.id });
    expect(text).toContain("Neue Straße 9");
    expect(text).not.toContain("Hafenstraße 5");
  }, 60_000);
});
