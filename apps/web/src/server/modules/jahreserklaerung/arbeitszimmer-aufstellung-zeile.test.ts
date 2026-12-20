import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Das erzeugte Blatt als Text, damit die Hinweise nicht nur im Datensatz stehen */
function pdfText(pdf: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "haben-az-zeile-"));
  try {
    writeFileSync(join(dir, "aufstellung.pdf"), pdf);
    return execFileSync("pdftotext", ["-layout", join(dir, "aufstellung.pdf"), "-"], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/*
 * Netto, Steuer, brutto und Privatanteil hängen an der Journalzeile — an Konto, Steuerschlüssel und Kostenstelle —, nicht am
 * Steuersatz und nicht am ganzen Beleg (#3000, Nachprüfung, #3538): Zwei Positionen desselben Satzes in zwei Kostenstellen
 * sind zwei Journalzeilen, und ohne Vorsteuerabzug bucht das Journal je Satz Netto und Steuer in einem Betrag unter
 * `keineVSt`. In beiden Fällen trägt jede Zeile ihre eigene Position. Die Spalten der Zeile sind Betr. netto, USt betr.,
 * Betr. brutto, Privat brutto; `betrieblich` steht in E6003101 und wird nicht gedruckt.
 */

describe.skipIf(!testDatabaseUrl)("Jahresaufstellung Arbeitszimmer je Journalzeile (Postgres)", () => {
  let documents: typeof import("../belege/documents.ts");
  let dauer: typeof import("../belege/dauerbelege.ts");
  let lauf: typeof import("../belege/dauerbelege-lauf.ts");
  let kostenstellen: typeof import("../kostenstellen/index.ts");
  let aufstellung: typeof import("./arbeitszimmer-aufstellung.ts");
  let belegeModul: typeof import("./arbeitszimmer-belege.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("../belege/documents.ts");
    dauer = await import("../belege/dauerbelege.ts");
    lauf = await import("../belege/dauerbelege-lauf.ts");
    kostenstellen = await import("../kostenstellen/index.ts");
    aufstellung = await import("./arbeitszimmer-aufstellung.ts");
    belegeModul = await import("./arbeitszimmer-belege.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    fileSeq = 0;
    await leeren(
      sql,
    )`truncate document_settlements, document_cancellations, vat_returns, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, recurring_documents, pauschalen, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03', false, 'einzelunternehmen')`;
  });

  const alleZeilen = (a: import("@haben/core").ArbeitszimmerAufstellung) => [
    ...a.halbjahre.flatMap((h) => h.monate.flatMap((m) => m.zeilen)),
    ...a.ohneZahlung,
  ];

  /** 24 von 48 qm: die Hälfte betrieblich, die Hälfte privat */
  const flaeche = { kind: "area", business: 24_000, total: 48_000 } as const;

  /** Eine Position, wie das Formular sie schickt: die Steuer der Entnahme rechnet der Server nach */
  interface Position {
    category: "arbeitszimmer" | "privatentnahme" | "software";
    ownAccountId: null;
    kost1Id?: string | null;
    taxRate: number;
    net: number;
    tax?: number | null;
    description: string;
    parentId: number | null;
    allocation?: { kind: "area"; business: number; total: number } | null;
  }

  /** Eine Entnahme zu ihrer Ausgangsposition, mit derselben Fläche */
  const entnahme = (rate: number, net: number, parentId: number): Position => ({
    category: "privatentnahme",
    ownAccountId: null,
    taxRate: rate,
    net,
    tax: Math.round((net * rate) / 10_000),
    description: "",
    parentId,
    allocation: flaeche,
  });

  const betrieblich = (rate: number, net: number, kostenstelle: string | null, description = `Arbeitszimmer ${rate}`): Position => ({
    category: "arbeitszimmer",
    ownAccountId: null,
    kost1Id: kostenstelle,
    taxRate: rate,
    net,
    description,
    parentId: null,
  });

  /**
   * Einen Beleg anlegen, füllen und buchen; die Beträge je Satz sind die Summe seiner Positionen, `vorsteuerAnteil` ist
   * der abziehbare Anteil in Basispunkten (§ 15 Abs. 4 UStG). `kopf.invoiceNumber` überschreibt die Belegnummer.
   */
  async function beleg(
    datum: string,
    positionen: Position[],
    vorsteuerAnteil: number | null = null,
    kopf: { invoiceNumber?: string; documentDate?: string | null } = {},
    vorBuchen?: (id: string) => Promise<void>,
  ) {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x53, fileSeq % 256, Math.floor(fileSeq / 256), 61]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `az-zeile-${fileSeq}.jpg` });
    const jeSatz = new Map<number, { net: number; tax: number }>();
    for (const p of positionen) {
      const satz = jeSatz.get(p.taxRate) ?? { net: 0, tax: 0 };
      jeSatz.set(p.taxRate, { net: satz.net + p.net, tax: satz.tax + (p.tax ?? Math.round((p.net * p.taxRate) / 10_000)) });
    }
    await documents.updateDocument(actor, id, {
      supplierName: "Hausverwaltung Muster",
      supplierUstId: "",
      invoiceNumber: kopf.invoiceNumber ?? `AZ-${fileSeq}`,
      documentDate: kopf.documentDate === undefined ? datum : kopf.documentDate,
      dueDate: null,
      category: null,
      payment: "privat",
      note: "",
      privateShare: 0,
      vorsteuerAnteil,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [...jeSatz].map(([taxRate, betrag]) => ({ taxRate, net: betrag.net, tax: betrag.tax })),
      positions: positionen,
    } as Parameters<typeof documents.updateDocument>[2]);
    if (vorBuchen) await vorBuchen(id);
    await documents.bookDocument(actor, id);
    return id;
  }

  /**
   * Ein Terminbeleg aus einem Dauerbeleg: Vorlage mit Name und optional Vertragsnummer, der Lauf legt den Beleg an und er
   * wird gebucht. Die Position der Vorlage trägt die übergebene Beschreibung; ohne Angabe ist sie leer wie an einem
   * Terminbeleg aus der Vorlage.
   */
  async function dauerbelegBeleg(
    datum: string,
    name: string,
    { beschreibung = "", reference = "", filename = "miete.pdf" }: { beschreibung?: string; reference?: string; filename?: string } = {},
  ) {
    const vorlage = await dauer.createDauerbeleg(
      actor,
      {
        name,
        supplierName: "Hausverwaltung Muster",
        supplierUstId: "",
        reference,
        payment: "privat",
        amounts: [{ category: "arbeitszimmer", taxRate: 1900, net: 30_000, tax: 5_700, description: beschreibung }],
        taxShown: true,
        note: "",
        recurrence: "P1M",
        nextDate: datum,
        endDate: null,
        dueDays: 0,
      },
      { bytes: new TextEncoder().encode("%PDF-1.4\n% Vertrag\n%%EOF\n"), filename },
    );
    await lauf.runDueDauerbelege(datum);
    const [doc] = await sql<{ id: string }[]>`select id from documents where recurring_document_id = ${vorlage.id}`;
    await documents.bookDocument(actor, doc!.id);
    return doc!.id;
  }

  it("gibt jeder Journalzeile ihren eigenen Betrag bei gleichem Steuersatz (Kostenstellen)", async () => {
    const raumEins = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "RAUM_EINS", name: "Raum eins" });
    const raumZwei = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "RAUM_ZWEI", name: "Raum zwei" });
    // Zwei Positionen zu 19 % in zwei Kostenstellen: 300,00 und 200,00 betrieblich, dazu 300,00 und 200,00 privat. Das
    // Journal bucht sie als zwei Aufwandszeilen, beide tragen VSt19.
    await beleg("2025-02-10", [betrieblich(1900, 30_000, raumEins), entnahme(1900, 30_000, 1), betrieblich(1900, 20_000, raumZwei), entnahme(1900, 20_000, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(2);
    expect(zeilen.map((z) => [z.netto, z.steuer, z.brutto, z.betrieblich, z.privat]).sort((x, y) => x[0]! - y[0]!)).toEqual([
      [20_000, 3_800, 23_800, 20_000, 23_800],
      [30_000, 5_700, 35_700, 30_000, 35_700],
    ]);
    expect(a.zusammenfassung.netto).toBe(50_000);
    // 500,00 EUR privat netto plus 95,00 EUR USt, nicht 1.000,00 EUR
    expect(a.zusammenfassung.privat).toBe(59_500);
    expect(a.zusammenfassung.vorsteuerAbziehbar).toBe(9_500);
  });

  it("behält Netto, Steuer und Privatanteil ohne Vorsteuerabzug (keineVSt)", async () => {
    // Kleinunternehmer: gebucht wird je Satz `Netto + Steuer` unter keineVSt, der Steuerschlüssel nennt keinen Satz
    await sql`update company set kleinunternehmer = true where id = 1`;
    // Ein Beleg zu 19 % und 7 %: 300,00 und 100,00 betrieblich, dazu 300,00 und 100,00 privat
    await beleg("2025-02-10", [betrieblich(1900, 30_000, null), entnahme(1900, 30_000, 1), betrieblich(700, 10_000, null), entnahme(700, 10_000, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(2);
    // Ohne Vorsteuerabzug trägt die Zeile Netto und Steuer in einem Betrag; ihre Position gehört trotzdem dazu.
    // Privat bucht das Journal brutto auf 1800/2100, also steht dort derselbe Bruttobetrag wie bei betrieblich; Betr. brutto
    // ist Netto + Steuer und damit gleich dem gebuchten Betrag.
    expect(zeilen.map((z) => [z.netto, z.steuer, z.brutto, z.betrieblich, z.privat]).sort((x, y) => x[0]! - y[0]!)).toEqual([
      [10_000, 700, 10_700, 10_700, 10_700],
      [30_000, 5_700, 35_700, 35_700, 35_700],
    ]);
    expect(a.zusammenfassung.netto).toBe(40_000);
    expect(a.zusammenfassung.brutto).toBe(46_400);
    expect(a.zusammenfassung.privat).toBe(46_400);
    // Ohne Vorsteuerzeile ist die Vorsteuer 0, auch wenn das Firmenflag später nicht mehr steht
    expect(a.zusammenfassung.vorsteuerAbziehbar).toBe(0);
  });

  it("lässt die Zeile leer und weist darauf hin, wenn zwei Positionen denselben Betrag tragen", async () => {
    // Kleinunternehmer: 19 % 84,03 + 15,97 und 7 % 93,46 + 6,54 ergeben beide 100,00 € brutto — aus dem Betrag allein ist
    // keine der beiden Positionen zu belegen (#3000)
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 8_403, null), entnahme(1900, 8_403, 1), betrieblich(700, 9_346, null), entnahme(700, 9_346, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(2);
    // Beide Zeilen tragen ihren betrieblichen Betrag unter Betr. brutto; Netto, Steuer und Privatanteil bleiben leer, statt
    // dass beide Zeilen die erste Position übernehmen
    expect(zeilen.map((z) => [z.netto, z.steuer, z.brutto, z.privat])).toEqual([
      [0, 0, 10_000, 0],
      [0, 0, 10_000, 0],
    ]);
    expect(zeilen.map((z) => z.betrieblich)).toEqual([10_000, 10_000]);
    expect(a.zusammenfassung.brutto).toBe(20_000);
    expect(a.zusammenfassung.privat).toBe(0);
    // Der Hinweis nennt die Zeilen, sonst fiele die Lücke auf dem Blatt nicht auf
    const hinweis = a.hinweise.filter((h) => h.includes("keineVSt"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("2 Zeilen");
    // #3600: Der Hinweis nennt die Referenz der Zeile, also den vollständigen Dateinamen
    expect(hinweis[0]).toContain("az-zeile-1.jpg");
    expect(hinweis[0]).toContain("100,00\u00a0€");
    expect(hinweis[0]).toContain("Betr. brutto");
  });

  it("setzt den Hinweis auf das Blatt, wenn die Zuordnung offen bleibt", async () => {
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 8_403, null), entnahme(1900, 8_403, 1), betrieblich(700, 9_346, null), entnahme(700, 9_346, 3)]);

    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain("keineVSt");
    expect(blatt).toContain("steht nicht fest");
    expect(blatt).toContain("100,00 €");
    expect(blatt).toContain("Betr. brutto");
  });

  it("hält die offene Zeile mit ihren Spaltenwerten und dem Hinweis im Blatt fest", async () => {
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 8_403, null), entnahme(1900, 8_403, 1), betrieblich(700, 9_346, null), entnahme(700, 9_346, 3)]);

    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    // Beide Zeilen stehen mit 0,00 € netto, 0,00 € USt und 100,00 € Betr. brutto im Blatt, privat 0,00
    expect(blatt).toContain("Summe Februar 0,00 0,00 200,00 0,00 200,00");
    expect(blatt).toContain("Bei 2 Zeilen dieses Blattes steht nicht fest");
    expect(blatt).toContain("Betr. netto und USt betr. stehen in diesen Zeilen mit 0,00 €");
    expect(blatt).toContain("kann deshalb zu niedrig sein");
    expect(blatt).not.toContain("bleiben in diesen Zeilen leer");
  });

  it("lässt die 0-%-Zeile nicht die Zahlen der 19-%-Position tragen", async () => {
    // 19 % netto 100,00 und 0 % netto 119,90: beide brutto 119,00 €, beide unter keineVSt — der alltägliche Fall
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null), entnahme(1900, 10_000, 1), betrieblich(0, 11_900, null), entnahme(0, 11_900, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(2);
    expect(zeilen.map((z) => [z.netto, z.steuer, z.privat])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(a.zusammenfassung.brutto).toBe(23_800);
    expect(a.zusammenfassung.privat).toBe(0);
    expect(a.hinweise.filter((h) => h.includes("keineVSt") && h.includes("119,00\u00a0€"))).toHaveLength(1);
  });

  it("ordnet eine Zeile nach ihrem genauen Betrag, wenn zwei Gruppen einen Cent auseinanderliegen", async () => {
    // 19 % netto 100,00 (119,00 brutto) und 7 % netto 111,21 (778 Steuer, 118,99 brutto): Der Cent Spielraum fasst beide,
    // genau trifft nur eine (#3000)
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null), entnahme(1900, 10_000, 1), betrieblich(700, 11_121, null), entnahme(700, 11_121, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(2);
    expect(zeilen.map((z) => [z.netto, z.steuer, z.brutto, z.betrieblich, z.privat]).sort((x, y) => x[0]! - y[0]!)).toEqual([
      [10_000, 1_900, 11_900, 11_900, 11_900],
      [11_121, 778, 11_899, 11_899, 11_899],
    ]);
    expect(a.zusammenfassung.privat).toBe(23_799);
    // Hier ist nichts offen: Der genaue Betrag entscheidet, es steht kein Hinweis auf dem Blatt
    expect(a.hinweise.filter((h) => h.includes("keineVSt"))).toEqual([]);
  });

  it("nennt die Zeile der nicht abziehbaren Vorsteuer und zählt sie nicht doppelt in Betr. brutto", async () => {
    // Teilweiser Vorsteuerabzug (§ 15 Abs. 4 UStG, 50 %): Das Journal bucht das Netto unter VSt19 und die nicht abziehbare
    // Vorsteuer als eigenen Aufwand unter keineVSt. Bei 19 % auf 100,00 € netto sind 9,50 € abziehbar, die übrigen 9,50 €
    // stehen ohne Satz im Schlüssel. Die Zeile trägt in den Spalten 0,00 €; ihr Betrag steht in E6003101, sonst zählte er in
    // Betr. brutto/Gesamt doppelt (119,00 + 9,50 = 128,50 bei 119,00 € Beleg brutto).
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null)], 5_000);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(2);
    expect(zeilen.find((z) => z.betrieblich === 10_000)).toMatchObject({ netto: 10_000, steuer: 1_900, brutto: 11_900, privat: 0 });
    expect(zeilen.find((z) => z.betrieblich === 950)).toMatchObject({ netto: 0, steuer: 0, brutto: 0, privat: 0, betrieblich: 950 });
    expect(zeilen.reduce((s, z) => s + z.betrieblich, 0)).toBe(10_950);
    expect(a.zusammenfassung.brutto).toBe(11_900);
    expect(a.zusammenfassung.gesamt).toBe(11_900);
    // Vorsteuer ist die abziehbare Hälfte (950), nicht die volle USt der Position (1900)
    expect(a.zusammenfassung.steuer).toBe(1_900);
    expect(a.zusammenfassung.vorsteuerAbziehbar).toBe(950);
    const hinweis = a.hinweise.filter((h) => h.includes("keiner Position des Belegs"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("az-zeile-1.jpg");
    expect(hinweis[0]).toContain("9,50\u00a0€");
    expect(hinweis[0]).toContain("§ 15 Abs. 4 UStG");
    expect(hinweis[0]).toContain("Betr. brutto stehen in diesen Zeilen mit 0,00 €");
    expect(hinweis[0]).not.toContain("steht nicht fest");
  });

  it("setzt im Zeilen-Hinweis den Tausenderpunkt", async () => {
    await beleg("2025-02-10", [betrieblich(1900, 1_200_000, null)], 5_000);
    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const hinweis = a.hinweise.filter((h) => h.includes("keiner Position des Belegs"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("1.140,00\u00a0€");
  });

  it("setzt den Hinweis der Zeile ohne Position auf das Blatt und nennt die Vorsteuer im USt-Hinweis", async () => {
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null)], 5_000);

    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain("stammt der Betrag aus keiner Position des Belegs");
    expect(blatt).toContain("nicht abziehbare Vorsteuer (§ 15 Abs. 4 UStG)");
    expect(blatt).toContain("9,50 €");
    expect(blatt).toContain("Die gebuchte Vorsteuer aus den Vorsteuerzeilen derselben Buchungen beträgt 9,50 €");
    expect(blatt).not.toContain("steht nicht fest, welche Position");
  });

  it("nennt im USt-Hinweis die Steuer der Position, nicht den abziehbaren Teil, und die Vorsteuer getrennt", async () => {
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null)], 5_000);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    // USt betr. ist die USt auf den betrieblichen Anteil: 19,00 €, nicht die abziehbare Hälfte 9,50 €
    expect(alleZeilen(a).find((z) => z.betrieblich === 10_000)).toMatchObject({ steuer: 1_900, brutto: 11_900 });
    expect(a.zusammenfassung.vorsteuerAbziehbar).toBe(950);
    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain("Die Spalte „USt betr.“ zeigt die Umsatzsteuer auf den betrieblichen Anteil");
    // #3574: Der Betrag steht als gebuchte Vorsteuer in den Vorsteuerzeilen, ohne Abzugsversprechen
    expect(blatt).toContain("Die gebuchte Vorsteuer aus den Vorsteuerzeilen derselben Buchungen beträgt 9,50 €");
    // #3581: Wortlaut des Maintainers, nicht die abgelehnte Fassung „entspricht den im Journal erfassten Vorsteuerbeträgen“
    expect(blatt).toContain(
      "Die gebuchte Vorsteuer aus den Vorsteuerzeilen derselben Buchungen beträgt 9,50 €. Ob sie abziehbar ist, richtet sich nach § 15 UStG.",
    );
    expect(blatt).not.toContain("entspricht den im Journal erfassten Vorsteuerbeträgen");
    expect(blatt).not.toContain("Die Abzugsberechtigung richtet sich");
    expect(blatt).not.toContain("entscheidet die Buchung");
    expect(blatt).not.toContain("Als Vorsteuer gebucht und abziehbar");
  });

  it("nimmt die Vorsteuer aus den gebuchten Zeilen, nicht aus einem Firmenflag", async () => {
    // (a) Beleg mit VSt19 buchen, danach Kleinunternehmer-Flag setzen: die gebuchte Vorsteuer bleibt
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null)]);
    await sql`update company set kleinunternehmer = true where id = 1`;
    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    expect(a.zusammenfassung.vorsteuerAbziehbar).toBe(1_900);
  });

  it("bucht die Vorsteuer des Mischbelegs aus den Vorsteuerzeilen und zeigt in „USt betr.“ nur die USt der Arbeitszimmer-Position", async () => {
    // Arbeitszimmer 100,00/19,00 plus Position 50,00/9,50 eines anderen Kontos: Das Journal bucht die Vorsteuer je Satz für
    // den ganzen Beleg (document-split-posting.ts), also 28,50 €. Die Spalte USt betr. zeigt nur die USt der
    // Arbeitszimmer-Position (19,00 €). Der USt-Hinweis nennt die gebuchte Vorsteuer und sagt, dass es bei Belegen mit
    // weiteren Positionen die Vorsteuer der ganzen Buchung ist (#3574).
    await beleg("2025-02-10", [
      betrieblich(1900, 10_000, null),
      { category: "software", ownAccountId: null, taxRate: 1900, net: 5_000, description: "Lizenz", parentId: null },
    ]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]).toMatchObject({ netto: 10_000, steuer: 1_900, brutto: 11_900, privat: 0, betrieblich: 10_000 });
    expect(a.zusammenfassung.vorsteuerAbziehbar).toBe(2_850);
    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain(
      "Die gebuchte Vorsteuer aus den Vorsteuerzeilen derselben Buchungen beträgt 28,50 €. Ob sie abziehbar ist, richtet sich nach § 15 UStG.",
    );
    expect(blatt).toContain("Kein zusätzlicher Abzug; die Zahlen des Blatts stehen so im Journal");
    // #3574: Der Betrag ist beim Mischbeleg die Vorsteuer der ganzen Buchung, auch wenn „USt betr.“ nur 19,00 € zeigt
    expect(blatt).toContain("(bei Belegen mit weiteren Positionen die Vorsteuer der ganzen Buchung)");
    expect(blatt).not.toContain("ganze Vorsteuer des Belegs");
  });

  it("nennt die Zeile nach dem Dauerbeleg und in der Referenz die Datei, wenn Beschreibung und Rechnungsnummer fehlen", async () => {
    // Terminbeleg aus einem Dauerbeleg: Die Split-Positionen tragen keine Beschreibung und die Vorlage keine Vertragsnummer
    // → die Rechnungsnummer ist leer; die Referenz fällt auf den Dateinamen zurück (#3485, #3538)
    await dauerbelegBeleg("2025-02-10", "Miete Arbeitszimmer");

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]).toMatchObject({ bezeichnung: "Miete Arbeitszimmer", belegId: "A", referenz: "miete.pdf", betrieblich: 30_000, privat: 0 });
    expect(a.belege).toEqual([{ id: "A", referenz: "miete.pdf", kurztext: "Hausverwaltung Muster · Miete Arbeitszimmer" }]);
    // Das Blatt trägt den Vorlagen-Namen als Buchung und die Datei im Verzeichnis; der Kurztext nennt Lieferant und Vorlage
    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain("Miete Arbeitszimmer");
    expect(blatt).toContain("miete.pdf");
    expect(blatt).toContain("Hausverwaltung Muster · Miete Arbeitszimmer");
  });

  it("gibt der Beschreibung der Position den Vorrang vor dem Namen des Dauerbelegs", async () => {
    await dauerbelegBeleg("2025-02-10", "Miete Arbeitszimmer", { beschreibung: "Miete Februar" });

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]).toMatchObject({ bezeichnung: "Miete Februar", referenz: "miete.pdf" });
    // Der Kurztext nennt bei einem Dauerbeleg die Vorlage, nicht die einzelne Positionsbeschreibung
    expect(a.belege[0]!.kurztext).toBe("Hausverwaltung Muster · Miete Arbeitszimmer");
  });

  it("gibt der Referenz den vollständigen Dateinamen vor der Vertragsnummer des Dauerbelegs (#3600)", async () => {
    await dauerbelegBeleg("2025-02-10", "Miete Arbeitszimmer", { reference: "MV-2026-17" });

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen[0]).toMatchObject({ bezeichnung: "Miete Arbeitszimmer", referenz: "miete.pdf" });
  });

  it("bleibt ohne Dauerbeleg beim Lieferanten und nennt die Datei in der Referenz", async () => {
    // Gewöhnlicher Beleg ohne Beschreibung und ohne Rechnungsnummer: Lieferant wie bisher, Referenz der Dateiname
    await beleg("2025-02-10", [betrieblich(1900, 30_000, null, "")], null, { invoiceNumber: "" });

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const zeilen = alleZeilen(a);
    expect(zeilen).toHaveLength(1);
    expect(zeilen[0]).toMatchObject({ bezeichnung: "Hausverwaltung Muster", referenz: "az-zeile-1.jpg" });
  });

  it("gibt allen Terminbelegen derselben Vorlage eine Kennung und dem gewöhnlichen Beleg seine eigene (#3576)", async () => {
    // Zwei Monatsausprägungen aus einer Vorlage: zwei Belege, ein Quelldokument
    const vorlage = await dauer.createDauerbeleg(
      actor,
      {
        name: "Miete Arbeitszimmer",
        supplierName: "Hausverwaltung Muster",
        supplierUstId: "",
        reference: "",
        payment: "privat",
        amounts: [{ category: "arbeitszimmer", taxRate: 1900, net: 30_000, tax: 5_700, description: "" }],
        taxShown: true,
        note: "",
        recurrence: "P1M",
        nextDate: "2025-01-10",
        endDate: null,
        dueDays: 0,
      },
      { bytes: new TextEncoder().encode("%PDF-1.4\n% Vertrag\n%%EOF\n"), filename: "miete.pdf" },
    );
    await lauf.runDueDauerbelege("2025-01-10");
    await lauf.runDueDauerbelege("2025-02-10");
    const ausVorlage = await sql<{ id: string }[]>`
      select id from documents where recurring_document_id = ${vorlage.id} order by document_date, id`;
    expect(ausVorlage).toHaveLength(2);
    for (const doc of ausVorlage) await documents.bookDocument(actor, doc.id);
    // Ein gewöhnlicher Beleg bleibt eine eigene Quelle mit eigener Kennung
    await beleg("2025-03-10", [betrieblich(1900, 10_000, null, "Abschlag Strom")]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    expect(alleZeilen(a).map((z) => [z.datum, z.belegId, z.bezeichnung])).toEqual([
      ["2025-01-10", "A", "Miete Arbeitszimmer"],
      ["2025-02-10", "A", "Miete Arbeitszimmer"],
      ["2025-03-10", "B", "Abschlag Strom"],
    ]);
    // Verzeichnis ohne Doppel: die Vorlage einmal, der gewöhnliche Beleg einmal
    expect(a.belege).toEqual([
      { id: "A", referenz: "miete.pdf", kurztext: "Hausverwaltung Muster · Miete Arbeitszimmer" },
      { id: "B", referenz: "az-zeile-1.jpg", kurztext: "Hausverwaltung Muster · Abschlag Strom" },
    ]);
    // Kopfzahlen: 2 Quelldokumente, 3 Buchungsvorgänge (zwei Monatsausprägungen und der gewöhnliche Beleg), 3 Positionen
    expect([a.kopf.quelldokumente, a.kopf.buchungsvorgaenge, a.kopf.buchungspositionen]).toEqual([2, 3, 3]);
    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain("Januar bis März 2025 · 2 Quelldokumente · 3 Buchungsvorgänge · 3 Buchungspositionen");
  });

  it("gibt Belegen derselben Quelldatei eine Kennung, auch bei verschiedener Rolle und Periode (#3579)", async () => {
    // Eine Datei, drei Belege: zwei Abschlagsperioden aus der Vorlage und dieselbe Datei noch einmal als gewöhnlicher Beleg
    // mit eigener Rechnungsnummer und eigenem Datum (Rolle und Periode verschieden, sha256 gleich)
    const datei = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x53, 0x77, 0x01, 0x61]);
    const vorlage = await dauer.createDauerbeleg(
      actor,
      {
        name: "Vorauszahlungen Betriebskosten",
        supplierName: "Hausverwaltung Muster",
        supplierUstId: "",
        reference: "",
        payment: "privat",
        amounts: [{ category: "arbeitszimmer", taxRate: 1900, net: 30_000, tax: 5_700, description: "" }],
        taxShown: true,
        note: "",
        recurrence: "P1M",
        nextDate: "2025-01-10",
        endDate: null,
        dueDays: 0,
      },
      { bytes: datei, filename: "betriebskosten.jpg" },
    );
    await lauf.runDueDauerbelege("2025-01-10");
    await lauf.runDueDauerbelege("2025-02-10");
    const ausVorlage = await sql<{ id: string }[]>`
      select id from documents where recurring_document_id = ${vorlage.id} order by document_date, id`;
    expect(ausVorlage).toHaveLength(2);
    for (const doc of ausVorlage) await documents.bookDocument(actor, doc.id);
    // Dieselbe Datei als gewöhnlicher Beleg (kein Dauerbeleg): eigene Rechnungsnummer, eigenes Datum, eigener Dateiname
    const { id: abrechnungId } = await documents.uploadDocument(actor, { bytes: datei, filename: "abrechnung-kopie.jpg" });
    await documents.updateDocument(actor, abrechnungId, {
      supplierName: "Hausverwaltung Muster",
      supplierUstId: "",
      invoiceNumber: "RE-2025-77",
      documentDate: "2025-03-10",
      dueDate: null,
      category: null,
      payment: "privat",
      note: "",
      privateShare: 0,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      positions: [betrieblich(1900, 10_000, null, "Nachzahlung Nebenkosten")],
    } as Parameters<typeof documents.updateDocument>[2]);
    await documents.bookDocument(actor, abrechnungId);
    // Eine andere Datei bleibt eine eigene Kennung
    await beleg("2025-04-10", [betrieblich(1900, 10_000, null, "Abschlag Strom")]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    expect(alleZeilen(a).map((z) => [z.datum, z.belegId])).toEqual([
      ["2025-01-10", "A"],
      ["2025-02-10", "A"],
      ["2025-03-10", "A"],
      ["2025-04-10", "B"],
    ]);
    expect(a.belege.map((b) => b.id)).toEqual(["A", "B"]);
    // Der zusammengelegte Eintrag trägt die aussagekräftigste verfügbare Referenz (#3600): den Dateinamen der ersten
    // Ausprägung (betriebskosten.jpg), nicht die Rechnungsnummer RE-2025-77 der Abrechnungskopie
    expect(a.belege.map((b) => [b.id, b.referenz])).toEqual([
      ["A", "betriebskosten.jpg"],
      ["B", "az-zeile-1.jpg"],
    ]);
    // Kopfzahlen: 2 Quelldokumente (die eine Datei und die Stromrechnung), 4 Buchungsvorgänge, 4 Positionen
    expect([a.kopf.quelldokumente, a.kopf.buchungsvorgaenge, a.kopf.buchungspositionen]).toEqual([2, 4, 4]);
  });

  it("bildet den Quelle-Schlüssel allein aus documents.sha256 (#3579)", () => {
    // Die Spalte ist notNull; ein Fallback auf Dateiname oder Beleg-ID gibt es nicht (firsttris Punkt 6)
    expect(belegeModul.quellSchluessel({ sha256: "ABCDEF" })).toBe("sha256:abcdef");
    expect(belegeModul.quellSchluessel({ sha256: "  ABCDEF " })).toBe("sha256:abcdef");
    expect(belegeModul.quellSchluessel({ sha256: "0000beef" })).toBe("sha256:0000beef");
  });

  it("nennt in den Hinweisen die Datei statt „ohne Belegnummer“, wenn die Rechnungsnummer fehlt", async () => {
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg(
      "2025-02-10",
      [betrieblich(1900, 8_403, null, ""), entnahme(1900, 8_403, 1), betrieblich(700, 9_346, null, ""), entnahme(700, 9_346, 3)],
      null,
      { invoiceNumber: "" },
    );

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const hinweis = a.hinweise.filter((h) => h.includes("keineVSt"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("az-zeile-1.jpg");
    expect(hinweis[0]).not.toContain("ohne Belegnummer");
  });

  it("fällt in der Referenz auf das Belegdatum und auf das Zahlungsdatum zurück, wenn Nummer und Dateiname fehlen", async () => {
    // Rechnungsnummer und Dateiname leer, Belegdatum gesetzt: „Beleg vom 03.02.2025“; das Belegdatum weicht bewusst vom
    // wirksamen Zahlungsdatum (10.02.2025) ab, damit der Fallback unterscheidbar ist. Der GoBD-Trigger sperrt das Ändern
    // nach der Buchung, deshalb für diesen Altbestandsfall die Nutzer-Trigger kurz aus.
    const id = await beleg("2025-02-10", [betrieblich(1900, 10_000, null)], null, { invoiceNumber: "" }, async (docId) => {
      await sql`update documents set filename = '' where id = ${docId}`;
    });
    await sql.begin(async (tx) => {
      await tx`alter table documents disable trigger user`;
      await tx`update documents set document_date = '2025-02-03' where id = ${id}`;
      await tx`alter table documents enable trigger user`;
    });
    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    expect(alleZeilen(a)[0]!.datum).toBe("2025-02-10");
    expect(alleZeilen(a)[0]!.referenz).toBe("Beleg vom 03.02.2025");
    expect(a.belege).toEqual([{ id: "A", referenz: "Beleg vom 03.02.2025", kurztext: "Hausverwaltung Muster · Arbeitszimmer 1900" }]);

    // Auch das Belegdatum leer (Altbestand): das wirksame Zahlungsdatum der ersten Zeile trägt die Referenz
    await sql.begin(async (tx) => {
      await tx`alter table documents disable trigger user`;
      await tx`update documents set document_date = null where id = ${id}`;
      await tx`alter table documents enable trigger user`;
    });
    const b = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    expect(alleZeilen(b)[0]!.referenz).toBe("Beleg vom 10.02.2025");
  });
});
