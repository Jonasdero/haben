import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfOf } from "../../test-erzeugtes-pdf.ts";

/* PDF festgeschriebener Rechnungen und Angebote über die REST-API (#2427) */

describe.skipIf(!testDatabaseUrl)("REST-API GET /rechnungen/{id}/pdf und /angebote/{id}/pdf (Postgres, #2427)", () => {
  type Scope = import("../mcp/index.ts").TokenScope;
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let mcpServer: typeof import("../mcp/server.ts");
  let rechnungen: typeof import("../rechnungen/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let contactId: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber') on conflict do nothing`;
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
    mcpServer = await import("../mcp/server.ts");
    rechnungen = await import("../rechnungen/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    mcpServer.resetRateLimitForTests();
    await leeren(sql)`truncate mcp_calls, mcp_tokens, mail_log, journal_lines, journal_entries, quote_choices, quote_lines, quotes,
      quote_number_counters, invoice_lines, invoice_taxes, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 21)`;
    await mcp.setMcpEnabled(actor, true);
    contactId = (
      await stammdaten.createContact(actor, {
        kundennummer: "10001",
        name: "Händler GmbH",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "einkauf@haendler.example",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: "zugferd",
      })
    ).id;
  }, 30_000);

  async function token(scopes: Scope[], finalizeSource?: string) {
    return (await mcp.createMcpToken({ name: "Shop", days: 30, scopes, ...(finalizeSource ? { finalizeSource } : {}) }, new Date(), actor)).token;
  }

  const get = (tokenValue: string, path: string) =>
    api.handleApiRequest(new Request(`http://localhost:3000/api/v1${path}`, { headers: { Authorization: `Bearer ${tokenValue}` } }));

  async function invoiceDraft(language: "de" | "en" = "de", externalId = "A-1") {
    const input = rechnungen.draftSchema.parse({
      contactId,
      issueDate: "2026-09-01",
      serviceFrom: "2026-09-01",
      serviceTo: null,
      paymentTermDays: 0,
      paymentMethod: "bereits_bezahlt",
      paidVia: "Shop",
      paidOn: "2026-09-01",
      format: "zugferd",
      language,
      note: "",
      taxTreatment: "regulaer",
      priceMode: "brutto",
      lines: [{ description: "Webhosting September", quantity: 1000, unit: "Monat", unitPrice: 1_190, taxRate: 1900 }],
    });
    return (await rechnungen.createDraftForReference(actor, input, { externalSource: "shop", externalId })).invoice;
  }

  /** Festschreiben wie ein Shop: über die API mit dem Recht für die Quelle */
  async function finalInvoice(language: "de" | "en" = "de", externalId = "A-1") {
    const draft = await invoiceDraft(language, externalId);
    const response = await api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1/rechnungen/${draft.id}/festschreiben`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token(["rechnungen:festschreiben"], "shop")}` },
        body: "{}",
      }),
    );
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(200);
    return body as { id: string; number: string };
  }

  async function expectPdf(response: Response, filename: string) {
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(`attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    return bytes;
  }

  it("liefert das beim Festschreiben gespeicherte PDF der Rechnung, mit dem Namen wie im Anhang der E-Mail", async () => {
    const invoice = await finalInvoice();
    const bytes = await expectPdf(await get(await token(["rechnungen:lesen"]), `/rechnungen/${invoice.id}/pdf`), `Rechnung-${invoice.number}.pdf`);
    const [stored] = await sql<{ pdf: Uint8Array | null; pdfSha256: string }[]>`select pdf, pdf_sha256 as "pdfSha256" from invoices where id = ${invoice.id}`;
    expect(Buffer.from(bytes).equals(await pdfOf(stored!))).toBe(true);
    // Das Recht für Entwürfe schließt Lesen ein
    expect((await get(await token(["rechnungen:entwuerfe"]), `/rechnungen/${invoice.id}/pdf`)).status).toBe(200);
    // Englische Rechnung nutzt invoiceFilename() wie der E-Mail-Anhang
    const enInvoice = await finalInvoice("en", "A-2");
    await expectPdf(await get(await token(["rechnungen:lesen"]), `/rechnungen/${enInvoice.id}/pdf`), `Invoice-${enInvoice.number}.pdf`);
  });

  it("Entwurf 409, unbekannte Rechnung 404, ohne Recht 403", async () => {
    const draft = await invoiceDraft();
    const lesen = await token(["rechnungen:lesen"]);
    const entwurf = await get(lesen, `/rechnungen/${draft.id}/pdf`);
    expect(entwurf.status).toBe(409);
    expect(await entwurf.json()).toMatchObject({ error: { code: "conflict", message: expect.stringMatching(/Entwurf/) } });
    expect((await get(lesen, "/rechnungen/00000000-0000-4000-8000-000000000000/pdf")).status).toBe(404);
    expect((await get(await token(["angebote:lesen"]), `/rechnungen/${draft.id}/pdf`)).status).toBe(403);
  });

  it("liefert das PDF eines festgeschriebenen Angebots, für einen Entwurf 409", async () => {
    const created = await rechnungen.createQuoteDraft(actor, {
      contactId,
      issueDate: "2026-10-01",
      validUntil: "2099-12-31",
      serviceFrom: null,
      serviceTo: null,
      note: "",
      lines: [{ description: "Website-Relaunch", quantity: 1000, unit: "Psch.", unitPrice: 250_000, taxRate: 1900 }],
    });
    const lesen = await token(["angebote:lesen"]);
    expect((await get(lesen, `/angebote/${created.id}/pdf`)).status).toBe(409);

    const final = await rechnungen.finalizeQuote(actor, created.id);
    await expectPdf(await get(lesen, `/angebote/${final.id}/pdf`), `Angebot-${final.number}.pdf`);
    expect((await get(await token(["rechnungen:lesen"]), `/angebote/${final.id}/pdf`)).status).toBe(403);
    expect((await get(lesen, "/angebote/00000000-0000-4000-8000-000000000000/pdf")).status).toBe(404);
  });
});
