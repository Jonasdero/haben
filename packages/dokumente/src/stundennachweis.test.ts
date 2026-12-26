import { DEFAULT_OPTIONS } from "@haben/core";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { texts } from "./i18n.ts";
import { BEISPIEL_PNG } from "./layout-beispiele.ts";
import { gmbhSeller, sampleBuyer, sampleSeller } from "./samples.ts";
import { buildTimesheetDraftPdf, timesheetPdf, timesheetPdfData, type TimesheetDocument, type TimesheetEntry } from "./stundennachweis.ts";
import { draftLayers, lesbar } from "./test-pdf.ts";

const hasPoppler = spawnSync("pdftotext", ["-v"]).status === 0;

/** Text eines PDFs mit pdftotext -layout (poppler-utils); nur mit hasPoppler aufrufen */
function pdfText(pdf: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "haben-stundennachweis-"));
  try {
    writeFileSync(join(dir, "nachweis.pdf"), pdf);
    return execFileSync("pdftotext", ["-layout", join(dir, "nachweis.pdf"), "-"], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Wörter eines PDFs mit ihrem Kasten (pdftotext -bbox); nur mit hasPoppler aufrufen */
function pdfWords(pdf: Uint8Array): { page: number; text: string; x0: number; y0: number; x1: number; y1: number }[] {
  const dir = mkdtempSync(join(tmpdir(), "haben-stundennachweis-"));
  try {
    writeFileSync(join(dir, "nachweis.pdf"), pdf);
    const html = execFileSync("pdftotext", ["-bbox", join(dir, "nachweis.pdf"), "-"], { encoding: "utf8" });
    return html
      .split("<page")
      .slice(1)
      .flatMap((seite, page) =>
        [...seite.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)<\/word>/g)].map((m) => ({
          page,
          text: m[5]!,
          x0: Number(m[1]),
          y0: Number(m[2]),
          x1: Number(m[3]),
          y1: Number(m[4]),
        })),
      );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Paare von Wörtern auf derselben Seite, deren Kästen sich überlappen */
function ueberlappendeWoerter(woerter: ReturnType<typeof pdfWords>): string[] {
  return woerter.flatMap((a, i) =>
    woerter
      .slice(i + 1)
      .filter((b) => a.page === b.page && a.x1 > b.x0 + 0.5 && b.x1 > a.x0 + 0.5 && a.y1 > b.y0 + 0.5 && b.y1 > a.y0 + 0.5)
      .map((b) => `${a.text} / ${b.text}`),
  );
}

const entries: TimesheetEntry[] = [
  { workedOn: "2026-10-01", minutes: 90, description: "Konzeption Schnittstelle", project: "Portal", hourlyRateCents: 9500 },
  { workedOn: "2026-10-02", minutes: 100, description: "Umsetzung; Tests", project: "", hourlyRateCents: 9500 },
  { workedOn: "2026-10-05", minutes: 480, description: "Workshop", project: "Portal", hourlyRateCents: 9500 },
];

const doc = (overrides: Partial<TimesheetDocument> = {}): TimesheetDocument => ({
  number: "2026-042",
  issueDate: "2026-11-02",
  currency: "EUR",
  seller: sampleSeller,
  buyer: sampleBuyer,
  entries,
  ...overrides,
});

describe("Stundennachweis (#417)", () => {
  it("zeigt je Eintrag Datum, Projekt, Tätigkeit und Dauer, die Summe in Stunden und Minuten und als Dezimalzahl", () => {
    const data = timesheetPdfData(doc());
    expect(data.title).toBe("Stundennachweis");
    expect(data.meta).toEqual([
      { label: "Zur Rechnung", value: "2026-042 vom 02.11.2026" },
      { label: "Kunde", value: sampleBuyer.name },
      { label: "Leistungszeitraum", value: "01.–05.10.2026" },
    ]);
    expect(data.columns.map((c) => c.label)).toEqual(["Datum", "Projekt", "Tätigkeit", "Dauer"]);
    expect(data.rows).toEqual([
      ["01.10.2026", "Portal", "Konzeption Schnittstelle", "1:30"],
      ["02.10.2026", "", "Umsetzung; Tests", "1:40"],
      ["05.10.2026", "Portal", "Workshop", "8:00"],
    ]);
    // 670 Minuten = 11,1666… Std., gerundet wie die Menge der Position auf Tausendstel
    expect(data.totals).toEqual([{ label: "Stunden gesamt", value: "11:10 (11,167 Std.)" }]);
  });

  it("lässt die Spalte Projekt weg, wenn kein Eintrag eins hat, und zeigt einen einzelnen Arbeitstag als Datum", () => {
    const data = timesheetPdfData(doc({ entries: [{ ...entries[0]!, project: "" }] }));
    expect(data.columns.map((c) => c.label)).toEqual(["Datum", "Tätigkeit", "Dauer"]);
    expect(data.meta.at(-1)).toEqual({ label: "Leistungszeitraum", value: "01.10.2026" });
  });

  it("zeigt den Stundensatz nur bei verschiedenen Sätzen, dann mit einer Summe je Satz", () => {
    const mixed = [...entries, { workedOn: "2026-10-06", minutes: 60, description: "Rufbereitschaft", project: "", hourlyRateCents: 12000 }];
    const data = timesheetPdfData(doc({ entries: mixed }));
    expect(data.columns.map((c) => c.label)).toEqual(["Datum", "Projekt", "Tätigkeit", "Stundensatz", "Dauer"]);
    // Betrag wie überall auf den Belegen, mit geschütztem Leerzeichen vor dem Währungszeichen
    const money = texts("de").money;
    expect(data.rows.at(-1)).toEqual(["06.10.2026", "", "Rufbereitschaft", money(12_000), "1:00"]);
    expect(money(12_000)).toMatch(/^120,00\s€$/);
    expect(data.totals).toEqual([
      { label: `Stunden zu ${money(9500)}`, value: "11:10 (11,167 Std.)" },
      { label: `Stunden zu ${money(12_000)}`, value: "1:00 (1 Std.)" },
      { label: "Stunden gesamt", value: "12:10 (12,167 Std.)" },
    ]);
  });

  it("auf Englisch mit englischen Beschriftungen und Datumsangaben", () => {
    const data = timesheetPdfData(doc({ language: "en" }));
    expect(data.title).toBe("Timesheet");
    expect(data.meta[0]).toEqual({ label: "Relating to invoice", value: "2026-042 of 2 Nov 2026" });
    expect(data.columns.map((c) => c.label)).toEqual(["Date", "Project", "Activity", "Duration"]);
    expect(data.totals).toEqual([{ label: "Total hours", value: "11:10 (11.167 hrs)" }]);
  });

  it("die Dezimalsumme ist die Summe der Positionen: je Satz einmal gerundet, nicht über alle Minuten", () => {
    const twenty = (hourlyRateCents: number): TimesheetEntry => ({ workedOn: "2026-10-01", minutes: 20, description: "", project: "", hourlyRateCents });
    // Je Satz 0,333 Std. wie in den Positionen, zusammen 0,666; über 40 Minuten gerundet wären es 0,667
    expect(timesheetPdfData(doc({ entries: [twenty(9500), twenty(12_000)] })).totals.at(-1)).toEqual({ label: "Stunden gesamt", value: "0:40 (0,666 Std.)" });
  });

  it("ergibt ein PDF mit Dateinamen aus der Rechnungsnummer, ohne Zeichen, die in Dateinamen nicht gehen", () => {
    const nachweis = timesheetPdf(doc({ number: "RE/2026/042", seller: gmbhSeller }));
    expect(nachweis?.filename).toBe("Stundennachweis-RE-2026-042.pdf");
    expect(Buffer.from(nachweis!.pdf.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(timesheetPdf(doc({ language: "en" }))?.filename).toBe("Timesheet-2026-042.pdf");
  });

  it("Titel als Überschrift H1 und im Fenster, das Logo mit dem Firmennamen als Alternativtext (#2399, #2497)", async () => {
    const nachweis = timesheetPdf(doc({ logo: { data: BEISPIEL_PNG, format: "png" } }));
    expect(await lesbar(nachweis!.pdf)).toEqual({ h1: ["Stundennachweis"], bilder: [sampleSeller.name], fenstertitel: true });
  });

  it("nennt den Namenszusatz der Firma in der Fußzeile (#1361)", () => {
    const { footer } = timesheetPdfData(doc({ seller: { ...sampleSeller, namenszusatz: "Inh. Erika Beispiel" } }));
    expect(footer[0]!.slice(0, 2)).toEqual([sampleSeller.name, "Inh. Erika Beispiel"]);
  });

  it("ohne Einträge gibt es keinen Nachweis", () => {
    expect(timesheetPdf(doc({ entries: [] }))).toBeNull();
  });

  it.skipIf(!hasPoppler)("gibt den Fußspalten ihre Breite wie die Rechnung: Die IBAN steht in einer Zeile (#1649)", () => {
    const options = { ...DEFAULT_OPTIONS, footerCustom: true, footerColumns: ["{telefon}", "Geschäftskonto {bank}, IBAN {iban}", "{steuernummer}"] };
    const woerter = pdfWords(timesheetPdf(doc({ options }))!.pdf);
    const konto = woerter.find((wort) => wort.text === "Geschäftskonto")!;
    const zeile = woerter.filter((wort) => Math.abs(wort.y0 - konto.y0) < 1 && wort.x0 >= konto.x0).map((wort) => wort.text);
    expect(zeile.join(" ")).toContain("IBAN DE89 3704 0044 0532 0130 00");
  });

  // Projekt und Tätigkeit dürfen je 200 Zeichen haben (server/functions/leistungen.ts); das PDF ist ab dem Festschreiben
  // gesperrt, ein verdeckter Satz bliebe also. Prüft die Kästen aller Wörter: keine zwei überlappen.
  it.skipIf(!hasPoppler)("lange Projekte, Wörter und Adressen brechen um, statt in die Nachbarspalte zu laufen", () => {
    const lang: TimesheetEntry[] = [
      {
        workedOn: "2026-10-01",
        minutes: 90,
        description: "Implementierungsarbeiten Schnittstellenanbindung Warenwirtschaftssystemintegrationsplattformkonfiguration",
        project: "Kundenportal Relaunch Phase 2 Integration Warenwirtschaft und Lagerverwaltung mit Anbindung an das ERP",
        hourlyRateCents: 9500,
      },
      { workedOn: "2026-10-02", minutes: 60, description: "Abstimmung", project: "Wartung", hourlyRateCents: 14_000 },
    ];
    const seller = { ...sampleSeller, email: "buchhaltung.rechnungseingang.abteilung@sehr-lange-domain-beispiel.example" };
    expect(ueberlappendeWoerter(pdfWords(timesheetPdf(doc({ entries: lang, seller }))!.pdf))).toEqual([]);
  });

  // TDD-Review #2390, Runde 2: Ein Wort, das ungetrennt nicht in die Spalte passt, bekam hinter jedem Zeichen ein U+200B,
  // auch wenn die Silbentrennung es untergebracht hätte. Das U+200B steht in der Textebene, Suchen und Kopieren finden das
  // Wort dann nicht mehr; umbrochen wurde mitten im Wort ohne Trennstrich.
  it.skipIf(!hasPoppler)("ein langes zusammengesetztes Wort trennt die Silbentrennung, ohne Umbruchzeichen in der Textebene", () => {
    const zusammengesetzt: TimesheetEntry[] = [
      { workedOn: "2026-10-01", minutes: 90, description: "Konzeption", project: "Digitalisierungsstrategieberatung", hourlyRateCents: 9500 },
      { workedOn: "2026-10-02", minutes: 90, description: "Abstimmung", project: "Portal", hourlyRateCents: 14_000 },
    ];
    const pdf = timesheetPdf(doc({ entries: zusammengesetzt }))!.pdf;
    expect(pdfText(pdf)).not.toContain("​");
    expect(ueberlappendeWoerter(pdfWords(pdf))).toEqual([]);
  });

  it.skipIf(!hasPoppler)("ein Wort ohne Trennstelle bricht in der Zelle trotzdem um, statt in die Nachbarspalte zu laufen", () => {
    const ohneTrennstelle: TimesheetEntry[] = [
      { workedOn: "2026-10-01", minutes: 90, description: "Abstimmung", project: "4711081500004711081500004711081500004711", hourlyRateCents: 9500 },
      { workedOn: "2026-10-02", minutes: 90, description: "Abstimmung", project: "Portal", hourlyRateCents: 14_000 },
    ];
    expect(ueberlappendeWoerter(pdfWords(timesheetPdf(doc({ entries: ohneTrennstelle }))!.pdf))).toEqual([]);
  });

  it.skipIf(!hasPoppler)("auch der lange Zahlenteil einer Projektkennung bleibt in der Projektspalte", () => {
    const nummer = "4711081500004711081500004711081500004711";
    const projekt = [{ ...entries[0]!, project: `Projekt-${nummer}` }, entries[1]!];
    const woerter = pdfWords(timesheetPdf(doc({ entries: projekt }))!.pdf);
    const nachbarspalte = woerter.find((wort) => wort.text === "Tätigkeit")!;
    const projektspalte = woerter.find((wort) => wort.text === "Projekt")!;
    const zweiteZeile = woerter.find((wort) => wort.text === "02.10.2026")!;
    const teile = woerter.filter((wort) => wort.y0 > projektspalte.y0 && wort.y0 < zweiteZeile.y0 && Math.abs(wort.x0 - projektspalte.x0) < 0.5);
    expect(teile.map((wort) => wort.text.replace(/[\u00AD\u200B]/gu, "")).join("")).toBe(`Projekt-${nummer}`);
    for (const teil of teile) expect(teil.x1).toBeLessThan(nachbarspalte.x0);
  });

  it.skipIf(!hasPoppler)("das PDF trägt Kopf, Einträge, Summe und den Fuß mit den Pflichtangaben der GmbH", () => {
    const text = pdfText(timesheetPdf(doc({ number: "RE/2026/042", seller: gmbhSeller }))!.pdf);
    expect(text).toContain("Stundennachweis");
    expect(text).toMatch(/Zur Rechnung\s+RE\/2026\/042 vom 02\.11\.2026/);
    expect(text).toMatch(/01\.10\.2026\s+Portal\s+Konzeption Schnittstelle\s+1:30/);
    expect(text).toMatch(/Stunden gesamt\s+11:10 \(11,167 Std\.\)/);
    expect(text).toContain("Geschäftsführung");
  });

  describe("zum Rechnungsentwurf (#2397)", () => {
    const { number: _nummer, ...entwurf } = doc();

    it("nennt statt der Nummer den Entwurf mit seinem Datum, sonst derselbe Inhalt", () => {
      const data = timesheetPdfData({ ...entwurf, number: null });
      const final = timesheetPdfData(doc());
      expect(data.meta[0]).toEqual({ label: "Zur Rechnung", value: "Entwurf vom 02.11.2026" });
      expect(data.docTitle).toBe("Stundennachweis ENTWURF");
      expect({ ...data, meta: data.meta.slice(1), docTitle: null }).toEqual({ ...final, meta: final.meta.slice(1), docTitle: null });
      expect(timesheetPdfData({ ...entwurf, language: "en", number: null }).meta[0]).toEqual({ label: "Relating to invoice", value: "Draft of 2 Nov 2026" });
    });

    it("trägt den Vermerk auf jeder Seite über dem Inhalt, der festgeschriebene Nachweis keinen", async () => {
      const viele = Array.from({ length: 80 }, (_, i) => ({ ...entries[i % entries.length]! }));
      const nachweis = buildTimesheetDraftPdf({ ...entwurf, entries: viele });
      const layers = await draftLayers(nachweis!.pdf);
      expect(layers.length).toBeGreaterThan(1);
      expect(layers.every((l) => l.marked && l.overContent)).toBe(true);
      expect((await draftLayers(timesheetPdf(doc({ entries: viele }))!.pdf)).some((l) => l.marked)).toBe(false);
    });

    it("Dateiname wie beim Rechnungsentwurf, nach Sprache; ohne Einträge keiner", () => {
      expect(buildTimesheetDraftPdf(entwurf)?.filename).toBe("Stundennachweis-Entwurf-2026-11-02.pdf");
      expect(buildTimesheetDraftPdf({ ...entwurf, language: "en" })?.filename).toBe("Timesheet-Draft-2026-11-02.pdf");
      expect(buildTimesheetDraftPdf({ ...entwurf, entries: [] })).toBeNull();
    });

    it.skipIf(!hasPoppler)("das PDF nennt den Entwurf statt einer Nummer", () => {
      const text = pdfText(buildTimesheetDraftPdf(entwurf)!.pdf);
      expect(text).toMatch(/Zur Rechnung\s+Entwurf vom 02\.11\.2026/);
      expect(text).not.toContain("2026-042");
    });
  });
});

describe("Uhrzeiten im Stundennachweis (#2572)", () => {
  const mitZeit: TimesheetEntry[] = [{ ...entries[0]!, startMinute: 540, endMinute: 630 }, entries[1]!];

  it("zeigt sie neben dem Datum; Einträge ohne Uhrzeit und die Summen bleiben", () => {
    const data = timesheetPdfData(doc({ entries: mitZeit }));
    expect(data.rows.map((r) => r[0])).toEqual(["01.10.2026 9:00–10:30", "02.10.2026"]);
    expect(data.totals).toEqual(timesheetPdfData(doc({ entries: entries.slice(0, 2) })).totals);
  });

  it("auf Englisch", () => {
    expect(timesheetPdfData(doc({ language: "en", entries: mitZeit })).rows[0]![0]).toBe("1 Oct 2026 9:00–10:30");
  });

  it.skipIf(!hasPoppler)("stehen im PDF, ohne sich mit der langen Tätigkeit zu überlappen", () => {
    const lang = { ...mitZeit[0]!, project: "Warenwirtschaftsschnittstellenprojekt", description: "Abstimmung ".repeat(30) };
    const pdf = timesheetPdf(doc({ entries: [lang] }))!.pdf;
    expect(pdfText(pdf)).toContain("9:00–10:30");
    expect(ueberlappendeWoerter(pdfWords(pdf))).toEqual([]);
  });
});

describe("Summen je Position bei Artikeln (#2920)", () => {
  const eintrag = (position: string | null, minutes: number, extra: Partial<TimesheetEntry> = {}): TimesheetEntry => ({
    workedOn: "2026-10-01",
    minutes,
    description: "",
    project: "",
    hourlyRateCents: 9500,
    position,
    ...extra,
  });

  it("nennt je Artikel seine Summe, ohne Artikel die je Satz", () => {
    const data = timesheetPdfData(doc({ entries: [eintrag("Beratung", 60), eintrag("Entwicklung", 120), eintrag(null, 30)] }));
    expect(data.totals.map((t) => t.label.replace(/\s/g, " "))).toEqual([
      "Beratung: Stunden zu 95,00 €",
      "Entwicklung: Stunden zu 95,00 €",
      "Stunden zu 95,00 €",
      "Stunden gesamt",
    ]);
  });

  it("zwei gleich benannte Artikel zum selben Satz bleiben zwei Positionen, gerundet wie auf der Rechnung", () => {
    const data = timesheetPdfData(doc({ entries: [eintrag("Beratung", 20, { articleId: "a" }), eintrag("Beratung", 20, { articleId: "b" })] }));
    // 2 × 0,333 Std. auf der Rechnung, nicht 0,667
    expect(data.totals.at(-1)!.value).toContain("0,666");
  });
});
