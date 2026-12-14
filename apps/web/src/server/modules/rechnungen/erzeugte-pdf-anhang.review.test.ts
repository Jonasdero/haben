import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

type Sent = { attachments?: { filename: string; content: unknown }[] };

/** Inhalt eines Anhangs, wie ihn der Transport bekommt: Buffer, oder nach jsonTransport als Base64-Text */
const inhalt = (content: unknown) => (Buffer.isBuffer(content) ? content : Buffer.from(String(content), "base64"));

/*
 * TDD-Review zu #2897 (Gegenprobe): Mahnung und Angebot hängen an die E-Mail das PDF aus dem Dokumentenspeicher
 * (generatedPdfAttachment in erzeugtes-pdf.ts). Die bisherigen Tests prüfen nur den Dateinamen des Anhangs.
 */
describe.skipIf(!testDatabaseUrl)("E-Mail mit dem PDF aus dem Dokumentenspeicher (Postgres, #2835)", () => {
  let invoiceMail: typeof import("./invoice-mail.ts");
  let mail: typeof import("../mail/mail.ts");
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let dunning: typeof import("./dunning.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let storage: typeof import("../../storage.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const sent: Sent[] = [];
  let contactId: string;
  const lines = [{ description: "Beratung", quantity: 1000, unit: "Psch." as const, unitPrice: 100_000, taxRate: 1900 as const }];

  beforeAll(async () => {
    sql = await setupTestDb();
    invoiceMail = await import("./invoice-mail.ts");
    mail = await import("../mail/mail.ts");
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    dunning = await import("./dunning.ts");
    contacts = await import("../stammdaten/contacts.ts");
    storage = await import("../../storage.ts");
    mail.setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: Sent) => {
          sent.push(message);
          return transport.sendMail(message as Parameters<typeof transport.sendMail>[0]);
        },
      };
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    sent.length = 0;
    await leeren(sql)`truncate mail_log, mail_settings, dunnings, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries,
      invoice_lines, invoices, recurring_invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    const contact = await contacts.createContact(actor, {
      kundennummer: "10001",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "buchhaltung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    contactId = contact.id;
    await mail.saveMailSettings(actor, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: "rechnung@testfirma.example",
      reminderTo: "max@testfirma.example",
      remindersEnabled: false,
      reminderDays: [],
    });
  }, 30_000);

  it("Angebot: der Anhang der E-Mail ist das festgeschriebene PDF aus dem Dokumentenspeicher", async () => {
    const draft = await invoices.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-09-01",
      validUntil: "2026-09-30",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      lines,
    });
    const quote = await quotes.finalizeQuote(actor, draft.id);
    expect(quote.pdf).toBeNull();
    const prepared = await invoiceMail.quoteMailDraft(quote.id);
    expect((await invoiceMail.sendQuoteMail(actor, quote.id, { to: prepared.to, subject: prepared.subject, body: prepared.body })).ok).toBe(true);
    const [anhang] = sent[0]!.attachments!;
    expect(anhang!.filename).toBe("Angebot-AN-2026-001.pdf");
    expect(inhalt(anhang!.content).equals(await storage.loadFile(quote.pdfSha256!))).toBe(true);
  });

  it("Mahnung: der Anhang der E-Mail ist das gespeicherte PDF aus dem Dokumentenspeicher", async () => {
    const draft = await invoices.createDraft(actor, {
      contactId,
      issueDate: "2026-09-01",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines,
    });
    const invoice = await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    const created = await dunning.createDunning(
      actor,
      { invoiceId: invoice.id, level: 1, dueDate: "2026-10-25", fee: 0, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" },
      "2026-10-15",
    );
    const [row] = await sql<{ pdf: Buffer | null; pdf_sha256: string }[]>`select pdf, pdf_sha256 from dunnings where id = ${created.id}`;
    expect(row!.pdf).toBeNull();
    const prepared = await invoiceMail.dunningMailDraft(created.id);
    expect((await invoiceMail.sendDunningMail(actor, created.id, { to: prepared.to, subject: prepared.subject, body: prepared.body })).ok).toBe(true);
    const [anhang] = sent[0]!.attachments!;
    expect(anhang!.filename).toBe("Zahlungserinnerung-2026-001.pdf");
    expect(inhalt(anhang!.content).equals(await storage.loadFile(row!.pdf_sha256))).toBe(true);
  });
});
