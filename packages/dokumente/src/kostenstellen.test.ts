import type { KostenstellenExport } from "@haben/core";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildKostenstellenPdf, kostenstellenPdfData } from "./kostenstellen.ts";
import { lesbar } from "./test-pdf.ts";

/* Kostenstellenauswertung als PDF (#3669): quer auf A4, derselbe Inhalt wie die CSV. Alle Daten sind erfunden. */

const beispiel: KostenstellenExport = {
  firma: "Muster & Söhne #1",
  zeitraum: "01.01.2025–31.12.2026",
  modus: "leistung",
  kost1: "100",
  kost2: undefined,
  auswahl: { kost1: [{ code: "100", name: "Werkstatt" }], kost2: [] },
  gruppen: [{ kost1: "100", kost2: null, betrag: 1_000, ertrag: 1_234_567 }],
  buchungen: [
    { datum: "2026-03-02", text: "Material *fein* 🚀", konto: "4970", kost1: "100", kost2: null, betrag: 1_000, ertrag: 0 },
    { datum: null, text: "EÜR-Jahreswert 2025", konto: null, kost1: "100", kost2: null, betrag: 0, ertrag: 1_234_567 },
  ],
};

describe("Kostenstellen als PDF", () => {
  it("nennt Zeitraum, Datumsbezug und Filter im Kopf, darunter Summen und Buchungen", () => {
    const d = kostenstellenPdfData(beispiel, "2026-12-26");
    expect(d.title).toBe("Kostenstellen 01.01.2025–31.12.2026");
    expect(d.kopf.map((k) => [k.label, k.wert])).toEqual([
      ["Firma", "Muster & Söhne #1"],
      ["Auswertung nach", "Leistungsdatum"],
      ["KOST1", "100 · Werkstatt"],
      ["KOST2", "Alle"],
    ]);
    expect(d.summen).toEqual([["100 · Werkstatt", "Ohne Kostenstelle", "12.345,67", "10,00", "12.335,67"]]);
    expect(d.gesamt).toEqual(["Gesamt", "", "12.345,67", "10,00", "12.335,67"]);
    expect(d.buchungen).toEqual([
      ["02.03.2026", "Material *fein* □", "4970", "100 · Werkstatt", "Ohne Kostenstelle", "0,00", "10,00"],
      ["", "EÜR-Jahreswert 2025", "", "100 · Werkstatt", "Ohne Kostenstelle", "12.345,67", "0,00"],
    ]);
    expect(d.hinweis).toContain("Nach dem letzten Tag der Leistung");
    expect(d.leer).toBeNull();
  });

  it("heißt nach EÜR-Datum Einnahmen und Ausgaben", () => {
    const d = kostenstellenPdfData({ ...beispiel, modus: "euer" }, "2026-12-26");
    expect(d.summenTitel).toBe("Einnahmen und Ausgaben in Euro");
    expect(kostenstellenPdfData(beispiel, "2026-12-26").summenTitel).toBe("Erträge und Aufwendungen in Euro");
    expect(d.summenSpalten).toEqual(["KOST1", "KOST2", "Einnahmen", "Ausgaben", "Ergebnis"]);
    expect(d.buchungenSpalten.slice(-2)).toEqual(["Einnahmen", "Ausgaben"]);
  });

  it("setzt ein lesbares PDF quer auf A4", async () => {
    const pdf = buildKostenstellenPdf(beispiel, "2026-12-26");
    const doc = await PDFDocument.load(pdf, { updateMetadata: false });
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
    expect(doc.getTitle()).toBe("Kostenstellen 01.01.2025–31.12.2026 Muster & Söhne #1");
    const { h1, fenstertitel } = await lesbar(pdf);
    expect(h1).toEqual(["Kostenstellen 01.01.2025–31.12.2026"]);
    expect(fenstertitel).toBe(true);
  });

  it("bricht einen Buchungstext um, der nicht auf eine Seite passt, statt ihn abzuschneiden", async () => {
    const seiten = async (text: string) =>
      (await PDFDocument.load(buildKostenstellenPdf({ ...beispiel, buchungen: [{ ...beispiel.buchungen[0]!, text }] }, "2026-12-26"))).getPageCount();
    expect(await seiten("Material")).toBe(1);
    expect(await seiten("Material ".repeat(2_000))).toBeGreaterThan(2);
  });

  it("setzt auch eine Auswertung ohne Beträge", async () => {
    const leer = { ...beispiel, gruppen: [], buchungen: [] };
    expect(kostenstellenPdfData(leer, "2026-12-26").leer).toBe("Keine Beträge für diese Auswahl.");
    expect(kostenstellenPdfData({ ...leer, kost1: undefined }, "2026-12-26").leer).toBe("Keine Beträge in diesem Zeitraum.");
    expect((await PDFDocument.load(buildKostenstellenPdf(leer, "2026-12-26"))).getPageCount()).toBe(1);
  });
});
