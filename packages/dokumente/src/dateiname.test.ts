import { describe, expect, it } from "vitest";
import { companyFilename, fileSafe, invoiceFilename, namePart } from "./dateiname.ts";

/** Dateinamen der festgeschriebenen Rechnung in E-Mail und Download (#2400) */

const rechnung = { kind: "rechnung", variant: null, number: "RE-2026-001", language: "de", format: "zugferd", seller: null } as const;

describe("Dateiname einer festgeschriebenen Rechnung", () => {
  it("nennt die Belegart in der Sprache der Rechnung, wie der Entwurf", () => {
    expect(invoiceFilename(rechnung, "pdf")).toBe("Rechnung-RE-2026-001.pdf");
    expect(invoiceFilename({ ...rechnung, language: "en" }, "pdf")).toBe("Invoice-RE-2026-001.pdf");
    expect(invoiceFilename({ ...rechnung, kind: "storno" }, "pdf")).toBe("Stornorechnung-RE-2026-001.pdf");
    expect(invoiceFilename({ ...rechnung, kind: "storno", language: "en" }, "pdf")).toBe("Cancellation-invoice-RE-2026-001.pdf");
    expect(invoiceFilename({ ...rechnung, kind: "korrektur", language: "en" }, "pdf")).toBe("Corrective-invoice-RE-2026-001.pdf");
    expect(invoiceFilename({ ...rechnung, variant: "abschlag" }, "pdf")).toBe("Abschlagsrechnung-RE-2026-001.pdf");
    expect(invoiceFilename({ ...rechnung, variant: "schluss", language: "en" }, "pdf")).toBe("Final-invoice-RE-2026-001.pdf");
  });

  it("ersetzt Zeichen, die in Dateinamen nicht gehen, in der Nummer durch einen Bindestrich", () => {
    // Nummern aus dem Umzug oder einem Fremdsystem folgen nicht dem eigenen Nummernformat
    expect(invoiceFilename({ ...rechnung, number: "RE/2026/1", language: "en" }, "pdf")).toBe("Invoice-RE-2026-1.pdf");
    expect(invoiceFilename({ ...rechnung, number: 'A:1 *2?"3<4>|5\\6' }, "pdf")).toBe("Rechnung-A-1-2-3-4-5-6.pdf");
  });

  it("hängt beim XML das Format an", () => {
    expect(invoiceFilename({ ...rechnung, format: "xrechnung-cii" }, "xml")).toBe("Rechnung-RE-2026-001-cii.xml");
    expect(invoiceFilename({ ...rechnung, number: "RE/2026/1", language: "en", format: "xrechnung-ubl" }, "xml")).toBe("Invoice-RE-2026-1-ubl.xml");
    // ZUGFeRD trägt CII im PDF
    expect(invoiceFilename(rechnung, "xml")).toBe("Rechnung-RE-2026-001-cii.xml");
  });

  it("nennt hinten den Verkäufer, wie er auf der Rechnung steht, beim XML nach dem Format (#2535)", () => {
    const seller = { name: "Müller & Söhne GmbH" };
    expect(invoiceFilename({ ...rechnung, seller }, "pdf")).toBe("Rechnung-RE-2026-001-Müller-&-Söhne-GmbH.pdf");
    expect(invoiceFilename({ ...rechnung, language: "en", format: "xrechnung-ubl", seller }, "xml")).toBe("Invoice-RE-2026-001-ubl-Müller-&-Söhne-GmbH.xml");
  });

  it("fasst mehrere unerlaubte Zeichen und Leerraum zu einem Bindestrich zusammen", () => {
    expect(fileSafe("Partial invoice")).toBe("Partial-invoice");
    expect(fileSafe("RE // 2026")).toBe("RE-2026");
  });
});

