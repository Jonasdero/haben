import type { Buyer } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/** Käufer, mit denen Vorschau, Entwurf als PDF und Festschreiben den Beleg setzen */
const gesetzt = vi.hoisted(() => ({ vorschau: [] as unknown[], entwurf: [] as unknown[], beleg: [] as unknown[] }));

vi.mock("@haben/dokumente", async (importOriginal) => {
  const original = await importOriginal<typeof import("@haben/dokumente")>();
  return {
    ...original,
    pdfData: (doc: Parameters<typeof original.pdfData>[0]) => {
      gesetzt.vorschau.push(doc.buyer);
      return original.pdfData(doc);
    },
    renderInvoiceDraftPdf: (doc: Parameters<typeof original.renderInvoiceDraftPdf>[0]) => {
      gesetzt.entwurf.push(doc.buyer);
      return original.renderInvoiceDraftPdf(doc);
    },
    buildEInvoice: (doc: Parameters<typeof original.buildEInvoice>[0]) => {
      gesetzt.beleg.push(doc.buyer);
      return original.buildEInvoice(doc);
    },
  };
});

describe.skipIf(!testDatabaseUrl)("Käufer in Vorschau, Entwurf als PDF und festgeschriebener Rechnung (Postgres, #4048)", () => {
  let preview: typeof import("./document-preview.ts");
  let drafts: typeof import("./draft-pdf.ts");
  let invoices: typeof import("./index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let persons: typeof import("../stammdaten/contact-persons.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let contactId: string;
  let erika: string;

  const kontakt = {
    kundennummer: "K10",
    name: "Beispiel GmbH",
    strasse: "Alte Straße 1",
    plz: "20457",
    ort: "Hamburg",
    land: "DE",
    email: "rechnung@beispiel.example",
    ustId: "",
    iban: "",
    leitwegId: "",
    defaultFormat: null,
    anrede: "Guten Tag nach Hamburg,",
  };
  const umgezogen = { ...kontakt, kundennummer: "K99", strasse: "Neue Straße 9", plz: "93047", ort: "Regensburg", anrede: "Guten Tag nach Regensburg," };

  beforeAll(async () => {
    sql = await setupTestDb();
    preview = await import("./document-preview.ts");
    drafts = await import("./draft-pdf.ts");
    invoices = await import("./index.ts");
    contacts = await import("../stammdaten/contacts.ts");
    persons = await import("../stammdaten/contact-persons.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    for (const liste of Object.values(gesetzt)) liste.length = 0;
    await leeren(sql)`truncate journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters, contact_persons,
      contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'firma@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000')`;
    contactId = (await contacts.createContact(actor, kontakt)).id;
    erika = await persons.createContactPerson(actor, contactId, { name: "Erika Beispiel", anrede: "Frau" } as never);
  }, 30_000);

  const entwurf = () =>
    invoices.createDraft(actor, {
      contactId,
      contactPersonId: erika,
      issueDate: "2026-09-01",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: ["Beratung", "Schulung"].map((description) => ({
        description,
        quantity: 1000,
        unit: "Psch." as const,
        unitPrice: 100_000,
        taxRate: 1900 as const,
      })),
    });
  const festschreiben = (id: string) => invoices.finalizeInvoice(actor, id, kleinunternehmerStand);
  /** Festgeschriebene Rechnung, danach zieht der Kunde um und Erika heißt anders; dazu der Entwurf einer Korrektur über eine der Positionen */
  const korrekturNachUmzug = async () => {
    const original = await festschreiben((await entwurf()).id);
    await contacts.updateContact(actor, contactId, umgezogen);
    await persons.updateContactPerson(actor, erika, { name: "Erika Neumann", anrede: "Frau" } as never);
    const [beratung] = await sql<{ id: string }[]>`select id from invoice_lines where invoice_id = ${original.id} and description = 'Beratung'`;
    return { original, korrektur: await invoices.createCorrection(actor, original.id, "2026-10-05", { kind: "positionen", lineIds: [beratung!.id] }) };
  };

  /** Eingabe des Editors zu einem gespeicherten Entwurf */
  const vorschau = async (
    draft: { id: string; kind: string; contactPersonId: string | null },
    corrects: { number: string | null; issueDate: string } | null = null,
  ) => {
    const blatt = await preview.documentPreview(
      preview.documentPreviewSchema.parse({
        kind: draft.kind,
        draftId: draft.id,
        number: "ENTWURF",
        issueDate: "2026-10-05",
        dueDate: "2026-10-05",
        validUntil: null,
        serviceFrom: null,
        serviceTo: null,
        paymentTermDays: 0,
        contactId,
        contactPersonId: draft.contactPersonId,
        buyerOrderReference: "",
        sellerOrderReference: "",
        despatchAdviceReference: "",
        lines: [{ description: "Beratung", quantity: 1000, unit: "Psch.", unitPrice: -100_000, taxRate: 1900 }],
        plan: [],
        intro: "",
        note: "",
        taxTreatment: "regulaer",
        exemptionReason: "",
        priceMode: "netto",
        language: "de",
        variant: null,
        corrects: corrects && { number: corrects.number, issueDate: corrects.issueDate },
        currency: "EUR",
        skonto: [],
        sepaMandateId: null,
        design: {},
      }),
    );
    return blatt.text.flatMap((teil) => teil.lines).join("\n");
  };
  const letzter = (liste: unknown[]) => liste.at(-1) as Buyer;

  it.each([
    ["ohne Kundennummer in der Belegnummer", "{JJJJ}-{NNN}", false, "K10"],
    ["mit {KUNDENNR} im gemeinsamen Kreis die des Originals", "{KUNDENNR}-{NNN}", false, "K10"],
    ["mit {KUNDENNR} und Zähler je Kunde die heutige", "{KUNDENNR}-{NNN}", true, "K99"],
  ])(
    "Korrektur geht an Anschrift und Person der ursprünglichen Rechnung, %s",
    async (_fall, format, jeKunde, kundennummer) => {
      await sql`update company set invoice_number_format = ${format} where id = 1`;
      const { original, korrektur } = await korrekturNachUmzug();
      // Erst jetzt: Mit Zähler je Kunde ist eine benutzte Kundennummer fest
      await sql`update company set invoice_counter_per_customer = ${jeKunde} where id = 1`;
      const text = await vorschau(korrektur, original);
      expect(text).toContain("Alte Straße 1");
      expect(text).toContain("Erika Beispiel");
      expect(text).not.toMatch(/Neue Straße 9|Erika Neumann/);

      await drafts.invoiceDraftPdf(korrektur.id);
      const final = await festschreiben(korrektur.id);
      expect(final.buyer).toMatchObject({
        strasse: "Alte Straße 1",
        kundennummer,
        anrede: kontakt.anrede,
        ansprechpartner: { name: "Erika Beispiel", anrede: "Frau" },
      });
      expect(letzter(gesetzt.beleg)).toEqual(final.buyer);
      expect(letzter(gesetzt.vorschau)).toEqual(final.buyer);
      expect(letzter(gesetzt.entwurf)).toEqual(final.buyer);
    },
    30_000,
  );

  it("Rechnung geht an den Kontakt und die Person von heute", async () => {
    const draft = await entwurf();
    await contacts.updateContact(actor, contactId, umgezogen);
    await persons.updateContactPerson(actor, erika, { name: "Erika Neumann", anrede: "Frau" } as never);
    const text = await vorschau(draft);
    expect(text).toContain("Neue Straße 9");
    expect(text).toContain("Erika Neumann");

    await drafts.invoiceDraftPdf(draft.id);
    const final = await festschreiben(draft.id);
    expect(final.buyer).toMatchObject({ strasse: "Neue Straße 9", kundennummer: "K99", ansprechpartner: { name: "Erika Neumann" } });
    expect(letzter(gesetzt.vorschau)).toEqual(final.buyer);
    expect(letzter(gesetzt.entwurf)).toEqual(final.buyer);
  }, 30_000);

  it("nennt in der Vorschau keine Person eines anderen Kunden", async () => {
    const andere = (await contacts.createContact(actor, { ...kontakt, kundennummer: "B7", name: "Andere GmbH" })).id;
    const fremd = await persons.createContactPerson(actor, andere, { name: "Fritz Fremd", anrede: "Herr" } as never);
    const text = await vorschau({ ...(await entwurf()), contactPersonId: fremd });
    expect(text).toContain("Alte Straße 1");
    expect(text).not.toContain("Fritz Fremd");
  }, 30_000);

  it("setzt den Entwurf einer Korrektur auch ohne gewählten Kunden als PDF, mit dem Käufer der ursprünglichen Rechnung", async () => {
    const { korrektur } = await korrekturNachUmzug();
    await sql`update invoices set contact_id = null where id = ${korrektur.id}`;
    await drafts.invoiceDraftPdf(korrektur.id);
    expect(letzter(gesetzt.entwurf)).toMatchObject({ strasse: "Alte Straße 1", kundennummer: "K10" });
  }, 30_000);

  it("behält ohne {KUNDENNR} die Kundennummer der ursprünglichen Rechnung, auch wenn sie für Belegnummern nicht taugt", async () => {
    await sql`update company set invoice_number_format = '{JJJJ}-{NNN}' where id = 1`;
    await sql`update contacts set kundennummer = '10/2024' where id = ${contactId}`;
    const { original, korrektur } = await korrekturNachUmzug();
    await vorschau(korrektur, original);
    await drafts.invoiceDraftPdf(korrektur.id);
    const final = await festschreiben(korrektur.id);
    for (const buyer of [final.buyer, letzter(gesetzt.vorschau), letzter(gesetzt.entwurf)]) expect(buyer).toMatchObject({ kundennummer: "10/2024" });
  }, 30_000);

  it("prüft vor dem Festschreiben den Käufer, der auf der Korrektur steht, nicht den Kontakt von heute", async () => {
    const { korrektur } = await korrekturNachUmzug();
    await sql`update contacts set strasse = '', plz = '', ort = '' where id = ${contactId}`;
    expect(await invoices.finalizeIssues(korrektur.id)).toEqual([]);
  }, 30_000);

  it("nimmt den Käufer einer anderen Rechnung nur über einen Entwurf, nie über eine festgeschriebene Korrektur", async () => {
    const { original, korrektur } = await korrekturNachUmzug();
    await festschreiben(korrektur.id);
    expect(await vorschau(korrektur, original)).toContain("Neue Straße 9");
  }, 30_000);
});
