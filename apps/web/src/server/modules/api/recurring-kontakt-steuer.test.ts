import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/* Neue Vorlage über die REST-API an einen Kunden mit Umsatzsteuer-Vorgabe (#2512): Behandlung, Vorschrift und Hinweis kommen vom Kunden */

describe.skipIf(!testDatabaseUrl)("REST: neue Vorlage mit Umsatzsteuer des Kunden (Postgres, #2512)", () => {
  type Scope = import("../mcp/index.ts").TokenScope;
  let api: typeof import("./index.ts");
  let mcp: typeof import("../mcp/index.ts");
  let mcpServer: typeof import("../mcp/server.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let token: string;
  let contactId: string;

  const line = { description: "Trockenbau", quantity: 1000, unit: "Std.", unitPrice: 6_000, taxRate: 1900 };

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber')`;
    api = await import("./index.ts");
    mcp = await import("../mcp/index.ts");
    mcpServer = await import("../mcp/server.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    mcpServer.resetRateLimitForTests();
    await leeren(
      sql,
    )`truncate mcp_calls, mcp_tokens, recurring_invoices, quote_lines, quotes, invoice_lines, invoices, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, iban, bic, bank, payment_term_days)
      values (1, 'Testfirma', 'Musterstraße 1', '72072', 'Tübingen', 'rechnung@example.com', '86/123/45678', 'BW',
              'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank', 14)`;
    await mcp.setMcpEnabled(actor, true);
    const scopes: Scope[] = ["kontakte:lesen", "kontakte:schreiben", "rechnungen:entwuerfe", "angebote:entwuerfe", "rechnungen:vorlagen-anlegen"];
    token = (await mcp.createMcpToken({ name: "Steuer", days: 30, scopes }, new Date(), actor)).token;
    const contact = await call("POST", "/kontakte", { name: "Bauträger Beispiel GmbH", taxTreatment: "steuerfrei", taxExemption: { number: "21" } });
    expect(contact.status).toBe(201);
    contactId = contact.body.id;
  });

  async function call(method: string, path: string, body?: object) {
    const response = await api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    return { status: response.status, body: response.status === 204 ? null : await response.json() };
  }

  it("eine neue Vorlage an einen Kunden mit „steuerfrei“ übernimmt Vorschrift und Hinweis", async () => {
    const created = await call("POST", "/rechnungen/wiederkehrend", {
      name: "Nachhilfe",
      contactId,
      nextDate: "2027-01-31",
      recurrence: "P1M",
      lines: [{ ...line, unit: "Psch." }],
    });
    expect(created.status).toBe(201);
    const [row] = await sql`select tax_treatment, tax_details, exemption_reason from recurring_invoices where id = ${created.body.id}`;
    expect(row).toMatchObject({ tax_treatment: "steuerfrei", tax_details: expect.objectContaining({ exemption: { number: "21" } }) });
    expect(row!.exemption_reason).toMatch(/§ 4 Nr\. 21/);
  });
});
