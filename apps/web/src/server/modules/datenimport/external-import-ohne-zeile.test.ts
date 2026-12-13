import { ACCOUNTS, EXPENSE_CATEGORIES, type Kontenrahmen, type Rechtsform } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

// Erfolgskonten ohne Zeile der EÜR (#2650): Im Einzelunternehmen und in der GbR fiele eine Buchung darauf aus der EÜR, die
// Haben an ELSTER sendet. Der Import lehnt sie deshalb ab, wie die freie Buchung, und nennt Konto und Quellbuchung. Alle
// Beträge sind erfunden.
describe.skipIf(!testDatabaseUrl)("Import: Erfolgskonten ohne Zeile der EÜR (Postgres)", () => {
  let sql: postgres.Sql;
  let imports: typeof import("./index.ts");
  let intern: typeof import("./external-import.ts");
  let database: typeof import("../../db/index.ts");
  const actor = "ohne-zeile-import";
  /** DATEV-Kontenrahmen 2026: SKR03 4127 „Geschäftsführergehälter“, SKR04 6827 „Abschluss- und Prüfungskosten“ */
  const OHNE = { SKR03: "4127", SKR04: "6827" } as const;

  beforeAll(async () => {
    sql = await setupTestDb();
    imports = await import("./index.ts");
    intern = await import("./external-import.ts");
    database = await import("../../db/index.ts");
  }, 30_000);
  afterAll(async () => {
    await database?.closeDatabase();
    await sql?.end();
  });

  async function reset(kr: Kontenrahmen, rechtsform: Rechtsform) {
    await leeren(sql)`truncate company, journal_entries, external_imports, lexoffice_imports, cash_entries, own_accounts cascade`;
    await sql`insert into company (id,name,strasse,plz,ort,email,steuernummer,bundesland,iban,versteuerung,kontenrahmen,rechtsform)
      values (1,'Erfundenes Büro','Musterweg 1','93047','Regensburg','test@example.com','198/113/10010','BY','DE89370400440532013000','ist',${kr},${rechtsform})`;
  }

  const satz = (externalId: string, soll: string, haben: string, betrag: number) => ({
    kind: "journal" as const,
    externalId,
    date: "2026-05-29",
    description: `Erfunden: ${externalId}`,
    lines: [
      { account: soll, debit: betrag, credit: 0 },
      { account: haben, debit: 0, credit: betrag },
    ],
  });
  const paket = (kr: Kontenrahmen, entries: ReturnType<typeof satz>[]) => ({
    version: 2 as const,
    source: "kanzlei",
    kontenrahmen: kr,
    entries,
    settlements: [],
  });
  const importieren = (kr: Kontenrahmen, entries: ReturnType<typeof satz>[]) =>
    imports.runExternalImport(actor, paket(kr, entries), async () => new Uint8Array());

  /** Wie vor #2650 übernommen: Buchung und Herkunftsnachweis mit dem Hash, den runExternalImport schreibt */
  async function frueherUebernommen(kr: Kontenrahmen, e: ReturnType<typeof satz>) {
    const { parsed } = await imports.validateExternalImport(paket(kr, [e]), async () => new Uint8Array());
    const entry = parsed.entries[0]!;
    const hash = intern.importPayloadHash({ version: parsed.version, kontenrahmen: parsed.kontenrahmen, entry });
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', ${actor}, true)`;
      const [{ id: importId }] = (await tx`select gen_random_uuid() as id`) as unknown as [{ id: string }];
      const [row] = await tx`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values (${e.date}, ${e.description}, 'import', ${importId}, ${kr}) returning id`;
      for (const l of e.lines)
        await tx`insert into journal_lines (entry_id, account, debit, credit) values (${row!.id}, ${l.account}, ${l.debit}, ${l.credit})`;
      await tx`update journal_entries set locked_at = now() where id = ${row!.id}`;
      await tx`insert into external_imports (id, source, external_id, kind, payload_hash, payload, entry_id)
        values (${importId}, 'kanzlei', ${e.externalId}, 'journal', ${hash}, ${JSON.stringify(entry)}::jsonb, ${row!.id})`;
    });
  }
  const anzahl = async () => Number((await sql`select count(*) from journal_entries`)[0]!.count);

  for (const [kr, rechtsform] of [
    ["SKR03", "einzelunternehmen"],
    ["SKR04", "gbr"],
  ] as const) {
    it(`${kr}, ${rechtsform}: ein Paket mit „${OHNE[kr]} an Bank“ wird abgewiesen, mit Konto und Quellbuchung`, async () => {
      await reset(kr, rechtsform);
      const a = ACCOUNTS[kr];
      const paket = [satz("software-mai", EXPENSE_CATEGORIES.software[kr], a.bank, 20_000), satz("gf-gehalt-mai", OHNE[kr], a.bank, 100_000)];
      await expect(importieren(kr, paket)).rejects.toThrow(
        `Konto ${OHNE[kr]} hat keine Zeile in der EÜR (Quellbuchung gf-gehalt-mai). Im Einzelunternehmen und in der GbR fiele die Buchung aus der EÜR; die Quelle bucht sie auf ein Konto mit Zeile um.`,
      );
      expect(await anzahl()).toBe(0);
    }, 30_000);

    it(`${kr}, ${rechtsform}: Konten mit Zeile und eigene Konten mit Elternkategorie werden übernommen`, async () => {
      await reset(kr, rechtsform);
      const a = ACCOUNTS[kr];
      const eigenes = kr === "SKR03" ? "4999" : "6999";
      await sql`insert into own_accounts (kontenrahmen, account, name, parent_category, created_by) values (${kr}, ${eigenes}, 'Erfundene Cloud-Dienste', 'software', ${actor})`;
      const result = await importieren(kr, [satz("software-mai", EXPENSE_CATEGORIES.software[kr], a.bank, 20_000), satz("cloud-mai", eigenes, a.bank, 5_000)]);
      expect(result.created).toBe(2);
    }, 30_000);
  }

  // Geprüft werden nur die neuen Buchungen des Pakets
  it("SKR03, einzelunternehmen: ein Paket mit einer vor #2650 übernommenen Buchung auf 4957 wird angenommen", async () => {
    await reset("SKR03", "einzelunternehmen");
    const a = ACCOUNTS.SKR03;
    const alt = satz("abschluss-alt", "4957", a.bank, 47_600);
    await frueherUebernommen("SKR03", alt);
    const result = await importieren("SKR03", [alt, satz("software-neu", EXPENSE_CATEGORIES.software.SKR03, a.bank, 20_000)]);
    expect({ created: result.created, duplicates: result.duplicates }).toEqual({ created: 1, duplicates: 1 });
  }, 30_000);

  // Personenkonten (DATEV-Kontenrahmen 2026, S. 36): 70000–99999 Kreditoren, kein Erfolgskonto
  it("SKR04, einzelunternehmen: eine Eingangsrechnung auf Kreditor 70001 wird übernommen", async () => {
    await reset("SKR04", "einzelunternehmen");
    const result = await importieren("SKR04", [satz("er-kreditor", EXPENSE_CATEGORIES.software.SKR04, "70001", 20_000)]);
    expect(result.created).toBe(1);
  }, 30_000);

  it("GmbH: dieselbe Buchung wird übernommen, die Übersicht zählt sie nach der Kontoart", async () => {
    await reset("SKR03", "gmbh");
    const result = await importieren("SKR03", [satz("gf-gehalt-mai", OHNE.SKR03, ACCOUNTS.SKR03.bank, 100_000)]);
    expect(result.created).toBe(1);
  }, 30_000);
});
