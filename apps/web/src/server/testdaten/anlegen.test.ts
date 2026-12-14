import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as extraction from "../modules/belege/extraction.ts";
import { setupTestDb, testDatabaseUrl } from "../test-db.ts";
import { belegPdf } from "./beleg-pdf.ts";

// Wie mit eingerichtetem KI-Dienst: Die Testdaten dürfen ihn nicht aufrufen
vi.mock("../modules/belege/extraction.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../modules/belege/extraction.ts")>()),
  extractionAvailable: () => true,
  extractDocument: vi.fn(async () => {
    throw new Error("KI-Auslesung in den Testdaten");
  }),
}));

// `bun run dev:daten` (docs/entwicklung.md, Testdaten): jede Editorseite hat danach etwas zu zeigen
describe.skipIf(!testDatabaseUrl)("Testdaten für den Dev-Server (Postgres)", () => {
  let sql: postgres.Sql;
  let anlegen: typeof import("./anlegen.ts");

  beforeAll(async () => {
    sql = await setupTestDb({ freshDb: true });
    anlegen = await import("./anlegen.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("legt Konto, Firma und je Belegeditor Daten an, über die Module samt Buchungen", async () => {
    const angelegt = await anlegen.testdatenAnlegen();
    // Die Belege kommen mit ihren Feldern, ein eingerichteter KI-Dienst liest nichts aus
    expect(vi.mocked(extraction.extractDocument)).not.toHaveBeenCalled();
    expect(angelegt).toMatchObject({ Rechnungen: 4, Mahnungen: 1, Angebote: 2, Lieferscheine: 2, Belege: 3, Bankumsätze: 3 });

    const [konto] = await sql`select u.email, u.role from "user" u`;
    expect(konto).toEqual({ email: anlegen.TESTZUGANG.email, role: "inhaber" });
    const [firma] = await sql`select name, kontenrahmen, firmendaten_gespeichert_at is not null as gespeichert from company`;
    expect(firma).toEqual({ name: "Mustermann IT · Max Mustermann", kontenrahmen: "SKR03", gespeichert: true });

    const rechnungen = await sql`select status, number, due_date < current_date as ueberfaellig from invoices order by issue_date`;
    expect(rechnungen.map((r) => r.status)).toEqual(["final", "final", "final", "draft"]);
    expect(rechnungen.filter((r) => r.ueberfaellig && r.status === "final")).toHaveLength(2);
    expect(await sql`select level from dunnings`).toEqual([{ level: 1 }]);

    expect((await sql`select status from quotes order by status`).map((q) => q.status)).toEqual(["draft", "final"]);
    expect(await sql`select count(*)::int as n from order_confirmations`).toEqual([{ n: 1 }]);
    expect(await sql`select count(*)::int as n from delivery_notes`).toEqual([{ n: 1 }]);
    expect(await sql`select count(*)::int as n from delivery_note_drafts`).toEqual([{ n: 1 }]);
    expect(await sql`select mode from recurring_invoices`).toEqual([{ mode: "entwurf" }]);

    expect(await sql`select status, filename from documents order by filename`).toEqual([
      { status: "gebucht", filename: "funknetz-mf-0815.pdf" },
      { status: "neu", filename: "mietvertrag.pdf" },
      { status: "neu", filename: "schmidt-bs-2291.pdf" },
    ]);
    expect(await sql`select name from recurring_documents`).toEqual([{ name: "Büromiete Hafenstraße" }]);

    // Die bezahlte Rechnung ist zugeordnet, die Ausgänge warten auf den Abgleich
    const umsaetze = await sql`
      select t.counterparty_name, exists (select 1 from allocations a where a.transaction_id = t.id and a.invoice_id is not null) as zugeordnet
      from bank_transactions t order by t.counterparty_name`;
    expect(umsaetze).toEqual([
      { counterparty_name: "Funknetz Mobil GmbH", zugeordnet: false },
      { counterparty_name: "Hafen Immobilien GmbH", zugeordnet: false },
      { counterparty_name: "Rheinpixel GmbH", zugeordnet: true },
    ]);
    // Über die Module, nicht an ihnen vorbei: Festschreiben und Buchen stehen im Journal
    const [journal] = await sql`select count(*)::int as n from journal_entries`;
    expect(journal!.n).toBeGreaterThanOrEqual(5);
  }, 60_000);

  it("lässt eine Datenbank mit Konto unberührt", async () => {
    await expect(anlegen.testdatenAnlegen()).rejects.toThrow("schon ein Konto");
    expect(await sql`select count(*)::int as n from "user"`).toEqual([{ n: 1 }]);
  });
});

describe("belegPdf", () => {
  it("baut ein PDF mit stimmender Querverweistabelle", () => {
    const pdf = Buffer.from(belegPdf(["Gesamt 45,90 €", "Bürobedarf (Ordner)"])).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4\n")).toBe(true);
    const offsets = [...pdf.matchAll(/^(\d{10}) 00000 n $/gm)].map(([, offset]) => Number(offset));
    expect(offsets.map((offset) => pdf.slice(offset, offset + 7))).toEqual(["1 0 obj", "2 0 obj", "3 0 obj", "4 0 obj", "5 0 obj"]);
    expect(Number(pdf.match(/startxref\n(\d+)/)?.[1])).toBe(pdf.indexOf("xref\n"));
    // € als Byte 0x80 in WinAnsiEncoding, Klammern maskiert
    expect(pdf).toContain("(Gesamt 45,90 \\200) '");
    expect(pdf).toContain("(Bürobedarf \\(Ordner\\)) '");
  });
});