describe("Dateiname mit dem Betrieb (#2535)", () => {
  it.each([
    ["Muster GmbH", "Angebot-AN-1-Muster-GmbH.pdf"],
    ["  Muster GmbH \n", "Angebot-AN-1-Muster-GmbH.pdf"],
    ["Käthe Groß e.K.", "Angebot-AN-1-Käthe-Groß-e.K.pdf"],
    ['A/B: "Bau" <Nord>', "Angebot-AN-1-A-B-Bau-Nord.pdf"],
    // Freistehende Trenner werden ein „-“; „&“ und ein Punkt am Anfang gehören zum Namen
    ["Mustermann IT · Max Mustermann", "Angebot-AN-1-Mustermann-IT-Max-Mustermann.pdf"],
    ["Müller - Söhne – Bau", "Angebot-AN-1-Müller-Söhne-Bau.pdf"],
    ["Praxis — Labor • Beratung", "Angebot-AN-1-Praxis-Labor-Beratung.pdf"],
    // Ohne Leerraum gehört der Strich zum Namen; ein Anführungszeichen am Anfang hinterlässt keinen doppelten
    ["Müller-Lüdenscheidt & Berg–Tal GmbH", "Angebot-AN-1-Müller-Lüdenscheidt-&-Berg–Tal-GmbH.pdf"],
    ['"Bau" GmbH', "Angebot-AN-1-Bau-GmbH.pdf"],
    ["Bau & Co. KG", "Angebot-AN-1-Bau-&-Co.-KG.pdf"],
    [".punkt GmbH", "Angebot-AN-1-.punkt-GmbH.pdf"],
    ["/// ...", "Angebot-AN-1.pdf"],
    // Ohne Namen bleibt der Dateiname ohne Betrieb, ohne „-“ am Ende
    ["", "Angebot-AN-1.pdf"],
    ["   ", "Angebot-AN-1.pdf"],
    [null, "Angebot-AN-1.pdf"],
    [undefined, "Angebot-AN-1.pdf"],
  ])("hängt %j hinten an", (company, name) => {
    expect(companyFilename("Angebot-AN-1", company, "pdf")).toBe(name);
  });

  it("bereinigt auch den Anfang, etwa eine Nummer mit Schrägstrich", () => {
    expect(companyFilename("Lieferschein-LS/2026/1", "Muster GmbH", "pdf")).toBe("Lieferschein-LS-2026-1-Muster-GmbH.pdf");
  });

  it("benennt auch eine CSV, Umlaute am Anfang bleiben", () => {
    expect(companyFilename("EÜR-2026", "Käthe Groß e.K.", "csv")).toBe("EÜR-2026-Käthe-Groß-e.K.csv");
  });

  const bytes = (text: string) => new TextEncoder().encode(text).length;

  it("kürzt den Betrieb, bis der ganze Name in 200 Byte passt", () => {
    const stem = "Angebot-AN-1";
    // 200 − „Angebot-AN-1“ − „-“ − „.pdf“ = 183 Byte für den Betrieb
    expect(companyFilename(stem, "a".repeat(183), "pdf")).toBe(`${stem}-${"a".repeat(183)}.pdf`);
    expect(companyFilename(stem, "a".repeat(184), "pdf")).toBe(`${stem}-${"a".repeat(183)}.pdf`);
    // Ein Umlaut zählt zwei Byte und wird nicht zerschnitten: 91 passen, der 92. nicht
    expect(companyFilename(stem, "ü".repeat(200), "pdf")).toBe(`${stem}-${"ü".repeat(91)}.pdf`);
    // Der Schnitt hinterlässt kein „-“ oder „.“ vor der Endung
    expect(companyFilename(stem, `${"a".repeat(180)} & Co. KG`, "pdf")).toBe(`${stem}-${"a".repeat(180)}-&.pdf`);
    expect(companyFilename(stem, `${"a".repeat(182)} GmbH`, "pdf")).toBe(`${stem}-${"a".repeat(182)}.pdf`);
  });

  it.each([
    ["zerlegter Umlaut", "u\u0308", 61],
    ["Emoji aus mehreren Teilen", "👩‍💻", 16],
  ])("trennt beim Kürzen kein zusammengesetztes Zeichen: %s", (_, sign, count) => {
    expect(companyFilename("Angebot-AN-1", sign.repeat(100), "pdf")).toBe(`Angebot-AN-1-${sign.repeat(count)}.pdf`);
  });

  it("bleibt auch mit sehr langer Nummer aus einem Fremdsystem unter der Grenze, die Endung steht immer", () => {
    const name = companyFilename(`Rechnung-${"ö".repeat(300)}`, "Muster GmbH", "xml");
    expect(bytes(name)).toBeLessThanOrEqual(200);
    expect(name).toMatch(/^Rechnung-ö+\.xml$/);
  });
});

describe("Name einer Person im Dateinamen (#2535)", () => {
  it.each([
    ["Erika Muster", "Erika-Muster"],
    ["Groß-Müller Jörg (jun.)", "Groß-Müller-Jörg-jun"],
    ["’t Hooft Jan", "t-Hooft-Jan"],
    ["  Dr. Erika   Muster ", "Dr-Erika-Muster"],
    ["Erika Muster 2", "Erika-Muster-2"],
    // Eine römische Zwei als ein Zeichen zählt als Ziffer und bleibt, wie sie ist
    ["Erika Muster Ⅱ.", "Erika-Muster-Ⅱ"],
    ['Max"; filename="../x.exe\r\nSet-Cookie: a=1', "Max-filename-x-exe-Set-Cookie-a-1"],
    ["..\\..\\Muster%0d%0aX: 1", "Muster-0d-0aX-1"],
    ["", ""],
    ["„…“ --", ""],
  ])("nimmt aus %j nur Buchstaben und Ziffern, mit „-“ verbunden", (name, part) => {
    expect(namePart(name)).toBe(part);
  });

  it.each([
    // Aus macOS kopiert ist „ä“ oft „a“ mit einem eigenen Zeichen für die Punkte
    ["zerlegter Umlaut", "Ka\u0308the Mu\u0308ller", "K\u00e4the-M\u00fcller"],
    ["fertiger Umlaut", "K\u00e4the M\u00fcller", "K\u00e4the-M\u00fcller"],
    ["zwei Zeichen an einem Buchstaben", "Nguye\u0302\u0303n", "Nguy\u1ec5n"],
    // Für O mit Punkt unten und Gravis gibt es kein fertiges Zeichen: Der Gravis bleibt am Buchstaben
    ["ohne fertiges Zeichen", "O\u0323\u0300s\u0323un Ade\u0301", "\u1ecc\u0300\u1e63un-Ad\u00e9"],
    ["Vokalzeichen einer anderen Schrift", "\u0928\u092e\u093f\u0924\u093e", "\u0928\u092e\u093f\u0924\u093e"],
    // „Singh“: zwei Zeichen hintereinander am ersten Buchstaben
    ["zwei Vokalzeichen an einem Buchstaben", "\u0938\u093f\u0902\u0939", "\u0938\u093f\u0902\u0939"],
    // Ohne Buchstaben davor gehört das Zeichen zu keinem Namen
    ["nach einem Symbol", "\u2764\ufe0f Erika \u0308Muster", "Erika-Muster"],
  ])("lässt Buchstaben mit Akzent ganz: %s", (_, name, part) => {
    expect(namePart(name)).toBe(part);
  });
});
