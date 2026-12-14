import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { restLautBeleg } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, siegelDokument, testDatabaseUrl } from "../../test-db.ts";

/*
 * Gesamt laut Beleg (#1975, documents.stated_gross): Die E-Rechnung (BT-112) und die KI-Auslesung belegen es vor, in
 * Belegwährung. Es dient nur dem Abgleich mit dem Brutto der Positionen (restLautBeleg); gebucht wird die Summe der
 * Positionen. Am gebuchten Beleg ist es gesperrt und Teil des Siegels; ältere Siegel kennen es nicht
 * (siegel-altbestand.test.ts). Telefonrechnung: 100,00 € netto, 19,00 € Steuer, Gesamt 119,00 €.
 */

const FIXTURES = fileURLToPath(new URL("../../../../../../packages/dokumente/test-fixtures/e-rechnung/", import.meta.url));

const KONTEN = {
  SKR03: { telefon: "4920", vorsteuer: "1576", verbindlichkeiten: "1600" },
  SKR04: { telefon: "6805", vorsteuer: "1406", verbindlichkeiten: "3300" },
} as const;

describe.skipIf(!testDatabaseUrl)("Gesamt laut Beleg (Postgres, #1975)", () => {
  let documents: typeof import("./documents.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04" = "SKR03") {
    await leeren(sql)`truncate document_cancellations, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, exchange_rates, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'soll', ${kontenrahmen}, false)`;
  }

  type Eingabe = Parameters<typeof documents.updateDocument>[2];

  const eingabe = (fall: Partial<Eingabe>) =>
    ({
      supplierName: "Telekom Deutschland GmbH",
      supplierUstId: "",
      invoiceNumber: `TK-${fileSeq}`,
      documentDate: "2026-09-15",
      dueDate: null,
      category: "telefon",
      payment: "bank",
      note: "",
      privateShare: 0,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      ...fall,
    }) as Eingabe;

  async function beleg(fall: Partial<Eingabe>) {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 71]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `gesamt-${fileSeq}.jpg` });
    await documents.updateDocument(actor, id, eingabe(fall));
    return id;
  }

  /** bigint liest postgres.js als Text */
  const gesamt = async (id: string) => {
    const [doc] = await sql<{ stated_gross: string | null }[]>`select stated_gross from documents where id = ${id}`;
    return doc!.stated_gross === null ? null : Number(doc!.stated_gross);
  };

  const problems = (id: string, tx: postgres.Sql | postgres.TransactionSql = sql) =>
    tx<{ tabelle: string; befund: string }[]>`select tabelle, befund from haben_integrity_problems() where zeile = ${id}`;

  it("Migration: bigint, leer erlaubt, ohne Standardwert", async () => {
    const [spalte] = await sql`select data_type, is_nullable, column_default from information_schema.columns
      where table_name = 'documents' and column_name = 'stated_gross'`;
    expect({ ...spalte }).toEqual({ data_type: "bigint", is_nullable: "YES", column_default: null });
  });

  it("E-Rechnung in Fremdwährung: BT-112 in USD, der Rest gegen die Beträge laut Beleg ist 0", async () => {
    await reset();
    const bytes = new Uint8Array(readFileSync(`${FIXTURES}usd-19-xrechnung-cii.xml`));
    const { id } = await documents.uploadDocument(actor, { bytes, filename: "usd.xml" });
    // 119,00 USD laut Rechnung, nicht in Euro umgerechnet
    expect(await gesamt(id)).toBe(11_900);
    // bigint kommt über die Testverbindung als Zahl zurück (#2587)
    const saetze = await sql<{ original_net: number; original_tax: number }[]>`
      select original_net, original_tax from document_amounts where document_id = ${id}`;
    expect(saetze).toEqual([{ original_net: 10_000, original_tax: 1_900 }]);
    expect(
      restLautBeleg(
        11_900,
        saetze.map((s) => ({ net: Number(s.original_net), tax: Number(s.original_tax) })),
      ),
    ).toBe(0);
  });

  it("bisheriges Formular ohne das Feld behält die Vorbelegung; die neue Ansicht setzt und leert es", async () => {
    await reset();
    const id = await beleg({});
    await sql`update documents set stated_gross = 11_900 where id = ${id}`;
    // Das bisherige Formular schickt kein Gesamt: Speichern lässt es stehen
    await documents.updateDocument(actor, id, eingabe({ note: "geändert" }));
    expect(await gesamt(id)).toBe(11_900);
    await documents.updateDocument(actor, id, eingabe({ statedGross: 11_901 }));
    expect(await gesamt(id)).toBe(11_901);
    await documents.updateDocument(actor, id, eingabe({ statedGross: null }));
    expect(await gesamt(id)).toBeNull();
    // Eine falsch erkannte Währung korrigiert: Die gedruckte Zahl bleibt dieselbe, also auch das Gesamt laut Beleg
    await documents.updateDocument(actor, id, eingabe({ statedGross: 11_900 }));
    await documents.updateDocument(
      actor,
      id,
      eingabe({ currency: "USD", amounts: [{ taxRate: 1900, net: 0, tax: 0, originalNet: 10_000, originalTax: 1_900 }] }),
    );
    expect(await gesamt(id)).toBe(11_900);
  });

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    const k = KONTEN[kontenrahmen];
    it(`${kontenrahmen}: gebucht wird die Summe der Positionen, nicht das Gesamt; danach gesperrt und versiegelt`, async () => {
      await reset(kontenrahmen);
      // Ein Cent Rest: Der Beleg bucht trotzdem 119,00 €, das Gesamt laut Beleg ändert keine Buchung
      const id = await beleg({ statedGross: 11_901 });
      await documents.bookDocument(actor, id);
      const journal = await sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.source_type = 'document' and e.source_id = ${id} order by l.account`;
      expect(journal.map((l) => ({ ...l }))).toEqual(
        [
          { account: k.telefon, debit: 10_000, credit: 0 },
          { account: k.vorsteuer, debit: 1_900, credit: 0 },
          { account: k.verbindlichkeiten, debit: 0, credit: 11_900 },
        ].sort((a, b) => a.account.localeCompare(b.account)),
      );
      expect((await sql`select gross from documents where id = ${id}`)[0]!.gross).toBe(11_900);
      expect(await gesamt(id)).toBe(11_901);
      expect(await problems(id)).toEqual([]);

      // Gesperrt wie die übrigen Beträge
      await expect(sql`update documents set stated_gross = 11_900 where id = ${id}`).rejects.toThrow(/festgeschrieben/);
      // Im Siegel: an den Triggern vorbei geändert, meldet die Prüfung den Beleg
      expect(await siegelDokument(sql, "documents", id)).toHaveProperty("stated_gross");
      await sql
        .begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          await tx`update documents set stated_gross = 11_900 where id = ${id}`;
          await tx`set local session_replication_role = origin`;
          expect(await problems(id, tx)).toEqual([{ tabelle: "documents", befund: "Tabellen weichen vom Dokument ab" }]);
          throw new Error("rollback");
        })
        .catch((error: Error) => {
          if (error.message !== "rollback") throw error;
        });
    });
  }

  it("Neuerfassung nach dem Storno übernimmt das Gesamt laut Beleg, ein Duplikat mit neuer Datei nicht", async () => {
    await reset();
    const id = await beleg({ statedGross: 11_900 });
    await documents.bookDocument(actor, id);
    const storno = await import("./cancellation.ts");
    const duplizieren = await import("./duplizieren.ts");
    await storno.cancelDocument(actor, id, { reason: "falscher Lieferant" }, "2026-10-05");
    const neu = await storno.reenterDocument(actor, id);
    expect(await gesamt(neu)).toBe(11_900);
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 9, 9, 71]);
    const kopie = await duplizieren.duplicateDocument(actor, id, { bytes, filename: "kopie.jpg" });
    expect(await gesamt(kopie.id)).toBeNull();
  });
});
