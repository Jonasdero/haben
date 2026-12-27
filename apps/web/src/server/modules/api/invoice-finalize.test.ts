import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("POST /rechnungen/{id}/festschreiben mit Recht je Quelle (#1918)", () => {
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let contactId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber') on conflict do nothing`;
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
    rechnungen = await import("../rechnungen/index.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(sql)`truncate mcp_calls, mcp_tokens, mail_log, mail_settings, journal_lines, journal_entries, invoice_lines, invoice_taxes, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, bic, bank, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', true)`;
    await mcp.setMcpEnabled(actor, true);
    contactId = (
      await contacts.createContact(actor, {
        name: "Erika Käuferin",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      } as never)
    ).id;
  }, 30_000);

  async function draft(externalSource: string, externalId: string, language: "de" | "en" = "de", overrides: Record<string, unknown> = {}) {
    const input = rechnungen.draftSchema.parse({
      contactId,
      language,
      issueDate: "2026-09-01",
      serviceFrom: "2026-09-01",
      serviceTo: null,
      paymentTermDays: 0,
      paymentMethod: "bereits_bezahlt",
      paidVia: "eBay",
      paidOn: "2026-09-01",
      format: "zugferd",
      note: "",
      taxTreatment: "kleinunternehmer",
      priceMode: "brutto",
      lines: [{ description: "Steuer-Software 2026", quantity: 1000, unit: "Stk.", unitPrice: 1_990, taxRate: 0 }],
      ...overrides,
    });
    return (await rechnungen.createDraftForReference(actor, input, { externalSource, externalId })).invoice;
  }

  const post = (token: string, id: string, body: unknown = {}) =>
    api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1/rechnungen/${id}/festschreiben`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }),
    );

  it("das Recht gilt nur mit einer Quelle, aus der es schon Rechnungen gibt", async () => {
    await expect(mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"] }, new Date(), actor)).rejects.toThrow(/Quelle wählen/);
    await expect(
      mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor),
    ).rejects.toThrow(/noch keine Rechnungen/);
    await draft("ebay", "1");
    const { id } = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);
    // Ohne das Recht bleibt keine Quelle am Token hängen
    await mcp.createMcpToken({ name: "Shop", days: 30, scopes: ["rechnungen:entwuerfe"], finalizeSource: "ebay" }, new Date(), actor);
    const tokens = await mcp.listMcpTokens(new Date(), actor);
    expect(tokens.map((t) => [t.name, t.finalizeSource]).sort()).toEqual([
      ["Shop", null],
      ["eBay", "ebay"],
    ]);
    expect(tokens.find((t) => t.id === id)?.scopes).toEqual(["rechnungen:festschreiben"]);
  });

  // Die OpenAPI-Beschreibung und docs/api.md sagen, wo der Grund steht: Rückfragen nur in message, Hinweise auch in issues (#4158)
  it.each([
    {
      frage: "zur Kleinunternehmergrenze",
      kleinunternehmer: true,
      land: "DE",
      angaben: { lines: [{ description: "Umbau", quantity: 1000, unit: "Stk.", unitPrice: 10_000_001, taxRate: 0 }] },
      text: "Kleinunternehmergrenze",
    },
    {
      frage: "bei „Regulär“ zu 0 % (#3550)",
      kleinunternehmer: false,
      land: "DE",
      angaben: { taxTreatment: "regulaer", lines: [{ description: "Solarmodul", quantity: 1000, unit: "Stk.", unitPrice: 12_000, taxRate: 0 }] },
      text: "0 %",
    },
    {
      frage: "zur Schwelle für Privatkunden in anderen EU-Ländern (#3656)",
      kleinunternehmer: false,
      land: "AT",
      angaben: {
        taxTreatment: "regulaer",
        taxDetails: {
          exemption: null,
          ancillary: null,
          foreignPlace: null,
          assetDisposal: false,
          euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" },
        },
        priceMode: "netto",
        lines: [{ description: "Onlinekurs", quantity: 1000, unit: "Stk.", unitPrice: 1_000_001, taxRate: 1900 }],
      },
      text: "Privatkunden in anderen EU-Ländern",
    },
  ])(
    "422 mit der Rückfrage $frage nur in message: Ein Token kann sie nicht bestätigen, der Entwurf bleibt",
    async ({ kleinunternehmer, land, angaben, text }) => {
      await sql`update company set kleinunternehmer = ${kleinunternehmer}`;
      await sql`update contacts set land = ${land}, plz = ${land === "AT" ? "1010" : "20457"} where id = ${contactId}`;
      const created = await draft("ebay", "rueckfrage", "de", angaben);
      const { token } = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);

      const response = await post(token, created.id);
      expect(response.status).toBe(422);
      expect(await response.json()).toEqual({ error: { code: "unprocessable", message: expect.stringContaining(text) } });
      expect(await sql`select status, number from invoices where id = ${created.id}`).toEqual([{ status: "draft", number: null }]);
    },
  );

  it("422 mit den Hinweisen des Editors einzeln in issues und zusammen in message (#4158)", async () => {
    const created = await draft("ebay", "hinweise");
    await sql`update company set steuernummer = '', strasse = ''`;
    const { token } = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);

    const response = await post(token, created.id);
    expect(response.status).toBe(422);
    const { error } = await response.json();
    expect(error.issues.length).toBeGreaterThan(1);
    expect(error.message).toBe(`Noch nicht bereit: ${error.issues.map((issue: { message: string }) => issue.message).join(", ")}.`);
  });

  it("schreibt fest und antwortet mit der Rechnung; fremde Quelle 403, ohne Recht 403", async () => {
    const ebay = await draft("ebay", "12-34567-89012");
    const etsy = await draft("etsy", "4711");
    const { token } = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);
    const { token: entwuerfe } = await mcp.createMcpToken({ name: "Shop", days: 30, scopes: ["rechnungen:entwuerfe"] }, new Date(), actor);

    expect((await post(entwuerfe, ebay.id)).status).toBe(403);
    const fremd = await post(token, etsy.id);
    expect(fremd.status).toBe(403);
    expect(await fremd.json()).toMatchObject({ error: { code: "forbidden", message: expect.stringMatching(/„ebay“/) } });

    const response = await post(token, ebay.id);
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ id: ebay.id, status: "final", externalSource: "ebay", festgeschrieben: true, versand: { status: "nicht_verlangt" } });
    expect(body.number).toBeTruthy();
    expect(await (await post(token, ebay.id)).json()).toMatchObject({ number: body.number, festgeschrieben: false });
    // Das Recht schließt Lesen ein
    const read = await api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1/rechnungen/${ebay.id}`, { headers: { Authorization: `Bearer ${token}` } }),
    );
    expect(read.status).toBe(200);
  });

  it("nach dem Storno schreibt das Token auch die neue Rechnung mit derselben Referenz fest (#1315)", async () => {
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(new Date());
    const first = await draft("ebay", "12-34567-89012");
    const { token } = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);
    expect((await post(token, first.id)).status).toBe(200);
    await rechnungen.cancelInvoice(actor, first.id, today);
    const second = await draft("ebay", "12-34567-89012");
    expect(second.id).not.toBe(first.id);
    const response = await post(token, second.id);
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body).toMatchObject({ id: second.id, status: "final", externalSource: "ebay", externalId: "12-34567-89012", festgeschrieben: true });
  });

  it.each(["de", "en"] as const)("%s: mit senden bei bereits bezahlt keine Zahlungsaufforderung (#2635)", async (language) => {
    const mail = await import("../mail/mail.ts");
    const sent: { text: string; html: string }[] = [];
    mail.setMailTransportForTests(() => ({
      sendMail: async (message) => {
        sent.push(message);
        return {};
      },
    }));
    await mail.saveMailSettings(actor, {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "test",
      password: "testpasswort",
      fromAddress: "rechnung@example.com",
      reminderTo: "inhaber@example.com",
      remindersEnabled: false,
      reminderDays: [],
    });
    await sql`update contacts set email='kunde@example.com', kommunikation='[{"art":"email","zweck":"allgemein","wert":"kunde@example.com"}]' where id=${contactId}`;
    const invoice = await draft("ebay", "2635", language);
    const { token } = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);
    const response = await post(token, invoice.id, { senden: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: "final", versand: { status: "gesendet" } });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.text).toContain(language === "de" ? "19,90" : "€19.90");
    expect(sent[0]!.text).not.toMatch(/zahlbar bis zum|payable by/);
    expect(sent[0]!.html).not.toMatch(/zahlbar bis zum|payable by/);
  });

  describe("Anhänge beim Senden (#2165)", () => {
    const sent: { attachments?: { filename: string }[] }[] = [];
    const file = (filename: string, padding = 0) => ({
      bytes: new TextEncoder().encode(`%PDF-1.4\n% ${filename}${" ".repeat(padding)}\n%%EOF\n`),
      filename,
    });
    const sender = { fromAddress: "rechnung@example.com", reminderTo: "inhaber@example.com", remindersEnabled: false, reminderDays: [] };
    const smtp = { host: "smtp.example.com", port: 465, secure: true, username: "test", password: "testpasswort", ...sender };
    const microsoft = {
      transport: "graph" as const,
      graphTenantId: "11111111-2222-3333-4444-555555555555",
      graphClientId: "99999999-8888-7777-6666-555555555555",
      graphAuth: "secret" as const,
      graphMailbox: "",
      clientSecret: "test-secret",
      ...sender,
    };
    const token = async () =>
      (await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor)).token;
    /** Entwurf mit E-Mail-Adresse am Kunden und eingerichtetem Versand */
    async function sendable(settings: typeof smtp | typeof microsoft) {
      const mail = await import("../mail/mail.ts");
      sent.length = 0;
      mail.setMailTransportForTests(() => ({
        sendMail: async (message) => {
          sent.push(message as (typeof sent)[number]);
          return {};
        },
      }));
      await mail.saveMailSettings(actor, settings);
      await sql`update contacts set email='kunde@example.com', kommunikation='[{"art":"email","zweck":"allgemein","wert":"kunde@example.com"}]' where id=${contactId}`;
      return draft("ebay", "2165");
    }
    const sentNames = () => sent.map((m) => m.attachments?.map((a) => a.filename));

    it("ohne anhaenge geht nur die Rechnung mit, wie bisher; anhaenge ohne senden ist 400", async () => {
      const invoice = await sendable(smtp);
      await rechnungen.addInvoiceAttachment(actor, invoice.id, file("Leistungsnachweis.pdf"));
      const key = await token();
      expect((await post(key, invoice.id, { anhaenge: true })).status).toBe(400);
      expect((await rechnungen.getInvoice(invoice.id))!.invoice.status).toBe("draft");
      const { number } = await (await post(key, invoice.id, { senden: true })).json();
      expect(sentNames()).toEqual([[`Rechnung-${number}-Testfirma.pdf`]]);
    });

    it("mit anhaenge gehen alle Anhänge des Entwurfs mit, das Versandprotokoll nennt sie", async () => {
      const invoice = await sendable(smtp);
      for (const name of ["Leistungsnachweis.pdf", "Pruefbericht.pdf"]) await rechnungen.addInvoiceAttachment(actor, invoice.id, file(name));
      const body = await (await post(await token(), invoice.id, { senden: true, anhaenge: true })).json();
      expect(body).toMatchObject({ status: "final", versand: { status: "gesendet" } });
      const names = [`Rechnung-${body.number}-Testfirma.pdf`, "Leistungsnachweis.pdf", "Pruefbericht.pdf"];
      expect(sentNames()).toEqual([names]);
      expect((await rechnungen.mailsForInvoice(invoice.id)).map((m) => m.attachments)).toEqual([names]);
    });

    it("was nach dem Festschreiben nachgereicht wurde, geht bei einem späteren senden nicht mit", async () => {
      const invoice = await sendable(smtp);
      await rechnungen.addInvoiceAttachment(actor, invoice.id, file("Leistungsnachweis.pdf"));
      const key = await token();
      const { number } = await (await post(key, invoice.id)).json();
      await rechnungen.addPostInvoiceAttachment(actor, invoice.id, file("Interne Notiz.pdf"));
      expect(await (await post(key, invoice.id, { senden: true, anhaenge: true })).json()).toMatchObject({ versand: { status: "gesendet" } });
      expect(sentNames()).toEqual([[`Rechnung-${number}-Testfirma.pdf`, "Leistungsnachweis.pdf"]]);
    });

    it("422 vor dem Festschreiben, wenn die Anhänge für Microsoft 365 zu groß sind; ohne sie geht es", async () => {
      const invoice = await sendable(microsoft);
      await rechnungen.addInvoiceAttachment(actor, invoice.id, file("Fotos.pdf", 2_700_000));
      const key = await token();
      const response = await post(key, invoice.id, { senden: true, anhaenge: true });
      expect(response.status).toBe(422);
      expect(JSON.stringify(await response.json())).toContain("für den Versand über Microsoft 365 zu groß");
      expect((await rechnungen.getInvoice(invoice.id))!.invoice.status).toBe("draft");
      expect(sent).toEqual([]);
      expect(await (await post(key, invoice.id, { senden: true })).json()).toMatchObject({ status: "final", versand: { status: "gesendet" } });
    });

    it("das Logo der Signatur zählt bei Microsoft 365 mit: 422, wenn die Anhänge erst mit ihm zu groß sind (#4021)", async () => {
      const invoice = await sendable(microsoft);
      await rechnungen.addInvoiceAttachment(actor, invoice.id, file("Fotos.pdf", 2_400_000));
      const { saveLogo } = await import("../stammdaten/index.ts");
      await saveLogo(actor, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array<number>(300_000).fill(0)]));
      const { saveMailSignature } = await import("../mail/index.ts");
      await saveMailSignature(actor, { signature: "Max Mustermann", signatureLogo: true });
      const key = await token();
      const abgelehnt = await post(key, invoice.id, { senden: true, anhaenge: true });
      expect(abgelehnt.status).toBe(422);
      expect(await abgelehnt.text()).toContain("samt Logo der Signatur (2,6 MB)");
      expect((await rechnungen.getInvoice(invoice.id))!.invoice.status).toBe("draft");
      await saveMailSignature(actor, { signature: "Max Mustermann", signatureLogo: false });
      expect(await (await post(key, invoice.id, { senden: true, anhaenge: true })).json()).toMatchObject({ versand: { status: "gesendet" } });
    });
  });

  it("auch unbezahlte Entwürfe nur mit dem Schalter am Token; ohne das Recht bleibt er aus (#1918)", async () => {
    await draft("ebay", "0");
    const offen = (externalId: string) => draft("ebay", externalId, "de", { paymentMethod: "ueberweisung", paidVia: null, paidOn: null, paymentTermDays: 14 });
    const ohne = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);
    const mit = await mcp.createMcpToken(
      { name: "Abo", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay", finalizeUnpaid: true },
      new Date(),
      actor,
    );
    // Ohne das Recht zum Festschreiben bleibt der Schalter nicht am Token hängen
    await mcp.createMcpToken({ name: "Shop", days: 30, scopes: ["rechnungen:entwuerfe"], finalizeUnpaid: true }, new Date(), actor);
    const tokens = await mcp.listMcpTokens(new Date(), actor);
    expect(tokens.map((t) => [t.name, t.finalizeUnpaid]).sort()).toEqual([
      ["Abo", true],
      ["Shop", false],
      ["eBay", false],
    ]);

    // Der Schalter steht als eigenes Ereignis im Änderungsprotokoll, mit dem Konto, das das Token angelegt hat
    const ereignisse = (id: string) => sql`select action, actor from token_events where token_id = ${id} order by id`;
    expect((await ereignisse(mit.id)).map((e) => ({ ...e }))).toEqual([
      { action: "angelegt", actor },
      { action: "unbezahlt-freigegeben", actor },
    ]);
    expect((await ereignisse(ohne.id)).map((e) => ({ ...e }))).toEqual([{ action: "angelegt", actor }]);
    const protokoll = await sql`select actor, new_value->>'action' as action from audit_log
      where table_name = 'token_events' and new_value->>'token_id' = ${mit.id} order by seq`;
    expect(protokoll.map((e) => ({ ...e }))).toEqual([
      { actor, action: "angelegt" },
      { actor, action: "unbezahlt-freigegeben" },
    ]);

    const eins = await offen("1");
    const abgelehnt = await post(ohne.token, eins.id);
    expect(abgelehnt.status).toBe(422);
    expect(await abgelehnt.json()).toMatchObject({ error: { message: expect.stringMatching(/Bereits bezahlt/) } });
    expect((await rechnungen.getInvoice(eins.id))!.invoice.status).toBe("draft");

    const response = await post(mit.token, eins.id);
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    // Offen wie von Hand festgeschrieben: bezahlt ist sie erst mit der Zuordnung im Bankabgleich
    expect(body).toMatchObject({ id: eins.id, status: "final", paymentMethod: "ueberweisung", festgeschrieben: true, open: 1_990, paid: 0 });
    expect(await (await post(mit.token, eins.id)).json()).toMatchObject({ number: body.number, festgeschrieben: false });
    const [audit] = await sql`select actor from audit_log where table_name = 'invoices' and row_id = ${eins.id} order by id desc limit 1`;
    expect(audit!.actor).toBe(`api:${mit.id}:Abo`);
  });

  it("mit senden ohne E-Mail-Adresse 422, und der Entwurf bleibt Entwurf", async () => {
    const ebay = await draft("ebay", "12-1");
    const { token } = await mcp.createMcpToken({ name: "eBay", days: 365, scopes: ["rechnungen:festschreiben"], finalizeSource: "ebay" }, new Date(), actor);
    const response = await post(token, ebay.id, { senden: true });
    expect(response.status).toBe(422);
    expect((await rechnungen.getInvoice(ebay.id))!.invoice.status).toBe("draft");
    expect((await post(token, ebay.id, { senden: "ja" })).status).toBe(400);
  });
});
