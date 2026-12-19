import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Arbeitszimmer-Jahresaufstellung bei Abrechnungsbelegen (#3369): Gebucht wird bei einer Abrechnung über einen Zeitraum
 * die Differenz aus Aufwand und Zahlungen (Saldo), nicht die Aufstellung der Kosten (#3005, docs/adr/abrechnung-privatanteil.md).
 * Die Aufstellung muss deshalb dieselben Werte tragen wie das Journal: den Saldo je Steuersatz und seinen privaten Anteil
 * aus `abrechnungPrivatteil`, nicht die Kostenpositionen. Alle Beträge sind erfunden.
 */

function pdfText(pdf: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "haben-az-abrechnung-"));
  try {
    writeFileSync(join(dir, "aufstellung.pdf"), pdf);
    return execFileSync("pdftotext", ["-layout", join(dir, "aufstellung.pdf"), "-"], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!testDatabaseUrl)("Jahresaufstellung Arbeitszimmer bei Abrechnungen (Postgres, #3369)", () => {
  let documents: typeof import("../belege/documents.ts");
  let aufstellung: typeof import("./arbeitszimmer-aufstellung.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("../belege/documents.ts");
    aufstellung = await import("./arbeitszimmer-aufstellung.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    fileSeq = 0;
    await leeren(sql)`truncate document_cancellations, vat_returns, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, recurring_documents, pauschalen, year_closings, company cascade`;
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04") {
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', ${kontenrahmen}, false, 'einzelunternehmen')`;
  }

  /** 24 von 48 qm: die Hälfte betrieblich, die Hälfte privat */
  const flaeche = { kind: "area", business: 24_000, total: 48_000 } as const;

  /** Eine Position, wie das Formular sie schickt; die Steuer der Entnahme rechnet der Server nach */
  interface Position {
    category: "arbeitszimmer" | "privatentnahme";
    ownAccountId: null;
    taxRate: number;
    net: number;
    description: string;
    parentId: number | null;
    allocation?: { kind: "area"; business: number; total: number };
  }

  /** Die Positionen eines Belegs: je Satz die betriebliche Position und die Entnahme nach Fläche (halbe-halbe) */
  function positionen(kosten: readonly { taxRate: number; gesamt: number; privat: number }[], beschreibung: string): Position[] {
    const zeilen: Position[] = [];
    for (const k of kosten) {
      zeilen.push({ category: "arbeitszimmer", ownAccountId: null, taxRate: k.taxRate, net: k.gesamt - k.privat, description: beschreibung, parentId: null });
      if (k.privat === 0) continue;
      const platz = zeilen.length;
      zeilen.push({ category: "privatentnahme", ownAccountId: null, taxRate: k.taxRate, net: k.privat, description: "", parentId: platz, allocation: flaeche });
    }
    return zeilen;
  }

  /** Eine Datei, die als Bild durchgeht; der Name zählt mit, damit die Belegnummer im Test vorhersagbar bleibt */
  async function hochladen(praefix: string) {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x53, fileSeq % 256, Math.floor(fileSeq / 256), 61]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `${praefix}-${fileSeq}.jpg` });
    return id;
  }

  /** Ein gewöhnlicher Beleg (Terminbeleg) mit Arbeitszimmer-Position und Entnahme nach Fläche; `privat` 0 heißt: keine Entnahme */
  async function terminBeleg(datum: string, gesamt: number, privat: number, beschreibung = "Miete Arbeitszimmer") {
    const id = await hochladen("arbeitszimmer");
    const steuer = (net: number) => Math.round((net * 19) / 100);
    await documents.updateDocument(actor, id, {
      supplierName: "Hausverwaltung Muster",
      supplierUstId: "",
      invoiceNumber: `AZ-${fileSeq}`,
      documentDate: datum,
      dueDate: null,
      category: null,
      payment: "privat",
      note: "",
      privateShare: 0,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [{ taxRate: 1900, net: gesamt, tax: steuer(gesamt) }],
      positions: positionen([{ taxRate: 1900, gesamt, privat }], beschreibung),
    } as Parameters<typeof documents.updateDocument>[2]);
    await documents.bookDocument(actor, id);
    return id;
  }

  /**
   * Ein Abrechnungsbeleg über einen Zeitraum (#3005): die Positionen sind die Aufstellung der Kosten, gebucht wird der Saldo
   * `saldo` aus Aufwand minus Zahlungen. Die Beträge je Satz und den Privatanteil rechnet der Server beim Speichern und
   * Buchen (`abrechnungAmounts`, `abrechnungPrivatteil`).
   */
  async function abrechnungBeleg(
    datum: string,
    kosten: readonly { taxRate: number; gesamt: number; privat: number }[],
    saldo: number,
    zahlungen: number,
    beschreibung: string,
  ) {
    const id = await hochladen("abrechnung");
    const zeilen = positionen(kosten, beschreibung);
    const aufwand = zeilen.reduce((summe, p) => summe + p.net + Math.round((p.net * p.taxRate) / 10_000), 0);
    await documents.updateDocument(actor, id, {
      supplierName: "Hausverwaltung Muster",
      supplierUstId: "",
      invoiceNumber: `AZ-${fileSeq}`,
      documentDate: datum,
      dueDate: null,
      category: null,
      payment: "bank",
      note: "",
      privateShare: 0,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [],
      positions: zeilen,
      abrechnung: { aufwand, zahlungen: [zahlungen], saldo, kostensumme: aufwand, betrag: saldo },
    } as Parameters<typeof documents.updateDocument>[2]);
    await documents.bookDocument(actor, id);
    return id;
  }

  /** Saldo eines Kontos im Journal (Soll minus Haben) */
  async function saldoKonto(konto: string) {
    const [row] = await sql<{ saldo: number }[]>`select coalesce(sum(l.debit - l.credit), 0)::int as saldo
      from journal_lines l join journal_entries e on e.id = l.entry_id where l.account = ${konto}`;
    return row!.saldo;
  }

  const KONTENRAHMEN = [
    { kontenrahmen: "SKR03", aufwand: "4288", entnahme: "1800", einlage: "1890" },
    { kontenrahmen: "SKR04", aufwand: "6348", entnahme: "2100", einlage: "2180" },
  ] as const;

  for (const { kontenrahmen, aufwand, entnahme, einlage } of KONTENRAHMEN) {
    it(`trägt für ${kontenrahmen} dieselben Werte wie das Journal (Terminbeleg, Abrechnung mit USt, 0 %, Gutschrift)`, async () => {
      await firma(kontenrahmen);
      await terminBeleg("2025-02-10", 40_000, 20_000);
      // Aufwand 1.000,00 € und 190,00 € USt, davon 50 % privat; Zahlungen 833,00 €, Nachzahlung 357,00 €
      await abrechnungBeleg("2025-04-15", [{ taxRate: 1900, gesamt: 100_000, privat: 50_000 }], 35_700, 83_300, "Betriebskosten");
      // Hausverwaltung ohne USt: Aufwand 300,00 €, Zahlungen 180,00 €, Nachzahlung 120,00 €
      await abrechnungBeleg("2025-06-20", [{ taxRate: 0, gesamt: 30_000, privat: 15_000 }], 12_000, 18_000, "Hausverwaltung");
      // Gutschrift: Aufwand wie oben, Zahlungen 1.428,00 €, Guthaben 238,00 €
      await abrechnungBeleg("2025-09-30", [{ taxRate: 1900, gesamt: 100_000, privat: 50_000 }], -23_800, 142_800, "Gutschrift Betriebskosten");

      const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
      const zeilen = a.zeitraeume.flatMap((z) => z.zeilen);
      const zeile = (beleg: string) => zeilen.find((z) => z.beleg === beleg)!;
      // Terminbeleg unverändert: Entnahme brutto 200,00 + 38,00 USt
      expect(zeile("AZ-1")).toMatchObject({ konto: aufwand, netto: 20_000, steuer: 3_800, betrieblich: 20_000, privat: 23_800 });
      // Abrechnung mit USt: Saldo 300,00 netto und 57,00 USt, je Satz einmal gerundet, davon 50 % privat
      expect(zeile("AZ-2")).toMatchObject({ konto: aufwand, netto: 15_000, steuer: 2_850, betrieblich: 15_000, privat: 17_850 });
      // 0 %: Saldo 120,00 netto, privat 60,00
      expect(zeile("AZ-3")).toMatchObject({ konto: aufwand, netto: 6_000, steuer: 0, betrieblich: 6_000, privat: 6_000 });
      // Guthaben dreht Saldo und Entnahme ins Minus
      expect(zeile("AZ-4")).toMatchObject({ konto: aufwand, netto: -10_000, steuer: -1_900, betrieblich: -10_000, privat: -11_900 });

      const summeBetrieblich = zeilen.reduce((summe, z) => summe + z.betrieblich, 0);
      const summePrivat = zeilen.reduce((summe, z) => summe + z.privat, 0);
      expect(summeBetrieblich).toBe(31_000);
      expect(summePrivat).toBe(35_750);
      // Die Summe privat ist der Saldo der Privatentnahmen im Journal, betrieblich der des Arbeitszimmerkontos
      expect(await saldoKonto(aufwand)).toBe(summeBetrieblich);
      expect(await saldoKonto(entnahme)).toBe(summePrivat);
      // Der privat bezahlte Terminbeleg steht auf der Privateinlage (1890/2180) mit dem Bruttobetrag
      expect(await saldoKonto(einlage)).toBe(-47_600);

      // Auf dem PDF stehen Netto und USt des betrieblichen Anteils am Saldo und die Summenzeile mit derselben Summe privat
      const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
      const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
      expect(blatt).toContain("150,00 € netto · 28,50 € USt");
      expect(blatt).toContain("60,00 € netto · 0,00 € USt");
      expect(blatt).toContain("310,00 357,50");
    }, 30_000);
  }

  it("setzt eine Abrechnung mit zwei Steuersätzen je Satz in eine eigene Zeile", async () => {
    await firma("SKR03");
    // Aufwand 1.000,00 € netto (600,00 zu 19 %, 400,00 zu 0 %), je halb privat; Zahlungen 914,00 €, Nachzahlung 200,00 €
    await abrechnungBeleg(
      "2025-05-05",
      [
        { taxRate: 1900, gesamt: 60_000, privat: 30_000 },
        { taxRate: 0, gesamt: 40_000, privat: 20_000 },
      ],
      20_000,
      91_400,
      "Betriebskosten gemischt",
    );

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = a.zeitraeume[0]!.zeilen;
    expect(zeilen).toHaveLength(2);
    // 19 %: Saldo 120,00 brutto sind 100,84 netto und 19,16 USt; davon 50 % privat (50,42 netto und 9,58 USt).
    // 0 %: Saldo 80,00 netto, davon 40,00 privat.
    expect(zeilen.map((z) => [z.netto, z.steuer, z.betrieblich, z.privat]).sort((x, y) => x[0]! - y[0]!)).toEqual([
      [4_000, 0, 4_000, 4_000],
      [5_042, 958, 5_042, 6_000],
    ]);
    expect(zeilen.map((z) => z.flaeche)).toEqual([
      { arbeitszimmer: 24, wohnung: 48, prozent: 5_000 },
      { arbeitszimmer: 24, wohnung: 48, prozent: 5_000 },
    ]);
    expect(a.zeitraeume[0]!.summeBetrieblich).toBe(9_042);
    expect(a.zeitraeume[0]!.summePrivat).toBe(10_000);
    expect(await saldoKonto("4288")).toBe(9_042);
    expect(await saldoKonto("1800")).toBe(10_000);
    expect(a.hinweise.filter((h) => h.includes("keiner Position") || h.includes("steht nicht fest"))).toEqual([]);
  }, 30_000);

  it("lässt eine Zeile leer und weist darauf hin, wenn ihr Betrag nicht zum ganzen Beleg passt", async () => {
    await firma("SKR03");
    // Ein Beleg mit einer Position zu 19 %: 100,00 netto und 19,00 USt, keine Entnahme
    const id = await terminBeleg("2025-02-10", 10_000, 0);
    // Eine weitere Buchung auf demselben Konto zum selben Beleg mit einem Betrag, der zu keiner Gruppe passt
    await sql.begin(async (tx) => {
      const [entry] = await tx<{ id: string }[]>`insert into journal_entries (date, description, source_type, source_id, kontenrahmen)
        values ('2025-03-01', 'Nachtrag Arbeitszimmer', 'document', ${id}, 'SKR03') returning id`;
      await tx`insert into journal_lines (entry_id, account, debit, credit, tax_code)
        values (${entry!.id}, '4288', 5_000, 0, 'VSt19'), (${entry!.id}, '1890', 0, 5_000, null)`;
      await tx`update journal_entries set locked_at = now() where id = ${entry!.id}`;
    });

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = a.zeitraeume[0]!.zeilen;
    expect(zeilen).toHaveLength(2);
    expect(zeilen.find((z) => z.datum === "2025-02-10")).toMatchObject({ betrieblich: 10_000, netto: 10_000, steuer: 1_900, privat: 0 });
    // Die Zeile mit 50,00 € trägt Netto, Steuer und Privatanteil nicht: Der Beleg hat 100,00 € netto, nicht 50,00 €
    expect(zeilen.find((z) => z.datum === "2025-03-01")).toMatchObject({ betrieblich: 5_000, netto: 0, steuer: 0, privat: 0 });
    const hinweis = a.hinweise.filter((h) => h.includes("keiner Position des Belegs"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("50,00\u00a0€");
  }, 30_000);
});
