import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, expect, describe, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

// #2378, #4066: Die Steuerberatung lädt das Jahresarchiv herunter und sieht Notizen und Unterlagen nicht, also fehlt ihr Inhalt im Änderungsprotokoll darin
describe.skipIf(!testDatabaseUrl)("Änderungsprotokoll im Jahresarchiv: Notizen und Unterlagen am Kontakt (Postgres)", () => {
  let sql: postgres.Sql;
  let auditCsv: typeof import("./export-audit.ts").auditCsv;

  beforeAll(async () => {
    sql = await setupTestDb();
    auditCsv = (await import("./export-audit.ts")).auditCsv;
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate contact_files, contact_notes, contacts, audit_log, audit_chain cascade`;
  });

  const csvOfYear = async () => {
    const decoder = new TextDecoder();
    let csv = "";
    for await (const part of auditCsv(new Date().getFullYear())) csv += decoder.decode(part);
    return csv;
  };

  it("nennt jede Änderung einer Notiz, aber nicht ihren Text", async () => {
    const [contact] = await sql`insert into contacts (name) values ('Nordwerk GmbH') returning id`;
    const [note] = await sql`insert into contact_notes (contact_id, text, created_by) values (${contact!.id}, 'Streng vertraulich', 'x') returning id`;
    await sql`update contact_notes set text = 'Immer noch vertraulich'`;
    await sql`delete from contact_notes`;
    const csv = await csvOfYear();
    const rows = csv.split("\r\n").filter((row) => row.includes(";contact_notes;"));
    expect(rows.map((row) => row.split(";")[4])).toEqual(["INSERT", "UPDATE", "DELETE"]);
    for (const row of rows) expect(row).toContain(note!.id as string);
    expect(csv).not.toContain("vertraulich");
    // Andere Tabellen behalten ihre Werte
    expect(csv).toContain("Nordwerk GmbH");
  });

  it("nennt jede Änderung einer Unterlage, aber weder Bezeichnung und Dateinamen noch Größe und Prüfsumme der Datei", async () => {
    const [contact] = await sql`insert into contacts (name) values ('Nordwerk GmbH') returning id`;
    const sha256 = "ab".repeat(32);
    const [file] = await sql`insert into contact_files (contact_id, label, date, filename, mime_type, sha256, size, created_by)
      values (${contact!.id}, 'Vertraulicher Vertrag', '2026-01-01', 'vertraulich.pdf', 'application/pdf', ${sha256}, 987654321, 'x') returning id`;
    await sql`update contact_files set label = 'Sehr vertraulich'`;
    await sql`delete from contact_files`;
    const csv = await csvOfYear();
    const rows = csv.split("\r\n").filter((row) => row.includes(";contact_files;"));
    expect(rows.map((row) => row.split(";")[4])).toEqual(["INSERT", "UPDATE", "DELETE"]);
    for (const row of rows) expect(row).toContain(file!.id as string);
    expect(csv).not.toMatch(/vertraulich/i);
    expect(csv).not.toContain(sha256);
    expect(csv).not.toContain("987654321");
  });
});
