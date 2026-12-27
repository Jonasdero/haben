import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

describe.skipIf(!testDatabaseUrl)("Rechnungsmail nach Zahlungsart (Postgres, #2635)", () => {
  let sql: postgres.Sql;
  let invoices: typeof import("./index.ts");
  let invoiceMail: typeof import("./invoice-mail.ts");
  let recurring: typeof import("./recurring.ts");
  let mail: typeof import("../mail/mail.ts");
  let contactId: string;
  let mandateId: string;
  const actor = "test-user";
  const sent: { text: string; html: string }[] = [];
  const settings = {
    host: "smtp.example.com",
    port: 465,
    secure: true,
    username: "test",
    password: "testpasswort",
    fromAddress: "rechnung@example.com",
    reminderTo: "inhaber@example.com",
    remindersEnabled: false,
    reminderDays: [],
  };
  const lines = [{ description: "Wartung", quantity: 1000, unit: "Psch.", unitPrice: 10_000, taxRate: 1900 as const }];

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    invoiceMail = await import("./invoice-mail.ts");
    recurring = await import("./recurring.ts");
    mail = await import("../mail/mail.ts");
    mail.setMailTransportForTests(() => ({
      sendMail: async (message) => {
        sent.push(message);
        return {};
      },
    }));
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    sent.length = 0;
    await leeren(sql)`truncate mail_log, mail_settings, dunnings, journal_lines, journal_entries, invoice_lines, invoice_taxes, invoices,
      recurring_invoices, invoice_number_counters, sepa_mandate_files, sepa_mandate_revocations, sepa_mandates,
      contact_versions, contacts, company cascade`;
    await sql`insert into company(id,name,strasse,plz,ort,email,telefon,steuernummer,ust_id,bundesland,iban,glaeubiger_id)
      values(1,'Testfirma','Musterstraße 1','93047','Regensburg','rechnung@example.com','0941 123456',
        '198/113/10010','DE123456789','BY','DE89370400440532013000','DE98ZZZ09999999999')`;
    const contacts = await import("../stammdaten/contacts.ts");
    contactId = (
      await contacts.createContact(actor, {
        kundennummer: "2635",
        name: "Nora Muster",
        strasse: "Musterweg 2",
        plz: "93047",
        ort: "Regensburg",
        land: "DE",
        email: "kunde@example.com",
        ustId: "",
        iban: "DE02120300000000202051",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
    const mandates = await import("../stammdaten/sepa-mandate.ts");
    mandateId = await mandates.createMandate(
      actor,
      contactId,
      {
        reference: "TEST-2635",
        signedOn: "2026-01-01",
        scheme: "CORE",
        firstSequence: "FRST",
        debtorName: "Nora Muster",
        debtorIban: "DE02120300000000202051",
      },
      "2026-09-01",
    );
    await mail.saveMailSettings(actor, settings);
  });

  async function finalInvoice(language: "de" | "en", paymentMethod: "ueberweisung" | "lastschrift" | "bereits_bezahlt") {
    const draft = await invoices.createDraft(actor, {
      contactId,
      language,
      paymentMethod,
      issueDate: "2026-09-01",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: paymentMethod === "bereits_bezahlt" ? 0 : 14,
      format: "zugferd",
      note: "",
      lines,
      ...(paymentMethod === "lastschrift" ? { sepaMandateId: mandateId } : {}),
      ...(paymentMethod === "bereits_bezahlt" ? { paidVia: "Karte", paidOn: "2026-09-01" } : {}),
      ...(paymentMethod === "ueberweisung"
        ? {
            skonto: [
              { days: 7, percent: 200 },
              { days: 10, percent: 100 },
            ],
          }
        : {}),
    });
    return invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
  }

  it.each(["de", "en"] as const)("%s: Lastschrift und bereits bezahlt ohne Zahlungsaufforderung", async (language) => {
    for (const paymentMethod of ["lastschrift", "bereits_bezahlt"] as const) {
      const invoice = await finalInvoice(language, paymentMethod);
      const draft = await invoiceMail.invoiceMailDraft(invoice.id);
      expect(draft.body).not.toMatch(/zahlbar bis zum|payable by/);
      expect(draft.body).toContain(language === "de" ? "119,00" : "€119.00");
      await invoiceMail.sendInvoiceMailWithTemplate(actor, invoice.id);
      expect(sent.at(-1)?.text).not.toMatch(/zahlbar bis zum|payable by/);
      expect(sent.at(-1)?.html).not.toMatch(/zahlbar bis zum|payable by/);
    }
  });

  it.each(["de", "en"] as const)("%s: Überweisung behält Zahlungsfrist und beide Skontostufen", async (language) => {
    const invoice = await finalInvoice(language, "ueberweisung");
    const draft = await invoiceMail.invoiceMailDraft(invoice.id);
    expect(draft.body).toContain(
      language === "de"
        ? ", zahlbar bis zum 15.09.2026 ohne Abzug oder bis zum 08.09.2026 abzüglich 2\u00a0% Skonto oder bis zum 11.09.2026 abzüglich 1\u00a0% Skonto"
        : ", payable by 15 Sept 2026 without deduction or by 8 Sept 2026 less 2% cash discount or by 11 Sept 2026 less 1% cash discount",
    );
  });

  it.each(["de", "en"] as const)("%s: eigene Vorlage behält Fälligkeit, nur zahlbar wird leer", async (language) => {
    await mail.saveMailSettings(actor, {
      ...settings,
      templates: { [`rechnung:${language}`]: { subject: "Rechnung {nummer}", body: "Zahlbar<{zahlbar}> Datum<{faellig}> Betrag<{betrag}>" } },
    });
    const invoice = await finalInvoice(language, "bereits_bezahlt");
    const draft = await invoiceMail.invoiceMailDraft(invoice.id);
    expect(draft.body).toBe(language === "de" ? "Zahlbar<> Datum<01.09.2026> Betrag<119,00\u00a0€>" : "Zahlbar<> Datum<1 Sept 2026> Betrag<€119.00>");
  });

  it.each(["de", "en"] as const)("%s: {zahlungslink} steht mit Betrag und Nummer nur bei Überweisung in der Mail (#1912)", async (language) => {
    await sql`update company set zahlungslink = 'https://paypal.me/muster/{betrag}{waehrung}?n={nummer}'`;
    await mail.saveMailSettings(actor, {
      ...settings,
      templates: { [`rechnung:${language}`]: { subject: "Rechnung {nummer}", body: "Link<{zahlungslink}>" } },
    });
    const invoice = await finalInvoice(language, "ueberweisung");
    const link = `https://paypal.me/muster/119.00EUR?n=${invoice.number}`;
    expect((await invoiceMail.invoiceMailDraft(invoice.id)).body).toBe(`Link<${link}>`);
    await invoiceMail.sendInvoiceMailWithTemplate(actor, invoice.id);
    expect(sent.at(-1)?.text).toContain(link);
    for (const paymentMethod of ["lastschrift", "bereits_bezahlt"] as const) {
      expect((await invoiceMail.invoiceMailDraft((await finalInvoice(language, paymentMethod)).id)).body).toBe("Link<>");
    }
    await sql`update company set zahlungslink = ''`;
    expect((await invoiceMail.invoiceMailDraft(invoice.id)).body).toBe("Link<>");
  });

  it("{zahlungslink} fordert in der Mahnungsmail den offenen Gesamtbetrag samt Gebühr (#1912)", async () => {
    await sql`update company set zahlungslink = 'https://paypal.me/muster/{betrag}{waehrung}'`;
    await mail.saveMailSettings(actor, { ...settings, templates: { "mahnung:de": { subject: "{stufe}", body: "Link<{zahlungslink}>" } } });
    const dunning = await import("./dunning.ts");
    const { id } = await finalInvoice("de", "ueberweisung");
    const mahnung = await dunning.createDunning(
      actor,
      { invoiceId: id, level: 2, dueDate: "2026-10-25", fee: 500, flatFee: false, interest: null, intro: "Bitte zahlen.", closing: "" },
      "2026-10-15",
    );
    expect((await invoiceMail.dunningMailDraft(mahnung.id)).body).toBe("Link<https://paypal.me/muster/124.00EUR>");
  });

  it("{zahlungslink} nennt in Fremdwährung den Betrag des Belegs, nicht den in Euro (#1912)", async () => {
    await sql`update company set versteuerung = 'soll', zahlungslink = 'https://paypal.me/muster/{betrag}{waehrung}'`;
    await mail.saveMailSettings(actor, { ...settings, templates: { "rechnung:de": { subject: "{nummer}", body: "Link<{zahlungslink}>" } } });
    const draft = await invoices.createDraft(actor, {
      contactId,
      currency: "CHF",
      exchangeRate: "0,94",
      issueDate: "2026-09-01",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines,
    });
    const { id } = await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    expect((await invoiceMail.invoiceMailDraft(id)).body).toBe("Link<https://paypal.me/muster/119.00CHF>");
  });

  it.each(["de", "en"] as const)("%s: automatische wiederkehrende Lastschrift ohne Zahlungsaufforderung", async (language) => {
    await sql`update contacts set language=${language} where id=${contactId}`;
    await recurring.createRecurring(actor, {
      name: "Wartung",
      active: true,
      contactId,
      format: "zugferd",
      paymentTermDays: 14,
      note: "",
      taxTreatment: "regulaer",
      exemptionReason: "",
      lines,
      recurrence: "P1M",
      nextDate: "2026-09-01",
      endDate: null,
      servicePeriod: "laufend",
      mode: "festschreiben",
      sendByMail: true,
      paymentMethod: "lastschrift",
    });
    expect(await recurring.runDueRecurring("2026-09-01", kleinunternehmerStand)).toMatchObject({ created: 1, finalized: 1, mailed: 1, errors: [] });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).not.toMatch(/zahlbar bis zum|payable by/);
    expect(sent[0]!.html).not.toMatch(/zahlbar bis zum|payable by/);
    const [invoice] = await sql`select language,payment_method from invoices`;
    expect(invoice).toMatchObject({ language, payment_method: "lastschrift" });
  });
});
