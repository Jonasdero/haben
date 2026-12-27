import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type BelegAuswahl, betragText } from "../../../lib/belegliste.ts";
import { sha256Of, storeFile } from "../../storage.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";

const JETZT = new Date("2026-07-15T10:00:00Z");

describe.skipIf(!testDatabaseUrl)("Gefilterte Belegliste als ZIP (Postgres, #4059)", () => {
  let sql: postgres.Sql;
  let modul: typeof import("./belege-zip.ts");
  let liste: typeof import("../belege/index.ts");

  async function beleg(angaben: {
    lieferant?: string;
    nummer?: string;
    datum?: string;
    mime?: string;
    datei: string;
    notiz?: string;
    imSpeicher?: boolean;
    betraege?: [net: number, tax: number, gross: number];
    reverseCharge?: string;
  }) {
    const {
      lieferant = "",
      nummer = "",
      datum = null,
      mime = "application/pdf",
      datei,
      notiz = "",
      imSpeicher = true,
      betraege = [10000, 1900, 11900],
      reverseCharge = null,
    } = angaben;
    const inhalt = Buffer.from(`Datei ${datei}`);
    if (imSpeicher) await storeFile(inhalt);
    await sql`insert into documents (sha256, filename, mime_type, size, supplier_name, invoice_number, document_date, net, tax, gross, reverse_charge, note, uploaded_at)
      values (${sha256Of(inhalt)}, ${datei}, ${mime}, ${inhalt.length}, ${lieferant}, ${nummer}, ${datum}, ${betraege[0]}, ${betraege[1]}, ${betraege[2]}, ${reverseCharge}, ${notiz}, '2026-07-10T10:00:00Z')`;
  }

  async function lade(auswahl: BelegAuswahl, grenze?: number) {
    const ergebnis = await modul.belegeZip(auswahl, JETZT, grenze);
    if ("fehler" in ergebnis) return { fehler: ergebnis.fehler, filename: "", namen: [], zeilen: [] };
    const dateien = unzipSync(new Uint8Array(await new Response(ergebnis.strom).arrayBuffer()));
    const zeilen = new TextDecoder().decode(dateien["belege.csv"]).trimEnd().split("\r\n").slice(1);
    return { fehler: null, filename: ergebnis.filename, namen: Object.keys(dateien).filter((name) => name !== "belege.csv"), zeilen };
  }

  beforeAll(async () => {
    sql = await setupTestDb();
    modul = await import("./belege-zip.ts");
    liste = await import("../belege/index.ts");
    await sql`insert into company (id, name, versteuerung) values (1, 'Müller GmbH', 'ist')`;
    await beleg({ lieferant: "Bürobedarf Köhler", nummer: "4711/26", datum: "2026-04-14", datei: "scan-1.pdf" });
    await beleg({ lieferant: "Bürobedarf Köhler", nummer: "4712", datum: "2026-05-20", datei: "foto.jpg", mime: "image/jpeg" });
    await beleg({ lieferant: "Stadtwerke", nummer: "S-1", datum: "2026-06-30", datei: "rechnung.xml", mime: "application/xml", notiz: "Nachzahlung Heizung" });
    await beleg({ datei: "unbenannt.pdf", betraege: [0, 0, 0] });
    const ausland = { betraege: [10000, 1900, 10000] as [number, number, number], reverseCharge: "eu_leistung" };
    await beleg({ lieferant: "Cloud Hosting Ltd", nummer: "C-1", datum: "2025-11-03", datei: "cloud.pdf", ...ausland });
    await beleg({ lieferant: "Verloren GmbH", nummer: "V-1", datum: "2026-01-02", datei: "weg.pdf", imSpeicher: false });
    await beleg({ lieferant: "Ablage AG", nummer: "A-1", datum: "2025-02-03", datei: "ablage.pdf" });
    await sql`update documents set abgelegt_am = '2026-07-11T10:00:00Z', abgelegt_grund = 'kein_buchungsbeleg' where invoice_number = 'A-1'`;
    await beleg({ lieferant: "Leasing GmbH", nummer: "L-1", datum: "2025-02-04", datei: "vertrag.pdf" });
    await sql`update documents set extracted_by = 'ki', extraction_status = 'fertig', extraction = '{"keinBeleg": true}' where invoice_number = 'L-1'`;
    await sql`insert into recurring_documents (name, supplier_name, amounts, recurrence, anchor_day, start_date, next_date, sha256, filename, mime_type, size)
      select 'Leasing', supplier_name, '[]'::jsonb, 'P1M', 1, date '2026-01-01', date '2026-02-01', sha256, filename, mime_type, size
      from documents where invoice_number = 'L-1'`;
  });
  afterAll(() => sql?.end());

  it("packt die Originaldateien des Filters mit ihrer Endung und den Beträgen in der CSV", async () => {
    const { namen, zeilen, filename } = await lade({ von: "2026-04-01", bis: "2026-06-30", sort: "datum", dir: "auf" });
    expect(namen).toEqual(["2026-04-14_4711-26-Bürobedarf-Köhler.pdf", "2026-05-20_4712-Bürobedarf-Köhler.jpg", "2026-06-30_S-1-Stadtwerke.xml"]);
    expect(zeilen[0]).toBe("4711/26;2026-04-14;Bürobedarf Köhler;100,00;19,00;119,00;2026-04-14_4711-26-Bürobedarf-Köhler.pdf");
    expect(filename).toBe("Belege-2026-07-15-Müller-GmbH.zip");
  });

  it("nimmt dieselben Belege in derselben Reihenfolge wie die Liste, auch mit Suche in der Notiz", async () => {
    for (const auswahl of [{}, { status: "gebucht" }, { status: "pruefen", sort: "lieferant", dir: "auf" }, { bis: "2026-05-31" }] satisfies BelegAuswahl[]) {
      const { documents } = await liste.belegliste(auswahl, "SKR03");
      const { zeilen } = await lade(auswahl);
      expect(zeilen.map((zeile) => zeile.split(";")[0])).toEqual(documents.map((d) => d.invoiceNumber));
    }
    expect((await lade({ suche: "köhler" })).zeilen).toHaveLength(2);
    expect((await lade({ suche: "Heizung" })).namen).toEqual(["2026-06-30_S-1-Stadtwerke.xml"]);
  });

  it("nennt einen noch nicht ausgelesenen Beleg nach seiner Datei", async () => {
    const { namen, zeilen } = await lade({ suche: "unbenannt" });
    expect(namen).toEqual(["ohne-Datum-unbenannt.pdf"]);
    // Ohne Betrag wie in der Liste, die „–“ zeigt: 0,00 € stünde auf keinem Beleg
    expect(zeilen[0]).toBe(";;unbenannt;;;;ohne-Datum-unbenannt.pdf");
  });

  it("nennt bei § 13b keine Steuer: Auf der Rechnung steht keine, Haben berechnet sie selbst", async () => {
    expect((await lade({ suche: "Cloud Hosting" })).zeilen).toEqual([
      "C-1;2025-11-03;Cloud Hosting Ltd;100,00;0,00;100,00;2025-11-03_C-1-Cloud-Hosting-Ltd.pdf",
    ]);
  });

  it("nennt bei abgelegten Belegen und Verträgen keinen Betrag, wie die Liste", async () => {
    const { documents } = await liste.belegliste({ bis: "2025-03-31", sort: "datum", dir: "auf" }, "SKR03");
    expect(documents.map(betragText)).toEqual(["–", "Vertrag"]);
    expect((await lade({ bis: "2025-03-31", sort: "datum", dir: "auf" })).zeilen).toEqual([
      "A-1;2025-02-03;Ablage AG;;;;2025-02-03_A-1-Ablage-AG.pdf",
      "L-1;2025-02-04;Leasing GmbH;;;;2025-02-04_L-1-Leasing-GmbH.pdf",
    ]);
  });

  it("lässt einen Beleg, dessen Datei fehlt, nur in der CSV stehen", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { namen, zeilen } = await lade({ suche: "Verloren" });
    expect(namen).toEqual([]);
    expect(zeilen).toEqual(["V-1;2026-01-02;Verloren GmbH;100,00;19,00;119,00;Datei nicht lesbar"]);
    log.mockRestore();
  });

  it("bittet über der Grenze, den Zeitraum zu verkleinern", async () => {
    expect((await lade({}, 8)).fehler).toBeNull();
    expect((await lade({}, 7)).fehler).toBe("Eine ZIP fasst höchstens 7 Belege, der Filter zeigt 8. Bitte verkleinere den Zeitraum.");
  });
});
