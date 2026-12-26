import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import { PdfError } from "@speicherstadt/pdf";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { pdfLeser, schliessePdfLeser } from "../../pdf-leser.ts";
import { redirectTempDirs } from "../../test-db.ts";
import { scanPdf, textPdf } from "../belege/test-text-pdf.ts";
import { MAX_BYTES, MAX_SEITEN, pdfVolltext } from "./pdf-volltext.ts";

vi.mock("../../env.ts", () => ({ env: () => ({}) }));
afterAll(schliessePdfLeser);
afterEach(() => {
  vi.restoreAllMocks();
});

const seite = (wort: string) => `${wort} Wartung der Heizungsanlage im Objekt Nordflügel laut Auftrag vom Oktober.`;

function leserSeite(text: string, truncated = false) {
  return {
    width: 595,
    height: 842,
    truncated,
    lines: [{ rotation: 0 as const, words: [{ text, x: 50, y: 60, width: 200, height: 12 }] }],
  };
}

describe("Textebene eines PDFs für die Suche (#2160)", () => {
  it("liest ohne beschreibbares Temp-Verzeichnis", async () => {
    // Der Leser startet neu und erbt das Verzeichnis
    schliessePdfLeser();
    const restore = redirectTempDirs("/gibt-es-nicht/haben-volltext");
    try {
      expect(await pdfVolltext(textPdf([seite("Wartung")]))).toEqual({ text: seite("Wartung"), gekuerzt: false });
    } finally {
      restore();
    }
  });

  it("fasst Seiten und Leerraum zu einem Text zusammen und lässt NUL weg", async () => {
    vi.spyOn(pdfLeser().leser, "pageText").mockResolvedValueOnce(leserSeite(`  ${seite("Erste")}\n\n  Zeile\0 `));
    expect(await pdfVolltext(textPdf(["Erste", "", seite("Zweite")]))).toEqual({
      text: `${seite("Erste")} Zeile ${seite("Zweite")}`,
      gekuerzt: false,
    });
  });

  it("übernimmt einen schräg gedruckten Suchbegriff genau einmal", async () => {
    const pdf = NodeCompiler.create().pdf({
      mainFileContent: `${seite("Rechnung")}
#place(center + horizon, rotate(-45deg, text(18pt)[Sonderauftrag]))`,
    });
    expect(await pdfVolltext(pdf)).toEqual({ text: `${seite("Rechnung")} Sonderauftrag`, gekuerzt: false });
  });

  it("gibt bei Scans, Seitenzahlen oder kaputten Dateien keinen Text", async () => {
    for (const pdf of [scanPdf(), textPdf(["Seite 1", "", ""]), new TextEncoder().encode("%PDF-1.4 kaputt")]) {
      expect(await pdfVolltext(pdf)).toEqual({ text: null, gekuerzt: false });
    }
  });

  it("kennzeichnet Text, der nur aus Stempeln und Wasserzeichen besteht, damit er keinen OCR-Text verdrängt (#1685)", async () => {
    const stempel = "Eingang 01.10.2026 Nr. 4711";
    expect(await pdfVolltext(textPdf([stempel, stempel]))).toEqual({ text: `${stempel} ${stempel}`, gekuerzt: false, nurReste: true });
    const schraeg = NodeCompiler.create().pdf({ mainFileContent: `#rotate(-45deg)[${seite("Kopie")}]` });
    expect(await pdfVolltext(schraeg)).toMatchObject({ text: expect.stringContaining("Kopie"), nurReste: true });
  });

  it("liest höchstens 50 Seiten und meldet, dass mehr da war", async () => {
    const seiten = Array.from({ length: MAX_SEITEN + 1 }, (_, i) => seite(`Seite${i + 1}`));
    const info = vi.spyOn(pdfLeser().leser, "info");
    const lesen = vi.spyOn(pdfLeser().leser, "pageText");
    const text = seiten.slice(0, MAX_SEITEN).join(" ");
    expect(await pdfVolltext(textPdf(seiten))).toEqual({ text, gekuerzt: true });
    expect(lesen).toHaveBeenCalledTimes(50);
    expect(info).not.toHaveBeenCalled();
    expect(await pdfVolltext(textPdf(seiten.slice(0, MAX_SEITEN)))).toEqual({ text, gekuerzt: false });
  });

  it("kennzeichnet das Seitenlimit auch bei 50 leeren Seiten vor dem ersten Text", async () => {
    const pdf = textPdf([...Array.from({ length: 50 }, () => ""), seite("Nachtrag")]);
    expect(await pdfVolltext(pdf)).toEqual({ text: null, gekuerzt: true });
  });

  it("zählt Seitenabstände mit und kürzt bei 1 MB ohne ein halbes UTF-8-Zeichen", async () => {
    const anfang = "ä".repeat(MAX_BYTES / 2 - 1);
    const lesen = vi.spyOn(pdfLeser().leser, "pageText").mockResolvedValueOnce(leserSeite(anfang));
    expect(await pdfVolltext(textPdf(["A", "B"]))).toEqual({ text: `${anfang} B`, gekuerzt: false });
    lesen.mockResolvedValueOnce(leserSeite(anfang));
    expect(await pdfVolltext(textPdf(["A", "Ö", "C"]))).toEqual({ text: `${anfang} `, gekuerzt: true });
    expect(lesen).toHaveBeenCalledTimes(4);
  });

  it("kennzeichnet gekürzte Seiten und liest die nächste Seite weiter", async () => {
    vi.spyOn(pdfLeser().leser, "pageText").mockResolvedValueOnce(leserSeite(seite("Erste"), true));
    expect(await pdfVolltext(textPdf(["A", "Zweite"]))).toEqual({ text: `${seite("Erste")} Zweite`, gekuerzt: true });
  });

  it("erkennt eine unlesbare Datei auch bei einer zweiten Kopie des PDF-Lesers", async () => {
    vi.resetModules();
    const { PdfError: AndererPdfError } = await import("@speicherstadt/pdf");
    const fehler = new AndererPdfError("unreadable");
    expect(fehler).not.toBeInstanceOf(PdfError);
    vi.spyOn(pdfLeser().leser, "pageCount").mockRejectedValueOnce(fehler);
    expect(await pdfVolltext(textPdf(["A"]))).toEqual({ text: null, gekuerzt: false });
  });

  it.each([
    ["crashed", "datei-offen"],
    ["busy", "leser-nicht-verfuegbar"],
    ["closed", "leser-nicht-verfuegbar"],
  ] as const)("lässt den Beleg bei Leserausfall offen (%s)", async (code, status) => {
    vi.spyOn(pdfLeser().leser, "pageText")
      .mockResolvedValueOnce(leserSeite(seite("Erste")))
      .mockRejectedValueOnce(new PdfError(code));
    expect(await pdfVolltext(textPdf(["A", "B"]))).toBe(status);
  });

  // README von @speicherstadt/pdf: „`memory` means the document exceeds the limit on its own“, „A page that hit a limit
  // will hit it again“. Die Zeitgrenze des Lesers je Auftrag zählt kein Warten; ein neuer Versuch scheitert wieder.
  it.each(["memory", "timeout"] as const)("schließt ein PDF ohne Text ab, wenn eine Seite die Grenze des Lesers reißt (%s)", async (code) => {
    vi.spyOn(pdfLeser().leser, "pageText")
      .mockResolvedValueOnce(leserSeite(seite("Erste")))
      .mockRejectedValueOnce(new PdfError(code));
    expect(await pdfVolltext(textPdf(["A", "B"]))).toEqual({ text: null, gekuerzt: false });
  });

  it("lässt den Beleg offen, wenn die Frist samt Warten auf den Leser vor der ersten Seite abläuft", async () => {
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(AbortSignal.abort());
    expect(await pdfVolltext(textPdf(["A", "B"]))).toBe("datei-offen");
  });

  // Sicherheitsprüfung nach dem Merge von #3388: Seiten, die einzeln unter der Zeitgrenze des Lesers bleiben, zusammen
  // aber über der Frist, ließen die Datei sonst offen. Jeder Lauf läse sie wieder bis zum Ablauf der Frist.
  it("schließt mit den gelesenen Seiten als gekürzt ab, wenn die Frist erst beim Lesen abläuft", async () => {
    const frist = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(frist.signal);
    vi.spyOn(pdfLeser().leser, "pageText")
      .mockResolvedValueOnce(leserSeite(seite("Erste")))
      .mockImplementationOnce(async () => {
        frist.abort();
        throw new PdfError("aborted");
      });
    expect(await pdfVolltext(textPdf(["A", "B"]))).toEqual({ text: seite("Erste"), gekuerzt: true });
  });
});
