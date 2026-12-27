import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { DocumentInput } from "../belege/beleg-schema.ts";

// Die KI liest nichts aus: Die Belege füllt der Test wie die Oberfläche
vi.mock("../belege/extraction.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../belege/extraction.ts")>()),
  extractionAvailable: () => false,
}));

/*
 * Angaben zur Bewirtung (#4055) über REST-API und KI-Assistent: nur lesen. Die Vorschau nennt vor dem Buchen, was fehlt, und
 * ein PATCH am Beleg lässt sie stehen. Der KI-Assistent bekommt statt der Namen nur die Zahl der Teilnehmer.
 */
describe.skipIf(!testDatabaseUrl)("REST-API und KI-Assistent: Angaben zur Bewirtung (Postgres, #4055)", () => {
  let api: typeof import("./index.ts");
  let apiDocuments: typeof import("./documents.ts");
  let mcp: typeof import("../mcp/index.ts");
  let werkzeuge: typeof import("../mcp/belege.ts");
  let belege: typeof import("../belege/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let marker = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user"(id,name,email,role) values (${actor}, 'Max Mustermann', 'inhaber@example.de', 'inhaber') on conflict do nothing`;
    api = await import("./index.ts");
    apiDocuments = await import("./documents.ts");
    mcp = await import("../mcp/index.ts");
    werkzeuge = await import("../mcp/belege.ts");
    belege = await import("../belege/index.ts");
  }, 30_000);

  afterAll(async () => {
    await apiDocuments?.drainDocumentBackgroundForTests();
    await sql?.end();
  });

  beforeEach(async () => {
    await apiDocuments.drainDocumentBackgroundForTests();
    await leeren(
      sql,
    )`truncate mcp_calls, mcp_tokens, audit_log, audit_chain, seals, document_hospitality, document_splits, document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03')`;
  });

  async function senden(method: string, path: string, body?: unknown) {
    await mcp.setMcpEnabled(actor, true);
    const { token } = await mcp.createMcpToken({ name: "Agent", days: 30, scopes: ["belege:bearbeiten", "belege:buchen"] }, new Date(), actor);
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const response = await api.handleApiRequest(
      new Request(`http://localhost:3000/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    );
    return { status: response.status, json: (await response.json()) as Record<string, unknown> };
  }

  async function beleg(category = "bewirtung") {
    marker++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 4, 0, 5, 5, marker]);
    const { id } = await belege.uploadDocument(actor, { bytes, filename: `beleg-${marker}.jpg` });
    await belege.updateDocument(actor, id, {
      supplierName: "Gasthaus Zur Linde",
      supplierUstId: "",
      invoiceNumber: `2026-${marker}`,
      documentDate: "2026-09-10",
      dueDate: null,
      payment: "bank",
      note: "",
      amounts: [],
      positions: [{ category, taxRate: 1900, net: 7_000, description: "Speisen" }],
    } as unknown as DocumentInput);
    return id;
  }

  const ANGABEN = {
    occasion: "Abstimmung zum Relaunch der Website",
    participants: ["Max Mustermann", "Erika Beispiel, Beispiel GmbH"],
    place: "Gasthaus Zur Linde",
    day: "2026-09-10",
  };
  const bestaetigen = async (id: string) => {
    const version = (await belege.getDocument(id))!.document.updatedAt.toISOString();
    await belege.confirmHospitality(actor, id, { ...ANGABEN, version, gesehen: null });
  };

  it("liefert die Angaben mit dem Zeitpunkt der Bestätigung, und ein PATCH lässt sie stehen", async () => {
    const id = await beleg();
    expect((await senden("GET", `/belege/${id}`)).json.hospitality).toBeNull();
    await bestaetigen(id);
    const { json } = await senden("GET", `/belege/${id}`);
    expect(json.hospitality).toEqual({ ...ANGABEN, confirmedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/) });

    const geaendert = await senden("PATCH", `/belege/${id}`, { version: json.version, note: "Danke" });
    expect(geaendert.json.hospitality).toEqual(json.hospitality);
    // Ein anderer Betrag als der bestätigte: Die Angaben bleiben, die Bestätigung gilt nicht mehr
    const teurer = await senden("PATCH", `/belege/${id}`, {
      version: geaendert.json.version,
      lines: [{ category: "bewirtung", description: "Speisen", taxRate: 1900, net: 8_000 }],
    });
    expect(teurer.json.hospitality).toEqual({ ...ANGABEN, confirmedAt: null });
  });

  it("nennt in der Buchungsvorschau, was fehlt, ohne das Buchen aufzuhalten", async () => {
    const id = await beleg();
    const offen = await senden("GET", `/belege/${id}/buchungsvorschau`);
    expect(offen.json).toMatchObject({ problem: null, hospitalityNotice: "Zur Bewirtung fehlen noch Anlass, Teilnehmer, Ort und Tag." });
    await bestaetigen(id);
    expect((await senden("GET", `/belege/${id}/buchungsvorschau`)).json).toMatchObject({ problem: null, hospitalityNotice: null });
    expect((await senden("GET", `/belege/${await beleg("software")}/buchungsvorschau`)).json).toMatchObject({ problem: null, hospitalityNotice: null });
  });

  it("nennt dem KI-Assistenten Anlass, Ort und Tag, aber keine Namen", async () => {
    const id = await beleg();
    const lesen = () => werkzeuge.beleg({ id }, (path: string) => path, "2026-09-20");
    expect((await lesen()).bewirtung).toMatchObject({ anlass: null, teilnehmerzahl: 0, bestaetigtAm: null, hinweis: expect.stringContaining("fehlen noch") });
    await bestaetigen(id);
    const beleg1 = await lesen();
    expect(beleg1.bewirtung).toEqual({
      anlass: ANGABEN.occasion,
      ort: ANGABEN.place,
      tag: ANGABEN.day,
      teilnehmerzahl: 2,
      bestaetigtAm: expect.any(String),
      hinweis: null,
    });
    expect(JSON.stringify(beleg1)).not.toContain("Erika");
    const id2 = await beleg("software");
    expect((await werkzeuge.beleg({ id: id2 }, (path: string) => path, "2026-09-20")).bewirtung).toBeNull();
  });
});
