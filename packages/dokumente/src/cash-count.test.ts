import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildCashCountPdf, type CashCountReport, cashCountPdfData } from "./cash-count.ts";
import { lesbar } from "./test-pdf.ts";

/* Zählprotokoll der Kasse (#3364). Alle Daten sind erfunden. */

const count: CashCountReport["counts"][number] = {
  countedAt: new Date("2026-12-26T13:32:00Z"),
  countedBy: "Max Mustermann",
  account: "1000 (SKR03)",
  pieces: [
    { value: 10_000, count: 1 },
    { value: 2, count: 2 },
  ],
  counted: 10_004,
  expected: 25_000,
  lastCashNumber: 3,
  note: "Beleg fehlt noch",
};
const report: CashCountReport = { firma: "Mustermann IT", stand: "2026-12-27", counts: [count] };
const blatt = (c: Partial<typeof count>) => cashCountPdfData({ ...report, counts: [{ ...count, ...c }] }).counts[0]!;

describe("Zählprotokoll der Kasse (#3364)", () => {
  it("nennt Zeitpunkt nach deutscher Uhr, Person, Stand des Kassenbuchs und Bemerkung", () => {
    expect(cashCountPdfData(report)).toMatchObject({ docTitle: "Zählprotokoll Kasse 26.12.2026 Mustermann IT", created: "Erstellt am 27.12.2026" });
    expect(blatt({}).title).toBe("Zählprotokoll Kasse 26.12.2026");
    expect(blatt({}).facts).toEqual([
      ["Gezählt am", "26.12.2026, 14:32 Uhr"],
      ["Gezählt von", "Max Mustermann"],
      ["Stand des Kassenbuchs", "bis Nr. 3"],
      ["Bemerkung", "Beleg fehlt noch"],
    ]);
    expect(blatt({ note: "", lastCashNumber: null }).facts.slice(2)).toEqual([["Stand des Kassenbuchs", "noch ohne Eintrag"]]);
  });

  it("nennt jeden Schein und jede Münze mit Anzahl und Betrag, auch mit 0", () => {
    const { rows, total } = blatt({});
    expect(rows).toHaveLength(15);
    expect(rows).toContainEqual(["100 €", "1", "100,00\u00a0€"]);
    expect(rows).toContainEqual(["2 ct", "2", "0,04\u00a0€"]);
    expect(rows).toContainEqual(["1 ct", "0", "0,00\u00a0€"]);
    expect(total).toEqual(["Summe", "", "100,04\u00a0€"]);
  });

  it.each([
    [25_000, "Differenz (Fehlbetrag)", "-149,96\u00a0€", true],
    [10_000, "Differenz (Überschuss)", "0,04\u00a0€", true],
    [10_004, "Differenz", "0,00\u00a0€", false],
  ])("Bestand %d: %s, nicht gebucht steht nur bei einer Differenz", (expected, label, value, hinweis) => {
    const { figures, notes } = blatt({ expected });
    expect(figures[2]).toEqual({ label, value });
    expect(notes.join(" ").includes("Haben hat die Differenz nicht gebucht.")).toBe(hinweis);
  });

  it("eine Seite je Zählung, auch mit langer Bemerkung; der Sammelband nennt den Zeitraum", async () => {
    const lang = { ...count, note: "🎄 Wechselgeld ".repeat(20) };
    const zwei = { ...report, counts: [{ ...count, countedAt: new Date("2026-01-05T09:00:00Z") }, lang] };
    expect(cashCountPdfData(zwei).docTitle).toBe("Zählprotokolle Kasse 05.01.2026–26.12.2026 Mustermann IT");
    const pdf = buildCashCountPdf(zwei);
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
    expect(await lesbar(pdf)).toMatchObject({ h1: ["Zählprotokoll Kasse 05.01.2026", "Zählprotokoll Kasse 26.12.2026"], fenstertitel: true });
    expect(await lesbar(buildCashCountPdf(report))).toMatchObject({ h1: ["Zählprotokoll Kasse 26.12.2026"] });
  });
});
