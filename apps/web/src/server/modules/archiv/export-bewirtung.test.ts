import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Bewirtungsbelege im Jahresarchiv (#4055): je Beleg das PDF aus Angaben und Rechnung, dazu alle Fassungen als CSV, damit
 * Ergänzungen mit Person und Zeitpunkt nachvollziehbar bleiben. Alle Daten sind erfunden.
 */

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

describe.skipIf(!testDatabaseUrl)("Jahresarchiv: Angaben zur Bewirtung (Postgres, #4055)", () => {
  let exporter: typeof import("./export.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const id = "5b0c1f7e-52c1-4c0e-9f86-0d7f3a1e4055";
  const archiv = async (jahr: number) => {
    const teile: Uint8Array[] = [];
    for await (const teil of exporter.exportYear(jahr, new Date("2026-12-31T10:00:00Z"))) teile.push(teil);
    return unzipSync(Buffer.concat(teile));
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    exporter = await import("./export.ts");
    const { storeFile } = await import("../../storage.ts");
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values (${actor}, 'Max Mustermann', 'max@example.com', true, now(), now())
      on conflict (id) do nothing`;
    await sql`insert into documents (id, filename, sha256, mime_type, size, status, payment, supplier_name, invoice_number, document_date, net, tax, gross)
      values (${id}, 'IMG_2041.png', ${await storeFile(PNG)}, 'image/png', ${PNG.length}, 'neu', 'bank', 'Gasthaus Zur Linde', '2026-1187', '2026-09-10', 7000, 1330, 8330)`;
    await sql`insert into document_splits (document_id, position, category, tax_rate, net, tax, description) values (${id}, 0, 'bewirtung', 1900, 7000, 1330, 'Speisen')`;
    await sql`update documents set status = 'gebucht', locked_at = '2026-09-11T08:00:00Z' where id = ${id}`;
    const fassung = { document_id: id, place: "Gasthaus Zur Linde", day: "2026-09-10", gross: 8330, tip: 0, currency: "EUR", created_by: actor };
    await sql`insert into document_hospitality ${sql({ ...fassung, occasion: "", participants: ["Max Mustermann"], confirmed: false, created_at: "2026-09-10T19:00:00Z" })}`;
    await sql`insert into document_hospitality ${sql({ ...fassung, occasion: "Relaunch", participants: ["Max Mustermann", "Erika Beispiel"], confirmed: true, created_at: "2026-09-12T08:00:00Z" })}`;
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("legt je Beleg das PDF und alle Fassungen mit Person und Zeitpunkt ab", async () => {
    const files = await archiv(2026);
    const pdf = "belege/bewirtung/2026-09-10_Gasthaus-Zur-Linde_5b0c1f7e.pdf";
    expect(text(files[pdf]?.slice(0, 5))).toBe("%PDF-");
    const zeilen = text(files["belege/bewirtung.csv"]).trim().split("\r\n");
    expect(zeilen).toHaveLength(3);
    // Spalten: Zeitpunkt, Person, Bestätigt, Nach dem Buchen
    expect(zeilen.slice(1).map((zeile) => zeile.split(";").slice(1, 5))).toEqual([
      ["2026-09-10T19:00:00.000Z", "Max Mustermann", "nein", "nein"],
      ["2026-09-12T08:00:00.000Z", "Max Mustermann", "ja", "ja"],
    ]);
    expect(zeilen[2]).toContain("Max Mustermann; Erika Beispiel");
    expect(zeilen[2]).toContain("83,30");
    expect(zeilen[2]).toContain(pdf);
    const index = text(files["index.xml"]);
    expect(index).toContain("belege/bewirtung.csv");
    expect(files["FEHLER.txt"]).toBeUndefined();
  }, 60_000);

  it("meldet, wenn die Rechnung im PDF fehlt, ohne Namen", async () => {
    const { storeFile } = await import("../../storage.ts");
    const kaputt = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 0xff, 0xd9]);
    const beleg = "5b0c1f7e-52c1-4c0e-9f86-0d7f3a1e4056";
    await sql`insert into documents (id, filename, sha256, mime_type, size, status, payment, supplier_name, invoice_number, document_date, net, tax, gross)
      values (${beleg}, 'IMG_1.jpg', ${await storeFile(kaputt)}, 'image/jpeg', ${kaputt.length}, 'neu', 'bank', 'Weinstube', '7', '2024-09-10', 7000, 1330, 8330)`;
    await sql`insert into document_splits (document_id, position, category, tax_rate, net, tax, description) values (${beleg}, 0, 'bewirtung', 1900, 7000, 1330, 'Speisen')`;
    await sql`update documents set status = 'gebucht', locked_at = '2024-09-11T08:00:00Z' where id = ${beleg}`;
    await sql`insert into document_hospitality ${sql({ document_id: beleg, place: "Weinstube", day: "2024-09-10", gross: 8330, tip: 0, currency: "EUR", created_by: actor, occasion: "Relaunch", participants: ["Max Mustermann", "Erika Beispiel"], confirmed: true })}`;
    const fehler = text((await archiv(2024))["FEHLER.txt"]);
    expect(fehler).toContain(`Beleg ${beleg}: Im Bewirtungsbeleg fehlt die Abbildung der Rechnung.`);
    expect(fehler).not.toMatch(/Mustermann|Erika/);
  }, 60_000);

  it("ohne Angaben im Jahr fehlen beide", async () => {
    expect(Object.keys(await archiv(2025)).filter((path) => path.startsWith("belege/bewirtung"))).toEqual([]);
  }, 60_000);
});
