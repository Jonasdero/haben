import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Das erzeugte Blatt als Text, damit der Hinweis nicht nur im Datensatz steht */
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
 * Netto, Steuer und Privatanteil hängen an der Journalzeile — an Konto, Steuerschlüssel und Kostenstelle —, nicht am
 * Steuersatz und nicht am ganzen Beleg (#3000, Nachprüfung): Zwei Positionen desselben Satzes in zwei Kostenstellen sind
 * zwei Journalzeilen (belegbuchung.ts, document-split.ts), und ohne Vorsteuerabzug bucht das Journal je Satz Netto und
 * Steuer in einem Betrag unter `keineVSt`. In beiden Fällen trägt jede Zeile ihre eigene Position.
 */

describe.skipIf(!testDatabaseUrl)("Jahresaufstellung Arbeitszimmer je Journalzeile (Postgres)", () => {
  let documents: typeof import("../belege/documents.ts");
  let dauer: typeof import("../belege/dauerbelege.ts");
  let lauf: typeof import("../belege/dauerbelege-lauf.ts");
  let kostenstellen: typeof import("../kostenstellen/index.ts");
  let aufstellung: typeof import("./arbeitszimmer-aufstellung.ts");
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
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    fileSeq = 0;
    await leeren(sql)`truncate document_cancellations, vat_returns, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, recurring_documents, pauschalen, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03', false, 'einzelunternehmen')`;
  });

  /** 24 von 48 qm: die Hälfte betrieblich, die Hälfte privat */
  const flaeche = { kind: "area", business: 24_000, total: 48_000 } as const;

  /** Eine Position, wie das Formular sie schickt: die Steuer der Entnahme rechnet der Server nach */
  interface Position {
    category: "arbeitszimmer" | "privatentnahme";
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
  async function beleg(datum: string, positionen: Position[], vorsteuerAnteil: number | null = null, kopf: { invoiceNumber?: string } = {}) {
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
      documentDate: datum,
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
    // Journal bucht sie als zwei Aufwandszeilen (belegbuchung.ts, „Bei gleichem Sachkonto lösen unterschiedliche
    // Kostenstellen erstmals die vorhandene Aufteilung aus“), beide tragen VSt19.
    await beleg("2025-02-10", [betrieblich(1900, 30_000, raumEins), entnahme(1900, 30_000, 1), betrieblich(1900, 20_000, raumZwei), entnahme(1900, 20_000, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    // Jede Zeile trägt ihre Position, nicht die Summe des Satzes (die wäre 500,00 netto und 500,00 privat je Zeile)
    expect(block.zeilen).toHaveLength(2);
    expect(block.zeilen.map((z) => [z.netto, z.steuer, z.betrieblich, z.privat]).sort((x, y) => x[0]! - y[0]!)).toEqual([
      [20_000, 3_800, 20_000, 23_800],
      [30_000, 5_700, 30_000, 35_700],
    ]);
    expect(block.summeBetrieblich).toBe(50_000);
    // 500,00 EUR privat netto plus 95,00 EUR USt, nicht 1.000,00 EUR
    expect(block.summePrivat).toBe(59_500);
  });

  it("behält Netto, Steuer und Privatanteil ohne Vorsteuerabzug (keineVSt)", async () => {
    // Kleinunternehmer: gebucht wird je Satz `Netto + Steuer` unter keineVSt, der Steuerschlüssel nennt keinen Satz
    await sql`update company set kleinunternehmer = true where id = 1`;
    // Ein Beleg zu 19 % und 7 %: 300,00 und 100,00 betrieblich, dazu 300,00 und 100,00 privat
    await beleg("2025-02-10", [betrieblich(1900, 30_000, null), entnahme(1900, 30_000, 1), betrieblich(700, 10_000, null), entnahme(700, 10_000, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(2);
    // Ohne Vorsteuerabzug trägt die Zeile Netto und Steuer in einem Betrag; ihre Position gehört trotzdem dazu.
    // Privat bucht das Journal brutto auf 1800/2100, also steht dort derselbe Bruttobetrag wie bei betrieblich
    expect(block.zeilen.map((z) => [z.netto, z.steuer, z.betrieblich, z.privat]).sort((x, y) => x[0]! - y[0]!)).toEqual([
      [10_000, 700, 10_700, 10_700],
      [30_000, 5_700, 35_700, 35_700],
    ]);
    expect(block.summeBetrieblich).toBe(46_400);
    expect(block.summePrivat).toBe(46_400);
  });

  it("lässt die Zeile leer und weist darauf hin, wenn zwei Positionen denselben Betrag tragen", async () => {
    // Kleinunternehmer: ohne Vorsteuerabzug bucht das Journal je Satz eine Zeile unter keineVSt, und der Steuerschlüssel
    // nennt keinen Satz. 19 % 84,03 + 15,97 und 7 % 93,46 + 6,54 ergeben beide 100,00 € brutto — aus dem Betrag allein ist
    // keine der beiden Positionen zu belegen (#3000)
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 8_403, null), entnahme(1900, 8_403, 1), betrieblich(700, 9_346, null), entnahme(700, 9_346, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(2);
    // Beide Zeilen tragen ihren betrieblichen Betrag; Netto, Steuer und Privatanteil bleiben leer, statt dass beide Zeilen
    // die erste Position übernehmen
    expect(block.zeilen.map((z) => [z.netto, z.steuer, z.privat])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(block.zeilen.map((z) => z.betrieblich)).toEqual([10_000, 10_000]);
    expect(block.summeBetrieblich).toBe(20_000);
    expect(block.summePrivat).toBe(0);
    // Der Hinweis nennt die Zeilen, sonst fiele die Lücke auf dem Blatt nicht auf
    const hinweis = a.hinweise.filter((h) => h.includes("keineVSt"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("2 Zeilen");
    expect(hinweis[0]).toContain("AZ-1");
    expect(hinweis[0]).toContain("100,00\u00a0€");
  });

  it("setzt den Hinweis auf das Blatt, wenn die Zuordnung offen bleibt", async () => {
    // Derselbe Gleichstand wie oben, hier geht es um das Blatt: Ohne den Hinweis sähe die leere Zeile wie eine Null aus
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 8_403, null), entnahme(1900, 8_403, 1), betrieblich(700, 9_346, null), entnahme(700, 9_346, 3)]);

    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain("keineVSt");
    expect(blatt).toContain("steht nicht fest");
    expect(blatt).toContain("100,00 €");
  });

  it("hält die offene Zeile mit ihren Spaltenwerten und dem berichtigten Hinweis im Blatt fest", async () => {
    // Derselbe Gleichstand wie oben: Beide Buchungszeilen stehen mit 0,00 € netto und 0,00 € USt im Blatt, ihren betrieblichen
    // Anteil tragen sie voll. Der Hinweis muss diesen Betrag nennen, statt „leer" zu sagen, und die Summe privat nur noch als
    // möglicherweise zu niedrig ausgeben (#3000): Ohne Entnahme in der offenen Gruppe ist sie richtig.
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 8_403, null), entnahme(1900, 8_403, 1), betrieblich(700, 9_346, null), entnahme(700, 9_346, 3)]);

    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const roh = pdfText(datei.pdf);
    const blatt = roh.replace(/\s+/g, " ");
    // Die offene Zeile steht mit ihren Spaltenwerten im Blatt: Netto und USt mit 0,00 €, betrieblich 100,00, privat 0,00
    const offen = roh.split("\n").filter((z) => z.includes("AZ-1") && z.includes("E6003101 · 0,00 € netto"));
    expect(offen).toHaveLength(2);
    for (const z of offen) {
      expect(z).toContain("E6003101 · 0,00 € netto · 0,00 € USt");
      expect(z).toContain("50,00 %");
      expect(z.trimEnd()).toMatch(/\s100,00\s+0,00$/);
    }
    // Der betriebliche Anteil und die Summe betrieblich bleiben, wie sie gebucht sind. Die Überschrift der Summe trägt
    // seit #3000 den Zeitraum der Fläche, nicht mehr „Jahr“
    expect(blatt).toContain("Summe Februar · 24,00 von 48,00 qm 200,00 0,00");
    // Der Hinweis nennt den ausgewiesenen Betrag und schwächt die Summe privat ab, statt sie als zu niedrig zu behaupten
    expect(blatt).toContain("Bei 2 Zeilen dieses Blattes steht nicht fest");
    expect(blatt).toContain("sind in diesen Zeilen mit 0,00 € ausgewiesen");
    expect(blatt).toContain("kann deshalb zu niedrig sein");
    expect(blatt).not.toContain("bleiben in diesen Zeilen leer");
    expect(blatt).not.toContain("nur die Summe privat auf diesem Blatt zu niedrig");
  });

  it("lässt die 0-%-Zeile nicht die Zahlen der 19-%-Position tragen", async () => {
    // 19 % netto 100,00 und 0 % netto 119,00: beide brutto 119,00 €, beide unter keineVSt (inputTaxCode(0), posting.ts) —
    // der alltägliche Fall, und aus dem Journal nicht entscheidbar (#3000)
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null), entnahme(1900, 10_000, 1), betrieblich(0, 11_900, null), entnahme(0, 11_900, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(2);
    expect(block.zeilen.map((z) => [z.netto, z.steuer, z.privat])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
    expect(block.summeBetrieblich).toBe(23_800);
    expect(block.summePrivat).toBe(0);
    expect(a.hinweise.filter((h) => h.includes("keineVSt") && h.includes("119,00\u00a0€"))).toHaveLength(1);
  });

  it("ordnet eine Zeile nach ihrem genauen Betrag, wenn zwei Gruppen einen Cent auseinanderliegen", async () => {
    // 19 % netto 100,00 (119,00 brutto) und 7 % netto 111,21 (778 Steuer, 118,99 brutto): Der Cent Spielraum fasst beide,
    // genau trifft nur eine (#3000)
    await sql`update company set kleinunternehmer = true where id = 1`;
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null), entnahme(1900, 10_000, 1), betrieblich(700, 11_121, null), entnahme(700, 11_121, 3)]);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(2);
    expect(block.zeilen.map((z) => [z.netto, z.steuer, z.betrieblich, z.privat]).sort((x, y) => x[0]! - y[0]!)).toEqual([
      [10_000, 1_900, 11_900, 11_900],
      [11_121, 778, 11_899, 11_899],
    ]);
    expect(block.summePrivat).toBe(23_799);
    // Hier ist nichts offen: Der genaue Betrag entscheidet, es steht kein Hinweis auf dem Blatt
    expect(a.hinweise.filter((h) => h.includes("keineVSt"))).toEqual([]);
  });

  it("nennt die Zeile der nicht abziehbaren Vorsteuer, statt sie still als 0-Zeile zu lassen", async () => {
    // Teilweiser Vorsteuerabzug (§ 15 Abs. 4 UStG, 50 %): Das Journal bucht das Netto unter VSt19 und die nicht abziehbare
    // Vorsteuer als eigenen Aufwand unter keineVSt (document-posting.ts). Bei 19 % auf 100,00 € netto sind 9,50 €
    // abziehbar, die übrigen 9,50 € stehen ohne Satz im Schlüssel. Mit dem Netto und der Steuer einer Position bilden sie
    // keinen Betrag, also belegt die Buchungszeile keine — sie darf nicht still als 0-Zeile dastehen (#3000)
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null)], 5_000);

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(2);
    // Die Zeile mit dem Netto trägt ihre Position, samt der vollen Steuer des Belegs
    expect(block.zeilen.find((z) => z.betrieblich === 10_000)).toMatchObject({ netto: 10_000, steuer: 1_900, privat: 0 });
    // Die Zeile der nicht abziehbaren Vorsteuer trägt kein Netto einer Position: 9,50 € betrieblich, sonst 0
    expect(block.zeilen.find((z) => z.betrieblich === 950)).toMatchObject({ netto: 0, steuer: 0, privat: 0 });
    expect(block.summeBetrieblich).toBe(10_950);
    // Der Hinweis nennt die Zeile mit ihrem Betrag und die Ursache; die mehrdeutige Zuordnung ist es nicht
    const hinweis = a.hinweise.filter((h) => h.includes("keiner Position des Belegs"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("AZ-1");
    expect(hinweis[0]).toContain("9,50\u00a0€");
    expect(hinweis[0]).toContain("§ 15 Abs. 4 UStG");
    expect(hinweis[0]).not.toContain("steht nicht fest");
  });

  it("setzt im Zeilen-Hinweis den Tausenderpunkt", async () => {
    // Teilabzug 50 % auf 12.000,00 € netto: Die nicht abziehbare Vorsteuer von 1.140,00 € steht als eigene Zeile im Hinweis
    await beleg("2025-02-10", [betrieblich(1900, 1_200_000, null)], 5_000);
    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const hinweis = a.hinweise.filter((h) => h.includes("keiner Position des Belegs"));
    expect(hinweis).toHaveLength(1);
    expect(hinweis[0]).toContain("1.140,00\u00a0€");
  });

  it("setzt den Hinweis der Zeile ohne Position auf das Blatt", async () => {
    // Derselbe Teilabzug wie oben, hier geht es um den Text des Blattes: Ohne den Hinweis sähe die Zeile wie eine Null aus
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null)], 5_000);

    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const roh = pdfText(datei.pdf);
    const blatt = roh.replace(/\s+/g, " ");
    // Die Zeile steht mit 0,00 € netto und 0,00 € USt im Blatt und trägt ihren Betrag vollständig unter betrieblich
    const zeile = roh.split("\n").filter((z) => z.includes("AZ-1") && z.includes("E6003101 · 0,00 € netto"));
    expect(zeile).toHaveLength(1);
    expect(zeile[0]).toContain("E6003101 · 0,00 € netto · 0,00 € USt");
    expect(zeile[0]!.trimEnd()).toMatch(/\s9,50\s+0,00$/);
    // Und das Blatt sagt, warum die Zeile so aussieht: kein Betrag einer Position, die nicht abziehbare Vorsteuer
    expect(blatt).toContain("stammt der Betrag aus keiner Position des Belegs");
    expect(blatt).toContain("nicht abziehbare Vorsteuer (§ 15 Abs. 4 UStG)");
    expect(blatt).toContain("9,50 €");
    expect(blatt).not.toContain("steht nicht fest, welche Position");
  });

  it("nennt im Vermerk die Steuer der Position, nicht den abziehbaren Teil", async () => {
    // Teilabzug 50 % (§ 15 Abs. 4 UStG): 19 % auf 100,00 € netto sind 19,00 € USt, davon sind 9,50 € abziehbar und 9,50 €
    // stehen als eigene Aufwandszeile. Der Vermerk nennt die Steuer der Position, denn Netto und Steuer gehören zu einer
    // Position: Mit dem abziehbaren Teil stünde auf dem Blatt ein Beleg mit 109,50 € brutto, den es nicht gibt. Die
    // Fußzeile sagt deshalb, wovon die Spalten sprechen (#3000)
    await beleg("2025-02-10", [betrieblich(1900, 10_000, null)], 5_000);

    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const roh = pdfText(datei.pdf);
    const blatt = roh.replace(/\s+/g, " ");
    // 19,00 € USt stehen neben dem Netto der Position, obwohl gebucht nur 9,50 € Vorsteuer sind. Der Vermerk bricht in
    // der schmalen Bezeichnungsspalte um, deshalb am zusammengefassten Text geprüft
    expect(blatt).toContain("Arbeitszimmer 1900 4288 · E6003101 · 100,00 € netto · 19,00 €");
    expect(blatt).not.toContain("9,50 € USt");
    // Die Spalten der Zeile: 100,00 betrieblich, 0,00 privat; die nicht abziehbare Hälfte steht als eigene Zeile mit 9,50
    const zeilen = roh.split("\n");
    expect(zeilen.filter((z) => z.includes("AZ-1") && /\s100,00\s+0,00$/.test(z.trimEnd()))).toHaveLength(1);
    expect(zeilen.filter((z) => z.includes("AZ-1") && /\s9,50\s+0,00$/.test(z.trimEnd()))).toHaveLength(1);
    // Die Unterzeile sagt, wovon die Spalte spricht; die Fußzeile behauptet nur noch für betrieblich und privat,
    // dass sie so im Journal stehen
    expect(blatt).toContain(
      "Die USt ist die Umsatzsteuer der Position oder bei einer Abrechnung des betrieblichen Anteils am Saldo, nicht der abziehbare Teil (§ 15 Abs. 4 UStG)",
    );
    expect(blatt).toContain("Betrieblich und privat stehen so im Journal");
    expect(blatt).not.toContain("Die Beträge stehen so im Journal");
  });

  it("nennt die Zeile nach dem Dauerbeleg und in der Beleg-Spalte die Datei, wenn Beschreibung und Rechnungsnummer fehlen", async () => {
    // Terminbeleg aus einem Dauerbeleg: Die Split-Positionen tragen keine Beschreibung und die Vorlage keine Vertragsnummer
    // → die Rechnungsnummer ist leer und die Bezeichnung fiele heute auf den Lieferanten zurück (#3485)
    await dauerbelegBeleg("2025-02-10", "Miete Arbeitszimmer");

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(1);
    expect(block.zeilen[0]).toMatchObject({ bezeichnung: "Miete Arbeitszimmer", beleg: "miete.pdf", betrieblich: 30_000, privat: 0 });
    // Das Blatt trägt beides: den Namen des Dauerbelegs über dem Vermerk und die Datei in der Beleg-Spalte statt „–“
    const datei = (await aufstellung.arbeitszimmerAufstellungDatei(2025, "2025-12-31"))!;
    const blatt = pdfText(datei.pdf).replace(/\s+/g, " ");
    expect(blatt).toContain("Miete Arbeitszimmer");
    expect(blatt).toContain("miete.pdf");
    expect(blatt).not.toContain("Hausverwaltung Muster");
  });

  it("gibt der Beschreibung der Position den Vorrang vor dem Namen des Dauerbelegs", async () => {
    // Eine Beschreibung an der Position bleibt führend (#3485): Der Dauerbeleg-Name springt nur ein, wenn sie leer ist
    await dauerbelegBeleg("2025-02-10", "Miete Arbeitszimmer", { beschreibung: "Miete Februar" });

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(1);
    expect(block.zeilen[0]).toMatchObject({ bezeichnung: "Miete Februar", beleg: "miete.pdf" });
  });

  it("behält die Rechnungsnummer des Dauerbelegs in der Beleg-Spalte", async () => {
    // Hinterlegte Vertrags- oder Kundennummer: Sie steht als Rechnungsnummer am Beleg und bleibt vor dem Dateinamen (#3485)
    await dauerbelegBeleg("2025-02-10", "Miete Arbeitszimmer", { reference: "MV-2026-17" });

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(1);
    expect(block.zeilen[0]).toMatchObject({ bezeichnung: "Miete Arbeitszimmer", beleg: "MV-2026-17" });
  });

  it("bleibt ohne Dauerbeleg beim Lieferanten und nennt die Datei in der Beleg-Spalte", async () => {
    // Gewöhnlicher Beleg ohne Beschreibung und ohne Rechnungsnummer: Lieferant wie bisher, in der Beleg-Spalte der Dateiname
    await beleg("2025-02-10", [betrieblich(1900, 30_000, null, "")], null, { invoiceNumber: "" });

    const a = (await aufstellung.arbeitszimmerAufstellungJahr(2025))!;
    const block = a.zeitraeume[0]!;
    expect(block.zeilen).toHaveLength(1);
    expect(block.zeilen[0]).toMatchObject({ bezeichnung: "Hausverwaltung Muster", beleg: "az-zeile-1.jpg" });
  });

  it("nennt in den Hinweisen die Datei statt „ohne Belegnummer“, wenn die Rechnungsnummer fehlt", async () => {
    // Dieselbe offene Zuordnung wie oben, hier ohne Rechnungsnummer: Die Hinweise nennen die Zeile mit dem, was in ihrer
    // Beleg-Spalte steht — den Dateinamen (#3485)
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
});
