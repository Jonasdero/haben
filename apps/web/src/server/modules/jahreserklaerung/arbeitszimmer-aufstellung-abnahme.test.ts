import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildArbeitszimmerAufstellungPdf } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

vi.mock("../../rollen.ts", () => ({ pruefeZugriff: vi.fn(async () => ({ id: "inhaber", role: "inhaber" })) }));

/*
 * Abnahme der Arbeitszimmer-Jahresaufstellung (#3716): Ein gebuchtes Jahr aus den Bausteinen der Anwendung
 * (Belege, Abrechnungen, Bank) geht durch `arbeitszimmerAufstellungJahr` und `buildArbeitszimmerAufstellungPdf` bis in den
 * PDF-Text. Dazu die Ränder, die die Einzeltests nicht am PDF prüfen: ein Jahr mit Daten ohne Journal (kein PDF, Route
 * 404) und das Vorzeichen einer Stornozeile. Alle Namen, Beträge und Belege sind erfunden und rund.
 */

function pdfText(pdf: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "haben-az-abnahme-"));
  try {
    writeFileSync(join(dir, "aufstellung.pdf"), pdf);
    return execFileSync("pdftotext", ["-layout", join(dir, "aufstellung.pdf"), "-"], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function dkbCsv(date: string, amount: string) {
  const columns = [
    "Buchungsdatum",
    "Wertstellung",
    "Status",
    "Zahlungspflichtige*r",
    "Zahlungsempfänger*in",
    "Verwendungszweck",
    "Umsatztyp",
    "IBAN",
    "Betrag (€)",
    "Gläubiger-ID",
    "Mandatsreferenz",
    "Kundenreferenz",
  ];
  const row = [date, date, "Gebucht", "Testfirma", "Lieferant", "Erstattung", "Eingang", "", amount, "", "", ""];
  const csvRow = (cells: string[]) => cells.map((c) => `"${c}"`).join(";");
  return new TextEncoder().encode(`"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n${csvRow(columns)}\n${csvRow(row)}\n`);
}

describe.skipIf(!testDatabaseUrl)("Jahresaufstellung Arbeitszimmer: Abnahme und Ränder (#3716)", () => {
  let documents: typeof import("../belege/documents.ts");
  let cancellation: typeof import("../belege/cancellation.ts");
  let bank: typeof import("../bank/index.ts");
  let annual: typeof import("./annual.ts");
  let aufstellung: typeof import("./arbeitszimmer-aufstellung.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("../belege/documents.ts");
    cancellation = await import("../belege/cancellation.ts");
    bank = await import("../bank/index.ts");
    annual = await import("./annual.ts");
    aufstellung = await import("./arbeitszimmer-aufstellung.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    fileSeq = 0;
    await leeren(
      sql,
    )`truncate document_settlements, document_cancellations, write_offs, vat_returns, allocations, bank_transactions, bank_imports, bank_accounts,
      cash_entries, journal_lines, journal_entries, document_splits, document_amounts, documents, recurring_documents, pauschalen, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, kleinunternehmer, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 1', '198/113/10010',
              'DE123456789', 'BY', 'DE89370400440532013000', 'ist', 'SKR03', false, 'einzelunternehmen')`;
  });

  /** 24 von 48 qm: die Hälfte betrieblich, die Hälfte privat */
  const flaeche = { kind: "area", business: 24_000, total: 48_000 } as const;

  interface Position {
    category: "arbeitszimmer" | "privatentnahme";
    ownAccountId: null;
    taxRate: number;
    net: number;
    tax?: number | null;
    description: string;
    parentId: number | null;
    allocation?: { kind: "area"; business: number; total: number };
  }

  async function hochladen(praefix: string) {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x53, fileSeq % 256, Math.floor(fileSeq / 256), 61]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `${praefix}-${fileSeq}.jpg` });
    return id;
  }

  /** Ein Terminbeleg mit Arbeitszimmer-Position und Entnahme nach Fläche; `bezahltAm` setzt „Bezahlt am“ bei privat bezahlt */
  async function terminBeleg(
    datum: string,
    gesamt: number,
    privat: number,
    beschreibung = "Miete Arbeitszimmer",
    optionen: { bezahltAm?: string; buchen?: boolean } = {},
  ) {
    const id = await hochladen("abnahme");
    const steuer = (net: number) => Math.round((net * 19) / 100);
    const positionen: Position[] = [
      { category: "arbeitszimmer", ownAccountId: null, taxRate: 1900, net: gesamt - privat, description: beschreibung, parentId: null },
    ];
    if (privat > 0)
      positionen.push({ category: "privatentnahme", ownAccountId: null, taxRate: 1900, net: privat, description: "", parentId: 1, allocation: flaeche });
    await documents.updateDocument(actor, id, {
      supplierName: "Hausverwaltung Muster",
      supplierUstId: "",
      invoiceNumber: `AB-${fileSeq}`,
      documentDate: datum,
      dueDate: null,
      category: null,
      payment: "privat",
      paidAt: optionen.bezahltAm ?? null,
      note: "",
      privateShare: 0,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [{ taxRate: 1900, net: gesamt, tax: steuer(gesamt) }],
      positions: positionen,
    } as Parameters<typeof documents.updateDocument>[2]);
    if (optionen.buchen !== false) await documents.bookDocument(actor, id);
    return id;
  }

  /** Ein Abrechnungsbeleg auf Ziel mit Gutschrift; die Erstattung holt ihn später als Bankeingang ein */
  async function abrechnungBeleg(
    datum: string,
    kosten: readonly { taxRate: number; gesamt: number; privat: number; beschreibung: string }[],
    saldo: number,
    zahlungen: number,
  ) {
    const id = await hochladen("abrechnung");
    const positionen: Position[] = [];
    for (const k of kosten) {
      positionen.push({
        category: "arbeitszimmer",
        ownAccountId: null,
        taxRate: k.taxRate,
        net: k.gesamt - k.privat,
        description: k.beschreibung,
        parentId: null,
      });
      if (k.privat === 0) continue;
      positionen.push({
        category: "privatentnahme",
        ownAccountId: null,
        taxRate: k.taxRate,
        net: k.privat,
        description: "",
        parentId: positionen.length,
        allocation: flaeche,
      });
    }
    const aufwand = positionen.reduce((summe, p) => summe + p.net + Math.round((p.net * p.taxRate) / 10_000), 0);
    await documents.updateDocument(actor, id, {
      supplierName: "Hausverwaltung Muster",
      supplierUstId: "",
      invoiceNumber: `AB-${fileSeq}`,
      documentDate: datum,
      dueDate: null,
      category: null,
      payment: "bank",
      erstattetBezahltes: true,
      note: "",
      privateShare: 0,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [],
      positions: positionen,
      abrechnung: { aufwand, zahlungen: [zahlungen], saldo, kostensumme: aufwand, betrag: saldo },
    } as Parameters<typeof documents.updateDocument>[2]);
    await documents.bookDocument(actor, id);
    return id;
  }

  /** Die Erstattung einer Gutschrift als Bankeingang zuordnen */
  async function erstatten(documentId: string, datum: string, betrag: string) {
    const [jahr, monat, tag] = datum.split("-");
    fileSeq++;
    await bank.importStatement(actor, { bytes: dkbCsv(`${tag}.${monat}.${jahr!.slice(2)}`, betrag), filename: `erstattung-${fileSeq}.csv` }, null);
    const [tx] = await sql<{ id: string; amount: number }[]>`select id, amount from bank_transactions where booking_date = ${datum}`;
    await bank.allocate(actor, { kind: "document", transactionId: tx!.id, documentId, amount: tx!.amount });
  }

  const zeilen = (a: import("@haben/core").ArbeitszimmerAufstellung) => [...a.halbjahre.flatMap((h) => h.monate.flatMap((m) => m.zeilen)), ...a.ohneZahlung];
  const firma = { name: "Testfirma", strasse: "Musterstraße 1", plz: "93047", ort: "Regensburg" };

  it("Abnahme: gebuchtes Jahr → Jahresaufstellung → PDF-Text mit allen Regeln in einem Datensatz", async () => {
    // Miete privat bezahlt mit „Bezahlt am“ im selben Monat: eine Zeile am Zahltag, keine Gegenzeile (#3709)
    await terminBeleg("2025-06-01", 60_000, 30_000, "Miete Arbeitszimmer", { bezahltAm: "2025-06-15" });
    // Gutschrift Betriebskosten und Heizung (Beleg im April, Erstattung im Mai)
    const betriebskosten = await abrechnungBeleg("2025-04-15", [{ taxRate: 1900, gesamt: 10_000, privat: 5_000, beschreibung: "Hausmeister" }], -5_950, 17_850);
    await erstatten(betriebskosten, "2025-05-05", "59,50");
    // Wasserabrechnung: Gutschrift Frischwasser (7 %) und Abwasser (0 %), Erstattung im September
    const wasser = await abrechnungBeleg(
      "2025-08-20",
      [
        { taxRate: 700, gesamt: 10_000, privat: 0, beschreibung: "Frischwasser" },
        { taxRate: 0, gesamt: 5_000, privat: 0, beschreibung: "Abwasser" },
      ],
      -16_050,
      31_750,
    );
    await erstatten(wasser, "2025-09-10", "160,50");

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const rows = zeilen(a);
    expect(a.ohneZahlung).toEqual([]);
    expect(rows).toHaveLength(4);
    expect(rows.map((z) => z.datum).sort()).toEqual(["2025-05-05", "2025-06-15", "2025-09-10", "2025-09-10"]);
    const zeile = (name: string) => rows.filter((z) => z.bezeichnung === name);
    expect(zeile("Miete Arbeitszimmer")).toHaveLength(1);
    expect(zeile("Miete Arbeitszimmer")[0]).toMatchObject({
      datum: "2025-06-15",
      betrieblich: 30_000,
      netto: 30_000,
      steuer: 5_700,
      brutto: 35_700,
      privat: 35_700,
    });
    expect(zeile("Gutschrift Betriebskosten und Heizung")).toHaveLength(1);
    expect(zeile("Gutschrift Betriebskosten und Heizung")[0]).toMatchObject({
      datum: "2025-05-05",
      betrieblich: -2_500,
      netto: -2_500,
      steuer: -475,
      brutto: -2_975,
      privat: -2_975,
    });
    expect(zeile("Gutschrift Frischwasser")).toHaveLength(1);
    expect(zeile("Gutschrift Frischwasser")[0]).toMatchObject({ datum: "2025-09-10", betrieblich: -10_000, netto: -10_000, steuer: -700, brutto: -10_700 });
    expect(Math.abs(zeile("Gutschrift Frischwasser")[0]!.privat)).toBe(0);
    expect(zeile("Gutschrift Abwasser")).toHaveLength(1);
    expect(zeile("Gutschrift Abwasser")[0]).toMatchObject({ datum: "2025-09-10", betrieblich: -5_350, netto: -5_350, brutto: -5_350 });
    expect(Math.abs(zeile("Gutschrift Abwasser")[0]!.steuer)).toBe(0);
    expect(Math.abs(zeile("Gutschrift Abwasser")[0]!.privat)).toBe(0);

    // E6003101-Zeile = Summe betrieblich; kein Abgleich, weil beide gleich sind; Summe in Euro trägt dasselbe Netto
    const summeBetrieblich = rows.reduce((summe, z) => summe + z.betrieblich, 0);
    expect(summeBetrieblich).toBe(12_150);
    expect(a.euerAufwendungen).toBe(12_150);
    expect(await annual.euerYear(2025).then((e) => e.figures.arbeitszimmer)).toBe(12_150);
    expect(a.zusammenfassung).toEqual({ netto: 12_150, steuer: 4_525, brutto: 16_675, privat: 32_725, gesamt: 49_400, vorsteuerAbziehbar: 4_525 });
    expect(a.zusammenfassung.netto).toBe(a.euerAufwendungen);
    expect(a.hinweise.filter((h) => h.startsWith("Abgleich mit der Anlage EÜR"))).toEqual([]);
    expect(a.belege.map((b) => b.id)).toEqual(["A", "B", "C"]);

    const pdf = buildArbeitszimmerAufstellungPdf(a, firma, "2025-12-31");
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    const text = pdfText(pdf);
    const flach = text.replace(/\s+/g, " ");
    expect(text.split("\f").filter((s) => s.trim() !== "")).toHaveLength(3);
    expect(text).toContain("Seite 1 von 3");
    expect(text).toContain("Seite 3 von 3");
    // Kopf mit Steuerpflichtigem und Anschrift des Betriebs, die Anschrift genau einmal (#3621)
    expect(flach).toContain("Steuerpflichtiger: Testfirma");
    expect(flach).toContain("Anschrift des Betriebs: Musterstraße 1, 93047 Regensburg");
    expect(flach.match(/Musterstraße 1/g)).toHaveLength(1);
    expect(flach).toContain("Mai bis September 2025 · 3 Quelldokumente · 3 Buchungsvorgänge · 4 Buchungspositionen");
    // Die drei Gutschrift-Zeilen stehen im Text
    expect(flach).toContain("Gutschrift Betriebskosten und Heizung");
    expect(flach).toContain("Gutschrift Frischwasser");
    expect(flach).toContain("Gutschrift Abwasser");
    // E6003101-Zeile = Summe betrieblich; „Summe in Euro“ trägt dasselbe Netto (hier gleich)
    expect(flach).toContain("In Anlage EÜR, Kennzahl E6003101, berücksichtigte tatsächliche Aufwendungen: 121,50 €");
    expect(flach).toContain("Summe in Euro 121,50 45,25 166,75 327,25 494,00");
    // Keine Vorsteuer-Kontrollsumme, kein falscher Rundungssatz, kein Abgleich bei gleichen Werten
    expect(flach).not.toContain("Die gebuchte Vorsteuer");
    expect(flach).not.toContain("bei Belegen mit weiteren Positionen");
    expect(flach).not.toContain("Abgleich mit der Anlage EÜR");
    expect(flach).not.toContain("Rundungsbetrag");
    expect(flach).not.toContain("Ohne Zahlung");
  }, 60_000);

  it("Jahr mit Daten ohne Journal hat kein Blatt und die Route antwortet 404; gebucht liefert sie das PDF", async () => {
    const { Route } = await import("../../../routes/api/jahreserklaerung/arbeitszimmer.$jahr.ts");
    const { handlers } = Route.options.server as { handlers: { GET: (args: { request: Request; params: { jahr: string } }) => Promise<Response> } };
    /** Der Name, wie ihn der Browser aus `Content-Disposition` liest */
    const dateiname = (r: Response) =>
      decodeURIComponent(/^attachment; filename\*=UTF-8''([A-Za-z0-9\-._~!%]+)$/.exec(r.headers.get("content-disposition")!)![1]!);
    const abruf = (jahr: string) => handlers.GET({ request: new Request(`http://localhost/api/jahreserklaerung/arbeitszimmer/${jahr}`), params: { jahr } });

    // Beleg im Bestand, aber keine Journalbuchung: Das Jahr hat Daten und trotzdem kein Blatt
    const id = await terminBeleg("2025-02-10", 20_000, 10_000, "Miete Arbeitszimmer", { buchen: false });
    expect(await aufstellung.arbeitszimmerAufstellungJahr(2025)).toBeNull();
    expect(await aufstellung.arbeitszimmerAufstellungVorhanden(2025)).toBe(false);
    expect(await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31")).toBeNull();
    const leer = await abruf("2025");
    expect(leer.status).toBe(404);
    expect(await leer.text()).toContain("Für dieses Jahr gibt es keine Jahresaufstellung des Arbeitszimmers.");

    await documents.bookDocument(actor, id);
    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    expect(a.kopf.zeilen).toBe(1);
    expect(a.belege).toHaveLength(1);
    expect(await aufstellung.arbeitszimmerAufstellungVorhanden(2025)).toBe(true);
    const antwort = await abruf("2025");
    expect(antwort.status).toBe(200);
    expect(antwort.headers.get("content-type")).toBe("application/pdf");
    expect(dateiname(antwort)).toBe("Jahresaufstellung-Arbeitszimmer-2025-Testfirma.pdf");
    const pdf = new Uint8Array(await antwort.arrayBuffer());
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
    const text = pdfText(pdf);
    expect(text.split("\f").filter((s) => s.trim() !== "")).toHaveLength(3);
    expect(text).toContain("Steuerpflichtiger: Testfirma");
    expect(text).toContain("100,00");

    // Haben speichert das Blatt nicht: Dateiname und PDF nennen den heutigen Namen des Betriebs (#2535)
    await sql`update company set name = 'Käthe Groß IT · Beratung e.K.' where id = 1`;
    const umbenannt = await abruf("2025");
    expect(dateiname(umbenannt)).toBe("Jahresaufstellung-Arbeitszimmer-2025-Käthe-Groß-IT-Beratung-e.K.pdf");
    expect(pdfText(new Uint8Array(await umbenannt.arrayBuffer()))).toContain("Steuerpflichtiger: Käthe Groß IT · Beratung e.K.");
    await sql`update company set name = ${'A/B "Bau"\r\nX: 1; ../GbR.'} where id = 1`;
    expect(dateiname(await abruf("2025"))).toBe("Jahresaufstellung-Arbeitszimmer-2025-A-B-Bau-X-1;-..-GbR.pdf");
    // 200 Byte − 36 − „-“ − „.pdf“ = 159: 79 Umlaute
    await sql`update company set name = ${"ü".repeat(200)} where id = 1`;
    expect(dateiname(await abruf("2025"))).toBe(`Jahresaufstellung-Arbeitszimmer-2025-${"ü".repeat(79)}.pdf`);
    // Eine unpassende Adresse gibt keinen Dateinamen
    for (const jahr of ["abc", "2025\r\nSet-Cookie: a=1", "../2025", "2025.5", "1999"]) {
      const unpassend = await abruf(jahr);
      expect([jahr, unpassend.status, unpassend.headers.get("content-disposition")]).toEqual([jahr, 404, null]);
    }
  }, 60_000);

  it("Stornozeile trägt ihr Minus in den Spalten des PDF und die Summe in Euro steht auf 0,00", async () => {
    const id = await terminBeleg("2025-03-10", 40_000, 20_000, "Miete Arbeitszimmer");
    await cancellation.cancelDocument(actor, id, { reason: "Doppelt erfasst" }, "2025-12-31");

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const rows = zeilen(a);
    expect(rows).toHaveLength(2);
    const storno = rows.find((z) => z.betrieblich < 0)!;
    expect(storno).toMatchObject({ netto: -20_000, steuer: -3_800, brutto: -23_800, betrieblich: -20_000 });
    expect(a.zusammenfassung).toEqual({ netto: 0, steuer: 0, brutto: 0, privat: 0, gesamt: 0, vorsteuerAbziehbar: 0 });
    expect(a.hinweise.filter((h) => h.startsWith("Abgleich mit der Anlage EÜR"))).toEqual([]);

    const pdf = buildArbeitszimmerAufstellungPdf(a, firma, "2025-12-31");
    const text = pdfText(pdf);
    const flach = text.replace(/\s+/g, " ");
    expect(text.split("\f").filter((s) => s.trim() !== "")).toHaveLength(3);
    expect(flach).toContain("-200,00");
    expect(flach).toContain("-38,00");
    expect(flach).toContain("-238,00");
    expect(flach).toContain("Summe in Euro 0,00 0,00 0,00 0,00 0,00");
    expect(flach).toContain("berücksichtigte tatsächliche Aufwendungen: 0,00 €");
  }, 60_000);
});
