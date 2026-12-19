import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "./test-kontierung.ts";

/*
 * Vorsteuer je Betrieb (#484, § 15 Abs. 4 UStG): ein Beleg mit Positionen der Photovoltaik (mit Abzug) und einer
 * Lehrtätigkeit nach § 4 UStG (ohne Abzug) zieht nur die Vorsteuer der Photovoltaik. Der Rest bleibt Aufwand der
 * Lehrtätigkeit; beim Buchen hält Haben den Anteil je Position fest. Erfundener Fall: Telefonkosten je zur Hälfte,
 * 4.000 Cent netto je Betrieb zu 19 %.
 */

function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  return new TextEncoder().encode(`${header + columns + rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n")}\n`);
}

const KONTEN = {
  SKR03: { telefon: "4920", vorsteuer: "1576", verbindlichkeiten: "1600" },
  SKR04: { telefon: "6805", vorsteuer: "1406", verbindlichkeiten: "3300" },
} as const;

describe.skipIf(!testDatabaseUrl)("Vorsteuer je Betrieb (Postgres, #484)", () => {
  let documents: typeof import("./documents.ts");
  let belege: typeof import("./index.ts");
  let cancellation: typeof import("./cancellation.ts");
  let vat: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let auswertungen: typeof import("../auswertungen/index.ts");
  let vorgang: typeof import("../auswertungen/abgleich-vorgang.ts");
  let bank: typeof import("../bank/index.ts");
  let cash: typeof import("../bank/cash.ts");
  let kostenstellen: typeof import("../kostenstellen/index.ts");
  let sql: postgres.Sql;
  const actor = "test-betriebe-vorsteuer";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    belege = await import("./index.ts");
    cancellation = await import("./cancellation.ts");
    vat = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    auswertungen = await import("../auswertungen/index.ts");
    vorgang = await import("../auswertungen/abgleich-vorgang.ts");
    bank = await import("../bank/index.ts");
    cash = await import("../bank/cash.ts");
    kostenstellen = await import("../kostenstellen/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist", firma: { ohneVorsteuerabzug?: boolean } = {}) {
    await leeren(sql)`truncate document_cancellations, vat_returns, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, cost_centers, betriebe, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, taetigkeit, einkunftsart, ohne_vorsteuerabzug, journal_ab)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${versteuerung}, ${kontenrahmen},
              'Photovoltaik', 'gewerbe', ${firma.ohneVorsteuerabzug ?? false}, 2026)`;
  }

  /** Photovoltaik als Rückfall mit Abzug, Lehrtätigkeit ohne Abzug, je eine KOST1 */
  async function zweiBetriebe() {
    await kostenstellen.setBetriebe(actor, true);
    const [pv] = await kostenstellen.listBetriebe();
    const lehre = await kostenstellen.createBetrieb(actor, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig", ohneVorsteuerabzug: true });
    const pvKost = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "PV1", name: "Photovoltaik", betriebId: pv!.id });
    const lehreKost = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "LEHRE", name: "Lehrtätigkeit", betriebId: lehre });
    return { pv: pv!, lehre, pvKost, lehreKost };
  }

  type BelegWahl = {
    payment?: "bank" | "kasse" | "privat";
    vorsteuerAnteil?: number | null;
    reverseCharge?: "eu" | null;
    erstattetBezahltes?: boolean;
    serviceFrom?: string | null;
    serviceTo?: string | null;
    abrechnung?: { aufwand: number; zahlungen: number[]; saldo: number; kostensumme: number; betrag: number } | null;
    nurLehre?: boolean;
    nurPv?: boolean;
    /** Statt Telefon der PV ein nicht abziehbares Geschenk über 50,00 € netto (Telefon 40,00 € der Lehre) */
    geschenkPv?: boolean;
    negativ?: boolean;
    /** Steuerfreier Beitrag (0 %) statt Telefon zu 19 %, mit eigenem Belegdatum */
    steuerfrei?: { documentDate: string };
  };

  /** Telefonbeleg über 80,00 € netto + 15,20 € Steuer, Positionen je 40,00 € auf PV1 und LEHRE */
  async function gemischterBeleg(kosten: Awaited<ReturnType<typeof zweiBetriebe>>, wahl: BelegWahl = {}) {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 84]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `telefon-${fileSeq}.jpg` });
    const vorzeichen = wahl.negativ ? -1 : 1;
    const position = (kost1Id: string, category?: "geschenkeNichtAbziehbar", net = 4_000) => ({
      category: category ?? (wahl.steuerfrei ? ("versicherung" as const) : ("telefon" as const)),
      ownAccountId: null,
      kost1Id,
      kost2Id: null,
      taxRate: wahl.steuerfrei ? (0 as const) : (1900 as const),
      net: vorzeichen * net,
      tax: null,
      description: "",
      parentId: null,
      allocation: null,
    });
    const einzeln = wahl.nurLehre || wahl.nurPv;
    const positions = wahl.nurLehre
      ? [position(kosten.lehreKost)]
      : wahl.nurPv
        ? [position(kosten.pvKost)]
        : wahl.geschenkPv
          ? [position(kosten.pvKost, "geschenkeNichtAbziehbar", 5_000), position(kosten.lehreKost)]
          : [position(kosten.pvKost), position(kosten.lehreKost)];
    const net = vorzeichen * (einzeln ? 4_000 : wahl.geschenkPv ? 9_000 : 8_000);
    const tax = wahl.steuerfrei ? 0 : vorzeichen * (einzeln ? 760 : wahl.geschenkPv ? 1_710 : 1_520);
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Beispiel Telekom GmbH",
        supplierUstId: "",
        invoiceNumber: `T-${fileSeq}`,
        documentDate: wahl.steuerfrei?.documentDate ?? "2026-09-15",
        dueDate: null,
        serviceFrom: wahl.serviceFrom ?? null,
        serviceTo: wahl.serviceTo ?? null,
        payment: wahl.payment ?? "bank",
        note: "",
        vorsteuerAnteil: wahl.vorsteuerAnteil ?? null,
        reverseCharge: wahl.reverseCharge ?? null,
        erstattetBezahltes: wahl.erstattetBezahltes ?? false,
        abrechnung: wahl.abrechnung ?? null,
        amounts: [{ taxRate: wahl.steuerfrei ? 0 : 1900, net, tax: wahl.reverseCharge ? 0 : tax }],
        positions,
      }),
    );
    return id;
  }

  async function zeilen(documentId: string) {
    return sql`select l.account, l.debit, l.credit, l.tax_code, l.kost1 from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_type = 'document' and e.source_id = ${documentId} and e.reverses_id is null order by l.account, l.debit desc, l.kost1`;
  }

  async function splitAnteile(documentId: string) {
    return sql`select position, vorsteuer_anteil from document_splits where document_id = ${documentId} order by position`;
  }

  async function payFromBank(documentId: string, date: string, amount: string) {
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([[date, date, "Gebucht", "Testfirma", "Beispiel Telekom GmbH", "T", "Ausgang", "IE29AIBK93115212345678", amount, "", "", ""]]),
        filename: `konto-betriebe-${fileSeq}.csv`,
      },
      null,
    );
    const [t] = await sql`select id, amount from bank_transactions order by booking_date desc limit 1`;
    await bank.allocate(actor, { kind: "document", transactionId: t!.id as string, documentId, amount: t!.amount as number });
  }

  const ausgabe = (euer: Awaited<ReturnType<typeof reports.euerForYear>>, key: string) => euer.ausgaben.find((l) => l.key === key)?.amount ?? 0;

  it("SKR03, Ist, Bank: 50/50 auf PV und Lehre zieht die halbe Vorsteuer, der Rest ist Aufwand der Lehre", async () => {
    await reset("SKR03", "ist");
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);

    expect(await zeilen(id)).toEqual([
      { account: KONTEN.SKR03.vorsteuer, debit: 760, credit: 0, tax_code: "VSt19", kost1: "PV1" },
      { account: KONTEN.SKR03.verbindlichkeiten, debit: 0, credit: 9_520, tax_code: null, kost1: null },
      { account: KONTEN.SKR03.telefon, debit: 4_760, credit: 0, tax_code: "keineVSt", kost1: "LEHRE" },
      { account: KONTEN.SKR03.telefon, debit: 4_000, credit: 0, tax_code: "VSt19", kost1: "PV1" },
    ]);
    expect(await splitAnteile(id)).toEqual([
      { position: 1, vorsteuer_anteil: 10_000 },
      { position: 2, vorsteuer_anteil: 0 },
    ]);
    const geladen = (await documents.getDocument(id))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.document.vorsteuerAbzug).toBe(true);
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(760);

    await payFromBank(id, "25.09.26", "-95,20");
    expect(ausgabe(await reports.euerForYear(2026), "ausgabe:telefon")).toBe(8_760);
    expect((await auswertungen.vatAbgleich({ year: 2026, month: 9 })).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);
    expect((await auswertungen.euerAbgleich(2026)).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);
    expect(await vorgang.vorgangZeilen(2026)).toEqual([]);
  }, 30_000);

  it("SKR04, Soll, Kasse: dieselbe Teilung und festgehaltene Anteile", async () => {
    await reset("SKR04", "soll");
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten, { payment: "kasse" });
    await cash.createCashEntry(actor, { kind: "einlage", date: "2026-09-01", amount: 20_000 }, "2026-09-15");
    await documents.bookDocument(actor, id);

    expect(await zeilen(id)).toContainEqual({ account: KONTEN.SKR04.telefon, debit: 4_000, credit: 0, tax_code: "VSt19", kost1: "PV1" });
    expect(await zeilen(id)).toContainEqual({ account: KONTEN.SKR04.telefon, debit: 4_760, credit: 0, tax_code: "keineVSt", kost1: "LEHRE" });
    expect(await zeilen(id)).toContainEqual({ account: KONTEN.SKR04.vorsteuer, debit: 760, credit: 0, tax_code: "VSt19", kost1: "PV1" });
    expect(await splitAnteile(id)).toEqual([
      { position: 1, vorsteuer_anteil: 10_000 },
      { position: 2, vorsteuer_anteil: 0 },
    ]);
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(760);
  }, 30_000);

  it("ein Betrieb ohne Abzug als einzige Kontierung bucht brutto und hält Anteil 0 fest", async () => {
    await reset("SKR03", "ist");
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten, { nurLehre: true });
    await documents.bookDocument(actor, id);

    expect(await zeilen(id)).toEqual([
      { account: KONTEN.SKR03.verbindlichkeiten, debit: 0, credit: 4_760, tax_code: null, kost1: null },
      { account: KONTEN.SKR03.telefon, debit: 4_760, credit: 0, tax_code: "keineVSt", kost1: "LEHRE" },
    ]);
    expect((await documents.getDocument(id))!.document).toMatchObject({ vorsteuerAnteil: 0, vorsteuerAbzug: false });
    expect(await splitAnteile(id)).toEqual([{ position: 1, vorsteuer_anteil: 0 }]);
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(0);
  }, 30_000);

  it("Firma ohne Vorsteuerabzug, Betrieb ausdrücklich mit: der Betrieb zieht ab, ein Betrieb ohne Angabe oder mit ohne nicht", async () => {
    // Arzt (Firmendaten ohne Abzug) mit einer Photovoltaikanlage als Rückfall-Betrieb, der ausdrücklich „mit“ trägt
    await reset("SKR03", "ist", { ohneVorsteuerabzug: true });
    const kosten = await zweiBetriebe();
    await kostenstellen.updateBetrieb(actor, kosten.pv.id, { name: "Photovoltaik", einkunftsart: "gewerbe", ohneVorsteuerabzug: false });

    const nurPv = await gemischterBeleg(kosten, { nurPv: true });
    await documents.bookDocument(actor, nurPv);
    expect((await documents.getDocument(nurPv))!.document).toMatchObject({ vorsteuerAnteil: 10_000, vorsteuerAbzug: true });
    expect(await splitAnteile(nurPv)).toEqual([{ position: 1, vorsteuer_anteil: 10_000 }]);

    const beide = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, beide);
    expect(await splitAnteile(beide)).toEqual([
      { position: 1, vorsteuer_anteil: 10_000 },
      { position: 2, vorsteuer_anteil: 0 },
    ]);
    // 7,60 € vom Beleg nur der Photovoltaik und 7,60 € als halbe Vorsteuer des gemischten Belegs
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(1_520);
  }, 30_000);

  it("mit ausgeschalteten Betrieben gilt allein die Vorgabe der Firmendaten", async () => {
    await reset("SKR03", "ist");
    const kosten = await zweiBetriebe();
    // Selbst ein gespeicherter Abzug am Betrieb bleibt ohne eingeschaltete Betriebe ohne Wirkung
    const [pv] = await kostenstellen.listBetriebe();
    await kostenstellen.updateBetrieb(actor, pv!.id, { name: "Photovoltaik", einkunftsart: "gewerbe", ohneVorsteuerabzug: true });
    await kostenstellen.setBetriebe(actor, false);
    const id = await gemischterBeleg(kosten, { nurLehre: true });
    await documents.bookDocument(actor, id);

    expect((await documents.getDocument(id))!.document).toMatchObject({ vorsteuerAnteil: 10_000, vorsteuerAbzug: true });
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(760);
  }, 30_000);

  it("Hinweis 1: ein abweichender Anteil am Beleg hält die Buchung bei mehreren Betrieben an", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten, { vorsteuerAnteil: 5_000 });
    await expect(documents.bookDocument(actor, id)).rejects.toThrow(/abweichenden Vorsteueranteil.*selben Betrieb/);
    expect((await documents.getDocument(id))!.document.status).toBe("neu");
  });

  it("Hinweis 2: § 13b, erstattetes Bezahltes, noch nicht ausgeführte Leistung und Abrechnung bleiben Entwurf", async () => {
    for (const wahl of [
      { reverseCharge: "eu" as const },
      { negativ: true, erstattetBezahltes: true },
      { serviceFrom: "2099-01-01", serviceTo: "2099-01-31" },
      { abrechnung: { aufwand: 8_000, zahlungen: [0], saldo: 9_520, kostensumme: 8_000, betrag: 9_520 } },
    ]) {
      await reset();
      const kosten = await zweiBetriebe();
      const id = await gemischterBeleg(kosten, wahl);
      await expect(documents.bookDocument(actor, id)).rejects.toThrow(/teile den Beleg auf/);
      expect((await documents.getDocument(id))!.document.status).toBe("neu");
    }
  });

  it("Skonto erhalten auf einen gemischten Beleg mindert nur die abziehbare Vorsteuer", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([
          [
            "02.10.26",
            "02.10.26",
            "Gebucht",
            "Testfirma",
            "Beispiel Telekom GmbH",
            "T abzgl. Skonto",
            "Ausgang",
            "IE29AIBK93115212345678",
            "-93,30",
            "",
            "",
            "",
          ],
        ]),
        filename: `skonto-betriebe-${fileSeq}.csv`,
      },
      null,
    );
    const [tx] = await sql`select id from bank_transactions`;
    await bank.allocateWithRest(actor, { transactionId: tx!.id, target: { kind: "document", documentId: id }, rest: "skontoErhalten" });

    // 1,90 € Skonto brutto enthalten 0,30 € Steuer; nur die Hälfte war abziehbar
    expect((await vat.computeVatFigures({ year: 2026, month: 10 })).kz66).toBe(-15);
    expect((await auswertungen.vatAbgleich({ year: 2026, month: 10 })).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);
  }, 30_000);

  it("EÜR-Teilzahlung teilt abziehbare und nicht abziehbare Steuer je Betrieb", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);
    await payFromBank(id, "25.09.26", "-47,60");

    // Die Hälfte der Zahlung: PV-Netto 2.000 und Lehre brutto 2.380
    expect(ausgabe(await reports.euerForYear(2026), "ausgabe:telefon")).toBe(4_380);
    expect((await auswertungen.euerAbgleich(2026)).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);
  }, 30_000);

  it("Storno eines gemischten Belegs spiegelt die Originalbuchung exakt", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);
    const original = await sql`select e.id, l.account, l.debit, l.credit, l.tax_code, l.kost1 from journal_entries e join journal_lines l on l.entry_id = e.id
      where e.source_type = 'document' and e.source_id = ${id} and e.reverses_id is null order by l.account, l.debit desc, l.kost1`;
    await cancellation.cancelDocument(actor, id, { reason: "Doppelt erfasst" }, "2026-09-20");
    const storno = await sql`select l.account, l.debit, l.credit, l.tax_code, l.kost1 from journal_entries e join journal_lines l on l.entry_id = e.id
      where e.source_type = 'document' and e.source_id = ${id} and e.reverses_id = ${original[0]!.id} order by l.account, l.credit desc, l.kost1`;

    expect(storno).toEqual(original.map(({ id: _id, ...line }) => ({ ...line, debit: line.credit, credit: line.debit })));
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(0);

    // Neu erfassen übernimmt weder Beleg-, Satz- noch Positionsanteile: Der Abzug entsteht beim Buchen neu
    const neu = await cancellation.reenterDocument(actor, id);
    expect((await documents.getDocument(neu))!.document.vorsteuerAnteil).toBeNull();
    expect(await splitAnteile(neu)).toEqual([
      { position: 1, vorsteuer_anteil: null },
      { position: 2, vorsteuer_anteil: null },
    ]);
    await documents.bookDocument(actor, neu);
  }, 30_000);

  it("Neu erfassen, Duplizieren und kumuliertes Skonto bei verschiedenen Steuersätzen je Betrieb", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    fileSeq++;
    const { id } = await documents.uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, 0, 88]),
      filename: `fachbuch-${fileSeq}.jpg`,
    });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Fachbuch GmbH",
        supplierUstId: "",
        invoiceNumber: "B-2026-9",
        documentDate: "2026-09-15",
        dueDate: null,
        payment: "bank",
        note: "",
        currency: "EUR",
        reverseCharge: null,
        amounts: [
          { taxRate: 1900, net: 10_000, tax: 1_900 },
          { taxRate: 700, net: 10_000, tax: 700 },
        ],
        positions: [
          { category: "buero", kost1Id: kosten.pvKost, taxRate: 1900, net: 10_000 },
          { category: "literatur", kost1Id: kosten.lehreKost, taxRate: 700, net: 10_000 },
        ],
      }),
    );
    await documents.bookDocument(actor, id);

    // Zwei Skonti je 1,00 €: kumuliert gerundet 17 ct Vorsteuerminderung (statt einzeln 2 × 9 = 18 ct)
    await bank.writeOff(actor, { kind: "skontoErhalten", documentId: id, date: "2026-10-02", amount: -100 });
    await bank.writeOff(actor, { kind: "skontoErhalten", documentId: id, date: "2026-10-03", amount: -100 });
    expect((await vat.computeVatFigures({ year: 2026, month: 10 })).kz66).toBe(-17);
    expect((await auswertungen.vatAbgleich({ year: 2026, month: 10 })).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);

    // Duplizieren lässt Beleg- und Satzanteile leer, damit das Duplikat wieder buchbar ist
    const kopie = await belege.duplicateDocument(actor, id, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 92]), filename: "fachbuch-kopie.jpg" });
    await documents.bookDocument(actor, kopie.id);

    // Nach Storno bleibt auch die Neuerfassung ohne manuelles Löschen der Anteile buchbar
    await cancellation.cancelDocument(actor, kopie.id, { reason: "Korrektur" }, "2026-09-20");
    const neu = await cancellation.reenterDocument(actor, kopie.id);
    expect((await documents.getDocument(neu))!.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null, null]);
    await documents.bookDocument(actor, neu);
  }, 30_000);

  it("Duplizieren übernimmt bei einem gemischten Satz keinen Beleg- oder Satzanteil", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 91]);
    const kopie = await belege.duplicateDocument(actor, id, { bytes, filename: "telefon-kopie.jpg" });

    const geladen = (await documents.getDocument(kopie.id))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
    await documents.bookDocument(actor, kopie.id);
    expect((await documents.getDocument(kopie.id))!.document.vorsteuerAbzug).toBe(true);
    expect(await splitAnteile(kopie.id)).toEqual([
      { position: 1, vorsteuer_anteil: 10_000 },
      { position: 2, vorsteuer_anteil: 0 },
    ]);
  }, 30_000);

  it("nicht abziehbares Geschenk der Photovoltaik neben Telefon der Lehrtätigkeit im selben Satz bleibt buchbar", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    // Das Geschenk (§ 15 Abs. 1a UStG) hat keine Vorsteuer, das Telefon der Lehrtätigkeit (ohne Abzug) verliert keine: nichts zu sperren
    const id = await gemischterBeleg(kosten, { geschenkPv: true });
    await documents.bookDocument(actor, id);
    expect((await documents.getDocument(id))!.document.status).toBe("gebucht");
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(0);
  }, 30_000);

  it("Hardware der Photovoltaik zu 95 % privat neben Telefon der Lehrtätigkeit im selben Satz bleibt buchbar (Gegenprobe)", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    // Hardware 100,00 € netto (119,00 € brutto), davon 113,05 € brutto privat: unter 10 % betrieblicher Nutzung entfällt die
    // Vorsteuer des ganzen Gegenstands (§ 15 Abs. 1 Satz 2 UStG). Das Telefon der Lehrtätigkeit (ohne Abzug) verliert keine Vorsteuer.
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 85]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `hardware-${fileSeq}.jpg` });
    const position = (category: "hardware" | "telefon" | "privatentnahme", net: number, extra: { kost1Id?: string; tax?: number; parentId?: number }) => ({
      category,
      ownAccountId: null,
      kost1Id: extra.kost1Id ?? null,
      kost2Id: null,
      taxRate: 1900 as const,
      net,
      tax: extra.tax ?? null,
      description: "",
      parentId: extra.parentId ?? null,
    });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Beispiel Technik GmbH",
        supplierUstId: "",
        invoiceNumber: `H-${fileSeq}`,
        documentDate: "2026-09-15",
        dueDate: null,
        payment: "bank",
        note: "",
        vorsteuerAnteil: null,
        reverseCharge: null,
        amounts: [{ taxRate: 1900, net: 14_000, tax: 2_660 }],
        positions: [
          position("hardware", 500, { kost1Id: kosten.pvKost }),
          position("telefon", 4_000, { kost1Id: kosten.lehreKost }),
          position("privatentnahme", 9_500, { tax: 1_805, parentId: 1 }),
        ],
      }),
    );
    await documents.bookDocument(actor, id);
    expect((await documents.getDocument(id))!.document.status).toBe("gebucht");
    expect((await vat.computeVatFigures({ year: 2026, month: 9 })).kz66).toBe(0);
  }, 30_000);

  it("Duplikat eines Belegs nur der Lehrtätigkeit übernimmt den Anteil 0 nicht: er kommt vom Betrieb", async () => {
    await reset("SKR04", "soll");
    const kosten = await zweiBetriebe();
    // Gebucht hält der Beleg den Anteil 0 fest. Das Duplikat übernimmt nur, was von der Vorgabe abweicht, und die ist die des Betriebs
    const id = await gemischterBeleg(kosten, { nurLehre: true });
    await documents.bookDocument(actor, id);
    expect((await documents.getDocument(id))!.document.vorsteuerAnteil).toBe(0);
    const kopie = await belege.duplicateDocument(actor, id, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 93]), filename: "lehre-kopie.jpg" });
    const geladen = (await documents.getDocument(kopie.id))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
  }, 30_000);

  /** Ein unter v0.19 gebuchter Beleg: Anteil am Beleg und Satz, keiner je Position (document_splits.vorsteuer_anteil null) */
  async function alsAltbeleg(id: string, anteil: number) {
    // Die Sperre gebuchter Beträge (Trigger) übergehen, wie es die Migration des Altbestands tat
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update document_splits set vorsteuer_anteil = null where document_id = ${id}`;
      await tx`update documents set vorsteuer_anteil = ${anteil} where id = ${id}`;
      await tx`update document_amounts set vorsteuer_anteil = ${anteil} where document_id = ${id}`;
    });
  }

  async function entwurfsHinweise(id: string) {
    const geladen = (await documents.getDocument(id))!;
    const stammdaten = await import("../stammdaten/index.ts");
    const firma = await stammdaten.loadCompany();
    const { db } = await import("../../db/index.ts");
    const betriebe = await belege.betriebeDerPositionen(db, geladen.positionen, firma);
    return belege.pageBookingIssues(geladen.document, geladen.amounts, "2026-09-16", geladen.positionen, { ...firma, betriebe });
  }

  const SPERRE = {
    text: "Einen abweichenden Vorsteueranteil gibt es nur, wenn alle Positionen zum selben Betrieb gehören",
    feld: "vorsteuerAnteil",
  };

  /** Der Beleg mit beiden Betrieben (Lehre ohne Abzug) oder, bei `beideMitAbzug`, mit einem zweiten Betrieb mit Abzug */
  async function gebuchterAltbeleg(anteil: number, beideMitAbzug: boolean) {
    await reset();
    const kosten = await zweiBetriebe();
    if (beideMitAbzug)
      await kostenstellen.updateBetrieb(actor, kosten.lehre, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig", ohneVorsteuerabzug: false });
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);
    await alsAltbeleg(id, anteil);
    return id;
  }

  it("Neu erfassen eines Altbelegs mit abweichendem Anteil übernimmt ihn und sperrt das Buchen mit Hinweis am Feld", async () => {
    const id = await gebuchterAltbeleg(5_000, false);
    await cancellation.cancelDocument(actor, id, { reason: "Korrektur" }, "2026-09-20");
    const neu = await cancellation.reenterDocument(actor, id);
    const geladen = (await documents.getDocument(neu))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([5_000]);
    expect(await entwurfsHinweise(neu)).toContainEqual(SPERRE);
  }, 30_000);

  it("Duplizieren eines Altbelegs mit abweichendem Anteil übernimmt ihn und sperrt das Buchen mit Hinweis am Feld", async () => {
    const id = await gebuchterAltbeleg(5_000, false);
    const kopie = await belege.duplicateDocument(actor, id, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 94]), filename: "alt-kopie.jpg" });
    const geladen = (await documents.getDocument(kopie.id))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([5_000]);
    expect(await entwurfsHinweise(kopie.id)).toContainEqual(SPERRE);
  }, 30_000);

  it("Altbeleg mit Anteil gleich dem Abzug der Betriebe (100 %): Neu erfassen und Duplizieren verwerfen ihn, der Entwurf ist buchbar (Gegenprobe)", async () => {
    const id = await gebuchterAltbeleg(10_000, true);
    const kopie = await belege.duplicateDocument(actor, id, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 95]), filename: "alt-gleich.jpg" });
    const geladenKopie = (await documents.getDocument(kopie.id))!;
    expect(geladenKopie.document.vorsteuerAnteil).toBeNull();
    expect(geladenKopie.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
    expect(await entwurfsHinweise(kopie.id)).not.toContainEqual(SPERRE);
    await documents.bookDocument(actor, kopie.id);

    await cancellation.cancelDocument(actor, id, { reason: "Korrektur" }, "2026-09-20");
    const neu = await cancellation.reenterDocument(actor, id);
    const geladen = (await documents.getDocument(neu))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
    await documents.bookDocument(actor, neu);
  }, 30_000);

  it("Review R3: Altbeleg mit Geschenk der Photovoltaik (19 %) und Fachbuch der Lehrtätigkeit (7 %), beide mit Abzug: Neu erfassen und Duplizieren sperren nicht", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    // Stand unter v0.19: Betriebe ohne eigene Angabe, es gilt die Firma (mit Abzug)
    await kostenstellen.updateBetrieb(actor, kosten.lehre, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig", ohneVorsteuerabzug: null });
    fileSeq++;
    const { id } = await documents.uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, 0, 0x52, 0x33]),
      filename: `geschenk-fachbuch-${fileSeq}.jpg`,
    });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Beispiel Buchhandlung GmbH",
        supplierUstId: "",
        invoiceNumber: `G-${fileSeq}`,
        documentDate: "2026-09-15",
        dueDate: null,
        payment: "bank",
        note: "",
        currency: "EUR",
        reverseCharge: null,
        amounts: [
          { taxRate: 1900, net: 5_000, tax: 950 },
          { taxRate: 700, net: 4_000, tax: 280 },
        ],
        positions: [
          { category: "geschenkeNichtAbziehbar", kost1Id: kosten.pvKost, taxRate: 1900, net: 5_000 },
          { category: "literatur", kost1Id: kosten.lehreKost, taxRate: 700, net: 4_000 },
        ],
      }),
    );
    await documents.bookDocument(actor, id);
    // Wie v0.19 gebucht hätte (belegbuchung.ts bei v0.19.1): am Beleg abziehbarerAnteil(firma, null) = 100 %, je Satz
    // 0 (Geschenk) und 100 %, je Position nichts. Die Sätze schreibt 2a-4 schon so; nur der Beleg (2a-4: null) und die Positionen weichen ab.
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update document_splits set vorsteuer_anteil = null where document_id = ${id}`;
      await tx`update documents set vorsteuer_anteil = 10000 where id = ${id}`;
    });
    expect((await documents.getDocument(id))!.amounts.map((a) => [a.taxRate, a.vorsteuerAnteil])).toEqual(
      expect.arrayContaining([
        [1900, 0],
        [700, 10_000],
      ]),
    );

    // Das Steuerergebnis des Altbelegs (Geschenk 0, Fachbuch voll) ist genau das der Betriebe: nichts zu sperren
    const kopie = await belege.duplicateDocument(actor, id, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x52, 0x33, 1]), filename: "geschenk-kopie.jpg" });
    expect(await entwurfsHinweise(kopie.id)).not.toContainEqual(SPERRE);
    expect((await documents.getDocument(kopie.id))!.document.vorsteuerAnteil).toBeNull();

    await cancellation.cancelDocument(actor, id, { reason: "Korrektur" }, "2026-09-20");
    const neu = await cancellation.reenterDocument(actor, id);
    expect(await entwurfsHinweise(neu)).not.toContainEqual(SPERRE);
    expect((await documents.getDocument(neu))!.document.vorsteuerAnteil).toBeNull();
  }, 30_000);

  it("Review R3: nach 2a-4 gebuchter Beleg, Betrieb danach auf ohne Abzug gestellt: Duplizieren und Neu erfassen übernehmen keinen Anteil (wie vor c5f564e08)", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    await kostenstellen.updateBetrieb(actor, kosten.lehre, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig", ohneVorsteuerabzug: false });
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);
    // Unter 2a-4 gebucht: je Position festgehalten, am Beleg und Satz der einheitliche Abzug der Betriebe
    const gebucht = (await documents.getDocument(id))!;
    expect(gebucht.document.vorsteuerAnteil).toBe(10_000);
    expect(gebucht.positionen.map((p) => p.vorsteuerAnteil)).toEqual([10_000, 10_000]);

    // Später: Die Lehrtätigkeit zieht keine Vorsteuer mehr ab
    await kostenstellen.updateBetrieb(actor, kosten.lehre, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig", ohneVorsteuerabzug: true });

    const kopie = await belege.duplicateDocument(actor, id, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x52, 0x33, 2]), filename: "telefon-r3.jpg" });
    const geladenKopie = (await documents.getDocument(kopie.id))!;
    expect(geladenKopie.document.vorsteuerAnteil).toBeNull();
    expect(geladenKopie.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
    expect(await entwurfsHinweise(kopie.id)).not.toContainEqual(SPERRE);

    await cancellation.cancelDocument(actor, id, { reason: "Korrektur" }, "2026-09-20");
    const neu = await cancellation.reenterDocument(actor, id);
    const geladen = (await documents.getDocument(neu))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
  }, 30_000);

  const kopieren = async (id: string, n: number) =>
    (await belege.duplicateDocument(actor, id, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x52, 0x34, n]), filename: `r4-${n}.jpg` })).id;

  it("Review R4: Altbeleg mit 50 % nur am Satz (am Beleg die Firmenvorgabe 100 %), beide Betriebe mit Abzug: der Beleganteil bleibt leer, nach Leeren des Satzes ist der Entwurf buchbar", async () => {
    // v0.19 schrieb am Beleg abziehbarerAnteil(firma, null) = 100 %, am Satz die Eingabe 50 %: Der Beleganteil wirkte auf keinen Satz
    const id = await gebuchterAltbeleg(5_000, true);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update documents set vorsteuer_anteil = 10000 where id = ${id}`;
    });
    await cancellation.cancelDocument(actor, id, { reason: "Korrektur" }, "2026-09-20");
    for (const entwurf of [await kopieren(id, 1), await cancellation.reenterDocument(actor, id)]) {
      const geladen = (await documents.getDocument(entwurf))!;
      expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([5_000]);
      expect(await entwurfsHinweise(entwurf)).toContainEqual(SPERRE);
      // Die Nutzerin leert den abweichenden Satz; ein Beleganteil, den sie nie eingegeben hat, darf nicht weiter sperren
      await sql`update document_amounts set vorsteuer_anteil = null where document_id = ${entwurf}`;
      expect(await entwurfsHinweise(entwurf)).not.toContainEqual(SPERRE);
      expect(geladen.document.vorsteuerAnteil).toBeNull();
    }
  }, 30_000);

  it("Review R4: Duplizieren eines Entwurfs (nie gebucht) mit Anteil am Beleg in mehreren Betrieben verwirft ihn wie vor c5f564e08", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten, { vorsteuerAnteil: 5_000 });
    const geladen = (await documents.getDocument(await kopieren(id, 2)))!;
    expect(geladen.document.vorsteuerAnteil).toBeNull();
    expect(geladen.amounts.map((a) => a.vorsteuerAnteil)).toEqual([null]);
  }, 30_000);

  it("Review R4: Altbeleg mit 50 %, die Firma ist heute Kleinunternehmerin: Duplizieren übernimmt nichts, was das Formular nicht leeren kann", async () => {
    const id = await gebuchterAltbeleg(5_000, true);
    // Umstellung zum Jahreswechsel nach dem Altbeleg; den Trigger dafür übergehen, statt Jahre zu buchen
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update company set kleinunternehmer = true`;
    });
    const kopie = await kopieren(id, 3);
    // Im Formular ist das Feld am Beleg gesperrt (zeigt 0) und „Abweichend je Steuersatz“ ausgeblendet (VorsteuerAnteil.tsx)
    expect(await entwurfsHinweise(kopie)).not.toContainEqual(SPERRE);
  }, 30_000);

  it("Review R4: Altbeleg mit Geschenk der Photovoltaik (19 %) und steuerfreier Position der Lehrtätigkeit (0 %), 50 % am Beleg: der Anteil am Satz zu 0 % sperrt nicht", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    await kostenstellen.updateBetrieb(actor, kosten.lehre, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig", ohneVorsteuerabzug: null });
    fileSeq++;
    const { id } = await documents.uploadDocument(actor, {
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, 0, 0x52, 0x34]),
      filename: `geschenk-null-${fileSeq}.jpg`,
    });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Beispiel Versand GmbH",
        supplierUstId: "",
        invoiceNumber: `N-${fileSeq}`,
        documentDate: "2026-09-15",
        dueDate: null,
        payment: "bank",
        note: "",
        currency: "EUR",
        reverseCharge: null,
        amounts: [
          { taxRate: 1900, net: 5_000, tax: 950 },
          { taxRate: 0, net: 4_000, tax: 0 },
        ],
        positions: [
          { category: "geschenkeNichtAbziehbar", kost1Id: kosten.pvKost, taxRate: 1900, net: 5_000 },
          { category: "versicherung", kost1Id: kosten.lehreKost, taxRate: 0, net: 4_000 },
        ],
      }),
    );
    await documents.bookDocument(actor, id);
    // v0.19 mit 50 % am Beleg: am Beleg 50 %, Geschenk-Satz 0, Satz zu 0 % 50 % (ohne Steuer, ohne Wirkung), je Position nichts
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update document_splits set vorsteuer_anteil = null where document_id = ${id}`;
      await tx`update documents set vorsteuer_anteil = 5000 where id = ${id}`;
      await tx`update document_amounts set vorsteuer_anteil = case when tax_rate = 0 then 5000 else 0 end where document_id = ${id}`;
    });
    expect(await entwurfsHinweise(await kopieren(id, 4))).not.toContainEqual(SPERRE);
  }, 30_000);

  it("zwei Skonti auf einen gemischten Beleg: das Nebenbuch der Vorsteuer mindert wie das Journal kumuliert gerundet", async () => {
    await reset("SKR04", "soll");
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten);
    await documents.bookDocument(actor, id);
    // Je 0,70 € Skonto: Steuer 0,11 €, abziehbar die Hälfte 0,055 → einzeln 0,06 €. Kumuliert (1,40 €: 0,2235 → 0,22 €, davon die
    // Hälfte 0,11 €) mindern beide zusammen 0,11 €. Satz und Beleg tragen keinen Anteil, nur die Positionen: ohne sie als Zeichen
    // eines neuen Belegs (vorsteuer-belege.ts) rechnete das Nebenbuch einzeln gerundet und läge 0,01 € über dem Journal
    await bank.writeOff(actor, { kind: "skontoErhalten", documentId: id, date: "2026-10-02", amount: -70 });
    await bank.writeOff(actor, { kind: "skontoErhalten", documentId: id, date: "2026-10-03", amount: -70 });
    const figures = await vat.computeVatFigures({ year: 2026, month: 10 });
    expect(figures.kz66).toBe(-11);
    expect(figures.inputTax.reduce((s, x) => s + x.tax, 0)).toBe(-11);
  }, 30_000);

  it("die Buchungsreife der Seite nennt den Hinweis am Feld Vorsteueranteil", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten, { vorsteuerAnteil: 5_000 });
    const geladen = (await documents.getDocument(id))!;
    const stammdaten = await import("../stammdaten/index.ts");
    const firma = await stammdaten.loadCompany();
    const { db } = await import("../../db/index.ts");
    const betriebe = await belege.betriebeDerPositionen(db, geladen.positionen, firma);
    const hinweise = belege.pageBookingIssues(geladen.document, geladen.amounts, "2026-09-16", geladen.positionen, { ...firma, betriebe });
    expect(hinweise).toContainEqual({
      text: "Einen abweichenden Vorsteueranteil gibt es nur, wenn alle Positionen zum selben Betrieb gehören",
      feld: "vorsteuerAnteil",
    });
  });

  it("die Buchungsreife der Seite sperrt das Geschenk der Photovoltaik neben Telefon der Lehrtätigkeit nicht, wie das Buchen (Gegenprobe)", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    const id = await gemischterBeleg(kosten, { geschenkPv: true });
    const geladen = (await documents.getDocument(id))!;
    const stammdaten = await import("../stammdaten/index.ts");
    const firma = await stammdaten.loadCompany();
    const { db } = await import("../../db/index.ts");
    const betriebe = await belege.betriebeDerPositionen(db, geladen.positionen, firma);
    const hinweise = belege.pageBookingIssues(geladen.document, geladen.amounts, "2026-09-16", geladen.positionen, { ...firma, betriebe });
    expect(hinweise).toEqual([]);
  });

  it("ein Satz zu 0 % in zwei Betrieben ist kein gemischter Abzug: ein Beitrag für das Folgejahr bleibt buchbar", async () => {
    await reset();
    const kosten = await zweiBetriebe();
    // Betriebshaftpflicht 2027 (steuerfrei), im Dezember 2026 über die Bank: es gibt keine Vorsteuer zu parken oder zu teilen
    const id = await gemischterBeleg(kosten, { steuerfrei: { documentDate: "2026-12-15" }, serviceFrom: "2027-01-01", serviceTo: "2027-12-31" });
    await documents.bookDocument(actor, id);
    expect((await documents.getDocument(id))!.document.status).toBe("gebucht");
  }, 30_000);
});
