import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("REST-API GET /ist-kosten (Postgres, #1957)", () => {
  const actor = "ist-kosten-test";
  let sql: postgres.Sql;

  beforeAll(async () => {
    sql = await setupTestDb();
    await sql`insert into "user" (id, name, email, role) values (${actor}, 'Test', 'ist-kosten@example.test', 'inhaber')`;
    await sql`insert into company (id, name, versteuerung, kontenrahmen, bundesland)
      values (1, 'Musterbetrieb', 'ist', 'SKR03', 'NI')`;
    await (await import("../mcp/index.ts")).setMcpEnabled(actor, true);
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function token(scopes: import("../mcp/index.ts").TokenScope[]) {
    const { createMcpToken } = await import("../mcp/index.ts");
    return (await createMcpToken({ name: "Projektkosten", days: 30, scopes }, new Date(), actor)).token;
  }

  async function get(path: string, value: string, method = "GET") {
    const { handleApiRequest } = await import("./index.ts");
    return handleApiRequest(new Request(`http://localhost:3000/api/v1${path}`, { method, headers: { Authorization: `Bearer ${value}` } }));
  }

  it("verknüpft gebuchte Abschreibungen mit dem Eingangsbeleg der Anlage", async () => {
    const { uploadDocument, updateDocument, bookDocument } = await import("../belege/documents.ts");
    const { bookDepreciation } = await import("../buchhaltung/assets.ts");
    const { mitKontierung } = await import("../belege/test-kontierung.ts");
    const { istKostenSchema } = await import("./ist-kosten.ts");
    const { id } = await uploadDocument(actor, {
      filename: "anlage.jpg",
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 8]),
    });
    await updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Werkzeughandel",
        supplierUstId: "",
        invoiceNumber: "A-1957",
        documentDate: "2025-01-08",
        dueDate: null,
        note: "",
        payment: "bank",
        category: "anlage",
        amounts: [{ taxRate: 1900, net: 120_000, tax: 22_800 }],
        asset: { name: "Drehbank", kind: "sonstiges", method: "linear", usefulLifeMonths: 24 },
      }),
    );
    await bookDocument(actor, id);
    await bookDepreciation(actor, 2025, "2026-12-01");
    const antwort = await get("/ist-kosten?from=2025-01-01&to=2025-12-31", await token(["ist-kosten:lesen"]));
    expect(antwort.status).toBe(200);
    const { data } = istKostenSchema.parse(await antwort.json());
    expect(data).toMatchObject([{ documentId: id, amount: 60_000, currency: "EUR" }]);
  });

  it("verlangt ein eigenes Leserecht und gibt damit weder Belege noch Schreibzugriff frei", async () => {
    expect((await get("/ist-kosten", await token(["belege:lesen"]))).status).toBe(403);
    const lesen = await token(["ist-kosten:lesen"]);
    expect((await get("/ist-kosten", lesen)).status).toBe(200);
    expect((await get(`/belege/${crypto.randomUUID()}`, lesen)).status).toBe(403);
    expect((await get("/ist-kosten", lesen, "POST")).status).toBe(405);
    expect((await get("/ist-kosten?from=2026-03-01&to=2026-02-01", lesen)).status).toBe(400);
    expect((await get("/ist-kosten?after=ungültig", lesen)).status).toBe(400);
    expect((await get("/ist-kosten?from=0000-01-01", lesen)).status).toBe(400);
  });

  it("liest Aufteilung, Storno und Neuzuordnung wie im Bericht und zählt Teilzahlungen nicht erneut", async () => {
    const bank = await import("../bank/index.ts");
    const { uploadDocument, updateDocument, bookDocument } = await import("../belege/documents.ts");
    const { cancelDocument, reenterDocument } = await import("../belege/cancellation.ts");
    const { createCostCenter } = await import("../kostenstellen/index.ts");
    const { kostenstellenBericht } = await import("../auswertungen/index.ts");
    const a = await createCostCenter(actor, { dimension: "kost1", code: "A", name: "Projekt A" });
    const b = await createCostCenter(actor, { dimension: "kost1", code: "B", name: "Projekt B" });
    const nord = await createCostCenter(actor, { dimension: "kost2", code: "NORD", name: "Nord" });
    const { id } = await uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 7]), filename: "aufgeteilt.jpg" });
    const beleg = {
      supplierName: "Materialhandel Beispiel",
      supplierUstId: "",
      invoiceNumber: "1957",
      documentDate: "2026-01-08",
      dueDate: null,
      note: "",
      payment: "bank" as const,
      amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
    };
    await updateDocument(actor, id, {
      ...beleg,
      positions: [
        { category: "buero", taxRate: 1900, net: 6_000, kost1Id: a, kost2Id: nord },
        { category: "buero", taxRate: 1900, net: 4_000 },
      ],
    });
    await bookDocument(actor, id);
    const konto = await bank.createAccount(actor, { name: "Testkonto", iban: "DE89370400440532013000" });
    const { transactionId } = await bank.umsatzEintragen(actor, {
      id: crypto.randomUUID(),
      bankAccountId: konto.id,
      bookingDate: "2026-01-20",
      counterpartyName: "Materialhandel Beispiel",
      amount: -5_950,
    });
    await bank.allocate(actor, { kind: "document", transactionId, documentId: id, amount: -5_950 });
    const [allocation] = await sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;

    const { istKostenSchema } = await import("./ist-kosten.ts");
    const lesen = await token(["ist-kosten:lesen"]);
    async function seite(query = "") {
      const response = await get(`/ist-kosten?${query}`, lesen);
      expect(response.status).toBe(200);
      return istKostenSchema.parse(await response.json());
    }
    const januar = "from=2026-01-08&to=2026-01-08";
    const original = (await seite(januar)).data;
    expect(original).toHaveLength(2);
    expect((await seite("from=2026-01-01&to=9999-12-31")).data).toEqual(original);
    expect(original).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ documentId: id, amount: 6_000, costCenters: { kost1: "A", kost2: "NORD" }, currency: "EUR", bookingDate: "2026-01-08" }),
        expect.objectContaining({ documentId: id, amount: 4_000, costCenters: { kost1: null, kost2: null } }),
      ]),
    );
    expect((await seite(`${januar}&kost1=&limit=1`)).data.map((z) => z.amount)).toEqual([4_000]);
    expect((await seite(`${januar}&kost1=A&kost2=NORD`)).data.map((z) => z.amount)).toEqual([6_000]);
    const erste = await seite(`${januar}&limit=1`);
    expect(erste.nextCursor).not.toBeNull();
    const zweite = await seite(`${januar}&limit=1&after=${erste.nextCursor}`);
    expect([...erste.data, ...zweite.data]).toEqual(original);
    expect(zweite.nextCursor).toBeNull();

    await bank.reverseAllocation(actor, allocation!.id, "2026-02-02");
    await sql`insert into vat_returns (year, month, status, source, sent_at, locked_at) values (2026, 1, 'sent', 'manuell', now(), now())`;
    await cancelDocument(actor, id, {}, "2026-02-03");
    const neu = await reenterDocument(actor, id);
    await updateDocument(actor, neu, { ...beleg, documentDate: "2026-02-05", positions: [{ category: "buero", taxRate: 1900, net: 10_000, kost1Id: b }] });
    await bookDocument(actor, neu);
    const februar = (await seite("from=2026-02-01&to=2026-02-28")).data;
    expect(februar).toHaveLength(3);
    expect(februar).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          documentId: id,
          bookingDate: "2026-02-03",
          amount: -6_000,
          reversesEntryId: original[0]!.entryId,
          costCenters: { kost1: "A", kost2: "NORD" },
        }),
        expect.objectContaining({ documentId: id, bookingDate: "2026-02-03", amount: -4_000, reversesEntryId: original[0]!.entryId }),
        expect.objectContaining({
          documentId: neu,
          bookingDate: "2026-02-05",
          amount: 10_000,
          replacesDocumentId: id,
          costCenters: { kost1: "B", kost2: null },
        }),
      ]),
    );
    const bericht = await kostenstellenBericht({ von: "2026-02-01", bis: "2026-02-28", seite: "alle" });
    for (const gruppe of bericht.gruppen) {
      expect(
        februar.filter((z) => z.costCenters.kost1 === gruppe.kost1 && z.costCenters.kost2 === gruppe.kost2).reduce((summe, z) => summe + z.amount, 0),
      ).toBe(gruppe.betrag);
    }
    expect((await seite(januar)).data).toEqual(original);
  }, 30_000);
});
