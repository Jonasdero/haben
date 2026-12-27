import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { mitPdf } from "../../pdf-leser.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { DocumentInput } from "./beleg-schema.ts";
import { pdfTextLines } from "./pdf-text.ts";

/* Bewirtungsbeleg als PDF (#4055): Angaben und Rechnung zusammen, je nach Art der Datei. Alle Daten sind erfunden. */

/** Ein roter Punkt */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
const KAPUTTES_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 2, 3, 0xff, 0xd9]);
const ANGABEN = {
  occasion: "Abstimmung zum Relaunch der Website",
  participants: ["Max Mustermann", "Erika Beispiel, Beispiel GmbH"],
  place: "Gasthaus Zur Linde",
  day: "2026-09-10",
};

/** Leere Seiten; ohne Querverweistabelle, die der Leser selbst aufbaut */
const pdfMitSeiten = (seiten: number) => {
  const nummern = Array.from({ length: seiten }, (_, i) => i + 3);
  const objekte = [
    "1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj",
    `2 0 obj <</Type /Pages /Count ${seiten} /Kids [${nummern.map((n) => `${n} 0 R`).join(" ")}]>> endobj`,
    ...nummern.map((n) => `${n} 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 300 500]>> endobj`),
  ];
  return new TextEncoder().encode(`%PDF-1.4\n${objekte.join("\n")}\ntrailer <</Root 1 0 R /Size ${seiten + 3}>>\n%%EOF\n`);
};
const seitenzahl = (pdf: Uint8Array | undefined) => mitPdf(pdf!, 30_000, (leser, quelle, signal) => leser.pageCount(quelle, { signal }));

describe.skipIf(!testDatabaseUrl)("Bewirtungsbeleg als PDF (Postgres, #4055)", () => {
  let belege: typeof import("./index.ts");
  let voucher: typeof import("./bewirtungsbeleg.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("./index.ts");
    voucher = await import("./bewirtungsbeleg.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate audit_log, audit_chain, seals, document_hospitality, document_splits, document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Mustermann IT', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03', false)`;
    await sql`insert into "user" (id, name, email, email_verified, created_at, updated_at) values (${actor}, 'Max Mustermann', 'max@example.com', true, now(), now())
      on conflict (id) do nothing`;
  });

  const speichern = (id: string, net: number, category = "bewirtung") =>
    belege.updateDocument(actor, id, {
      supplierName: "Gasthaus Zur Linde",
      supplierUstId: "",
      invoiceNumber: "2026-1187",
      documentDate: "2026-09-10",
      dueDate: null,
      payment: "bank",
      note: "",
      amounts: [],
      positions: [{ category, taxRate: 1900, net, description: "Speisen" }],
    } as unknown as DocumentInput);

  async function beleg(bytes: Uint8Array, filename: string, { category = "bewirtung", bestaetigt = true } = {}) {
    const { id } = await belege.uploadDocument(actor, { bytes, filename });
    await speichern(id, 7_000, category);
    const version = async () => (await belege.getDocument(id))!.document.updatedAt.toISOString();
    if (bestaetigt) await belege.confirmHospitality(actor, id, { ...ANGABEN, version: await version(), gesehen: null });
    return id;
  }

  it("setzt ein Foto und jede Seite eines PDFs hinter die Angaben", async () => {
    const foto = await voucher.hospitalityVoucherFile(await beleg(PNG, "IMG_2041.png"));
    expect(foto?.filename).toBe("Bewirtungsbeleg-2026-09-10-Gasthaus-Zur-Linde-Mustermann-IT.pdf");
    expect(await seitenzahl(foto?.pdf)).toBe(2);
    expect(await seitenzahl((await voucher.hospitalityVoucherFile(await beleg(pdfMitSeiten(2), "rechnung.pdf")))?.pdf)).toBe(3);
  }, 60_000);

  it("sagt auf dem Beleg, ob dieser Stand bestätigt, seitdem geändert oder storniert ist", async () => {
    const id = await beleg(KAPUTTES_JPEG, "stand.jpg");
    const inhalt = async () => ((await pdfTextLines((await voucher.hospitalityVoucherFile(id))!.pdf)) ?? []).map((zeile) => zeile.text).join(" ");
    expect(await inhalt()).toMatch(/Bestätigt am/);
    await speichern(id, 8_000);
    const geaendert = await inhalt();
    expect(geaendert).toContain("Seit der letzten Bestätigung geändert");
    expect(geaendert).not.toMatch(/storniert/i);
    await belege.bookDocument(actor, id);
    await belege.cancelDocument(actor, id, { reason: "Falsches Datum" }, "2026-09-20");
    expect(await inhalt()).toMatch(/storniert/i);
  }, 60_000);

  it("kommt auch, wenn sich die Rechnung nicht abbilden lässt", async () => {
    expect(await seitenzahl((await voucher.hospitalityVoucherFile(await beleg(KAPUTTES_JPEG, "kaputt.jpg")))?.pdf)).toBe(1);
  }, 60_000);

  it("gibt es nur mit Angaben zu einer Bewirtung", async () => {
    expect(await voucher.hospitalityVoucherFile(crypto.randomUUID())).toBeNull();
    expect(await voucher.hospitalityVoucherFile(await beleg(PNG, "ohne.png", { bestaetigt: false }))).toBeNull();
  });

  it("sagt, warum die Rechnung fehlt oder gekürzt ist", async () => {
    const bilder = async (bytes: Uint8Array, mimeType: string) => {
      const { bilder: seiten, hinweis } = await voucher.rechnungsbilder(bytes, mimeType);
      return [seiten.length, hinweis];
    };
    expect(await bilder(PNG, "image/png")).toEqual([1, null]);
    const riesig = Buffer.from(PNG);
    riesig.writeUInt32BE(20_000, 16);
    riesig.writeUInt32BE(20_000, 20);
    expect(await bilder(riesig, "image/png")).toEqual([0, expect.stringContaining("nicht abbilden")]);
    expect(await bilder(pdfMitSeiten(12), "application/pdf")).toEqual([10, "Abgebildet sind die ersten 10 Seiten der Rechnung."]);
    expect(await bilder(PNG, "application/xml")).toEqual([0, expect.stringContaining("E-Rechnung")]);
    expect(await bilder(PNG, "image/heic")).toEqual([0, expect.stringContaining("HEIC")]);
    expect(await bilder(KAPUTTES_JPEG, "application/pdf")).toEqual([0, expect.stringContaining("nicht abbilden")]);
  }, 60_000);
});
