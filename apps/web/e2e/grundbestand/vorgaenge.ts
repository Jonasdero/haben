import type { Browser } from "@playwright/test";
import { textPdf } from "../../src/server/modules/belege/test-text-pdf.ts";
import { currentYear, day, EIGENE_SEITE, YEAR } from "../daten.ts";
import { kontoauszug, umsatz, umsatzMitZweck } from "./bank.ts";

/** ID des Auftrags im Archiv; archiv-auftraege.spec.ts und andere suchen ihn über die Nummer AN-ARCHIV-1 */
const AUFTRAG_ID = "723bf34b-f8ab-48f0-b391-656af4b72a96";

/**
 * Ein Angebot aus einem sevDesk-Abruf im Auftragsarchiv, ohne Original-PDF beim Abruf, danach von Hand nachgereicht. Die
 * Zeilen des Abrufs schreibt sonst nur der Import, deshalb direkt in die Tabellen wie in ablauf-umzug.spec.ts.
 */
export async function auftragImArchiv(actor: string, browser: Browser): Promise<void> {
  const { withActor } = await import("../../src/server/db/actor.ts");
  const { sql } = await import("drizzle-orm");
  await withActor("e2e", async (tx) => {
    const [run] = await tx.execute<{ id: string }>(sql`insert into lexoffice_imports (source, status, progress)
      values ('sevdesk', 'fertig', '{"phase":"fertig","contacts":0,"contactsLinked":0,"listed":1,"imported":1,"skipped":0,"files":0,"failed":[]}') returning id`);
    await tx.execute(sql`insert into legacy_order_documents (id, external_id, import_id, kind, number, date, status, contact_name, currency, net, tax, gross, raw)
      values (${AUFTRAG_ID}, 'e2e-order-1', ${run!.id}, 'AN', 'AN-ARCHIV-1', ${`${YEAR}-06-01`}, '300', 'Archivkunde GmbH', 'EUR', 10000, 1900, 11900,
      '{"order":{},"positions":[{"id":"1","name":"Archivleistung","quantity":"2","price":"50"}],"relatedObjects":[]}')`);
    await tx.execute(sql`insert into legacy_order_pdf_attempts (order_id, bookkeeping_version, "before", "after", error)
      values (${AUFTRAG_ID}, '1.0', '{"status":"300"}', '{"status":"300"}', 'Original-PDF war beim Abruf nicht verfügbar.')`);
  });
  const seite = await browser.newPage();
  await seite.setContent("<h1>Beispielangebot AN-ARCHIV-1</h1><p>Archivkunde GmbH</p><p>Archivleistung: 2 Stück, 100,00 EUR netto, 119,00 EUR brutto</p>");
  const pdf = await seite.pdf({ format: "A4" });
  await seite.close();
  const { attachOrderPdf } = await import("../../src/server/modules/archiv/orders.ts");
  await attachOrderPdf(actor, AUFTRAG_ID, { filename: "Originalangebot.pdf", bytes: new Uint8Array(pdf) });
}

/** Die eigene Seite, die eigene-seiten.spec.ts und die Navigation erwarten */
export async function eigeneSeiteAnlegen(actor: string): Promise<void> {
  const { createCustomPage } = await import("../../src/server/modules/eigene-seiten/index.ts");
  await createCustomPage(actor, { name: EIGENE_SEITE.name, url: EIGENE_SEITE.url, openMode: "frame", position: "after" });
}

/** Minijob mit Pauschsteuer, 520 € im Monat, und der Entwurf der Abrechnung für den laufenden Monat */
export async function minijobAbrechnen(actor: string): Promise<void> {
  const { abrechnen, saveEmployee } = await import("../../src/server/modules/lohn/index.ts");
  const { today } = await import("../../src/server/today.ts");
  await saveEmployee(actor, null, {
    vorname: "Jonas",
    nachname: "Aushilfe",
    strasse: "Am Markt 2",
    plz: "93047",
    ort: "Regensburg",
    geburtsdatum: "2001-03-15",
    steuerId: "47291830467",
    steuerklasse: 1,
    art: "minijob",
    monatsgehalt: 520_00,
    eintritt: `${currentYear()}-01-01`,
    svNummer: "65150301A123",
    personengruppe: "109",
    beitragsgruppen: "6100",
    // Vorgabe des Formulars: durchschnittlicher Zusatzbeitrag
    zusatzbeitrag: 290,
  });
  const [jahr, monat] = today().split("-").map(Number) as [number, number];
  const letzter = new Date(Date.UTC(jahr, monat, 0)).toISOString().slice(0, 10);
  await abrechnen(actor, { year: jahr, month: monat, zahltag: letzter });
}

/** Büromiete als Dauerbeleg mit Vertrag, der fällige Beleg, die Abbuchung im Kontoauszug, gebucht und zugeordnet; dann pausiert und fortgesetzt */
export async function mieteAlsDauerbeleg(actor: string): Promise<void> {
  const belege = await import("../../src/server/modules/belege/index.ts");
  const { today } = await import("../../src/server/today.ts");
  const termin = day(-4);
  const vorlage = await belege.createDauerbeleg(
    actor,
    {
      name: "Büromiete Hafenstraße",
      supplierName: "Hafen Immobilien GmbH",
      reference: "MV-2026-17",
      payment: "bank",
      amounts: [{ taxRate: 1900, net: 500_00, tax: 95_00, category: "miete" }],
      taxShown: true,
      recurrence: "P1M",
      nextDate: termin,
      startDate: termin,
      endDate: null,
      dueDays: 3,
    },
    { bytes: textPdf(["Mietvertrag Hafenstrasse 5"]), filename: "mietvertrag.pdf" },
  );
  await belege.runDueDauerbelege(today());
  await kontoauszug(actor, "miete.csv", [umsatz(termin, "Max Mustermann", "Hafen Immobilien GmbH", "Miete MV-2026-17", "Ausgang", "-595,00")]);
  const { db, schema } = await import("../../src/server/db/index.ts");
  const { eq } = await import("drizzle-orm");
  const [beleg] = await db.select({ id: schema.documents.id }).from(schema.documents).where(eq(schema.documents.recurringDocumentId, vorlage.id));
  if (!beleg) throw new Error("Der Lauf hat keinen Beleg zur Miete angelegt");
  await belege.bookAndAllocateDauerbeleg(actor, { documentId: beleg.id, transactionId: (await umsatzMitZweck("Miete MV-2026-17")).id });
  await belege.setDauerbelegStatus(actor, vorlage.id, "pausieren", today());
  await belege.setDauerbelegStatus(actor, vorlage.id, "fortsetzen", today());
}

/** Umsatzsteuer an das Finanzamt ohne Beleg, für den Drilldown der BWA (#1635); kleiner als die Miete, siehe bank-sortierung.spec.ts */
export async function ustVorauszahlung(actor: string): Promise<void> {
  await kontoauszug(actor, "finanzamt.csv", [
    umsatz(day(-2), "Max Mustermann", "Finanzamt Regensburg", "USt-Vorauszahlung", "Ausgang", "-234,00", "DE76750000000075001007"),
  ]);
  const { allocate } = await import("../../src/server/modules/bank/index.ts");
  await allocate(actor, { kind: "ustVorauszahlung", transactionId: (await umsatzMitZweck("USt-Vorauszahlung")).id, amount: -234_00 });
}
