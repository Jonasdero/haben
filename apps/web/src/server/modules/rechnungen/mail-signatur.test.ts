import { type ParsedMail, simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";
import type { OutgoingMail } from "../mail/transport.ts";

/*
 * Signatur mit Logo unter Mails an Kunden (#4021), je Markenprofil (#245). Gesendet wird nichts: Der gemockte Transport
 * baut die Nachricht wie beim SMTP-Versand, geprüft wird, was beim Empfänger ankäme. Alle Daten sind erfunden.
 */

/** Kleinstes PNG, daneben eines mit anderen Bytes für die zweite Marke */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PNG_STUDIO = Buffer.concat([PNG, Buffer.from("Studio")]);

describe.skipIf(!testDatabaseUrl)("Signatur unter Mails an Kunden (Postgres, #4021)", () => {
  let sql: postgres.Sql;
  let invoices: typeof import("./index.ts");
  let quotes: typeof import("./quotes.ts");
  let dunning: typeof import("./dunning.ts");
  let invoiceMail: typeof import("./invoice-mail.ts");
  let mail: typeof import("../mail/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  const actor = "test-user";
  const gesendet: { mail: OutgoingMail; angekommen: ParsedMail; quelle: string }[] = [];
  let contactId: string;
  let studio: string;

  const zugang = {
    host: "smtp.example.com",
    port: 465,
    secure: true,
    username: "max",
    password: "geheim",
    fromAddress: "rechnung@testfirma.example",
    reminderTo: "max@testfirma.example",
    remindersEnabled: false,
    reminderDays: [],
  };
  const nachricht = { to: "kunde@example.com", subject: "Betreff", body: "Guten Tag" };
  const SIGNATUR = "Max Mustermann\nTel. +49 941 1";
  const letzte = () => gesendet.at(-1)!;
  const eingebettet = (m: ParsedMail) => m.attachments.filter((a) => a.related);
  const speichern = (werte: Partial<Parameters<typeof mail.saveMailSignature>[1]>) =>
    mail.saveMailSignature(actor, { signature: SIGNATUR, signatureLogo: false, ...werte });

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    quotes = await import("./quotes.ts");
    dunning = await import("./dunning.ts");
    invoiceMail = await import("./invoice-mail.ts");
    mail = await import("../mail/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    const bauen = nodemailer.createTransport({ streamTransport: true, buffer: true });
    (await import("../mail/mail.ts")).setMailTransportForTests(() => ({
      sendMail: async (message) => {
        const quelle = (await bauen.sendMail(message)).message as Buffer;
        // Ohne Ersetzen bleibt cid: im HTML stehen
        gesendet.push({ mail: message, angekommen: await simpleParser(quelle, { skipImageLinks: true }), quelle: quelle.toString() });
      },
    }));
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate mail_log, mail_settings, dunnings, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines,
      invoices, invoice_number_counters, contact_versions, contacts, letterhead_profiles, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    studio = await stammdaten.markenprofilAnlegen(actor, {
      name: "Studio",
      brand: "Muster <Studio>",
      email: "",
      phone: "",
      website: "",
      bankverbindungId: null,
    });
    contactId = (
      await stammdaten.createContact(actor, {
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
      })
    ).id;
    await mail.saveMailSettings(actor, zugang);
  });

  afterEach(() => {
    gesendet.length = 0;
  });

  const lines = [{ description: "Gestaltung", quantity: 1000, unit: "Psch." as const, unitPrice: 100_000, taxRate: 1900 as const }];
  const kopf = { issueDate: "2026-09-05", serviceFrom: null, serviceTo: null, note: "", lines };
  async function rechnung(letterheadProfileId: string | null = null, language: "de" | "en" = "de") {
    const draft = await invoices.createDraft(actor, { ...kopf, contactId, letterheadProfileId, paymentTermDays: 14, format: "zugferd", language });
    return (await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand)).id;
  }
  async function angebot(language: "de" | "en" = "de") {
    const draft = await invoices.createQuoteDraft(actor, { ...kopf, contactId, letterheadProfileId: null, validUntil: "2026-10-05", language });
    return (await quotes.finalizeQuote(actor, draft.id)).id;
  }
  async function mahnung(invoiceId: string) {
    const { level, dueDate, fee, texts } = (await dunning.dunningDraft(invoiceId, "2026-10-15"))!;
    return (await dunning.createDunning(actor, { invoiceId, level, dueDate, fee, flatFee: false, interest: null, ...texts[level] }, "2026-10-15")).id;
  }

  it("ab Werk keine Signatur und kein Logo: Die Mail ist dieselbe wie vorher, auch mit Logo in der Beleggestaltung", async () => {
    await stammdaten.saveLogo(actor, PNG);
    await invoiceMail.sendInvoiceMail(actor, await rechnung(), nachricht);
    expect(letzte().mail).toMatchObject({ text: "Guten Tag", html: "<p>Guten Tag</p>" });
    expect(letzte().mail.attachments!.map((a) => a.contentType)).toEqual(["application/pdf"]);
    expect(await mail.mailSettingsSummary()).toMatchObject({ signature: "", signatureLogo: false });
  });

  it("einmal hinterlegt steht sie unter Rechnung, Mahnung, Angebot und der Mail aus der Vorlage, etwa bei Serienrechnungen", async () => {
    await speichern({});
    const id = await rechnung();
    await invoiceMail.sendInvoiceMail(actor, id, nachricht);
    await invoiceMail.sendDunningMail(actor, await mahnung(id), nachricht);
    await invoiceMail.sendQuoteMail(actor, await angebot(), nachricht);
    for (const { mail: m } of gesendet) {
      expect(m.text).toBe(`Guten Tag\n\n-- \n${SIGNATUR}`);
      expect(m.html).toBe("<p>Guten Tag</p>\n<p>Max Mustermann<br>Tel. +49 941 1</p>");
    }
    expect(gesendet).toHaveLength(3);
    await invoiceMail.sendInvoiceMailWithTemplate(actor, id);
    expect(letzte().mail.text.endsWith(`\n\n-- \n${SIGNATUR}`)).toBe(true);
  });

  it("mit Logo: eingebettet im HTML-Teil statt als Anhang, und das Protokoll nennt nur die Rechnung", async () => {
    await stammdaten.saveLogo(actor, PNG);
    await speichern({ signatureLogo: true });
    const id = await rechnung();
    await invoiceMail.sendInvoiceMail(actor, id, nachricht);
    const { angekommen, quelle } = letzte();
    const [bild, ...weitere] = eingebettet(angekommen);
    expect(weitere).toEqual([]);
    expect(bild).toMatchObject({ contentType: "image/png", contentDisposition: "inline", content: PNG });
    expect(angekommen.html).toContain(`src="cid:${bild!.cid}"`);
    expect(quelle).toContain("Content-Type: multipart/related");
    expect(angekommen.text!.trim()).toBe(`Guten Tag\n\n-- \n${SIGNATUR}`);
    const pdf = angekommen.attachments.filter((a) => !a.related).map((a) => a.filename);
    expect(pdf).toEqual([expect.stringMatching(/\.pdf$/)]);
    const [log] = await sql`select ok, attachments from mail_log where invoice_id = ${id}`;
    expect(log).toEqual({ ok: true, attachments: pdf });
  });

  it("ohne Logo in der Beleggestaltung geht die Mail mit dem Schalter ohne Bild hinaus", async () => {
    await speichern({ signatureLogo: true });
    await invoiceMail.sendInvoiceMail(actor, await rechnung(), nachricht);
    expect(letzte().mail.html).toBe("<p>Guten Tag</p>\n<p>Max Mustermann<br>Tel. +49 941 1</p>");
    expect(eingebettet(letzte().angekommen)).toEqual([]);
  });

  it("je Markenprofil eigene Signatur und eigenes Logo, leer gilt die allgemeine; nie das Logo einer anderen Marke", async () => {
    await stammdaten.saveLogo(actor, PNG);
    await speichern({ signatureLogo: true, marken: [{ id: studio, signature: "Dein Studio" }] });
    const id = await rechnung(studio);
    await invoiceMail.sendInvoiceMail(actor, id, nachricht);
    expect(letzte().mail.text).toBe("Guten Tag\n\n-- \nDein Studio");
    expect(eingebettet(letzte().angekommen)).toEqual([]);
    await stammdaten.saveLogo(actor, PNG_STUDIO, studio);
    await invoiceMail.sendInvoiceMail(actor, id, nachricht);
    expect(eingebettet(letzte().angekommen)[0]!.content).toEqual(PNG_STUDIO);
    expect(letzte().mail.html).toContain('alt="Muster &lt;Studio&gt;"');
    await invoiceMail.sendInvoiceMail(actor, await rechnung(), nachricht);
    expect(letzte().mail.text).toBe(`Guten Tag\n\n-- \n${SIGNATUR}`);
    expect(eingebettet(letzte().angekommen)[0]!.content).toEqual(PNG);
    expect(letzte().mail.html).toContain('alt="Testfirma"');
    // Leer geräumt gilt wieder die allgemeine
    await speichern({ marken: [{ id: studio, signature: "  " }] });
    await invoiceMail.sendInvoiceMail(actor, id, nachricht);
    expect(letzte().mail.text).toBe(`Guten Tag\n\n-- \n${SIGNATUR}`);
  });

  const alsGmbh = () => sql`update company set rechtsform = 'gmbh', name = 'Muster GmbH', registergericht = 'Amtsgericht Regensburg',
    registernummer = 'HRB 4711', geschaeftsfuehrer = 'Max Mustermann'`;

  it("GmbH: Die Pflichtangaben bleiben und stehen unter der eigenen Signatur; das Formular zeigt beides vor dem Senden", async () => {
    await alsGmbh();
    const id = await rechnung();
    const vorher = await invoiceMail.invoiceMailDraft(id);
    expect(vorher.signature).toMatch(/^-- \nMuster GmbH\n/);
    expect(vorher.signaturTeile).toEqual({ eigene: false, logo: false, pflichtangaben: true });
    const pflicht = vorher.signature.slice("-- \n".length);
    await stammdaten.saveLogo(actor, PNG);
    await speichern({ signatureLogo: true });
    const draft = await invoiceMail.invoiceMailDraft(id);
    expect(draft.signature).toBe(`-- \n${SIGNATUR}\n\n${pflicht}`);
    expect(draft.signaturTeile).toEqual({ eigene: true, logo: true, pflichtangaben: true });
    await invoiceMail.sendInvoiceMail(actor, id, nachricht);
    expect(letzte().mail.text).toBe(`Guten Tag\n\n${draft.signature}`);
    expect(letzte().mail.html).toContain("HRB 4711");
  });

  it("GmbH: Auch Mahnung, Angebot und Nachfassen tragen Signatur und Pflichtangaben, Rechnung und Angebot auf Englisch die englischen", async () => {
    await alsGmbh();
    await speichern({});
    const gesendetWieImFormular = async (entwurf: Promise<{ signature: string }>, senden: Promise<unknown>) => {
      const { signature } = await entwurf;
      expect(await senden).toMatchObject({ ok: true });
      expect(signature).toContain(SIGNATUR);
      expect(letzte().mail.text).toBe(`Guten Tag\n\n${signature}`);
      return signature;
    };
    const mahnungId = await mahnung(await rechnung());
    expect(await gesendetWieImFormular(invoiceMail.dunningMailDraft(mahnungId), invoiceMail.sendDunningMail(actor, mahnungId, nachricht))).toContain(
      "Sitz der Gesellschaft: Regensburg",
    );
    const deutsch = await angebot();
    expect(await gesendetWieImFormular(invoiceMail.quoteMailDraft(deutsch), invoiceMail.sendQuoteMail(actor, deutsch, nachricht))).toContain(
      "Sitz der Gesellschaft: Regensburg",
    );
    // Das Nachfassen (#4052) ist dasselbe Angebot mit eigener Vorlage, zehn Tage vor dem Ablauf
    const heute = "2026-09-25";
    const nachfassen = invoiceMail.sendQuoteMail(actor, deutsch, nachricht, "nachfassen", heute);
    expect(await gesendetWieImFormular(invoiceMail.quoteMailDraft(deutsch, "", "nachfassen", heute), nachfassen)).toContain(
      "Sitz der Gesellschaft: Regensburg",
    );
    const rechnungEn = await rechnung(null, "en");
    expect(await gesendetWieImFormular(invoiceMail.invoiceMailDraft(rechnungEn), invoiceMail.sendInvoiceMail(actor, rechnungEn, nachricht))).toContain(
      "Registered office: Regensburg",
    );
    const angebotEn = await angebot("en");
    expect(await gesendetWieImFormular(invoiceMail.quoteMailDraft(angebotEn), invoiceMail.sendQuoteMail(actor, angebotEn, nachricht))).toContain(
      "Registered office: Regensburg",
    );
  });

  it("maskiert die Signatur auf dem Weg vom Speichern bis zur Mail", async () => {
    await speichern({ signature: `<script>alert("x")</script>` });
    await invoiceMail.sendInvoiceMail(actor, await rechnung(), nachricht);
    expect(letzte().mail.html).toBe("<p>Guten Tag</p>\n<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>");
  });

  it("die Test-Mails zeigen die Signatur, die des Zugangs die allgemeine", async () => {
    await mail.sendTestMail(actor);
    expect(letzte().mail.text).not.toContain("-- ");
    await stammdaten.saveLogo(actor, PNG);
    await speichern({ signatureLogo: true, marken: [{ id: studio, signature: "Dein Studio" }] });
    await mail.sendTestMail(actor);
    expect(letzte().mail.text.endsWith(`\n\n-- \n${SIGNATUR}`)).toBe(true);
    expect(eingebettet(letzte().angekommen)).toHaveLength(1);
    await mail.sendTestMail(actor, studio);
    expect(letzte().mail.text.endsWith("\n\n-- \nDein Studio")).toBe(true);
    expect((await sql`select attachments from mail_log`).every((l) => l.attachments.length === 0)).toBe(true);
  });

  it("Signatur, Vorlagen und Absender überschreiben sich nicht gegenseitig", async () => {
    const vorlage = { "rechnung:de": { subject: "Unsere Rechnung", body: "Danke" } };
    const benannt = [{ id: "wartung", name: "Wartung", kind: "rechnung" as const, language: "de" as const, subject: "Wartung", body: "Danke" }];
    const vorlagen = { templates: vorlage, namedTemplates: benannt, marken: [{ id: studio, templates: vorlage }] };
    const absender = { mailFromAddress: "hallo@studio.example", mailFromName: "Studio", mailReplyTo: "" };
    const stand = async () => [
      ...(await sql`select from_address, templates, named_templates, signature from mail_settings`),
      ...(await sql`select mail_from_address, mail_templates, mail_signature from letterhead_profiles where id = ${studio}`),
    ];
    await mail.saveMailTemplates(actor, vorlagen);
    await stammdaten.markenAbsenderSpeichern(actor, studio, absender);
    await speichern({ marken: [{ id: studio, signature: "Dein Studio" }] });
    const erwartet = [
      { from_address: zugang.fromAddress, templates: vorlage, named_templates: benannt, signature: SIGNATUR },
      { mail_from_address: absender.mailFromAddress, mail_templates: vorlage, mail_signature: "Dein Studio" },
    ];
    expect(await stand()).toEqual(erwartet);
    await mail.saveMailTemplates(actor, vorlagen);
    await stammdaten.markenAbsenderSpeichern(actor, studio, absender);
    expect(await stand()).toEqual(erwartet);
  });

  it("speichert nur mit E-Mail-Zugang, höchstens 2.000 Zeichen und nichts, wenn ein Profil fehlt; der Zugang lässt sie stehen", async () => {
    await expect(speichern({ signature: "x".repeat(2001) })).rejects.toThrow(/2\.000 Zeichen/);
    await expect(speichern({ marken: [{ id: crypto.randomUUID(), signature: "x" }] })).rejects.toThrow(/gibt es nicht mehr/);
    expect(await mail.mailSettingsSummary()).toMatchObject({ signature: "", signatureLogo: false });
    await speichern({ signatureLogo: true });
    await mail.saveMailSettings(actor, { ...zugang, password: "" });
    await mail.saveMailTemplates(actor, { templates: {}, namedTemplates: [] });
    expect(await mail.mailSettingsSummary()).toMatchObject({ signature: SIGNATUR, signatureLogo: true });
    await mail.deleteMailSettings(actor);
    await expect(speichern({})).rejects.toThrow(/zuerst den E-Mail-Zugang/);
  });
});
