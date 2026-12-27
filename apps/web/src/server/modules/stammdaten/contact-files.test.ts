import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { sperrtest } from "../../testdaten/test-banksperren.ts";

/*
 * Unterlagen am Kontakt (#4066): PDF und Bilder mit Bezeichnung und Datum, umbenennbar und löschbar, jede Änderung im Audit-Log.
 * Alle Daten sind erfunden.
 */

const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.7\n${text}\n%%EOF`);
const bytesOf = (text: string) => Uint8Array.from(text, (zeichen) => zeichen.charCodeAt(0));
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe.skipIf(!testDatabaseUrl)("Unterlagen am Kontakt (Postgres, #4066)", () => {
  let sql: postgres.Sql;
  let files: typeof import("./contact-files.ts");
  let storage: typeof import("../../storage.ts");
  const lena = "nutzer-lena";
  let nordwerk: string;
  let rheinpixel: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    files = await import("./contact-files.ts");
    storage = await import("../../storage.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate contact_files, contact_notes, contact_persons, contact_versions, contacts, "user", audit_log cascade`;
    await sql`insert into "user" (id, name, email) values (${lena}, 'Lena Beispiel', 'lena@example.invalid')`;
    const rows = await sql`insert into contacts (name) values ('Nordwerk Software GmbH'), ('Rheinpixel GmbH') returning id`;
    [nordwerk, rheinpixel] = rows.map((row) => row.id as string) as [string, string];
  });

  const audit = async () =>
    (
      await sql`select action, actor, old_value ->> 'label' as alt, new_value ->> 'label' as neu from audit_log where table_name = 'contact_files' order by seq`
    ).map((row) => ({ ...row }));
  const add = (bytes: Uint8Array, over: Partial<{ label: string; date: string; filename: string }> = {}, contactId = nordwerk) =>
    files.addContactFile(
      lena,
      contactId,
      { label: over.label ?? "Wartungsvertrag", date: over.date ?? "2026-03-01" },
      { bytes, filename: over.filename ?? "v.pdf" },
    );

  it("legt PDF und Bild ab, das mit dem neuesten Datum zuerst, und gibt die Datei unverändert zurück", async () => {
    const vertrag = await add(pdf("vertrag"), { label: "  Wartungsvertrag 2026 ", filename: "C:\\Ablage\\vertrag.pdf" });
    const foto = await add(PNG, { label: "Vollmacht", date: "2026-05-10", filename: "vollmacht.png" });
    expect(await files.listContactFiles(nordwerk)).toMatchObject([
      { id: foto, label: "Vollmacht", date: "2026-05-10", filename: "vollmacht.png" },
      { id: vertrag, label: "Wartungsvertrag 2026", date: "2026-03-01", filename: "vertrag.pdf", size: pdf("vertrag").byteLength },
    ]);
    expect(await files.listContactFiles(rheinpixel)).toEqual([]);
    const geladen = await files.loadContactFile(foto);
    expect(geladen).toMatchObject({ filename: "vollmacht.png", mimeType: "image/png" });
    expect(new Uint8Array(geladen!.bytes)).toEqual(PNG);
    expect(await files.loadContactFile(crypto.randomUUID())).toBeNull();
  });

  it("nimmt auch WebP und HEIC vom Handy; bei gleichem Datum steht das zuletzt Hochgeladene oben", async () => {
    const webp = await add(bytesOf("RIFF\x04\x00\x00\x00WEBP\xff"), { label: "Zuerst", filename: "vollmacht.webp" });
    const heic = await add(bytesOf("\x00\x00\x00\x18ftypheic\xff"), { label: "Danach", filename: "IMG_0001.HEIC" });
    expect(await files.loadContactFile(webp)).toMatchObject({ filename: "vollmacht.webp", mimeType: "image/webp" });
    expect(await files.loadContactFile(heic)).toMatchObject({ filename: "IMG_0001.HEIC", mimeType: "image/heic" });
    expect((await files.listContactFiles(nordwerk)).map((file) => file.label)).toEqual(["Danach", "Zuerst"]);
  });

  it("speichert auch ein neues Datum allein", async () => {
    const id = await add(pdf("vertrag"));
    expect(await files.updateContactFile(lena, id, { label: "Wartungsvertrag", date: "2026-04-01" })).toBe(true);
    expect(await files.listContactFiles(nordwerk)).toMatchObject([{ label: "Wartungsvertrag", date: "2026-04-01" }]);
    expect(await audit()).toHaveLength(2);
  });

  it("schreibt Hochladen, Umbenennen und Löschen ins Audit-Log; Unverändertes zählt nicht", async () => {
    const id = await add(pdf("vertrag"));
    expect(await files.updateContactFile(lena, id, { label: "Rahmenvertrag", date: "2026-04-01" })).toBe(true);
    expect(await files.updateContactFile(lena, id, { label: " Rahmenvertrag ", date: "2026-04-01" })).toBe(true);
    expect(await files.listContactFiles(nordwerk)).toMatchObject([{ label: "Rahmenvertrag", date: "2026-04-01" }]);
    expect(await files.deleteContactFile(lena, id)).toBe(true);
    expect(await files.listContactFiles(nordwerk)).toEqual([]);
    expect(await audit()).toEqual([
      { action: "INSERT", actor: lena, alt: null, neu: "Wartungsvertrag" },
      { action: "UPDATE", actor: lena, alt: "Wartungsvertrag", neu: "Rahmenvertrag" },
      { action: "DELETE", actor: lena, alt: "Rahmenvertrag", neu: null },
    ]);
    // In einem anderen Tab schon gelöscht: kein Fehler, die Seite lädt dann die Liste neu
    expect(await files.deleteContactFile(lena, id)).toBe(false);
    expect(await files.updateContactFile(lena, id, { label: "x", date: "2026-04-01" })).toBe(false);
  });

  it("entfernt die Datei erst aus dem Speicher, wenn sie an keinem anderen Kontakt mehr liegt", async () => {
    const bytes = pdf("rahmenvertrag für beide");
    const sha256 = storage.sha256Of(bytes);
    const hier = await add(bytes);
    const dort = await add(bytes, {}, rheinpixel);
    await files.deleteContactFile(lena, hier);
    expect(new Uint8Array(await storage.loadFile(sha256))).toEqual(bytes);
    await files.deleteContactFile(lena, dort);
    await expect(storage.loadFile(sha256)).rejects.toThrow();
  });

  it("nimmt dieselbe Datei je Kontakt nur einmal, nichts Leeres, zu Großes oder Fremdes und keinen unbekannten Kontakt", async () => {
    await add(pdf("vertrag"));
    await expect(add(pdf("vertrag"), { label: "Noch einmal" })).rejects.toThrow("Diese Datei liegt schon am Kontakt, als „Wartungsvertrag“.");
    await expect(add(new Uint8Array())).rejects.toThrow("v.pdf: Die Datei ist leer.");
    await expect(add(new Uint8Array(20 * 1024 * 1024 + 1))).rejects.toThrow("v.pdf: größer als 20 MB.");
    await expect(add(new TextEncoder().encode("<?xml version='1.0'?><a/>"), { filename: "a.xml" })).rejects.toThrow(/^a\.xml: Als Unterlage sind PDF/);
    await expect(add(pdf("x"), { label: "  " })).rejects.toThrow("Bezeichnung fehlt");
    await expect(add(pdf("x"), { date: "2026-02-30" })).rejects.toThrow("Datum fehlt oder gibt es nicht");
    await expect(add(pdf("x"), {}, crypto.randomUUID())).rejects.toThrow("Kontakt nicht gefunden.");
    expect(await files.listContactFiles(nordwerk)).toHaveLength(1);
  });

  describe("gleichzeitig mit anderen Vorgängen", () => {
    const kontakt = (halter: postgres.TransactionSql) => halter`select id from contacts where id = ${nordwerk} for update`;

    it("legt dieselbe Datei aus zwei Tabs nur einmal ab und nennt beim zweiten Mal den Grund", async () => {
      const hochladen = () => add(pdf("vertrag"));
      expect(await sperrtest(sql).gleichzeitig(kontakt, hochladen, hochladen)).toEqual(["Diese Datei liegt schon am Kontakt, als „Wartungsvertrag“."]);
      expect(await files.listContactFiles(nordwerk)).toHaveLength(1);
    });

    it("lehnt das Hochladen ab, wenn der Kontakt gerade gelöscht wird", async () => {
      const { deleteContact } = await import("./contact-loeschen.ts");
      const fehler = await sperrtest(sql).gleichzeitig(
        kontakt,
        () => deleteContact(lena, nordwerk),
        () => add(pdf("vertrag")),
      );
      expect(fehler).toEqual(["Kontakt nicht gefunden."]);
    });

    // Das Löschen hat seine Zeile schon entfernt und wartet nur noch darauf, die Datei zu entfernen
    it("behält eine Datei, die an einem anderen Kontakt dazukommt, während sie hier gelöscht wird", async () => {
      const bytes = pdf("rahmenvertrag für beide");
      const sha256 = storage.sha256Of(bytes);
      const hier = await add(bytes);
      const fehler = await sperrtest(sql).gleichzeitig(
        (halter) => halter`select pg_advisory_xact_lock(hashtextextended(${`haben-datei:${sha256}`}, 0))`,
        () => files.deleteContactFile(lena, hier),
        () => add(bytes, {}, rheinpixel),
      );
      expect(fehler).toEqual([]);
      expect(await files.listContactFiles(nordwerk)).toEqual([]);
      expect(new Uint8Array(await storage.loadFile(sha256))).toEqual(bytes);
    });
  });

  it("lässt einen Kontakt erst löschen, wenn keine Unterlage mehr da ist", async () => {
    const { deleteContact } = await import("./contact-loeschen.ts");
    const id = await add(pdf("vertrag"));
    await expect(deleteContact(lena, nordwerk)).rejects.toThrow("darauf verweisen: Unterlagen.");
    await files.deleteContactFile(lena, id);
    await deleteContact(lena, nordwerk);
    expect(await sql`select name from contacts`).toMatchObject([{ name: "Rheinpixel GmbH" }]);
  });
});
