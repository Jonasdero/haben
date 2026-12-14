import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, siegelDokument, testDatabaseUrl } from "../../test-db.ts";

/*
 * Verweis eines Privatanteils auf seine Ausgangsposition (#1975, document_splits.parent_id): Die Belegansicht zeigt
 * den Anteil als Unterzeile seiner Position. Gespeichert bleibt der Betrag, der Verweis ordnet ihn nur zu; nach dem
 * Neuladen muss er wieder auf dieselbe Position zeigen, auch nach dem Buchen. Telefonrechnung: 100,00 € netto, 19,00 €
 * Steuer, 40 % privat. Geprüft werden Speichern und Laden, die Regeln in der Datenbank, das Siegel und die Dauerbelege,
 * in SKR03 und SKR04.
 */

const KONTEN = {
  SKR03: { telefon: "4920", entnahme: "1800", vorsteuer: "1576", verbindlichkeiten: "1600" },
  SKR04: { telefon: "6805", entnahme: "2100", vorsteuer: "1406", verbindlichkeiten: "3300" },
} as const;

describe.skipIf(!testDatabaseUrl)("Privatanteil mit Verweis auf seine Position (Postgres)", () => {
  let documents: typeof import("./documents.ts");
  let positionen: typeof import("./positionen.ts");
  let lauf: typeof import("./dauerbelege-lauf.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    positionen = await import("./positionen.ts");
    lauf = await import("./dauerbelege-lauf.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04" = "SKR03") {
    await leeren(sql)`truncate document_cancellations, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, recurring_documents, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'soll', ${kontenrahmen}, false)`;
  }

  type Eingabe = Parameters<typeof documents.updateDocument>[2];

  /** Die Eingabe des Formulars für die Telefonrechnung, mit den Angaben des Falls */
  const eingabe = (fall: Partial<Eingabe>) =>
    ({
      supplierName: "Telekom Deutschland GmbH",
      supplierUstId: "",
      invoiceNumber: `TK-${fileSeq}`,
      documentDate: "2026-09-15",
      dueDate: null,
      category: null,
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
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 73]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `abgespalten-${fileSeq}.jpg` });
    await documents.updateDocument(actor, id, eingabe(fall));
    return id;
  }

  /** Die Positionen, wie die Ansicht sie nach dem Neuladen bekommt */
  const geladen = async (id: string) =>
    (await documents.getDocument(id))!.positionen.map(({ position, category, net, tax, parentId }) => ({ position, category, net, tax, parentId }));

  /** Gespeicherte Zeilen: Verweis auf die Kennung der Ausgangsposition */
  const zeilen = (id: string) =>
    sql<{ id: string; position: number; category: string; parent_id: string | null }[]>`
      select id, position, category, parent_id from document_splits where document_id = ${id} order by position`;

  /** Befunde der Prüfung zu diesem Beleg; frühere Fälle hinterlassen Siegel ohne Datensatz */
  const problems = (id: string, tx: postgres.Sql | postgres.TransactionSql = sql) =>
    tx<{ tabelle: string; befund: string }[]>`select tabelle, befund from haben_integrity_problems() where zeile = ${id}`;

  it("Migration: Spalte leer erlaubt, Fremdschlüssel leert den Verweis beim Löschen, eindeutig je Position", async () => {
    const [spalte] = await sql`select is_nullable, column_default from information_schema.columns
      where table_name = 'document_splits' and column_name = 'parent_id'`;
    expect({ ...spalte }).toEqual({ is_nullable: "YES", column_default: null });
    const [fk] = await sql`select confdeltype from pg_constraint where conname = 'document_splits_parent_id_document_splits_id_fk'`;
    expect(fk!.confdeltype).toBe("n");
    const [index] = await sql`select indisunique from pg_index where indexrelid = 'document_splits_parent_id'::regclass`;
    expect(index!.indisunique).toBe(true);
  });

  for (const kontenrahmen of ["SKR03", "SKR04"] as const) {
    const k = KONTEN[kontenrahmen];
    it(`${kontenrahmen}: Privatanteil des bisherigen Formulars verweist auf seine Position, auch nach Buchen und Neuladen`, async () => {
      await reset(kontenrahmen);
      const id = await beleg({ category: "telefon", privateShare: 40 });
      const erwartet = [
        { position: 1, category: "telefon", net: 6_000, tax: 1_140, parentId: null },
        { position: 2, category: "privatentnahme", net: 4_000, tax: 760, parentId: 1 },
      ];
      expect(await geladen(id)).toEqual(erwartet);
      const [telefon, privat] = await zeilen(id);
      expect(privat!.parent_id).toBe(telefon!.id);

      // Der Verweis ändert die Buchung nicht: Entnahme brutto, Vorsteuer nur betrieblich
      await documents.bookDocument(actor, id);
      const journal = await sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.source_type = 'document' and e.source_id = ${id} order by l.account`;
      expect(journal.map((l) => ({ ...l }))).toEqual(
        [
          { account: k.telefon, debit: 6_000, credit: 0 },
          { account: k.entnahme, debit: 4_760, credit: 0 },
          { account: k.vorsteuer, debit: 1_140, credit: 0 },
          { account: k.verbindlichkeiten, debit: 0, credit: 11_900 },
        ].sort((a, b) => a.account.localeCompare(b.account)),
      );
      expect(await geladen(id)).toEqual(erwartet);
      expect(await problems(id)).toEqual([]);

      // Das Siegel deckt den Verweis ab: an den Triggern vorbei geleert, meldet die Prüfung den Beleg
      expect((await siegelDokument(sql, "documents", id))!.document_splits[0]).toHaveProperty("parent_id");
      await sql
        .begin(async (tx) => {
          await tx`set local session_replication_role = replica`;
          await tx`update document_splits set parent_id = null where id = ${privat!.id}`;
          await tx`set local session_replication_role = origin`;
          expect(await problems(id, tx)).toEqual([{ tabelle: "documents", befund: "Tabellen weichen vom Dokument ab" }]);
          throw new Error("rollback");
        })
        .catch((error: Error) => {
          if (error.message !== "rollback") throw error;
        });
      // Gebucht: der Verweis ist gesperrt wie die Position
      await expect(sql`update document_splits set parent_id = null where id = ${privat!.id}`).rejects.toThrow();
    });
  }

  it("Positionen der neuen Ansicht: der Verweis nennt den Platz, gespeichert als Kennung; falsche Verweise lehnt Haben ab", async () => {
    await reset();
    const position = (category: string, net: number, parentId: number | null = null) => ({
      category,
      ownAccountId: null,
      taxRate: 1900,
      net,
      description: "",
      parentId,
    });
    const id = await beleg({
      positions: [position("internet", 3_000), position("telefon", 4_000), position("privatentnahme", 2_000, 1), position("privatentnahme", 1_000)],
    } as Partial<Eingabe>);
    expect((await geladen(id)).map((p) => [p.category, p.net, p.parentId])).toEqual([
      ["internet", 3_000, null],
      ["telefon", 4_000, null],
      ["privatentnahme", 2_000, 1],
      // Eine Entnahme ohne Verweis bleibt möglich, etwa aus dem bisherigen Aufteilungsformular
      ["privatentnahme", 1_000, null],
    ]);

    const speichern = (positions: ReturnType<typeof position>[]) => documents.updateDocument(actor, id, eingabe({ positions } as Partial<Eingabe>));
    // Anteil an einem Anteil, Anteil ohne Entnahme, zwei Anteile an einer Position
    await expect(speichern([position("internet", 5_000), position("privatentnahme", 3_000, 1), position("privatentnahme", 2_000, 2)])).rejects.toThrow(
      /keine Entnahme ist/,
    );
    await expect(speichern([position("internet", 5_000), position("telefon", 5_000, 1)])).rejects.toThrow(/Nur eine Privatentnahme/);
    await expect(speichern([position("internet", 5_000), position("privatentnahme", 3_000, 1), position("privatentnahme", 2_000, 1)])).rejects.toThrow(
      /mehr als einen Privatanteil/,
    );
    // Abgelehnt wird vor dem Schreiben: die Positionen bleiben, wie sie waren
    expect((await geladen(id)).map((p) => p.parentId)).toEqual([null, null, 1, null]);
  });

  describe("Regeln in der Datenbank (Trigger haben_check_split_parent_id)", () => {
    let a: string;
    let b: string;
    beforeAll(async () => {
      await reset();
      a = await beleg({ category: "telefon", privateShare: 40 });
      b = await beleg({ category: "internet", privateShare: 0 });
    });

    const [ersteZeile, zweiteZeile] = [0, 1];

    it("weist einen Verweis in einen anderen Beleg, auf einen anderen Satz und auf eine Entnahme ab", async () => {
      const [ausB] = await zeilen(b);
      await expect(
        sql`insert into document_splits (document_id, position, category, tax_rate, net, tax, parent_id)
          values (${a}, 9, 'privatentnahme', 1900, 1, 0, ${ausB!.id})`,
      ).rejects.toThrow(/desselben Belegs/);
      await expect(
        sql`insert into document_splits (document_id, position, category, tax_rate, net, tax, parent_id)
          values (${b}, 9, 'privatentnahme', 700, 1, 0, ${ausB!.id})`,
      ).rejects.toThrow(/Steuersatz seiner Position/);
      const privatA = (await zeilen(a))[zweiteZeile]!;
      await expect(
        sql`insert into document_splits (document_id, position, category, tax_rate, net, tax, parent_id)
          values (${a}, 9, 'privatentnahme', 1900, 1, 0, ${privatA.id})`,
      ).rejects.toThrow(/selbst keine Entnahme ist/);
    });

    it("weist einen zweiten Anteil, einen Anteil ohne Entnahme und einen Verweis auf sich selbst ab", async () => {
      const telefon = (await zeilen(a))[ersteZeile]!;
      await expect(
        sql`insert into document_splits (document_id, position, category, tax_rate, net, tax, parent_id)
          values (${a}, 9, 'privatentnahme', 1900, 1, 0, ${telefon.id})`,
      ).rejects.toThrow(/document_splits_parent_id/);
      const [ausB] = await zeilen(b);
      await expect(
        sql`insert into document_splits (document_id, position, category, tax_rate, net, tax, parent_id)
          values (${b}, 9, 'telefon', 1900, 1, 0, ${ausB!.id})`,
      ).rejects.toThrow(/document_splits_parent_id_entnahme/);
      await expect(sql`update document_splits set category = 'privatentnahme', parent_id = id where id = ${ausB!.id}`).rejects.toThrow(
        /document_splits_parent_id_entnahme/,
      );
    });

    it("hält die Ausgangsposition passend: kein anderer Satz, keine Entnahme, kein Anteil", async () => {
      const [telefon, privat] = await zeilen(a);
      await expect(sql`update document_splits set tax_rate = 700 where id = ${telefon!.id}`).rejects.toThrow(/hat einen Privatanteil/);
      await expect(sql`update document_splits set category = 'privatentnahme' where id = ${telefon!.id}`).rejects.toThrow(/hat einen Privatanteil/);
      // Satz von Position und Anteil zusammen geändert: in einer Anweisung erlaubt
      await sql`update document_splits set tax_rate = 700 where document_id = ${a}`;
      await sql`update document_splits set tax_rate = 1900 where document_id = ${a}`;
      expect((await zeilen(a))[zweiteZeile]!.parent_id).toBe(telefon!.id);
      expect(privat!.parent_id).toBe(telefon!.id);
    });

    it("lässt einen gleichzeitig geänderten Satz der Ausgangsposition nicht neben einem neuen Anteil durch", async () => {
      const [internet] = await zeilen(b);
      // Eine zweite Verbindung zur Datenbank dieses Workers; die des Tests hat nur eine
      const zweite = postgres(testDatabaseUrl!, { max: 1, onnotice: () => {} });
      let aendern: Promise<string> | undefined;
      try {
        await sql.begin(async (tx) => {
          await tx`insert into document_splits (document_id, position, category, tax_rate, net, tax, parent_id)
            values (${b}, 9, 'privatentnahme', 1900, 1, 0, ${internet!.id})`;
          // Wartet auf die Sperre des Anteils und sieht ihn nach dessen Commit
          aendern = zweite`update document_splits set tax_rate = 700 where id = ${internet!.id}`.then(
            () => "geändert",
            (error: Error) => error.message,
          );
          await new Promise((resolve) => setTimeout(resolve, 300));
        });
        expect(await aendern).toMatch(/hat einen Privatanteil/);
      } finally {
        await zweite.end();
      }
      await sql`delete from document_splits where document_id = ${b} and position = 9`;
    });

    it("lässt beim Löschen der Ausgangsposition den Anteil als Entnahme stehen, ohne Verweis", async () => {
      const [telefon, privat] = await zeilen(a);
      await sql`delete from document_splits where id = ${telefon!.id}`;
      const [rest] = await zeilen(a);
      expect({ id: rest!.id, category: rest!.category, parent_id: rest!.parent_id }).toEqual({
        id: privat!.id,
        category: "privatentnahme",
        parent_id: null,
      });
    });
  });

  it("Dauerbeleg mit Privatanteil: der Lauf legt den Anteil mit Verweis auf seine Position an", async () => {
    await reset("SKR04");
    const [vorlage] = await sql<{ id: string }[]>`insert into recurring_documents
        (name, supplier_name, reference, category, payment, amounts, tax_shown, kleinbetrag, recurrence, anchor_day,
         start_date, next_date, end_date, due_days, sha256, filename, mime_type, size)
      values ('Mobilfunk', 'Telekom Deutschland GmbH', 'MF-1', 'telefon', 'bank',
              ${JSON.stringify([
                { key: "a", category: "telefon", taxRate: 1900, net: 3000, tax: 570 },
                { parentKey: "a", category: "privatentnahme", taxRate: 1900, net: 1000, tax: 190 },
              ])}::jsonb, true, false, 'P1M', 30, '2026-09-30', '2026-09-30', null,
              3, ${"b".repeat(64)}, 'vertrag.pdf', 'application/pdf', 1)
      returning id`;
    expect(await lauf.runDueDauerbelege("2026-09-30")).toEqual({ created: 1, errors: [] });
    const [doc] = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage!.id}`;
    expect((await positionen.loadPositionen(doc!.id)).map(({ category, net, tax, parentId }) => [category, net, tax, parentId])).toEqual([
      ["telefon", 3_000, 570, null],
      ["privatentnahme", 1_000, 190, 1],
    ]);
  });
});
