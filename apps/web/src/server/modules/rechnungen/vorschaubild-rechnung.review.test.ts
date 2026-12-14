import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeseAnfrage } from "../../lese-route.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

vi.mock("../../rollen.ts", () => ({ pruefeZugriff: async () => ({ role: "inhaber" }) }));
// Statt des Bildes gibt die Umwandlung das PDF zurück, das sie bekommt: So zeigt die Antwort, welche Datei sie gelesen hat
vi.mock("../belege/index.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../belege/index.ts")>()),
  vorschaubild: async (_schluessel: string, laden: () => Promise<Uint8Array>) => laden(),
}));

/*
 * TDD-Review zu #2897 (Gegenprobe): Das Vorschaubild einer festgeschriebenen Rechnung (/api/vorschaubild/rechnung/<id>)
 * entsteht aus ihrem PDF, seit #2835 aus dem Dokumentenspeicher. Zu dieser Route gab es keinen Test.
 */
describe.skipIf(!testDatabaseUrl)("Vorschaubild einer Rechnung aus dem Dokumentenspeicher (Postgres, #2835)", () => {
  let sql: postgres.Sql;
  let invoices: typeof import("./index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let storage: typeof import("../../storage.ts");
  let contactId: string;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    storage = await import("../../storage.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate journal_lines, journal_entries, invoice_lines, invoices, recurring_invoices, invoice_number_counters,
      contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    const contact = await stammdaten.createContact(actor, {
      kundennummer: "10001",
      name: "Nordwerk Software GmbH",
      strasse: "Hafenstraße 5",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "rechnung@nordwerk.example",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    contactId = contact.id;
  });

  it("liefert das Bild einer neu festgeschriebenen Rechnung aus ihrem PDF im Dokumentenspeicher", async () => {
    const draft = await invoices.createDraft(actor, {
      contactId,
      issueDate: "2026-09-01",
      serviceFrom: null,
      serviceTo: null,
      paymentTermDays: 14,
      format: "zugferd",
      note: "",
      lines: [{ description: "Beratung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 }],
    });
    const final = await invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand);
    expect(final.pdf).toBeNull();

    const { Route } = await import("../../../routes/api/vorschaubild/$art.$id.ts");
    const { handlers } = Route.options.server as { handlers: { GET: (args: LeseAnfrage<"art" | "id">) => Promise<Response> } };
    const response = await handlers.GET({
      request: new Request(`http://localhost/api/vorschaubild/rechnung/${final.id}`),
      params: { art: "rechnung", id: final.id },
    });
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).equals(await storage.loadFile(final.pdfSha256!))).toBe(true);
  });
});
