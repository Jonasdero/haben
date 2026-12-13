import { describe, expect, it } from "vitest";
import {
  buildConfirmationPdf,
  buildDeliveryNoteDraftPdf,
  buildDeliveryNotePdf,
  confirmationPdfData,
  deliveryNotePdfData,
  numberedConfirmationPdfData,
} from "./order.ts";
import { mixedRateLines, sampleDocument } from "./samples.ts";

const sample = sampleDocument({ lines: mixedRateLines });
const quote = {
  number: "AN-2026-004",
  issueDate: "2026-09-20",
  validUntil: "2026-10-20",
  seller: sample.seller,
  buyer: sample.buyer,
  lines: sample.lines,
  totals: sample.totals,
};

describe("Auftragsbestätigung und Lieferschein", () => {
  it("Auftragsbestätigung: Bezug aufs Angebot, Auftragssumme, Dank statt Gültigkeit", () => {
    const data = confirmationPdfData(quote, "2026-09-25");
    expect(data.title).toBe("Auftragsbestätigung");
    expect(data.meta.slice(0, 2)).toEqual([
      { label: "Datum", value: "25.09.2026" },
      { label: "Zu Angebot", value: "AN-2026-004 (20.09.2026)" },
    ]);
    expect(data.meta.map((m) => m.label)).not.toContain("Gültig bis");
    expect(data.totals.gross.label).toBe("Auftragssumme");
    expect(data.payment).toMatch(/^Vielen Dank für Ihren Auftrag/);
    expect(confirmationPdfData({ ...quote, language: "en" }, "2026-09-25").title).toBe("Order confirmation");
    expect(Buffer.from(buildConfirmationPdf(quote, "2026-09-25").subarray(0, 5)).toString()).toBe("%PDF-");
  });

  it("Festgeschriebene Bestätigung führt eine eigene Nummer und den Angebotsbezug nur bei Übernahme", () => {
    const direct = { ...quote, number: "AB-2026-001", issueDate: "2026-09-25" };
    expect(numberedConfirmationPdfData(direct).meta.slice(0, 2)).toEqual([
      { label: "Bestätigungsnummer", value: "AB-2026-001" },
      { label: "Datum", value: "25.09.2026" },
    ]);
    const { meta } = numberedConfirmationPdfData({
      ...direct,
      quoteReference: { number: quote.number, issueDate: quote.issueDate },
    });
    expect(meta).toContainEqual({ label: "Zu Angebot", value: "AN-2026-004 (20.09.2026)" });
    expect(meta.map(({ label }) => label)).not.toContain("Gültig bis");
  });

  it("Lieferschein: Mengen ohne Preise, Feld für die Unterschrift", () => {
    const doc = {
      reference: { kind: "rechnung" as const, number: "2026-034", issueDate: "2026-10-02" },
      deliveryDate: "2026-09-30",
      date: "2026-10-02",
      seller: sample.seller,
      buyer: sample.buyer,
      lines: sample.lines,
    };
    const data = deliveryNotePdfData(doc);
    expect(data.title).toBe("Lieferschein");
    expect(data.meta).toContainEqual({ label: "Zu Rechnung", value: "2026-034 (02.10.2026)" });
    expect(data.lines[0]).toMatchObject({ description: "Workshop „Buchhaltung für Freiberufler“", quantity: "2 Tag", unitPrice: "", net: "" });
    expect(data.totals).toBeNull();
    expect(JSON.stringify(data)).not.toContain("€");
    expect(Buffer.from(buildDeliveryNotePdf(doc).subarray(0, 5)).toString()).toBe("%PDF-");
  });

  it("Lieferschein: Text zur Position unter der Bezeichnung, wie auf Rechnung und Angebot", () => {
    const [first, ...rest] = sample.lines;
    const doc = {
      reference: { kind: "angebot" as const, number: "AN-2026-004", issueDate: "2026-09-20" },
      deliveryDate: "2026-09-30",
      date: "2026-09-25",
      seller: sample.seller,
      buyer: sample.buyer,
      lines: [{ ...first!, detail: "  Agenda nach Abstimmung\nzwei Tage vor Ort " }, ...rest],
    };
    const data = deliveryNotePdfData(doc);
    expect(data.lines[0]?.detail).toBe("Agenda nach Abstimmung\nzwei Tage vor Ort");
    expect(data.lines[1]?.detail).toBeNull();
    expect(Buffer.from(buildDeliveryNotePdf(doc).subarray(0, 5)).toString()).toBe("%PDF-");
  });
  // Lieferschein als eigener Beleg zur Auftragsbestätigung (#2479): eigene Nummer in Kerndaten und Titel, Bezug auf die Bestätigung
  it("Lieferschein mit eigener Nummer zur Auftragsbestätigung und als Entwurf", () => {
    const doc = {
      number: "LS-2026-003",
      reference: { kind: "auftragsbestaetigung" as const, number: "AB-2026-004", issueDate: "2026-09-20" },
      deliveryDate: "2026-09-30",
      date: "2026-10-02",
      seller: sample.seller,
      buyer: sample.buyer,
      lines: sample.lines,
    };
    const data = deliveryNotePdfData(doc);
    expect(data.docTitle).toBe("Lieferschein LS-2026-003");
    expect(data.meta.slice(0, 2)).toEqual([
      { label: "Lieferscheinnummer", value: "LS-2026-003" },
      { label: "Datum", value: "02.10.2026" },
    ]);
    expect(data.meta).toContainEqual({ label: "Zu Auftragsbestätigung", value: "AB-2026-004 (20.09.2026)" });
    const en = deliveryNotePdfData({ ...doc, language: "en" }).meta;
    expect(en[0]).toEqual({ label: "Delivery note number", value: "LS-2026-003" });
    expect(en).toContainEqual({ label: "Order confirmation", value: "AB-2026-004 (20 Sept 2026)" });
    const { number: _number, ...draft } = doc;
    const entwurf = buildDeliveryNoteDraftPdf(draft);
    expect(entwurf.filename).toBe("Lieferschein-Entwurf-2026-10-02.pdf");
    expect(Buffer.from(entwurf.pdf.subarray(0, 5)).toString()).toBe("%PDF-");
  });

  // Freier Lieferschein ohne Auftragsbestätigung (#390), etwa für ein Leihgerät: ohne Bezugszeile
  it("Lieferschein ohne vorausgehenden Beleg nennt keinen Bezug", () => {
    const doc = { number: "LS-2026-005", deliveryDate: "2026-10-05", date: "2026-10-05", seller: sample.seller, buyer: sample.buyer, lines: sample.lines };
    const data = deliveryNotePdfData(doc);
    expect(data.docTitle).toBe("Lieferschein LS-2026-005");
    expect(data.meta).toEqual([
      { label: "Lieferscheinnummer", value: "LS-2026-005" },
      { label: "Datum", value: "05.10.2026" },
      { label: "Lieferdatum", value: "05.10.2026" },
      { label: "Kundennummer", value: "K-1007" },
    ]);
    const { number: _number, ...draft } = doc;
    expect(buildDeliveryNoteDraftPdf(draft).filename).toBe("Lieferschein-Entwurf-2026-10-05.pdf");
  });

  // Korrektur eines festgeschriebenen Lieferscheins (#2711): Sie nennt den ersetzten mit Nummer und Datum
  it("Lieferschein als Korrektur nennt den ersetzten Lieferschein", () => {
    const doc = {
      number: "LS-2026-004",
      reference: { kind: "auftragsbestaetigung" as const, number: "AB-2026-004", issueDate: "2026-09-20" },
      replaces: { number: "LS-2026-003", date: "2026-10-02" },
      deliveryDate: "2026-09-30",
      date: "2026-10-05",
      seller: sample.seller,
      buyer: sample.buyer,
      lines: sample.lines,
    };
    expect(deliveryNotePdfData(doc).meta).toContainEqual({ label: "Korrektur zu", value: "Lieferschein LS-2026-003 (02.10.2026)", group: "referenz" });
    expect(deliveryNotePdfData({ ...doc, language: "en" }).meta).toContainEqual({
      label: "Correction to",
      value: "Delivery note LS-2026-003 (2 Oct 2026)",
      group: "referenz",
    });
  });

  // Lieferschein bei Leistung über mehrere Tage: Zeitraum statt nur das Ende als Lieferdatum (#1865)
  describe("Lieferschein: Leistungszeitraum (#1865)", () => {
    const doc = {
      reference: { kind: "rechnung" as const, number: "2026-034", issueDate: "2026-10-02" },
      deliveryDate: "2026-09-30",
      date: "2026-10-02",
      seller: sample.seller,
      buyer: sample.buyer,
      lines: sample.lines,
    };

    it("zeigt bei Beginn vor dem Ende den Zeitraum statt des Lieferdatums", () => {
      const { meta } = deliveryNotePdfData({ ...doc, serviceFrom: "2026-09-29" });
      expect(meta).toContainEqual({ label: "Leistungszeitraum", value: "29.–30.09.2026" });
      expect(meta.map((m) => m.label)).not.toContain("Lieferdatum");
    });

    it("über Monatsgrenzen und englisch wie auf Rechnung und Angebot", () => {
      const { meta } = deliveryNotePdfData({ ...doc, deliveryDate: "2026-10-14", serviceFrom: "2026-09-15", language: "en" });
      expect(meta).toContainEqual({ label: "Service period", value: "15 Sept – 14 Oct 2026" });
      expect(deliveryNotePdfData({ ...doc, deliveryDate: "2026-10-14", serviceFrom: "2026-09-15" }).meta).toContainEqual({
        label: "Leistungszeitraum",
        value: "15.09.–14.10.2026",
      });
    });

    it("bleibt beim Lieferdatum, wenn Beginn und Ende auf einen Tag fallen oder der Beginn fehlt", () => {
      for (const serviceFrom of [undefined, "2026-09-30"]) {
        const { meta } = deliveryNotePdfData({ ...doc, ...(serviceFrom ? { serviceFrom } : {}) });
        expect(meta).toContainEqual({ label: "Lieferdatum", value: "30.09.2026" });
        expect(meta.map((m) => m.label)).not.toContain("Leistungszeitraum");
      }
    });
  });
});
