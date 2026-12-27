import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RechnungenAuswahl } from "../../../lib/rechnungsliste.ts";
import { sha256Of, storeFile } from "../../storage.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const JETZT = new Date("2026-07-15T10:00:00Z");

interface Angaben {
  nummer: string | null;
  datum: string;
  kunde: string;
  position?: string;
  format?: "zugferd" | "xrechnung-cii";
  /** Inhalt des PDF im Speicher; null ohne PDF, „fehlt“ mit einem Verweis ins Leere */
  pdf?: string | null;
  /** Id des Markenprofils, das beim Festschreiben an der Rechnung stand */
  marke?: string;
}

describe.skipIf(!testDatabaseUrl)("Gefilterte Rechnungsliste als ZIP (Postgres, #4059)", () => {
  let sql: postgres.Sql;
  let modul: typeof import("./rechnungen-zip.ts");
  let studio: string;

  async function rechnung({ nummer, datum, kunde, position = "Beratung", format = "zugferd", pdf = `PDF ${nummer}`, marke }: Angaben) {
    const [zeile] = await sql<{ id: string }[]>`insert into invoices (issue_date, due_date, net, tax, gross, format, buyer)
      values (${datum}, ${datum}, 10000, 1900, 11900, ${format}, ${JSON.stringify({ name: kunde })}::jsonb) returning id`;
    await sql`insert into invoice_lines (invoice_id, position, description, quantity, unit, unit_price, tax_rate, net)
      values (${zeile!.id}, 1, ${position}, 1000, 'h', 10000, 1900, 10000)`;
    await sql`insert into invoice_taxes (invoice_id, rate, base, tax) values (${zeile!.id}, 1900, 10000, 1900)`;
    if (nummer === null) return;
    const inhalt = pdf === null ? null : Buffer.from(pdf);
    if (inhalt && pdf !== "fehlt") await storeFile(inhalt);
    await sql`update invoices set status = 'final', number = ${nummer}, pdf_sha256 = ${inhalt && sha256Of(inhalt)}, xml = '<Invoice/>', locked_at = now(),
      seller = ${marke ? JSON.stringify({ profil: { id: marke } }) : null}::jsonb
      where id = ${zeile!.id}`;
  }

  async function lade(auswahl: RechnungenAuswahl, grenze?: number) {
    const ergebnis = await modul.rechnungenZip(auswahl, JETZT, grenze);
    if ("fehler" in ergebnis) return { fehler: ergebnis.fehler, filename: "", namen: [], zeilen: [] };
    const dateien = unzipSync(new Uint8Array(await new Response(ergebnis.strom).arrayBuffer()));
    const zeilen = new TextDecoder().decode(dateien["rechnungen.csv"]).trimEnd().split("\r\n").slice(1);
    return { fehler: null, filename: ergebnis.filename, namen: Object.keys(dateien).filter((name) => name !== "rechnungen.csv"), zeilen };
  }
  const nummern = async (auswahl: RechnungenAuswahl) => (await lade(auswahl)).zeilen.map((zeile) => zeile.split(";")[0]);

  beforeAll(async () => {
    sql = await setupTestDb();
    modul = await import("./rechnungen-zip.ts");
    await sql`insert into company (id, name, versteuerung) values (1, 'Müller GmbH', 'ist')`;
    const { markenprofilAnlegen } = await import("../stammdaten/index.ts");
    studio = await markenprofilAnlegen("erika", { name: "Studio", brand: "", email: "", phone: "", website: "", bankverbindungId: null });
    await rechnung({ nummer: "RE-1", datum: "2026-04-14", kunde: "Nordwerk GmbH" });
    await rechnung({ nummer: "RE-2", datum: "2026-05-02", kunde: "Atelier Brandt", position: "Wartung Heizung", format: "xrechnung-cii", marke: studio });
    await rechnung({ nummer: "RE-3", datum: "2026-07-01", kunde: "Nordwerk GmbH", pdf: null });
    await rechnung({ nummer: "RE-4", datum: "2026-07-02", kunde: "Ohne Datei", pdf: "fehlt" });
    await rechnung({ nummer: null, datum: "2026-05-03", kunde: "Nordwerk GmbH", position: "Wartung im Entwurf" });
  });
  afterAll(() => sql?.end());

  it("packt genau die Rechnungen des Filters, ohne Entwürfe", async () => {
    expect(await nummern({})).toEqual(["RE-4", "RE-3", "RE-2", "RE-1"]);
    expect(await nummern({ von: "2026-04-01", bis: "2026-06-30" })).toEqual(["RE-2", "RE-1"]);
    expect(await nummern({ suche: "nordwerk", bis: "2026-06-30" })).toEqual(["RE-1"]);
    expect(await nummern({ status: "ueberfaellig" })).toEqual(["RE-4", "RE-3", "RE-2", "RE-1"]);
    // Eine unbekannte Marke filtert nicht, wie auf der Seite
    expect(await nummern({ marke: "0b5a1c52-6d0e-4c8a-9a51-1f5f0a9d7c11", suche: "RE-1" })).toEqual(["RE-1"]);
  });

  it("packt nur die Rechnungen des gewählten Markenprofils", async () => {
    expect(await nummern({ marke: studio })).toEqual(["RE-2"]);
    // Ohne Profil festgeschrieben: gehört zum Standardprofil
    const [standard] = await sql<{ id: string }[]>`select id from letterhead_profiles where is_default`;
    expect(await nummern({ marke: standard!.id })).toEqual(["RE-4", "RE-3", "RE-1"]);
  });

  it("findet wie die Seite auch Text in Positionen, aber keinen Entwurf", async () => {
    expect(await nummern({ suche: "Wartung" })).toEqual(["RE-2"]);
  });

  it("nimmt je Rechnung das PDF und nur bei XRechnung dazu das XML", async () => {
    const { namen, filename } = await lade({ bis: "2026-06-30" });
    expect(namen).toEqual(["2026-05-02_RE-2-Atelier-Brandt.pdf", "2026-05-02_RE-2-Atelier-Brandt.xml", "2026-04-14_RE-1-Nordwerk-GmbH.pdf"]);
    expect(filename).toBe("Rechnungen-2026-07-15-Müller-GmbH.zip");
  });

  it("lässt eine Rechnung ohne lesbares PDF in der CSV stehen", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { namen, zeilen } = await lade({ von: "2026-07-01" });
    expect(namen).toEqual([]);
    expect(zeilen).toEqual([
      "RE-4;2026-07-02;Ohne Datei;100,00;19,00;119,00;Datei nicht lesbar",
      "RE-3;2026-07-01;Nordwerk GmbH;100,00;19,00;119,00;keine Datei",
    ]);
    log.mockRestore();
  });

  it("bittet über der Grenze, den Zeitraum zu verkleinern, statt einen Teil zu packen", async () => {
    expect((await lade({}, 4)).fehler).toBeNull();
    expect((await lade({}, 3)).fehler).toBe("Eine ZIP fasst höchstens 3 Rechnungen, der Filter zeigt 4. Bitte verkleinere den Zeitraum.");
  });

  it("packt nichts, wenn der Filter nur Entwürfe oder nichts zeigt", async () => {
    expect((await lade({ status: "entwurf" })).fehler).toBe("Zu diesem Filter gibt es keine Rechnungen zum Herunterladen.");
  });
});
