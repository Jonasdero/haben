import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/* Angebote vor dem Ablauf (#4052): was „Zu erledigen“ meldet, wann Nachfassen geht und dass es im Protokoll steht */
describe.skipIf(!testDatabaseUrl)("Angebot nachfassen (Postgres)", () => {
  let rechnungen: typeof import("./index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const sent: { to: string; subject: string; text: string; attachments?: { filename: string }[] }[] = [];
  let fail = false;
  let contactId: string;
  const heute = "2026-10-24";
  const nachricht = { to: "einkauf@nordwerk.example", subject: "Kurze Frage", body: "Passt das Angebot?" };

  const draft = (overrides = {}) => ({
    contactId,
    issueDate: "2026-10-01",
    validUntil: "2026-10-31",
    serviceFrom: null,
    serviceTo: null,
    note: "",
    lines: [{ description: "Beratung", quantity: 1000, unit: "Psch." as const, unitPrice: 100_000, taxRate: 1900 as const }],
    ...overrides,
  });
  const finalQuote = async (overrides = {}) => rechnungen.finalizeQuote(actor, (await rechnungen.createQuoteDraft(actor, draft(overrides))).id);
  const faellig = async (tag = heute) => (await rechnungen.expiringQuotes(tag)).map((q) => q.number);
  const nachfassen = (id: string, tag = heute) => rechnungen.sendQuoteMail(actor, id, nachricht, "nachfassen", tag);

  beforeAll(async () => {
    sql = await setupTestDb();
    rechnungen = await import("./index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    const { setMailTransportForTests } = await import("../mail/mail.ts");
    setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: (typeof sent)[number]) => {
          if (fail) throw new Error("Postfach voll");
          sent.push(message);
          return transport.sendMail(message);
        },
      };
    });
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    sent.length = 0;
    fail = false;
    await leeren(sql)`truncate mail_log, mail_settings, order_confirmations, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    contactId = (
      await stammdaten.createContact(actor, {
        kundennummer: "10001",
        name: "Nordwerk Software GmbH",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "einkauf@nordwerk.example",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
    const { saveMailSettings } = await import("../mail/mail.ts");
    await saveMailSettings(actor, {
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

  it("meldet offene Angebote ab sieben Tage vor dem Ablauf bis zum letzten Tag, das früheste zuerst", async () => {
    await rechnungen.createQuoteDraft(actor, draft());
    const quote = await finalQuote();
    await finalQuote({ validUntil: "2026-10-26" });
    expect(await faellig("2026-10-23")).toEqual(["AN-2026-002"]);
    expect(await rechnungen.expiringQuotes(heute)).toEqual([
      expect.objectContaining({ number: "AN-2026-002", validUntil: "2026-10-26" }),
      { id: quote.id, number: "AN-2026-001", validUntil: "2026-10-31", customer: "Nordwerk Software GmbH" },
    ]);
    expect(await faellig("2026-10-31")).toEqual(["AN-2026-001"]);
    expect(await faellig("2026-11-01")).toEqual([]);
  });

  it("richtet sich nach den eingestellten Tagen, 0 schaltet den Hinweis ab; die Datenbank nimmt nur 0 bis 90", async () => {
    await finalQuote();
    await stammdaten.setQuoteReminderDays(actor, 14);
    expect(await faellig("2026-10-17")).toEqual(["AN-2026-001"]);
    const [audit] = await sql`select actor, new_value ->> 'quote_reminder_days' as tage from audit_log where table_name = 'company' order by id desc limit 1`;
    expect(audit).toEqual({ actor, tage: "14" });
    await stammdaten.setQuoteReminderDays(actor, 0);
    expect(await faellig("2026-10-31")).toEqual([]);
    await expect(sql`update company set quote_reminder_days = 91`).rejects.toThrow(/company_quote_reminder_days/);
    await expect(sql`update company set quote_reminder_days = -1`).rejects.toThrow(/company_quote_reminder_days/);
  });

  it("angenommen, abgelehnt, abgerechnet oder ersetzt: kein Hinweis, und Nachfassen lehnt der Server ab", async () => {
    const angenommen = await finalQuote();
    await rechnungen.setQuoteDecision(actor, angenommen.id, "angenommen");
    const abgelehnt = await finalQuote();
    await rechnungen.setQuoteDecision(actor, abgelehnt.id, "abgelehnt");
    const abgerechnet = await finalQuote();
    await rechnungen.quoteToInvoice(actor, abgerechnet.id, "2026-10-05");
    const ersetzt = await finalQuote();
    const revision = await rechnungen.finalizeQuote(actor, (await rechnungen.copyQuote(actor, ersetzt.id, "2026-10-20", true)).id);
    // Die Revision gilt länger als die ersetzte Fassung, der Hinweis kommt erst vor ihrem eigenen Ablauf
    expect(revision.validUntil > "2026-10-31").toBe(true);
    expect(await faellig()).toEqual([]);

    await expect(nachfassen(angenommen.id)).rejects.toThrow(/schon angenommen/);
    await expect(nachfassen(abgelehnt.id)).rejects.toThrow(/schon abgelehnt/);
    await expect(nachfassen(abgerechnet.id)).rejects.toThrow(/schon eine Rechnung/);
    await expect(nachfassen(ersetzt.id)).rejects.toThrow(/ersetzt durch/);
    await expect(rechnungen.quoteMailDraft(angenommen.id, "", "nachfassen", heute)).rejects.toThrow(/schon angenommen/);
    expect(sent).toEqual([]);
    // Das Angebot selbst geht weiter hinaus, etwa für die Unterlagen des Kunden
    expect(await rechnungen.sendQuoteMail(actor, angenommen.id, nachricht)).toMatchObject({ ok: true });
  });

  it("Abschlagsrechnung oder Auftragsbestätigung zählen als Antwort, auch nach zurückgenommener Annahme; ein stornierter Abschlag nicht", async () => {
    const mitAb = await finalQuote({ validUntil: "2026-10-30" });
    await rechnungen.setQuoteDecision(actor, mitAb.id, "angenommen");
    const { today } = await import("../../today.ts");
    await rechnungen.createOrderConfirmation(actor, { quoteId: mitAb.id }, today(), { id: crypto.randomUUID() });
    await rechnungen.setQuoteDecision(actor, mitAb.id, null);
    const mitAbschlag = await finalQuote();
    const abschlag = await rechnungen.createDraft(actor, {
      contactId,
      issueDate: "2026-10-05",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd" as const,
      note: "",
      variant: "abschlag",
      quoteId: mitAbschlag.id,
      lines: [{ description: "Abschlag", quantity: 1000, unit: "Psch." as const, unitPrice: 50_000, taxRate: 1900 as const }],
    });
    await rechnungen.setQuoteDecision(actor, mitAbschlag.id, null);
    expect(await faellig()).toEqual([]);
    await expect(nachfassen(mitAb.id)).rejects.toThrow(/schon eine Auftragsbestätigung/);
    await expect(nachfassen(mitAbschlag.id)).rejects.toThrow(/schon eine Rechnung/);

    await rechnungen.finalizeInvoice(actor, abschlag.id, kleinunternehmerStand);
    await rechnungen.cancelInvoice(actor, abschlag.id, "2026-10-06");
    expect(await faellig()).toEqual([mitAbschlag.number]);
  });

  it("sendet mit eigener Vorlage und dem PDF, steht als Nachfassen am Angebot, und der Hinweis ist weg", async () => {
    const quote = await finalQuote();
    // Erneut senden ist kein Nachfassen
    await rechnungen.sendQuoteMail(actor, quote.id, nachricht);
    expect(await faellig()).toEqual([quote.number]);
    const entwurf = await rechnungen.quoteMailDraft(quote.id, "", "nachfassen", heute);
    expect(entwurf).toMatchObject({
      to: "einkauf@nordwerk.example",
      subject: "Angebot AN-2026-001: gültig bis 31.10.2026",
      attachments: ["Angebot-AN-2026-001-Testfirma.pdf"],
    });
    expect(entwurf.body).toMatch(/unser Angebot AN-2026-001 vom 01\.10\.2026 über 1\.190,00\s€ gilt noch bis zum 31\.10\.2026\./);

    fail = true;
    expect(await nachfassen(quote.id)).toMatchObject({ ok: false });
    expect(await faellig()).toEqual([quote.number]);

    fail = false;
    expect(await nachfassen(quote.id)).toMatchObject({ ok: true });
    expect(sent.at(-1)!.attachments!.map((a) => a.filename)).toEqual(["Angebot-AN-2026-001-Testfirma.pdf"]);
    expect((await rechnungen.mailsForQuote(quote.id)).map((m) => [m.kind, m.ok])).toEqual([
      ["nachfassen", true],
      ["nachfassen", false],
      ["angebot", true],
    ]);
    expect(await faellig()).toEqual([]);
  });

  it("nur nachgefasst zählt das Angebot als gesendet; auf Englisch gilt die englische Vorlage", async () => {
    const quote = await finalQuote({ language: "en" });
    expect((await rechnungen.quoteMailDraft(quote.id, "", "nachfassen", heute)).subject).toMatch(/^Quote AN-2026-001: valid until /);
    await nachfassen(quote.id);
    expect(await rechnungen.quotesSentByMail()).toEqual(new Set([quote.id]));
  });

  it("nach dem Ablauf und beim Entwurf geht Nachfassen nicht mehr", async () => {
    const quote = await finalQuote();
    await expect(nachfassen(quote.id, "2026-11-01")).rejects.toThrow(/abgelaufen/);
    expect(await rechnungen.quoteReminderProblemOf(quote.id, "2026-10-31")).toBeNull();
    const entwurf = await rechnungen.createQuoteDraft(actor, draft());
    expect(await rechnungen.quoteReminderProblemOf(entwurf.id, heute)).toMatch(/Entwurf/);
    expect(await rechnungen.quoteReminderProblemOf(crypto.randomUUID(), heute)).toMatch(/nicht gefunden/);
  });
});
