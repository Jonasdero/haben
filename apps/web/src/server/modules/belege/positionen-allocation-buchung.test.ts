import { EUER_FIELDS } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/*
 * Buchung und Steuer eines Belegs mit Privatanteil nach Fläche (#2721) unter Ist und Soll, SKR03 und SKR04. Die Fläche ist
 * nur die Herkunft des Satzes: Gebucht wird dieselbe Entnahme wie bei „davon privat“ mit demselben Betrag. Miete
 * 1.000,00 € netto zu 19 %, 190,00 € Steuer, 14,77 von 80,42 qm betrieblich: 81,63 % privat, also 816,30 € netto und
 * 155,10 € Steuer privat; als Vorsteuer bleiben 34,90 € (Kz 66). Journal, Voranmeldung und EÜR müssen mit und ohne
 * Fläche dieselben Zahlen tragen, nach dem Buchen und nach der Zahlung.
 */

function dkbCsv(rows: string[][]) {
  const header = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n`;
  const columns = `"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
  return new TextEncoder().encode(`${header + columns + rows.map((r) => r.map((c) => `"${c}"`).join(";")).join("\n")}\n`);
}

type Fall = { kontenrahmen: "SKR03" | "SKR04"; versteuerung: "ist" | "soll" };

describe.skipIf(!testDatabaseUrl)("Privatanteil nach Fläche: Buchung und Steuer (Postgres)", () => {
  let documents: typeof import("./documents.ts");
  let vat: typeof import("../umsatzsteuer/vat-figures.ts");
  let reports: typeof import("../auswertungen/reports.ts");
  let abgleich: typeof import("../auswertungen/abgleich.ts");
  let bank: typeof import("../bank/index.ts");
  let annual: typeof import("../jahreserklaerung/annual.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    vat = await import("../umsatzsteuer/vat-figures.ts");
    reports = await import("../auswertungen/reports.ts");
    abgleich = await import("../auswertungen/abgleich.ts");
    bank = await import("../bank/index.ts");
    annual = await import("../jahreserklaerung/annual.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(f: Fall) {
    await leeren(sql)`truncate document_cancellations, vat_returns, write_offs, allocations, bank_transactions, bank_imports, bank_accounts, cash_entries,
      journal_lines, journal_entries, document_splits, document_amounts, documents, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer, rechtsform)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${f.versteuerung}, ${f.kontenrahmen}, false, 'einzelunternehmen')`;
  }

  const flaeche = { kind: "area", business: 14_770, total: 80_420 } as const;

  async function beleg(mitFlaeche: boolean, category: "miete" | "arbeitszimmer" = "miete") {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x53, fileSeq % 256, Math.floor(fileSeq / 256), 61]);
    const { id } = await documents.uploadDocument(actor, { bytes, filename: `miete-buchung-${fileSeq}.jpg` });
    await documents.updateDocument(actor, id, {
      supplierName: "Hausverwaltung Muster",
      supplierUstId: "",
      invoiceNumber: `MB-${fileSeq}`,
      documentDate: "2026-09-15",
      dueDate: null,
      category: null,
      payment: "bank",
      note: "",
      privateShare: 0,
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [{ taxRate: 1900, net: 100_000, tax: 19_000 }],
      positions: [
        { category, ownAccountId: null, taxRate: 1900, net: 18_370, description: "Miete September", parentId: null },
        {
          category: "privatentnahme",
          ownAccountId: null,
          taxRate: 1900,
          net: 81_630,
          tax: 15_510,
          description: "",
          parentId: 1,
          allocation: mitFlaeche ? flaeche : null,
        },
      ],
    } as Parameters<typeof documents.updateDocument>[2]);
    return id;
  }

  async function zahlung(documentId: string, cents: number) {
    const betrag = `-${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
    await bank.importStatement(
      actor,
      {
        bytes: dkbCsv([
          ["20.09.26", "20.09.26", "Gebucht", "Testfirma", "Hausverwaltung", `MB ${fileSeq}`, "Ausgang", "DE02100100100006820101", betrag, "", "", ""],
        ]),
        filename: `konto-miete-${fileSeq}.csv`,
      },
      null,
    );
    const [t] = await sql`select id, amount from bank_transactions where booking_date = '2026-09-20'`;
    await bank.allocate(actor, { kind: "document", transactionId: t!.id as string, documentId, amount: t!.amount as number });
  }

  async function stand() {
    const salden =
      await sql`select l.account, sum(l.debit - l.credit)::int as saldo from journal_lines l group by l.account having sum(l.debit - l.credit) <> 0 order by l.account`;
    const v = await vat.computeVatFigures({ year: 2026, month: 9 });
    const euer = await reports.euerForYear(2026);
    return {
      salden: Object.fromEntries(salden.map((r) => [r.account, r.saldo])),
      kz66: v.kz66,
      ausgaben: Object.fromEntries(euer.ausgaben.filter((l) => l.amount !== 0).map((l) => [l.key, l.amount])),
      einnahmen: Object.fromEntries(euer.einnahmen.filter((l) => l.amount !== 0).map((l) => [l.key, l.amount])),
    };
  }

  async function durchlauf(f: Fall, mitFlaeche: boolean) {
    await reset(f);
    const id = await beleg(mitFlaeche);
    const saved = (await documents.getDocument(id))!;
    expect(saved.positionen[1]?.allocation ?? null).toEqual(mitFlaeche ? flaeche : null);
    expect(documents.bookingIssues(saved.document, saved.amounts, "2026-09-20", saved.positionen)).toEqual([]);
    await documents.bookDocument(actor, id);
    const gebucht = await stand();
    await zahlung(id, 119_000);
    const bezahlt = await stand();
    const vatDiff = (await abgleich.vatAbgleich({ year: 2026, month: 9 })).zeilen.filter((z) => z.journal !== z.quelle);
    const euerDiff = (await abgleich.euerAbgleich(2026)).zeilen.filter((z) => z.journal !== z.quelle);
    return { gebucht, bezahlt, vatDiff, euerDiff };
  }

  for (const kontenrahmen of ["SKR03", "SKR04"] as const)
    for (const versteuerung of ["ist", "soll"] as const)
      it(`${kontenrahmen}, ${versteuerung}: Fläche bucht wie „davon privat“, Vorsteuer 34,90 €`, async () => {
        const f = { kontenrahmen, versteuerung };
        const mit = await durchlauf(f, true);
        const ohne = await durchlauf(f, false);
        expect(mit).toEqual(ohne);
        // Vorsteuer nur aus dem betrieblichen Teil, auch unter Ist schon mit der Rechnung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG;
        // die Ist-Versteuerung nach § 20 UStG betrifft nur die geschuldete Steuer)
        expect(mit.gebucht.kz66).toBe(3_490);
        expect(mit.bezahlt.kz66).toBe(3_490);
        expect(mit.vatDiff).toEqual([]);
        expect(mit.euerDiff).toEqual([]);
      }, 30_000);

  // Kategorie des Arbeitszimmers (#2391): derselbe Beleg, nur die Kategorie der betrieblichen Position ist eine andere. Der
  // Anteil darunter bleibt eine Entnahme; 4288 ist das Konto der Kategorie, 4210 das der Miete für Geschäftsräume.
  it("Arbeitszimmer, SKR03, soll: 18.370 € auf 4288, EÜR-Zeile arbeitszimmer (E6003101) statt miete (E6003201)", async () => {
    await reset({ kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await beleg(true, "arbeitszimmer");
    const saved = (await documents.getDocument(id))!;
    expect(saved.positionen[0]?.category).toBe("arbeitszimmer");
    expect(documents.bookingIssues(saved.document, saved.amounts, "2026-09-20", saved.positionen)).toEqual([]);
    await documents.bookDocument(actor, id);
    const betrag = (s: Awaited<ReturnType<typeof stand>>, key: string) => s.ausgaben[key] ?? 0;
    // Vor der Zahlung steht der Aufwand schon im Journal: § 4 Abs. 5 Satz 1 Nr. 6b EStG bucht auf das Konto der
    // Kategorie (4288), nicht auf 4210 (Miete für Geschäftsräume); Vorsteuer nur aus dem betrieblichen Anteil (34,90 €)
    const gebucht = await stand();
    expect(gebucht.salden["4288"]).toBe(18_370);
    expect(gebucht.salden["4210"] ?? 0).toBe(0);
    expect(gebucht.kz66).toBe(3_490);
    // Die EÜR zählt den Beleg auf Ziel erst mit der Zahlung; dann steht er in der Zeile seiner Kategorie
    await zahlung(id, 119_000);
    const bezahlt = await stand();
    expect(betrag(bezahlt, "ausgabe:arbeitszimmer")).toBe(18_370);
    expect(betrag(bezahlt, "ausgabe:miete")).toBe(0);
    // Die Figur arbeitszimmer ist E6003101 der Anlage EÜR, die Figur miete E6003201 (packages/elster/src/euer-felder.ts)
    expect(EUER_FIELDS.arbeitszimmer.kz).toBe("E6003101");
    expect(EUER_FIELDS.miete.kz).toBe("E6003201");
    // Und die Figur der Anlage EÜR selbst (EUER_CATEGORY_FIELDS in jahreserklaerung/annual.ts), nicht nur der Tabellensatz
    const jahr = await annual.euerYear(2026);
    expect(jahr.figures.arbeitszimmer).toBe(18_370);
    expect(jahr.figures.miete ?? 0).toBe(0);
    expect(bezahlt.kz66).toBe(3_490);
    expect((await abgleich.euerAbgleich(2026)).zeilen.filter((z) => z.journal !== z.quelle)).toEqual([]);
  }, 30_000);
});
