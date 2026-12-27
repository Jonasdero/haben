import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import type { OutgoingMail } from "../mail/transport.ts";

/*
 * Markenprofile mit dem Zugang der Instanz (#2758): Die Absenderadresse legt der Betreiber fest und die Oberfläche erfährt
 * sie nicht. Vom Profil gelten Name, Antwortadresse, Vorlagen und Signatur. Der Transport ist gemockt, alle Daten sind erfunden.
 */
const betreiber = "versand@betreiber.example";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

describe.skipIf(!testDatabaseUrl)("Markenprofil mit dem Zugang der Instanz (Postgres, #245)", () => {
  let sql: postgres.Sql;
  let mail: typeof import("../mail/index.ts");
  let invoiceMail: typeof import("./invoice-mail.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let studio: string;
  let rechnung: string;
  const actor = "inhaber";
  let gestoert = false;
  const sent: OutgoingMail[] = [];
  const absender = { mailFromAddress: "hallo@studio.example", mailFromName: "Muster Studio", mailReplyTo: "antwort@studio.example" };

  beforeAll(async () => {
    sql = await setupTestDb();
    for (const [key, value] of Object.entries({
      HABEN_MAIL_SMTP_HOST: "smtp.betreiber.example",
      HABEN_MAIL_SMTP_PORT: "465",
      HABEN_MAIL_SMTP_SECURE: "true",
      HABEN_MAIL_SMTP_USER: "versand",
      HABEN_MAIL_SMTP_PASSWORD: "geheim-2758",
      HABEN_MAIL_FROM: `Rechnungen <${betreiber}>`,
    }))
      vi.stubEnv(key, value);
    mail = await import("../mail/index.ts");
    invoiceMail = await import("./invoice-mail.ts");
    stammdaten = await import("../stammdaten/index.ts");
    (await import("../mail/mail.ts")).setMailTransportForTests(() => ({
      sendMail: async (message) => {
        if (gestoert) throw new Error(`550 ${betreiber} rejected`);
        sent.push(message);
      },
    }));
    const invoices = await import("./index.ts");
    await leeren(sql)`truncate mail_log, mail_settings, journal_lines, journal_entries, invoice_lines, invoices, invoice_number_counters,
      contact_versions, contacts, letterhead_profiles, company cascade`;
    await sql`insert into "user"(id, name, email, role) values (${actor}, 'Max', 'max@firma.example', 'inhaber')`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    studio = await stammdaten.markenprofilAnlegen(actor, {
      name: "Studio",
      brand: "Muster Studio",
      email: "kontakt@studio.example",
      phone: "",
      website: "",
      bankverbindungId: null,
    });
    const contact = await stammdaten.createContact(actor, {
      kundennummer: "",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "kunde@example.com",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    const draft = await invoices.createDraft(actor, {
      contactId: contact.id,
      letterheadProfileId: studio,
      issueDate: "2026-09-05",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Gestaltung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 }],
    });
    rechnung = (await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand)).id;
  }, 60_000);

  beforeEach(async () => {
    sent.length = 0;
    gestoert = false;
    await stammdaten.markenAbsenderSpeichern(actor, studio, absender);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await sql?.end();
  });

  const nachricht = { to: "kunde@example.com", subject: "Betreff", body: "Text", copyToMe: true };

  it("sendet mit der Adresse der Instanz, mit Name und Antwortadresse der Marke", async () => {
    expect((await invoiceMail.sendInvoiceMail(actor, rechnung, nachricht)).ok).toBe(true);
    expect(sent[0]).toMatchObject({ from: { name: "Muster Studio", address: betreiber }, replyTo: absender.mailReplyTo, bcc: absender.mailReplyTo });
  });

  it("nennt im Formular nur den Namen der Marke, nicht die Adresse des Betreibers", async () => {
    const entwurf = await invoiceMail.invoiceMailDraft(rechnung);
    expect(entwurf.absender).toBe("Muster Studio");
    expect(JSON.stringify(entwurf)).not.toContain(betreiber);
    await stammdaten.markenAbsenderSpeichern(actor, studio, { ...absender, mailFromName: "" });
    expect((await invoiceMail.invoiceMailDraft(rechnung)).absender).toBeNull();
  });

  it("schickt die Test-Mail der Marke, ohne deren ruhende Adresse zu nennen", async () => {
    expect((await mail.sendTestMail(actor, studio)).ok).toBe(true);
    expect(sent[0]).toMatchObject({ from: { name: "Muster Studio", address: betreiber }, subject: "Haben: Test-Mail für „Studio“" });
    expect(sent[0]!.text).toContain("Die Absenderadresse gibt die Konfiguration der Instanz vor.");
    expect(sent[0]!.text).not.toContain(absender.mailFromAddress);
  });

  it("nennt bei einer gescheiterten Test-Mail weder die Adresse des Betreibers noch die ruhende der Marke", async () => {
    gestoert = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { ok, error } = await mail.sendTestMail(actor, studio);
    log.mockRestore();
    expect(ok).toBe(false);
    expect(error).toContain("Der E-Mail-Versand ist fehlgeschlagen.");
    expect(error).not.toContain("@");
  });

  it("speichert und sendet die Signatur auch über den Zugang der Instanz, je Marke eine eigene (#4021)", async () => {
    const speichern = (signature: string, marke: string) =>
      mail.saveMailSignature(actor, { signature, signatureLogo: true, marken: [{ id: studio, signature: marke }] });
    await stammdaten.saveLogo(actor, PNG, studio);
    await speichern("Max Mustermann", "Dein Studio");
    expect(await sql`select transport, signature, signature_logo from mail_settings`).toEqual([
      { transport: "instance", signature: "Max Mustermann", signature_logo: true },
    ]);
    await invoiceMail.sendInvoiceMail(actor, rechnung, nachricht);
    await speichern("Max Mustermann", "");
    await invoiceMail.sendInvoiceMail(actor, rechnung, nachricht);
    expect(sent.map((m) => m.text)).toEqual(["Text\n\n-- \nDein Studio", "Text\n\n-- \nMax Mustermann"]);
    expect(sent[0]!.attachments!.filter((a) => a.cid)).toMatchObject([{ contentType: "image/png", content: PNG }]);
    await speichern("", "");
  });

  it("speichert Vorlagen der Marke zusammen mit denen der Firma", async () => {
    await mail.saveMailTemplates(actor, {
      templates: { "rechnung:de": { subject: "Unsere Rechnung", body: "Danke" } },
      namedTemplates: [],
      marken: [{ id: studio, templates: { "rechnung:de": { subject: "Rechnung vom Studio", body: "" } } }],
    });
    expect(await sql`select transport, templates from mail_settings`).toEqual([
      { transport: "instance", templates: { "rechnung:de": { subject: "Unsere Rechnung", body: "Danke" } } },
    ]);
    expect(await invoiceMail.invoiceMailDraft(rechnung)).toMatchObject({ subject: "Rechnung vom Studio", body: "Danke" });
    // Alles oder nichts: Mit einem unbekannten Profil bleiben auch die Vorlagen der Firma, wie sie waren
    const unbekannt = { id: "99999999-9999-4999-8999-999999999999", templates: {} };
    await expect(mail.saveMailTemplates(actor, { templates: {}, namedTemplates: [], marken: [unbekannt] })).rejects.toThrow("Markenprofil");
    expect((await invoiceMail.invoiceMailDraft(rechnung)).body).toBe("Danke");
  });
});
