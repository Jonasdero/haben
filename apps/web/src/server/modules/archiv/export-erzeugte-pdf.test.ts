import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const sha256 = (inhalt: Uint8Array) => createHash("sha256").update(inhalt).digest("hex");
const pfad = (hash: string) => join(process.env.DOCUMENTS_DIR!, hash.slice(0, 2), hash);
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

/*
 * Jahresarchiv und erzeugte Dokumente im Dokumentenspeicher (#2835): Die Zeile trägt nur den SHA-256, das PDF kommt aus
 * dem Speicher ins Archiv. Ist eine Datei dort nicht lesbar, entsteht das Archiv trotzdem und FEHLER.txt nennt das
 * Dokument, wie bei Belegen und Anhängen (export-documents.ts, attachmentArchive).
 */
describe.skipIf(!testDatabaseUrl)("Jahresarchiv: erzeugte Dokumente aus dem Dokumentenspeicher (Postgres, #2835)", () => {
  let sql: postgres.Sql;
  let exporter: typeof import("./export.ts");
  let storage: typeof import("../../storage.ts");

  // Je Dokumentart ein eigener Inhalt, damit keine Datei für eine andere einspringt
  const DOKUMENTE = {
    rechnung: {
      bytes: Buffer.from("%PDF-1.7 Rechnung im Speicher"),
      nummer: "RE-2026-001",
      datei: "rechnungen/RE-2026-001.pdf",
      liste: "rechnungen/rechnungen.csv",
    },
    angebot: { bytes: Buffer.from("%PDF-1.7 Angebot im Speicher"), nummer: "AN-2026-001", datei: "angebote/AN-2026-001.pdf", liste: "angebote/angebote.csv" },
    bestaetigung: {
      bytes: Buffer.from("%PDF-1.7 Auftragsbestätigung im Speicher"),
      nummer: "AB-2026-001",
      datei: "auftragsbestaetigungen/AB-2026-001.pdf",
      liste: "auftragsbestaetigungen/auftragsbestaetigungen.csv",
    },
    lieferschein: {
      bytes: Buffer.from("%PDF-1.7 Lieferschein im Speicher"),
      nummer: "LS-2026-001",
      datei: "lieferscheine/LS-2026-001.pdf",
      liste: "lieferscheine/lieferscheine.csv",
    },
  };
  const ARTEN = [
    { art: "rechnung" as const, nennt: "Rechnung RE-2026-001" },
    { art: "angebot" as const, nennt: "Angebot AN-2026-001" },
    { art: "bestaetigung" as const, nennt: "Auftragsbestätigung AB-2026-001" },
    { art: "lieferschein" as const, nennt: "Lieferschein LS-2026-001" },
  ];

  beforeAll(async () => {
    sql = await setupTestDb();
    exporter = await import("./export.ts");
    storage = await import("../../storage.ts");
    await sql`insert into company (id, name, versteuerung) values (1, 'Testfirma', 'ist')`;
    const hash = (art: keyof typeof DOKUMENTE) => sha256(DOKUMENTE[art].bytes);

    // Zeilen, wie sie seit #2835 entstehen: pdf leer, das PDF liegt unter pdf_sha256 im Speicher
    const [rechnung] = await sql<{ id: string }[]>`insert into invoices (issue_date, due_date, net, tax, gross)
      values ('2026-03-01', '2026-03-15', 10000, 1900, 11900) returning id`;
    await sql`insert into invoice_lines (invoice_id, position, description, quantity, unit, unit_price, tax_rate, net)
      values (${rechnung!.id}, 1, 'Beratung', 1000, 'h', 10000, 1900, 10000)`;
    await sql`insert into invoice_taxes (invoice_id, rate, base, tax) values (${rechnung!.id}, 1900, 10000, 1900)`;
    await sql`update invoices set status = 'final', number = 'RE-2026-001', pdf_sha256 = ${hash("rechnung")}, locked_at = now()
      where id = ${rechnung!.id}`;
    const [angebot] = await sql<{ id: string }[]>`insert into quotes (issue_date, valid_until, net, tax, gross)
      values ('2026-02-01', '2026-03-01', 10000, 1900, 11900) returning id`;
    await sql`insert into quote_lines (quote_id, position, description, quantity, unit, unit_price, tax_rate, net)
      values (${angebot!.id}, 1, 'Beratung', 1000, 'h', 10000, 1900, 10000)`;
    await sql`update quotes set status = 'final', number = 'AN-2026-001', pdf_sha256 = ${hash("angebot")}, locked_at = now()
      where id = ${angebot!.id}`;
    const bestaetigung = JSON.stringify({ buyer: { name: "Nordwerk Software GmbH" }, totals: { net: 10000, tax: 1900, gross: 11900 } });
    const [ab] = await sql<{ id: string }[]>`insert into order_confirmations (number, number_year, number_counter, issue_date, document, pdf_sha256)
      values ('AB-2026-001', 2026, 1, '2026-02-10', ${bestaetigung}::jsonb, ${hash("bestaetigung")}) returning id`;
    const lieferschein = JSON.stringify({ buyer: { name: "Nordwerk Software GmbH" }, reference: { number: "AB-2026-001" }, deliveryDate: "2026-02-12" });
    await sql`insert into delivery_notes (number, number_year, number_counter, issue_date, order_confirmation_id, document, pdf_sha256)
      values ('LS-2026-001', 2026, 1, '2026-02-12', ${ab!.id}, ${lieferschein}::jsonb, ${hash("lieferschein")})`;
  }, 30_000);

  // Vor jedem Fall liegen alle vier Dateien unverändert im Speicher (storeFile ersetzt eine beschädigte)
  const ablegen = async () => {
    for (const { bytes } of Object.values(DOKUMENTE)) await storage.storeFile(bytes);
  };
  afterEach(ablegen);

  afterAll(async () => {
    await sql?.end();
  });

  async function archiv() {
    const chunks: Uint8Array[] = [];
    for await (const chunk of exporter.exportYear(2026, new Date("2026-12-31T10:00:00Z"))) chunks.push(chunk);
    return unzipSync(Buffer.concat(chunks));
  }

  it("legt Rechnung, Angebot, Auftragsbestätigung und Lieferschein aus dem Speicher unverändert ins Archiv", async () => {
    await ablegen();
    const files = await archiv();
    for (const { bytes, nummer, datei, liste } of Object.values(DOKUMENTE)) {
      expect(Buffer.from(files[datei] ?? []), datei).toEqual(bytes);
      expect(text(files[liste]), liste).toContain(`${nummer}.pdf`);
    }
    expect(files["FEHLER.txt"]).toBeUndefined();
  });

  it.each(ARTEN)("fehlt die Datei ($nennt), entsteht das Archiv trotzdem und FEHLER.txt nennt das Dokument", async ({ art, nennt }) => {
    await ablegen();
    await storage.removeFile(sha256(DOKUMENTE[art].bytes));

    const files = await archiv();
    expect(
      text(files["FEHLER.txt"])
        .split("\n")
        .filter((zeile) => zeile.includes("nicht lesbar")),
    ).toEqual([expect.stringMatching(new RegExp(`^${nennt}: PDF nicht lesbar – .*ENOENT`))]);
    // Die Übersicht nennt das Dokument weiter mit seinem SHA-256, nur ohne Datei; die anderen drei liegen bei
    expect(files[DOKUMENTE[art].datei]).toBeUndefined();
    expect(text(files[DOKUMENTE[art].liste])).toContain(DOKUMENTE[art].nummer);
    expect(text(files[DOKUMENTE[art].liste])).toContain(sha256(DOKUMENTE[art].bytes));
    expect(text(files[DOKUMENTE[art].liste])).not.toContain(`${DOKUMENTE[art].nummer}.pdf`);
    for (const [andere, { bytes, datei }] of Object.entries(DOKUMENTE)) {
      if (andere !== art) expect(Buffer.from(files[datei] ?? []), datei).toEqual(bytes);
    }
  });

  it("nimmt eine veränderte Datei nicht als Original ins Archiv, sondern nennt sie in FEHLER.txt", async () => {
    await ablegen();
    const hash = sha256(DOKUMENTE.rechnung.bytes);
    await writeFile(pfad(hash), "%PDF-1.7 nachträglich verändert");

    const files = await archiv();
    expect(text(files["FEHLER.txt"])).toMatch(new RegExp(`^Rechnung RE-2026-001: PDF nicht lesbar – .*${hash} ist beschädigt`, "m"));
    expect(files[DOKUMENTE.rechnung.datei]).toBeUndefined();
    expect(Buffer.from(files[DOKUMENTE.angebot.datei] ?? [])).toEqual(DOKUMENTE.angebot.bytes);
  });
});
