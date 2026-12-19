import type postgres from "postgres";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AbschlagLautSchreiben } from "../../../routes/_app/belege/-beleg-vorlagegrundlage.tsx";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { DocumentInput } from "./beleg-schema.ts";
import { mitKontierung } from "./test-kontierung.ts";

/*
 * Vorlagegrundlagen (#3298): angekündigte Abschläge an einem Dauerbeleg mit derselben Datei sind „In Vorlage übernommen“,
 * abgelegte Originale „Abgelegt“. Geprüft werden die SQL-Regel gegen `belegEinordnung`, die abgeleitete Übernahme, Ablegen
 * und Rückgängig, die Löschsperre nur für Originale, die Buchungssperre, die ausgeblendeten Positionen (Splits bleiben
 * gespeichert) und die Filter/Zählungen.
 */
describe.skipIf(!testDatabaseUrl)("Vorlagegrundlagen (Postgres, #3298)", () => {
  let sql: postgres.Sql;
  let vorlage: typeof import("./vorlagegrundlage.ts");
  let documents: typeof import("./documents.ts");
  let ablegen: typeof import("./ablegen.ts");
  let liste: typeof import("./belegliste.ts");
  let navigation: typeof import("./navigation.ts");
  let search: typeof import("./search.ts");
  let buchungsreife: typeof import("./buchungsreife.ts");
  let buchungsvorschau: typeof import("./buchungsvorschau.ts");
  let einordnung: typeof import("./beleg-einordnung.ts");
  let dbMod: typeof import("../../db/index.ts");
  let kategorie: typeof import("../../db/beleg-kategorie.ts");
  let jahresabschluss: typeof import("../jahresabschluss/abschluss.ts");
  let eigeneKonten: typeof import("../eigene-konten/index.ts");
  const actor = "test-user";
  let seq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    vorlage = await import("./vorlagegrundlage.ts");
    documents = await import("./documents.ts");
    ablegen = await import("./ablegen.ts");
    liste = await import("./belegliste.ts");
    navigation = await import("./navigation.ts");
    search = await import("./search.ts");
    buchungsreife = await import("./buchungsreife.ts");
    buchungsvorschau = await import("./buchungsvorschau.ts");
    einordnung = await import("./beleg-einordnung.ts");
    dbMod = await import("../../db/index.ts");
    kategorie = await import("../../db/beleg-kategorie.ts");
    jahresabschluss = await import("../jahresabschluss/abschluss.ts");
    eigeneKonten = await import("../eigene-konten/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(
      sql,
    )`truncate document_cancellations, document_splits, document_amounts, documents, recurring_documents, exchange_rates, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', 'SKR03', 'gmbh')`;
  });

  const HINWEIS = {
    rechnungsnummer: "R-1",
    vertragsnummer: [],
    kuenftigeForderung: false,
    abschlagszahlung: true,
    keinBeleg: false,
  };

  async function vorlageAnlegen(sha256: string, name = "Vorlage") {
    const [row] = await sql<{ id: string }[]>`
      insert into recurring_documents (name, supplier_name, amounts, recurrence, anchor_day, start_date, next_date, sha256, filename, mime_type, size)
      values (${name}, 'Nordlicht', '[]'::jsonb, 'P1M', 1, date '2026-01-01', date '2026-02-01', ${sha256}, 'vertrag.pdf', 'application/pdf', 100)
      returning id`;
    return row!.id;
  }

  interface BelegOptionen {
    sha?: string;
    status?: "neu" | "gebucht" | "wartend";
    extraction?: Record<string, unknown> | null;
    extractedBy?: string | null;
    extractionStatus?: "keine" | "wartet" | "laeuft" | "fertig" | "fehler";
    recurringDocumentId?: string | null;
    abgelegt?: boolean;
    supplierName?: string;
    gross?: number;
    documentDate?: string;
  }

  async function beleg(opts: BelegOptionen = {}) {
    const id = crypto.randomUUID();
    const sha = opts.sha ?? `${String(++seq).padStart(4, "0")}${"a".repeat(60)}`.replace(/^(.{64}).*$/, "$1");
    const extraction = opts.extraction ?? HINWEIS;
    const status = opts.status ?? "neu";
    const abgelegtAm = opts.abgelegt ? new Date("2026-12-16T10:00:00Z") : null;
    await sql`
      insert into documents (id, sha256, filename, mime_type, size, status, extracted_by, extraction_status, extraction, recurring_document_id,
        recurring_period, abgelegt_am, abgelegt_grund, supplier_name, invoice_number, document_date, gross, net, tax)
      values (${id}, ${sha}, 'beleg.pdf', 'application/pdf', 100, ${status}::document_status, ${opts.extractedBy ?? "ki"},
        ${opts.extractionStatus ?? "fertig"}::extraction_status, ${extraction === null ? null : `${JSON.stringify(extraction)}`}::jsonb,
        ${opts.recurringDocumentId ?? null}, ${opts.recurringDocumentId ? "2026-03-01" : null},
        ${abgelegtAm ? abgelegtAm.toISOString() : null}::timestamptz, ${abgelegtAm ? "kein_buchungsbeleg" : null},
        ${opts.supplierName ?? "Nordlicht"}, 'R-1', ${opts.documentDate ?? "2026-03-01"}, ${opts.gross ?? 11900}, 10000, 1900)`;
    return { id, sha };
  }

  async function splits(id: string, ownAccountId: string | null = null, beschreibung = "Geheime Position") {
    await sql`insert into document_splits (document_id, position, category, description, own_account_id, tax_rate, net, tax)
      values (${id}, 1, 'sonstiges', ${beschreibung}, ${ownAccountId}, 1900, 10000, 1900)`;
  }

  it("angekuendigterAbschlagSql trifft dieselbe Entscheidung wie belegEinordnung (Fixture-Matrix)", async () => {
    const faelle: { extraction: Record<string, unknown>; eigeneRechnung?: boolean }[] = [
      { extraction: { rechnungsnummer: "R-1", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: true, keinBeleg: false } },
      { extraction: { rechnungsnummer: "R-1", vertragsnummer: [], kuenftigeForderung: true, abschlagszahlung: false, keinBeleg: false } },
      { extraction: { rechnungsnummer: "R-1", vertragsnummer: ["R-1"], kuenftigeForderung: true, abschlagszahlung: true, keinBeleg: false } },
      {
        extraction: {
          rechnungsnummer: "042 771 088 660 417 280 55",
          vertragsnummer: ["042 771 088"],
          kuenftigeForderung: true,
          abschlagszahlung: false,
          keinBeleg: false,
        },
      },
      { extraction: { rechnungsnummer: "042-771-088", vertragsnummer: ["042771088"], kuenftigeForderung: true, abschlagszahlung: true, keinBeleg: false } },
      { extraction: { rechnungsnummer: null, vertragsnummer: "042771088", kuenftigeForderung: true, abschlagszahlung: false, keinBeleg: false } },
      { extraction: { rechnungsnummer: "", vertragsnummer: [], kuenftigeForderung: true, abschlagszahlung: true, keinBeleg: false } },
      { extraction: { rechnungsnummer: "R-2", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: true, keinBeleg: true } },
      { extraction: { rechnungsnummer: "R-3", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: false, keinBeleg: false } },
      { extraction: { rechnungsnummer: "R-4", vertragsnummer: [".."], kuenftigeForderung: true, abschlagszahlung: false, keinBeleg: false } },
    ];
    const ids: string[] = [];
    const erwartet = new Map<string, boolean>();
    for (const fall of faelle) {
      // Rohe KI-Antwort speichern: `keinBeleg` wird nicht vorab aus `belegEinordnung` eingesetzt, sonst bliebe der
      // Nummernzweig `ankuendigung` der SQL-Regel ungeprueft (Gegenprobe: Zweig entfernt, Matrix bliebe gruen).
      const { id } = await beleg({ extraction: fall.extraction });
      ids.push(id);
      erwartet.set(id, einordnung.belegEinordnung(fall.extraction as Parameters<typeof einordnung.belegEinordnung>[0]).angekuendigterAbschlag);
    }
    const { schema } = dbMod;
    const rows = await dbMod.db.select({ id: schema.documents.id, wert: vorlage.angekuendigterAbschlagSql(schema.documents) }).from(schema.documents);
    expect(rows).toHaveLength(faelle.length);
    for (const row of rows) expect(row.wert, `Beleg ${row.id}`).toBe(erwartet.get(row.id));
    // Nur eine fertige KI-Auslesung gilt: manuell oder fehlgeschlagen ist nie ein angekündigter Abschlag. Gemessen an
    // der Regel selbst, nicht an `inVorlageLautKi`: hier gibt es keinen Dauerbeleg, dort wäre jedes `false` leer
    // (mit Dauerbeleg zählt `fehler` mit, siehe „nach gescheiterter Neuauslesung“).
    const manuell = await beleg({ extraction: HINWEIS, extractedBy: "manuell" });
    const fehler = await beleg({ extraction: HINWEIS, extractionStatus: "fehler" });
    // Eigene Ausgangsrechnung: die Erkennung geht vor, kein angekündigter Abschlag (wie keinBelegSql)
    const eigene = await beleg({ extraction: { ...HINWEIS, eigeneRechnung: { art: "eigene" } } });
    const mitZusatz = await dbMod.db.select({ id: schema.documents.id, wert: vorlage.angekuendigterAbschlagSql(schema.documents) }).from(schema.documents);
    const hinweis = (id: string) => mitZusatz.find((row) => row.id === id)?.wert;
    expect(hinweis(manuell.id)).toBe(false);
    expect(hinweis(fehler.id)).toBe(false);
    expect(hinweis(eigene.id)).toBe(false);
    // Gegenprobe: dieselbe Matrix mit `auchLaufend` erkennt die gescheiterte Auslesung, der manuelle Beleg bleibt außen vor
    const mitLaufend = await dbMod.db
      .select({ id: schema.documents.id, wert: vorlage.angekuendigterAbschlagSql(schema.documents, true) })
      .from(schema.documents);
    expect(mitLaufend.find((row) => row.id === fehler.id)?.wert).toBe(true);
    expect(mitLaufend.find((row) => row.id === manuell.id)?.wert).toBe(false);
    expect(ids).toHaveLength(faelle.length);
  });

  it("inVorlageSql trifft dieselbe Entscheidung wie belegEinordnung (Fixture-Matrix mit Dauerbeleg)", async () => {
    const faelle: Record<string, unknown>[] = [
      { rechnungsnummer: "R-1", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: true, keinBeleg: false },
      { rechnungsnummer: "R-1", vertragsnummer: [], kuenftigeForderung: true, abschlagszahlung: false, keinBeleg: false },
      { rechnungsnummer: "R-1", vertragsnummer: ["R-1"], kuenftigeForderung: true, abschlagszahlung: true, keinBeleg: false },
      { rechnungsnummer: "", vertragsnummer: [], kuenftigeForderung: true, abschlagszahlung: true, keinBeleg: false },
      // Mietvertrag: laut KI kein Beleg, kein Abschlagshinweis
      { rechnungsnummer: "", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: false, keinBeleg: true },
      // Betriebs-/Heizkostenabrechnung und Wasser-Jahresabrechnung: echte Rechnungen ohne Hinweis
      { rechnungsnummer: "R-2", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: false, keinBeleg: false },
    ];
    const erwartet = new Map<string, boolean>();
    let nr = 0;
    for (const fall of faelle) {
      // applyFields speichert die Entscheidung `keinBeleg` zusammen mit der rohen Antwort (documents.ts)
      const e = einordnung.belegEinordnung(fall as Parameters<typeof einordnung.belegEinordnung>[0]);
      // Je Datei nur ein Original (unique documents_sha256); der Dauerbeleg trägt dieselbe Datei
      const sha = `fixture-datei-${++nr}`;
      await vorlageAnlegen(sha);
      const { id } = await beleg({ sha, extraction: { ...fall, keinBeleg: e.keinBeleg } });
      erwartet.set(id, e.angekuendigterAbschlag || e.keinBeleg);
    }
    const { schema } = dbMod;
    const rows = await dbMod.db.select({ id: schema.documents.id, wert: vorlage.inVorlageSql(schema.documents) }).from(schema.documents);
    expect(rows).toHaveLength(faelle.length);
    for (const row of rows) expect(row.wert, `Beleg ${row.id}`).toBe(erwartet.get(row.id));
  });

  it("Mietvertrag (Kein Beleg?) an einem Dauerbeleg ist in Vorlage, echte Rechnungen mit geteilter Datei bleiben Zu prüfen", async () => {
    const MIETVERTRAG = { rechnungsnummer: "", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: false, keinBeleg: true };
    const shaVertrag = "mietvertrag-datei";
    const vorlageMiete = await vorlageAnlegen(shaVertrag, "Miete Musterstraße 1");
    const mietvertrag = await beleg({ sha: shaVertrag, extraction: MIETVERTRAG, gross: 0, documentDate: "2022-07-06" });
    expect(await vorlage.inVorlageLautKi(mietvertrag.id)).toBe(true);
    expect(await vorlage.vorlagenZumBeleg(mietvertrag.id)).toEqual([{ id: vorlageMiete, name: "Miete Musterstraße 1" }]);
    // derselbe Vertrag ohne Dauerbeleg gleicher Datei bleibt „Kein Beleg?“ und offen
    const vertragOhneVorlage = await beleg({ sha: "vertrag-ohne-dauerbeleg", extraction: MIETVERTRAG, gross: 0 });
    expect(await vorlage.inVorlageLautKi(vertragOhneVorlage.id)).toBe(false);
    // Echte Rechnungen, deren Datei auch an einem Dauerbeleg hängt (Vorauszahlungen, Wasser), bleiben Zu prüfen
    const shaBk = "bk-abrechnung-datei";
    await vorlageAnlegen(shaBk, "Vorauszahlungen");
    const rechnungOhneHinweis = { ...HINWEIS, abschlagszahlung: false };
    const bk = await beleg({ sha: shaBk, extraction: rechnungOhneHinweis });
    const shaWasser = "wasser-jahresabrechnung-datei";
    await vorlageAnlegen(shaWasser, "Wasser");
    const wasser = await beleg({ sha: shaWasser, extraction: rechnungOhneHinweis });
    expect(await vorlage.inVorlageLautKi(bk.id)).toBe(false);
    expect(await vorlage.inVorlageLautKi(wasser.id)).toBe(false);
    // Das Abschlags-Schreiben an derselben Datei bleibt in Vorlage
    const shaAbschlag = "abschlag-datei";
    await vorlageAnlegen(shaAbschlag, "Abschlag");
    const abschlag = await beleg({ sha: shaAbschlag });
    expect(await vorlage.inVorlageLautKi(abschlag.id)).toBe(true);

    const offen = (await liste.listDocuments({ status: "neu" })).map((d) => d.id);
    expect(offen).toContain(bk.id);
    expect(offen).toContain(wasser.id);
    expect(offen).not.toContain(mietvertrag.id);
    const angaben = await liste.belegliste({}, "SKR03");
    expect(angaben.anzahl).toMatchObject({ offen: 3, keinBeleg: 1, inVorlage: 2 });
    expect((await liste.belegliste({ status: "in-vorlage" }, "SKR03")).documents.map((d) => d.id).sort()).toEqual([mietvertrag.id, abschlag.id].sort());
    const alle = await liste.listDocuments();
    expect(alle.find((d) => d.id === mietvertrag.id)).toMatchObject({ inVorlage: true, keinBeleg: true });
    expect(alle.find((d) => d.id === bk.id)).toMatchObject({ inVorlage: false, keinBeleg: false });
    const detail = await vorlage.detailVorlage(mietvertrag.id, { status: "neu", abgelegtAm: null }, MIETVERTRAG);
    expect(detail).toMatchObject({
      inVorlage: true,
      zustand: "in_vorlage",
      vorlagen: [{ id: vorlageMiete, name: "Miete Musterstraße 1" }],
      abschlag: [],
    });
  });

  it("listDocuments liefert angekuendigterAbschlag fuer die Betragsspalte der Liste (#3398)", async () => {
    const MIETVERTRAG = { rechnungsnummer: "", vertragsnummer: [], kuenftigeForderung: false, abschlagszahlung: false, keinBeleg: true };
    await vorlageAnlegen("vertrag-fuer-liste", "Miete");
    const vertrag = await beleg({ sha: "vertrag-fuer-liste", extraction: MIETVERTRAG, gross: 0 });
    await vorlageAnlegen("abschlag-fuer-liste", "Abschlag");
    const abschlag = await beleg({ sha: "abschlag-fuer-liste", extraction: HINWEIS, gross: 0 });
    const ohneHinweis = await beleg({ extraction: { ...HINWEIS, abschlagszahlung: false } });

    const alle = await liste.listDocuments();
    expect(alle.find((d) => d.id === vertrag.id)).toMatchObject({ inVorlage: true, angekuendigterAbschlag: false });
    expect(alle.find((d) => d.id === abschlag.id)).toMatchObject({ inVorlage: true, angekuendigterAbschlag: true });
    expect(alle.find((d) => d.id === ohneHinweis.id)).toMatchObject({ inVorlage: false, angekuendigterAbschlag: false });
  });

  it("listDocuments: ein Abschlagsplan in Vorlage bleibt „Abschlag“, während die Neuauslesung wartet, läuft oder scheitert (#3398, #3386)", async () => {
    for (const extractionStatus of ["wartet", "laeuft", "fehler"] as const) {
      await vorlageAnlegen(`abschlag-${extractionStatus}`, "Abschlag");
      const { id } = await beleg({ sha: `abschlag-${extractionStatus}`, extraction: HINWEIS, extractionStatus, gross: 0 });
      const zeile = (await liste.listDocuments()).find((d) => d.id === id);
      expect(zeile, extractionStatus).toMatchObject({ inVorlage: true, angekuendigterAbschlag: true });
    }
  });

  it("abschlagZeilenAus liest die Belegzeilen der Rohantwort fuer Abschlag laut Schreiben", () => {
    expect(vorlage.abschlagZeilenAus(null)).toEqual([]);
    expect(vorlage.abschlagZeilenAus({ positionen: "kaputt" })).toEqual([]);
    expect(
      vorlage.abschlagZeilenAus({
        positionen: [
          { beschreibung: "12 × 121,00 €", steuersatz: "19", netto: "121.00" },
          { beschreibung: "  ", steuersatz: "19", netto: "10.00" },
          { beschreibung: "unlesbar", steuersatz: "19", netto: "x" },
          { beschreibung: "Satz fehlt", steuersatz: "x", netto: "10.00" },
        ],
      }),
    ).toEqual([{ beschreibung: "12 × 121,00 €", satz: 1900, netto: 12100 }]);
  });

  /** Eine Handkorrektur an den Positionen, wie das Formular sie schickt */
  function korrektur(positionen: DocumentInput["positions"], amounts: DocumentInput["amounts"]): DocumentInput {
    return mitKontierung({
      supplierName: "Nordlicht",
      supplierUstId: "",
      invoiceNumber: "R-1",
      documentDate: "2026-03-01",
      dueDate: null,
      payment: "bank",
      note: "",
      reverseCharge: null,
      amounts,
      positions: positionen,
    });
  }

  /** Eine betriebliche Position zu 19 % ohne Beschreibung, wie sie aus der Maske kommt */
  const rate = (net: number) => ({
    category: "sonstiges" as const,
    taxRate: 1900,
    net,
    tax: null,
    description: "",
    parentId: null,
    ownAccountId: null,
    allocation: null,
  });

  /**
   * Raten nach Fläche geteilt, wie sie aus der Auslesung mit Privatanteil entstehen: je Rate eine Wurzel `arbeitszimmer`
   * und eine Entnahme mit Verweis, 25 von 100 Flächenteilen betrieblich (75 % privat)
   */
  function flaechenRaten(anzahl: number, business: number, privat: number): NonNullable<DocumentInput["positions"]> {
    const wurzeln = Array.from({ length: anzahl }, () => ({ ...rate(business), category: "arbeitszimmer" as const }));
    const entnahmen = Array.from({ length: anzahl }, (_, i) => ({
      category: "privatentnahme" as const,
      taxRate: 1900,
      net: privat,
      tax: null,
      description: "",
      parentId: i + 1,
      ownAccountId: null,
      allocation: { kind: "area" as const, business: 25_000, total: 100_000 },
    }));
    return [...wurzeln, ...entnahmen];
  }

  it("die Abschlagzeilen kommen aus den gespeicherten Positionen: Handkorrektur auf zwölf gleiche Raten (#3386)", async () => {
    const sha = "abschlagsplan-korrektur";
    await vorlageAnlegen(sha, "Abschlag");
    // Die Auslesung las eine Zeile mit der Monatsrate; von Hand stehen danach zwölf gleiche Raten im Beleg
    const auslesung = { ...HINWEIS, positionen: [{ beschreibung: "Abschlag monatlich", steuersatz: "19", netto: "100.00" }] };
    const { id } = await beleg({ sha, extraction: auslesung, gross: 11_900 });
    // Erfundene Beträge: zwölf Raten zu 100,00 € netto (19 %), zusammen 1.200,00 € netto und 1.428,00 € brutto
    await documents.updateDocument(
      actor,
      id,
      korrektur(
        Array.from({ length: 12 }, () => rate(10_000)),
        [{ taxRate: 1900, net: 120_000, tax: 22_800 }],
      ),
    );

    const geladen = (await documents.getDocument(id))!;
    const detail = await vorlage.detailVorlage(id, geladen.document, geladen.document.extraction);
    expect(geladen.document.gross).toBe(142_800);
    expect(detail.zustand).toBe("in_vorlage");
    expect(detail.abschlag).toEqual(Array.from({ length: 12 }, () => ({ beschreibung: "", satz: 1900, netto: 10_000 })));

    // Eine Unterzeile („davon privat“) gehört zur Position und zählt mit: die erste Rate ist 100,00 € + 20,00 € netto
    const [erste] = await sql<{ id: string }[]>`select id from document_splits where document_id = ${id} order by position limit 1`;
    await sql`insert into document_splits (document_id, position, category, description, parent_id, tax_rate, net, tax)
      values (${id}, 13, 'privatentnahme', 'davon privat', ${erste!.id}, 1900, 2000, 380)`;
    const zeilen = await vorlage.abschlagZeilenAusSplits(id);
    expect(zeilen).toHaveLength(12);
    expect(zeilen[0]).toEqual({ beschreibung: "", satz: 1900, netto: 12_000 });
    expect(zeilen.slice(1)).toEqual(Array.from({ length: 11 }, () => ({ beschreibung: "", satz: 1900, netto: 10_000 })));
    expect((await vorlage.detailVorlage(id, geladen.document, geladen.document.extraction)).abschlag).toEqual(zeilen);
  });

  it("Abschlag laut Schreiben: nach Fläche geteilte Raten zählen mit Wurzel und Privatanteil als eine Rate (#3479)", async () => {
    const sha = "abschlagsplan-flaeche";
    await vorlageAnlegen(sha, "Abschlag");
    const auslesung = { ...HINWEIS, positionen: [{ beschreibung: "Abschlag monatlich", steuersatz: "19", netto: "100.00" }] };
    const { id } = await beleg({ sha, extraction: auslesung, gross: 11_900 });
    // Erfundene Beträge: zwölf Raten à 100,00 € netto (19 %), je Rate nach Fläche geteilt (25,00 € betrieblich, 75,00 € privat)
    await documents.updateDocument(actor, id, korrektur(flaechenRaten(12, 2_500, 7_500), [{ taxRate: 1900, net: 120_000, tax: 22_800 }]));

    const geladen = (await documents.getDocument(id))!;
    const detail = await vorlage.detailVorlage(id, geladen.document, geladen.document.extraction);
    expect(geladen.document.gross).toBe(142_800);
    expect(detail.abschlag).toEqual(Array.from({ length: 12 }, () => ({ beschreibung: "", satz: 1900, netto: 10_000 })));
    const markup = renderToStaticMarkup(createElement(AbschlagLautSchreiben, { doc: geladen.document, zeilen: detail.abschlag }));
    expect(markup).toMatch(/1\.428,00\s€/);
    expect(markup).toMatch(/\(12 × 119,00\s€\)/);
  });

  it("Abschlag laut Schreiben: ein Privatanteil nach Prozentsatz zählt zur Position wie einer nach Fläche (#3479)", async () => {
    const sha = "abschlagsplan-prozent";
    await vorlageAnlegen(sha, "Abschlag");
    const { id } = await beleg({ sha, extraction: HINWEIS, gross: 11_900 });
    const wurzeln = Array.from({ length: 12 }, () => rate(2_500));
    const entnahmen = Array.from({ length: 12 }, (_, i) => ({
      category: "privatentnahme" as const,
      taxRate: 1900,
      net: 7_500,
      tax: null,
      description: "",
      parentId: i + 1,
      ownAccountId: null,
      allocation: null,
    }));
    // Erfundene Beträge: zwölf Raten à 100,00 € netto (19 %), je Rate 25,00 € betrieblich und 75,00 € privat ohne Fläche
    await documents.updateDocument(actor, id, korrektur([...wurzeln, ...entnahmen], [{ taxRate: 1900, net: 120_000, tax: 22_800 }]));

    const geladen = (await documents.getDocument(id))!;
    const detail = await vorlage.detailVorlage(id, geladen.document, geladen.document.extraction);
    expect(detail.abschlag).toEqual(Array.from({ length: 12 }, () => ({ beschreibung: "", satz: 1900, netto: 10_000 })));
    const markup = renderToStaticMarkup(createElement(AbschlagLautSchreiben, { doc: geladen.document, zeilen: detail.abschlag }));
    expect(markup).toMatch(/\(12 × 119,00\s€\)/);
  });

  it("Abschlag laut Schreiben: Entnahme ohne Verweis bleibt eigene Position, gemischte Raten ergeben keine Klammer (#3479)", async () => {
    const sha = "abschlagsplan-gemischt";
    await vorlageAnlegen(sha, "Abschlag");
    const { id } = await beleg({ sha, extraction: HINWEIS, gross: 29_150 });
    // Erfundene Beträge: zwei nach Fläche geteilte Raten à 100,00 € netto (19 %) und eine ganz private Entnahme ohne
    // Verweis über 50,00 € netto (7 %) — sie bleibt eine eigene Zeile, die Raten sind gemischt
    const flaechen = flaechenRaten(2, 2_500, 7_500).slice(0, 4);
    const eigenstaendig = {
      category: "privatentnahme" as const,
      taxRate: 700,
      net: 5_000,
      tax: null,
      description: "Privat",
      parentId: null,
      ownAccountId: null,
      allocation: null,
    };
    await documents.updateDocument(
      actor,
      id,
      korrektur(
        [...flaechen, eigenstaendig],
        [
          { taxRate: 1900, net: 20_000, tax: 3_800 },
          { taxRate: 700, net: 5_000, tax: 350 },
        ],
      ),
    );

    const geladen = (await documents.getDocument(id))!;
    const detail = await vorlage.detailVorlage(id, geladen.document, geladen.document.extraction);
    expect(detail.abschlag).toEqual([
      { beschreibung: "", satz: 1900, netto: 10_000 },
      { beschreibung: "", satz: 1900, netto: 10_000 },
      { beschreibung: "Privat", satz: 700, netto: 5_000 },
    ]);
    const markup = renderToStaticMarkup(createElement(AbschlagLautSchreiben, { doc: geladen.document, zeilen: detail.abschlag }));
    expect(markup).not.toContain("×");
  });

  it("Akzeptanz: Korrektur an der Vorlagegrundlage ändert den gerenderten Kasten samt Klammer, nicht das Journal (#3386)", async () => {
    const sha = "abschlagsplan-klammer-journal";
    await vorlageAnlegen(sha, "Abschlag");
    const auslesung = { ...HINWEIS, positionen: [{ beschreibung: "Abschlag monatlich", steuersatz: "19", netto: "100.00" }] };
    const { id } = await beleg({ sha, extraction: auslesung, gross: 11_900 });
    const journalStand = async () => {
      const [eintraege] = await sql<{ n: number }[]>`select count(*)::int as n from journal_entries where source_type = 'document' and source_id = ${id}`;
      const [zeilen] = await sql<
        { n: number }[]
      >`select count(*)::int as n from journal_lines z join journal_entries e on e.id = z.entry_id where e.source_id = ${id}`;
      return { eintraege: eintraege!.n, zeilen: zeilen!.n };
    };
    const vorher = await journalStand();
    expect(vorher).toEqual({ eintraege: 0, zeilen: 0 });

    // Von Hand zwölf gleiche Raten à 100,00 € netto (19 %): 1.200,00 € netto, 1.428,00 € brutto, erfundene Beträge
    await documents.updateDocument(
      actor,
      id,
      korrektur(
        Array.from({ length: 12 }, () => rate(10_000)),
        [{ taxRate: 1900, net: 120_000, tax: 22_800 }],
      ),
    );

    const geladen = (await documents.getDocument(id))!;
    const detail = await vorlage.detailVorlage(id, geladen.document, geladen.document.extraction);
    const markup = renderToStaticMarkup(createElement(AbschlagLautSchreiben, { doc: geladen.document, zeilen: detail.abschlag }));
    expect(markup).toContain("Abschlag laut Schreiben");
    expect(markup).toMatch(/1\.428,00\s€/);
    expect(markup).toMatch(/\(12 × 119,00\s€\)/);
    expect(await journalStand()).toEqual(vorher);
  });

  it("ohne gespeicherte Positionen gilt die rohe Auslesung, gespeicherte gehen vor (#3386)", async () => {
    // Altbestand: keine Splits, die Zeilen stehen nur in der Auslesung
    const alt = await beleg({ extraction: { ...HINWEIS, positionen: [{ beschreibung: "Abschlag", steuersatz: "19", netto: "100.00" }] }, gross: 11_900 });
    const altGeladen = (await documents.getDocument(alt.id))!;
    expect((await vorlage.detailVorlage(alt.id, altGeladen.document, altGeladen.document.extraction)).abschlag).toEqual([
      { beschreibung: "Abschlag", satz: 1900, netto: 10_000 },
    ]);

    // Eine gespeicherte Zeile bleibt eine Zeile und geht der Auslesung vor (dort stehen 100,00 €)
    const { id } = await beleg({ extraction: { ...HINWEIS, positionen: [{ beschreibung: "Abschlag", steuersatz: "19", netto: "100.00" }] }, gross: 5_950 });
    await documents.updateDocument(actor, id, korrektur([rate(5_000)], [{ taxRate: 1900, net: 5_000, tax: 950 }]));
    const geladen = (await documents.getDocument(id))!;
    expect((await vorlage.detailVorlage(id, geladen.document, geladen.document.extraction)).abschlag).toEqual([{ beschreibung: "", satz: 1900, netto: 5_000 }]);
  });

  it("Sichtcheck: fragt nur, wenn ein offenes Original mit Hinweis zur Datei neu gesperrt würde", async () => {
    // documents.sha256 ist eindeutig: je Datei gibt es ein Original; die Gegenproben brauchen eigene Dateien
    const original = await beleg({ sha: "sichtcheck-original", supplierName: "Nordlicht Energie" });
    const vertrag = await beleg({
      sha: "sichtcheck-vertrag",
      supplierName: "Hafen Immobilien",
      extraction: { ...HINWEIS, abschlagszahlung: false, kuenftigeForderung: false, keinBeleg: true },
    });
    const abgelegt = await beleg({ sha: "sichtcheck-abgelegt", abgelegt: true });
    const gebucht = await beleg({ sha: "sichtcheck-gebucht", status: "gebucht" });
    const vorlageId = await vorlageAnlegen("sichtcheck-andere-vorlage");
    const termin = await beleg({ sha: "sichtcheck-termin", recurringDocumentId: vorlageId });
    const ohneHinweis = await beleg({
      sha: "sichtcheck-ohne-hinweis",
      extraction: { ...HINWEIS, abschlagszahlung: false, kuenftigeForderung: false },
    });
    expect(abgelegt.id && gebucht.id && termin.id && ohneHinweis.id).toBeTruthy();

    expect(await vorlage.offeneOriginaleZurSha("sichtcheck-original")).toEqual([{ id: original.id, name: "Nordlicht Energie" }]);
    expect(await vorlage.offeneOriginaleZurSha("sichtcheck-vertrag")).toEqual([{ id: vertrag.id, name: "Hafen Immobilien" }]);
    for (const sha of ["sichtcheck-abgelegt", "sichtcheck-gebucht", "sichtcheck-termin", "sichtcheck-ohne-hinweis", "fremde-datei"]) {
      expect(await vorlage.offeneOriginaleZurSha(sha)).toEqual([]);
    }

    // Eine wartende, laufende oder gescheiterte Neuauslesung ändert nichts: Die bisherige Auslesung steht noch am Beleg (#3386)
    const wartend = await beleg({ sha: "sichtcheck-wartend", supplierName: "Nordlicht Energie", extractionStatus: "wartet" });
    const laufend = await beleg({ sha: "sichtcheck-laufend", supplierName: "Nordlicht Energie", extractionStatus: "laeuft" });
    const gescheitert = await beleg({ sha: "sichtcheck-gescheitert", supplierName: "Nordlicht Energie", extractionStatus: "fehler" });
    expect(await vorlage.offeneOriginaleZurSha("sichtcheck-wartend")).toEqual([{ id: wartend.id, name: "Nordlicht Energie" }]);
    expect(await vorlage.offeneOriginaleZurSha("sichtcheck-laufend")).toEqual([{ id: laufend.id, name: "Nordlicht Energie" }]);
    expect(await vorlage.offeneOriginaleZurSha("sichtcheck-gescheitert")).toEqual([{ id: gescheitert.id, name: "Nordlicht Energie" }]);

    // Sobald eine Vorlage mit derselben Datei besteht, ist das Original in Vorlage: kein Dialog mehr
    await vorlageAnlegen("sichtcheck-original", "Abschlag Energie");
    expect(await vorlage.offeneOriginaleZurSha("sichtcheck-original")).toEqual([]);
  });

  it("Neu auslesen: Vorlagegrundlagen kommen nicht in die Warteschlange, der direkte Aufruf nennt den Grund aus dem Menü", async () => {
    const sha = "neuauslesen-vertrag";
    await vorlageAnlegen(sha);
    const inVorlage = await beleg({
      sha,
      extraction: { ...HINWEIS, abschlagszahlung: false, kuenftigeForderung: false, keinBeleg: true },
    });
    const abgelegt = await beleg({ sha: "neuauslesen-abgelegt", abgelegt: true });
    const offen = await beleg({ sha: "neuauslesen-offen" });
    await sql`update company set extraction_paused = true where id = 1`;

    expect(await vorlage.vorlagegrundlageLautKi(inVorlage.id)).toBe(true);
    expect(await vorlage.vorlagegrundlageLautKi(abgelegt.id)).toBe(true);
    expect(await vorlage.vorlagegrundlageLautKi(offen.id)).toBe(false);

    for (const id of [inVorlage.id, abgelegt.id]) {
      await expect(documents.reextractQueued(actor, id)).rejects.toThrow("Eine Vorlagegrundlage wird nicht neu ausgelesen.");
      const [row] = await sql<{ extraction_status: string; extraction_queue_position: string | null }[]>`
        select extraction_status::text, extraction_queue_position from documents where id = ${id}`;
      expect(row).toMatchObject({ extraction_status: "fertig", extraction_queue_position: null });
    }
    // Auch der Weg über die Liste (enqueue) lässt beide liegen; ein offenes Original mit demselben Hinweis kommt dran
    expect((await documents.queueExtraction(actor, [inVorlage.id, abgelegt.id])).queued).toBe(0);
    expect((await documents.queueExtraction(actor, [offen.id])).queued).toBe(1);
    const [wartend] = await sql<{ extraction_status: string }[]>`select extraction_status::text from documents where id = ${offen.id}`;
    expect(wartend).toMatchObject({ extraction_status: "wartet" });

    // Inzwischen abgelegt (also Vorlagegrundlage): Der Arbeiter liest den wartenden Beleg nicht aus, Auslesung und Hinweis bleiben
    await ablegen.ablegenDocument(actor, offen.id);
    const [vorher] = await sql<{ extraction: Record<string, unknown> }[]>`select extraction from documents where id = ${offen.id}`;
    await sql`update company set extraction_paused = false where id = 1`;
    await documents.resumeExtractionQueue();
    const [nachher] = await sql<{ extraction: Record<string, unknown>; extraction_status: string; extraction_queue_position: string | null }[]>`
      select extraction, extraction_status::text, extraction_queue_position from documents where id = ${offen.id}`;
    expect(nachher).toMatchObject({ extraction_status: "fertig", extraction_queue_position: null });
    expect(nachher!.extraction).toEqual(vorher!.extraction);
  });

  it("In Vorlage übernommen bleibt auch bei wartender und laufender Auslesung erkannt (#3386)", async () => {
    const sha = "in-vorlage-wartet";
    await vorlageAnlegen(sha);
    const vertrag = await beleg({ sha, extraction: { ...HINWEIS, abschlagszahlung: false, kuenftigeForderung: false, keinBeleg: true } });
    for (const status of ["wartet", "laeuft"] as const) {
      await sql`update documents set extraction_status = ${status}::extraction_status where id = ${vertrag.id}`;
      expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(true);
      expect(await vorlage.vorlagegrundlageLautKi(vertrag.id)).toBe(true);
      // Das rohe Flag der Detailseite zählt die gespeicherte Antwort dann auch: sonst stünde an der gesperrten
      // „Kein Beleg?“-Vorlagegrundlage „gebucht wird über den Dauerbeleg“ (#3386)
      expect(await (await import("./kein-beleg.ts")).keinBelegLautKi(vertrag.id, true)).toBe(true);
      const hinweise = await vorlage.vorlageHinweiseLautKi(vertrag.id);
      expect(hinweise).toMatchObject({ inVorlage: true, keinBeleg: true });
      expect((await vorlage.detailVorlage(vertrag.id, { status: "neu", abgelegtAm: null }, null)).keinBelegInVorlage).toBe(true);
      await expect(documents.reextractQueued(actor, vertrag.id)).rejects.toThrow("Eine Vorlagegrundlage wird nicht neu ausgelesen.");
      expect((await documents.queueExtraction(actor, [vertrag.id])).queued).toBe(0);
    }
  });

  it("In Vorlage übernommen bleibt nach gescheiterter Neuauslesung (extraction_status „fehler“) erkannt (#3386)", async () => {
    const sha = "in-vorlage-fehler";
    await vorlageAnlegen(sha);
    const vertrag = await beleg({ sha, extraction: { ...HINWEIS, abschlagszahlung: false, kuenftigeForderung: false, keinBeleg: true } });
    expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(true);
    // Scheitert die Neuauslesung am offenen Original, setzt setExtractionState nur den Status: Auslesung und Hinweis
    // stehen weiter am Beleg (documents.ts:188), also bleibt er Vorlagegrundlage und damit gesperrt
    await sql`update documents set extraction_status = 'fehler'::extraction_status where id = ${vertrag.id}`;
    expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(true);
    expect(await vorlage.vorlagegrundlageLautKi(vertrag.id)).toBe(true);
    // Auch nach der gescheiterten Neuauslesung gilt die gespeicherte Antwort für den Hinweis an der Vorlagegrundlage (#3386)
    expect(await (await import("./kein-beleg.ts")).keinBelegLautKi(vertrag.id, true)).toBe(true);
    expect((await vorlage.detailVorlage(vertrag.id, { status: "neu", abgelegtAm: null }, null)).keinBelegInVorlage).toBe(true);
    await expect(documents.reextractQueued(actor, vertrag.id)).rejects.toThrow("Eine Vorlagegrundlage wird nicht neu ausgelesen.");
    expect((await documents.queueExtraction(actor, [vertrag.id])).queued).toBe(0);
  });

  it("N2: Datum ändern an einer Vorlagegrundlage mit „Kein Beleg“ lässt sie in Vorlage; Beträge entfernen den Hinweis", async () => {
    const sha = "n2-vertrag";
    await vorlageAnlegen(sha);
    const vertrag = await beleg({
      sha,
      supplierName: "Hafen Immobilien",
      extraction: { ...HINWEIS, abschlagszahlung: false, kuenftigeForderung: false, keinBeleg: true },
    });
    expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(true);
    const eingabe = (datum: string, betraege: { taxRate: number; net: number; tax: number }[]) =>
      mitKontierung({
        supplierName: "Hafen Immobilien",
        supplierUstId: "",
        invoiceNumber: "R-1",
        documentDate: datum,
        dueDate: null,
        serviceFrom: null,
        serviceTo: null,
        payment: "bank",
        note: "",
        reverseCharge: null,
        currency: "EUR",
        amounts: betraege,
      });
    await documents.updateDocument(actor, vertrag.id, eingabe("2026-04-01", []));
    expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(true);
    const [nachDatum] = await sql<{ document_date: string; extraction: { keinBeleg?: boolean } }[]>`
      select document_date::text, extraction from documents where id = ${vertrag.id}`;
    expect(nachDatum!.document_date).toBe("2026-04-01");
    expect(nachDatum!.extraction.keinBeleg).toBe(true);
    // Gegenprobe N2: Mit Beträgen > 0 fällt „keinBeleg“ aus der Auslesung, die Ableitung „In Vorlage“ endet
    await documents.updateDocument(actor, vertrag.id, eingabe("2026-04-01", [{ taxRate: 1900, net: 10000, tax: 1900 }]));
    expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(false);
  });

  it("N2 mit gemeldeter Abschlagszahlung: „Kein Beleg“ mit Beträgen bleibt in Vorlage und gilt als angekündigter Abschlag (#3386)", async () => {
    const sha = "n2-vertrag-abschlag";
    await vorlageAnlegen(sha);
    const vertrag = await beleg({
      sha,
      supplierName: "Hafen Immobilien",
      // Die KI meldet neben „kein Beleg“ auch eine Abschlagszahlung — ein Fall der Fixture-Matrix im Abschlag-Test oben
      extraction: { ...HINWEIS, abschlagszahlung: true, kuenftigeForderung: false, keinBeleg: true },
    });
    expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(true);
    expect((await vorlage.detailVorlage(vertrag.id, { status: "neu", abgelegtAm: null }, null)).keinBelegInVorlage).toBe(true);
    await documents.updateDocument(
      actor,
      vertrag.id,
      mitKontierung({
        supplierName: "Hafen Immobilien",
        supplierUstId: "",
        invoiceNumber: "R-1",
        documentDate: "2026-04-01",
        dueDate: null,
        serviceFrom: null,
        serviceTo: null,
        payment: "bank",
        note: "",
        reverseCharge: null,
        currency: "EUR",
        amounts: [{ taxRate: 1900, net: 10000, tax: 1900 }],
      }),
    );
    const [nachher] = await sql<{ extraction: Record<string, unknown> }[]>`select extraction from documents where id = ${vertrag.id}`;
    // Beträge nehmen das Flag „keinBeleg“ weg; weil die KI eine Abschlagszahlung gemeldet hat, bleibt der Beleg In Vorlage
    expect(nachher!.extraction.keinBeleg).toBeUndefined();
    expect(nachher!.extraction.abschlagszahlung).toBe(true);
    const { schema } = dbMod;
    const rows = await dbMod.db.select({ id: schema.documents.id, wert: vorlage.angekuendigterAbschlagSql(schema.documents) }).from(schema.documents);
    expect(rows.find((row) => row.id === vertrag.id)?.wert).toBe(true);
    expect(await vorlage.inVorlageLautKi(vertrag.id)).toBe(true);
    expect((await vorlage.detailVorlage(vertrag.id, { status: "neu", abgelegtAm: null }, null)).keinBelegInVorlage).toBe(false);
  });

  it("Korrektur vor der Übernahme: Positionen und Betrag ändern lässt den Abschlag offen (status neu)", async () => {
    // Noch kein Dauerbeleg mit derselben Datei: Der angekündigte Abschlag ist ein offenes Original, keine Vorlagegrundlage
    const original = await beleg({ sha: "vor-der-uebernahme", supplierName: "Nordlicht Energie" });
    expect(await vorlage.inVorlageLautKi(original.id)).toBe(false);
    await documents.updateDocument(
      actor,
      original.id,
      mitKontierung({
        supplierName: "Nordlicht Energie",
        supplierUstId: "",
        invoiceNumber: "R-1",
        documentDate: "2026-03-01",
        dueDate: null,
        serviceFrom: null,
        serviceTo: null,
        payment: "bank",
        note: "",
        reverseCharge: null,
        currency: "EUR",
        amounts: [{ taxRate: 1900, net: 8403, tax: 1597 }],
        positions: [{ category: "sonstiges", taxRate: 1900, net: 8403 }],
      }),
    );
    const [row] = await sql<{ status: string; locked_at: Date | null; net: number; tax: number; gross: number }[]>`
      select status, locked_at, net, tax, gross from documents where id = ${original.id}`;
    expect(row!.status).toBe("neu");
    expect(row!.locked_at).toBeNull();
    expect([row!.net, row!.tax, row!.gross]).toEqual([8403, 1597, 10000]);
    const zeilen = await sql<{ category: string; net: number }[]>`
      select category, net from document_splits where document_id = ${original.id} order by position`;
    expect(zeilen).toEqual([{ category: "sonstiges", net: 8403 }]);
    // Der Hinweis „angekündigter Abschlag“ bleibt stehen; erst der Dauerbeleg mit derselben Datei nimmt den Beleg in Vorlage
    const [nachher] = await sql<{ extraction: { abschlagszahlung?: boolean } }[]>`select extraction from documents where id = ${original.id}`;
    expect(nachher!.extraction.abschlagszahlung).toBe(true);
    expect(await vorlage.inVorlageLautKi(original.id)).toBe(false);
    await vorlageAnlegen("vor-der-uebernahme");
    expect(await vorlage.inVorlageLautKi(original.id)).toBe(true);
  });

  it("in Vorlage nur als Original mit Hinweis und Dauerbeleg mit derselben Datei", async () => {
    const sha = "gemeinsame-datei";
    const vorlageId = await vorlageAnlegen(sha);
    const original = await beleg({ sha });
    const termin = await beleg({ sha, recurringDocumentId: vorlageId });
    const shaOhne = "datei-ohne-hinweis";
    await vorlageAnlegen(shaOhne);
    const ohneHinweis = await beleg({ sha: shaOhne, extraction: { ...HINWEIS, abschlagszahlung: false } });
    const andereDatei = await beleg({ sha: "andere-datei" });

    expect(await vorlage.inVorlageLautKi(original.id)).toBe(true);
    expect(await vorlage.inVorlageLautKi(termin.id)).toBe(false);
    expect(await vorlage.inVorlageLautKi(ohneHinweis.id)).toBe(false);
    expect(await vorlage.inVorlageLautKi(andereDatei.id)).toBe(false);
    expect(await vorlage.vorlagenZumBeleg(original.id)).toEqual([{ id: vorlageId, name: "Vorlage" }]);
  });

  it("vorlagenZumBeleg liefert mehrere Namen sortiert und keine ohne Datei", async () => {
    const sha = "mehrfach";
    await vorlageAnlegen(sha, "Wasser zwei");
    await vorlageAnlegen(sha, "Wasser eins");
    const { id } = await beleg({ sha });
    expect((await vorlage.vorlagenZumBeleg(id)).map((v) => v.name)).toEqual(["Wasser eins", "Wasser zwei"]);
    const ohne = await beleg();
    expect(await vorlage.vorlagenZumBeleg(ohne.id)).toEqual([]);
  });

  it("Ablegen setzt die Spalten, lässt status neu und die Splits stehen; Rückgängig leert sie", async () => {
    const sha = "abgelegt";
    const { id } = await beleg({ sha });
    await splits(id, null, "Bleibt gespeichert");
    await ablegen.ablegenDocument(actor, id, "Abschlagsplan abgelegt");
    const [row] = await sql<{ status: string; abgelegt_am: Date | null; abgelegt_grund: string | null }[]>`
      select status, abgelegt_am, abgelegt_grund from documents where id = ${id}`;
    expect(row!.status).toBe("neu");
    expect(row!.abgelegt_am).not.toBeNull();
    expect(row!.abgelegt_grund).toBe("kein_buchungsbeleg: Abschlagsplan abgelegt");
    expect(await sql`select count(*)::int as n from document_splits where document_id = ${id}`).toEqual([{ n: 1 }]);
    expect((await liste.listDocuments()).find((d) => d.id === id)).toMatchObject({ abgelegtAm: expect.any(Date), inVorlage: false });

    await ablegen.ablegenZuruecknehmen(actor, id);
    const [zurueck] = await sql<{ abgelegt_am: Date | null; abgelegt_grund: string | null }[]>`
      select abgelegt_am, abgelegt_grund from documents where id = ${id}`;
    expect(zurueck).toEqual({ abgelegt_am: null, abgelegt_grund: null });
  });

  it("Ablegen nur für Originale, die weder abgelegt noch in Vorlage übernommen sind", async () => {
    const sha = "vorlage";
    const vorlageId = await vorlageAnlegen(sha);
    const inVorlage = await beleg({ sha });
    await expect(ablegen.ablegenDocument(actor, inVorlage.id)).rejects.toThrow(/Vorlage übernommen/);
    const termin = await beleg({ sha, recurringDocumentId: vorlageId });
    await expect(ablegen.ablegenDocument(actor, termin.id)).rejects.toThrow(/Termin-Beleg/);
    const gebucht = await beleg({ status: "gebucht" });
    await expect(ablegen.ablegenDocument(actor, gebucht.id)).rejects.toThrow(/gebucht/);
    const abgelegt = await beleg();
    await ablegen.ablegenDocument(actor, abgelegt.id);
    await expect(ablegen.ablegenDocument(actor, abgelegt.id)).rejects.toThrow(/schon abgelegt/);
  });

  it("Abgelegt geht vor In Vorlage und blockiert das Buchen", async () => {
    const sha = "beides";
    const { id, sha: datei } = await beleg({ sha });
    await ablegen.ablegenDocument(actor, id);
    // Erst nach dem Ablegen entsteht eine Vorlage zur selben Datei: der gespeicherte Zustand geht vor die Ableitung
    const vorlageId = await vorlageAnlegen(sha);
    const [doc] = await sql<{ status: "neu"; abgelegt_am: Date; abgelegt_grund: string; recurring_document_id: string | null }[]>`
      select status, abgelegt_am, abgelegt_grund, recurring_document_id from documents where id = ${id}`;
    const geladen = await documents.getDocument(id);
    const inVorlage = await vorlage.inVorlageLautKi(id);
    expect(inVorlage).toBe(true);
    expect(vorlage.zustandVon(geladen!.document, inVorlage)).toBe("abgelegt");
    expect(doc!.recurring_document_id).toBeNull();
    expect(vorlageId).toBeTruthy();
    expect(datei).toBe(sha);

    await expect(documents.bookDocument(actor, id)).rejects.toThrow("Dieser Beleg ist eine Vorlagegrundlage und wird nicht gebucht.");
    expect(
      buchungsreife.bookingIssues({ ...geladen!.document, inVorlage: false }, [], "2026-12-16", [], {
        rechtsform: "einzelunternehmen",
        kleinunternehmer: false,
        ohneVorsteuerabzug: false,
      }),
    ).toEqual(["Dieser Beleg ist eine Vorlagegrundlage und wird nicht gebucht."]);
    const vorschau = await buchungsvorschau.buchungsvorschau(id, {
      supplierName: "Nordlicht",
      supplierUstId: "",
      invoiceNumber: "R-1",
      documentDate: "2026-03-01",
      dueDate: null,
      payment: "bank",
      note: "",
      amounts: [{ taxRate: 1900, net: 10000, tax: 1900 }],
      positions: [{ category: "sonstiges", taxRate: 1900, net: 10000 }],
    } as Parameters<typeof buchungsvorschau.buchungsvorschau>[1]);
    expect(vorschau).toEqual({ problem: "Dieser Beleg ist eine Vorlagegrundlage und wird nicht gebucht." });

    // dieselbe Sperre für „In Vorlage übernommen“
    const shaOriginal = "vorlage-original";
    await vorlageAnlegen(shaOriginal, "Andere Vorlage");
    const original = await beleg({ sha: shaOriginal });
    const originalGeladen = await documents.getDocument(original.id);
    await expect(documents.bookDocument(actor, original.id)).rejects.toThrow("Dieser Beleg ist eine Vorlagegrundlage und wird nicht gebucht.");
    expect(
      buchungsreife.bookingIssues({ ...originalGeladen!.document, inVorlage: true }, [], "2026-12-16", [], {
        rechtsform: "einzelunternehmen",
        kleinunternehmer: false,
        ohneVorsteuerabzug: false,
      }),
    ).toEqual(["Dieser Beleg ist eine Vorlagegrundlage und wird nicht gebucht."]);
  });

  it("Löschen blockiert nur Originale mit hängender Vorlage und nennt sie", async () => {
    const sha = "loeschen";
    const vorlageId = await vorlageAnlegen(sha, "Strom Wasser");
    const original = await beleg({ sha });
    await expect(documents.deleteDocument(actor, original.id)).rejects.toThrow(/„Strom Wasser“/);
    expect((await sql`select id from documents where id = ${original.id}`).length).toBe(1);

    const termin = await beleg({ sha, recurringDocumentId: vorlageId });
    await expect(documents.deleteDocument(actor, termin.id)).resolves.toBeUndefined();
    expect((await sql`select id from documents where id = ${termin.id}`).length).toBe(0);
  });

  it("Zu prüfen, Seitenkopf, Navigation, Jahresabschluss und MCP-Zählung schließen Vorlagegrundlagen aus", async () => {
    const sha = "zaehlen";
    await vorlageAnlegen(sha);
    const offen = await beleg({ documentDate: "2026-03-01", gross: 10000 });
    const inVorlage = await beleg({ sha, documentDate: "2026-03-01", gross: 20000 });
    const abgelegt = await beleg({ abgelegt: true, documentDate: "2026-03-01", gross: 30000 });
    const gebucht = await beleg({ status: "gebucht", documentDate: "2026-03-01" });

    expect((await liste.listDocuments({ status: "neu" })).map((d) => d.id)).toEqual([offen.id]);
    expect(await liste.countDocuments({ status: "neu" })).toBe(1);
    const alle = await liste.listDocuments();
    expect(alle.find((d) => d.id === inVorlage.id)).toMatchObject({ status: "neu", inVorlage: true, abgelegtAm: null });
    expect(alle.find((d) => d.id === abgelegt.id)).toMatchObject({ status: "neu", abgelegtAm: expect.any(Date), abgelegtGrund: "kein_buchungsbeleg" });

    const angaben = await liste.belegliste({}, "SKR03");
    expect(angaben.anzahl).toMatchObject({ alle: 4, offen: 1, inVorlage: 1, abgelegt: 1 });
    expect((await liste.belegliste({ status: "in-vorlage" }, "SKR03")).documents.map((d) => d.id)).toEqual([inVorlage.id]);
    expect((await liste.belegliste({ status: "abgelegt" }, "SKR03")).documents.map((d) => d.id)).toEqual([abgelegt.id]);
    expect((await liste.belegliste({ status: "gebucht" }, "SKR03")).documents.map((d) => d.id)).toEqual([gebucht.id]);

    expect((await navigation.documentNavigation(offen.id)).nextOpenId).not.toBe(inVorlage.id);
    expect((await navigation.documentNavigation(offen.id)).nextOpenId).not.toBe(abgelegt.id);

    // Jahresabschluss: der einzige offene Beleg mit Datum in 2026 ist `offen`; ohne ihn bleibt keiner offen
    const lauf = await jahresabschluss.jahresabschluss(2026, "2027-02-01");
    expect(lauf.issues?.filter((m) => m.text.includes("noch nicht gebucht"))).toHaveLength(1);
    await documents.deleteDocument(actor, offen.id);
    const danach = await jahresabschluss.jahresabschluss(2026, "2027-02-01");
    expect(danach.issues?.filter((m) => m.text.includes("noch nicht gebucht"))).toHaveLength(0);
  });

  it("verborgene Positionen: Textsuche findet sie nicht, Kategorie und Aufteilung sind leer, Splits bleiben", async () => {
    const sha = "positionen";
    await vorlageAnlegen(sha);
    const inVorlage = await beleg({ sha });
    const normal = await beleg();
    await splits(inVorlage.id, null, "Geheimes Objekt Nordflügel");
    await splits(normal.id, null, "Sichtbare Position");

    expect(await search.documentIdsByText("geheimes objekt")).toEqual([]);
    expect(await search.documentIdsByText("sichtbare position")).toEqual([normal.id]);
    expect(await sql`select count(*)::int as n from document_splits where document_id = ${inVorlage.id}`).toEqual([{ n: 1 }]);

    const { schema } = dbMod;
    const rows = await dbMod.db
      .select({
        id: schema.documents.id,
        category: kategorie.belegKategorieSql(schema.documents.id, schema.documents.category),
        aufteilung: kategorie.belegAufteilungSql(schema.documents.id),
      })
      .from(schema.documents);
    expect(rows.find((r) => r.id === inVorlage.id)).toEqual({ id: inVorlage.id, category: null, aufteilung: 0 });
    expect(rows.find((r) => r.id === normal.id)).toMatchObject({ category: "sonstiges", aufteilung: 0 });

    const gelistet = await liste.listDocuments();
    const zeile = gelistet.find((d) => d.id === inVorlage.id)!;
    expect(zeile.category).toBeNull();
    expect(zeile.splitCount).toBe(0);

    // Löschschutz eigener Konten: die verborgene Position blockiert weiter, die Meldung nennt die Vorlagegrundlage (#3298)
    const konto = await eigeneKonten.createOwnAccount(actor, { account: "4999", name: "Cloud-Dienste", parentCategory: "software" });
    await sql`update document_splits set own_account_id = ${konto} where document_id = ${inVorlage.id}`;
    await expect(eigeneKonten.deleteOwnAccount(actor, konto)).rejects.toThrow(/Vorlagegrundlage/);
  });

  it("Schnellsuche mit Text findet verborgene Positionen nicht und nennt die sichtbare Fundstelle (Regression Such-Alias)", async () => {
    const sha = "such-alias";
    await vorlageAnlegen(sha);
    const inVorlage = await beleg({ sha });
    const normal = await beleg();
    await splits(inVorlage.id, null, "Geheimes Objekt Nordflügel");
    await splits(normal.id, null, "Sichtbares Objekt Nordflügel");

    const verborgen = await search.searchBelege("geheimes objekt", ["documents"]);
    expect(verborgen.documents?.hits.map((hit) => hit.id)).toEqual([]);
    const sichtbar = await search.searchBelege("sichtbares objekt", ["documents"]);
    expect(sichtbar.documents?.hits.map((hit) => [hit.id, hit.fundstelle])).toEqual([[normal.id, "Position: Sichtbares Objekt Nordflügel"]]);
  });
});
