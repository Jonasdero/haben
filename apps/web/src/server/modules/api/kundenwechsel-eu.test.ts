import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/** Kundenwechsel über die API: Die Antwort zum Privatkunden im EU-Ausland (#3656) gilt dem bisherigen Kunden, wie im Editor */
describe.skipIf(!testDatabaseUrl)("API PATCH: Antwort zum Privatkunden im EU-Ausland (#3656)", () => {
  let api: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let token: string;
  let wien: string;
  let lyon: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Testinhaber', 'inhaber@example.de', 'inhaber')`;
    api = await import("./index.ts");
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
  });
  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate mcp_calls, mcp_tokens, quote_lines, quotes, quote_number_counters, journal_lines, journal_entries, invoice_lines, invoice_taxes, invoices, invoice_number_counters,
      contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, ust_id, bundesland, iban)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000')`;
    const { CONTACT_DEFAULTS } = await import("./contacts-schemas.ts");
    const { createContact } = await import("../stammdaten/index.ts");
    wien = (await createContact(actor, { ...CONTACT_DEFAULTS, name: "Leopold Beispiel", plz: "1010", ort: "Wien", land: "AT" })).id;
    lyon = (await createContact(actor, { ...CONTACT_DEFAULTS, name: "Camille Exemple", plz: "69002", ort: "Lyon", land: "FR" })).id;
    const { createMcpToken, setMcpEnabled } = await import("../mcp/index.ts");
    await setMcpEnabled(actor, true);
    token = (await createMcpToken({ name: "Shop", days: 30, scopes: ["rechnungen:entwuerfe", "angebote:entwuerfe"] }, new Date(), actor)).token;
  });

  async function senden(method: "POST" | "PATCH", pfad: string, body: Record<string, unknown>) {
    const response = await api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1/${pfad}`, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }),
    );
    const text = await response.text();
    expect(response.status, text).toBe(method === "POST" ? 201 : 200);
    return JSON.parse(text) as { id: string };
  }

  const ohneAntwort = { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: true };
  const taxDetails = { ...ohneAntwort, euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" } };
  const angaben = async (id: string, tabelle: "invoices" | "quotes" = "invoices") =>
    (await sql`select tax_details from ${sql(tabelle)} where id = ${id}`)[0]!.tax_details;
  const lines = [{ description: "Vorlagenpaket", quantity: 1000, unit: "Stk.", unitPrice: 10_000, taxRate: 1900 }];

  it("verwirft die Antwort beim neuen Kunden und behält sie beim selben; eine mitgeschickte gilt", async () => {
    const { id } = await senden("POST", "rechnungen", { contactId: wien, lines, taxDetails });
    await senden("PATCH", `rechnungen/${id}`, { contactId: wien, note: "Danke" });
    expect(await angaben(id)).toEqual(taxDetails);
    await senden("PATCH", `rechnungen/${id}`, { contactId: lyon });
    expect(await angaben(id)).toEqual(ohneAntwort);
    await senden("PATCH", `rechnungen/${id}`, { contactId: wien, taxDetails });
    expect(await angaben(id)).toEqual(taxDetails);
  });

  it("verwirft sie ebenso im Angebot; die Rechnung daraus ist ungeklärt", async () => {
    const { id } = await senden("POST", "angebote", { contactId: wien, lines, taxDetails });
    await senden("PATCH", `angebote/${id}`, { contactId: lyon });
    expect(await angaben(id, "quotes")).toEqual(ohneAntwort);
    const rechnungen = await import("../rechnungen/index.ts");
    await rechnungen.finalizeQuote(actor, id);
    const rechnung = await rechnungen.quoteToInvoice(actor, id, "2026-09-20");
    await rechnungen.finalizeInvoice(actor, rechnung.id, kleinunternehmerStand);
    expect((await rechnungen.euSchwellenStand(2026)).laufend).toEqual({ schwelle: 0, ohne_schwelle: 0, ungeklaert: 10_000 });
  });
});
