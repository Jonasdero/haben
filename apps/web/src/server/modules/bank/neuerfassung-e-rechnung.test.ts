import { computeInvoiceTotals } from "@haben/core";
import type { InvoiceDocument } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Storno und „Neu erfassen“ einer E-Rechnung (#4121): Dieselbe Datei, also kennt die Neuerfassung auch IBAN, Skonto und
 * Referenzen, die nur in den gelesenen Daten stehen. Alle Rechnungen sind erfunden.
 */

const LIEFERANT_IBAN = "DE02120300000000202051";
const lines = [{ description: "Druckerpapier", quantity: 1000, unit: "Stk.", unitPrice: 10_000, taxRate: 1900 as const }];

const rechnung = (format: "zugferd" | "xrechnung-cii" | "xrechnung-ubl"): InvoiceDocument => ({
  kind: "rechnung",
  format,
  number: "PH-1",
  issueDate: "2026-09-15",
  dueDate: "2026-09-29",
  paymentTermDays: 14,
  serviceFrom: "2026-09-14",
  serviceTo: "2026-09-14",
  currency: "EUR",
  seller: {
    name: "Papierhaus Beispiel GmbH",
    strasse: "Musterweg 7",
    plz: "20095",
    ort: "Hamburg",
    land: "DE",
    email: "rechnung@papierhaus.example",
    telefon: "+49 40 1234567",
    ustId: "DE123456788",
    iban: LIEFERANT_IBAN,
  },
  buyer: {
    name: "Testfirma",
    strasse: "Musterstraße 1",
    plz: "93047",
    ort: "Regensburg",
    land: "DE",
    email: "eingang@testfirma.example",
    leitwegId: "04011000-12345-34",
  },
  lines: lines.map((l, i) => ({ ...l, position: i + 1, net: l.unitPrice })),
  totals: computeInvoiceTotals(lines),
  skonto: [{ days: 10, percent: 200 }],
  references: { buyerOrder: "PO-77", despatchAdvice: "LS-1" },
});

describe.skipIf(!testDatabaseUrl)("Neuerfassung einer E-Rechnung (Postgres, #4121)", () => {
  let bank: typeof import("./index.ts");
  let belege: typeof import("../belege/index.ts");
  let dokumente: typeof import("@haben/dokumente");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    bank = await import("./index.ts");
    belege = await import("../belege/index.ts");
    dokumente = await import("@haben/dokumente");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate journal_lines, journal_entries, document_amounts, documents, contacts, company cascade`;
    await sql`insert into company (id, name, kontenrahmen) values (1, 'Testfirma', 'SKR03')`;
  });

  async function buchen(id: string) {
    await belege.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: "Papierhaus Beispiel GmbH",
        supplierUstId: "DE123456788",
        invoiceNumber: "PH-1",
        documentDate: "2026-09-15",
        dueDate: "2026-09-29",
        category: "buero",
        payment: "bank",
        note: "",
        amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      }),
    );
    await belege.bookDocument(actor, id);
  }

  async function hochladen(format: Parameters<typeof rechnung>[0]) {
    const { xml, pdf } = await dokumente.buildEInvoice(rechnung(format));
    const datei = format === "zugferd" ? { bytes: pdf, filename: "PH-1.pdf" } : { bytes: new TextEncoder().encode(xml), filename: "PH-1.xml" };
    return (await belege.uploadDocument(actor, datei)).id;
  }

  async function neuErfassen(id: string) {
    await belege.cancelDocument(actor, id, { reason: "Falsche Kategorie" }, "2026-10-05");
    return belege.reenterDocument(actor, id);
  }

  const gelesen = async (id: string) =>
    (await sql`select extracted_by, extraction, extraction_status from documents where id = ${id}`)[0] as {
      extracted_by: string;
      extraction: Record<string, unknown> | null;
      extraction_status: string;
    };

  it.each(["zugferd", "xrechnung-cii", "xrechnung-ubl"] as const)(
    "%s: IBAN, Skonto und Nummern stehen auch nach der zweiten Neuerfassung zur Verfügung, der stornierte Beleg bleibt gleich",
    async (format) => {
      let id = await hochladen(format);
      await buchen(id);
      const original = await gelesen(id);
      const [ueberweisung] = await bank.transferCandidates([id]);
      expect(ueberweisung).toMatchObject({
        problem: "Die IBAN aus der E-Rechnung ist noch nicht bestätigt: am Beleg übernehmen",
        ibanDecisionNeeded: true,
        skontoTerms: [{ days: 10, percent: 200 }],
      });
      for (const _runde of [1, 2]) {
        const neu = await neuErfassen(id);
        expect(await gelesen(neu)).toEqual(original);
        expect(await gelesen(id)).toEqual(original);
        expect(await belege.supplierSuggestion(neu)).toEqual(await belege.supplierSuggestion(id));
        expect((await belege.supplierSuggestion(neu)).iban).toMatchObject({ iban: LIEFERANT_IBAN, source: "e-rechnung" });
        expect(await belege.rechnungsReferenzen(neu)).toEqual({ buyerOrderReference: "PO-77", despatchAdviceReference: "LS-1" });
        await buchen(neu);
        expect(await bank.transferCandidates([neu])).toEqual([{ ...ueberweisung!, documentId: neu }]);
        id = neu;
      }
    },
    60_000,
  );

  it("nach einer gescheiterten Neuauslesung gilt die E-Rechnung an der Neuerfassung als fertig gelesen", async () => {
    const id = await hochladen("xrechnung-ubl");
    await buchen(id);
    await belege.cancelDocument(actor, id, {}, "2026-10-05");
    const { extraction } = await gelesen(id);
    const neu = await belege.reenterDocument(actor, id);
    // Wie nach failExtraction: Die Daten der E-Rechnung bleiben stehen, nur der Status nennt den Fehler
    await sql`update documents set extraction_status = 'fehler' where id = ${neu}`;
    await belege.bookDocument(actor, neu);
    const zweite = await neuErfassen(neu);
    expect(await gelesen(zweite)).toEqual({ extracted_by: "xrechnung", extraction, extraction_status: "fertig" });
  }, 60_000);

  it("Auslesung der KI und von Hand erfasste Belege: die Neuerfassung beginnt wie bisher ohne gelesene Daten", async () => {
    for (const [i, quelle] of (["ki", "manuell"] as const).entries()) {
      const { id } = await belege.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, i]), filename: `${quelle}.jpg` });
      if (quelle === "ki") {
        const antwort = JSON.stringify({ lieferantIban: LIEFERANT_IBAN });
        await sql`update documents set extraction = ${antwort}::text::jsonb, extraction_status = 'fertig' where id = ${id}`;
      }
      await sql`update documents set extracted_by = ${quelle} where id = ${id}`;
      await buchen(id);
      const neu = await neuErfassen(id);
      expect(await gelesen(neu)).toEqual({ extracted_by: quelle, extraction: null, extraction_status: "keine" });
    }
  }, 60_000);

  it("E-Rechnung ohne gespeicherte Auslesung: die Neuerfassung gilt nicht als fertig gelesen (#4197)", async () => {
    const id = await hochladen("zugferd");
    await sql`update documents set extraction = null where id = ${id}`;
    await buchen(id);
    const neu = await neuErfassen(id);
    expect(await gelesen(neu)).toEqual({ extracted_by: "zugferd", extraction: null, extraction_status: "keine" });
  }, 60_000);
});
