import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfOf } from "../../test-erzeugtes-pdf.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

// Das Fenster zwischen „nutzt noch jemand die Datei?“ und dem Entfernen lässt sich nur an der Ablage selbst anhalten
vi.mock("../../storage.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../storage.ts")>();
  return { ...original, removeFile: vi.fn(original.removeFile), storeFile: vi.fn(original.storeFile) };
});

/** Kleinste Datei, die Haben am Inhalt als PDF erkennt; der Text macht jede Datei eindeutig */
const pdf = (text: string) => new TextEncoder().encode(`%PDF-1.4\n% ${text}\n%%EOF\n`);

/*
 * Erzeugte Dokumente teilen sich den Dokumentenspeicher mit Belegen und Dauerbelegen (#2835). Das Original einer
 * übernommenen Rechnung kann dieselbe Datei sein wie ein ungebuchter Beleg oder der Vertrag eines Dauerbelegs; wird der
 * gelöscht, während die Rechnung entsteht, darf die Datei der festgeschriebenen Rechnung nicht mitgehen.
 */
describe.skipIf(!testDatabaseUrl)("Erzeugte Dokumente: Löschen derselben Datei an anderer Stelle (Postgres, #2835)", () => {
  let invoices: typeof import("./index.ts");
  let belege: typeof import("../belege/index.ts");
  let stammdaten: typeof import("../stammdaten/index.ts");
  let storage: typeof import("../../storage.ts");
  let fileCheck: typeof import("../auswertungen/file-integrity.ts");
  let sql: postgres.Sql;
  let contactId: string;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    invoices = await import("./index.ts");
    belege = await import("../belege/index.ts");
    stammdaten = await import("../stammdaten/index.ts");
    storage = await import("../../storage.ts");
    fileCheck = await import("../auswertungen/file-integrity.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate file_checks, document_splits, document_amounts, documents, recurring_documents, journal_lines, journal_entries,
      invoice_lines, invoices, invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, bic, bank)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '+49 941 123456',
              '198/113/10010', 'DE123456789', 'BY', 'DE89370400440532013000', 'COBADEFFXXX', 'Commerzbank')`;
    contactId = (
      await stammdaten.createContact(actor, {
        kundennummer: "10001",
        name: "Nordwerk Software GmbH",
        strasse: "Hafenstraße 5",
        plz: "20457",
        ort: "Hamburg",
        land: "DE",
        email: "rechnung@nordwerk.example",
        ustId: "",
        iban: "",
        leitwegId: "",
        defaultFormat: null,
      })
    ).id;
  });

  const uebernehmen = (nummer: string, original: Uint8Array) =>
    invoices.adoptForeignInvoice(
      actor,
      { number: nummer, issueDate: "2026-09-25", dueDate: "2026-10-09", contactId, taxes: [{ rate: 1900, net: 400_000, tax: 76_000 }] },
      original,
      kleinunternehmerStand,
    );

  /** Wartet, bis eine Verbindung dieser Datenbank auf eine Sperre wartet */
  async function someoneWaitsForLock() {
    for (let i = 0; i < 400; i++) {
      const [row] = await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
      if (row!.n > 0) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error("Niemand wartet auf die Sperre");
  }

  /**
   * Hält das Entfernen der Datei an, sobald es erreicht ist, lässt in diesem Fenster die Übernahme derselben Datei als
   * Rechnung laufen, bis sie fertig ist oder auf die Sperre des Entfernens wartet, und gibt das Entfernen dann frei.
   */
  async function uebernahmeWaehrendDesLoeschens(loeschen: () => Promise<unknown>, uebernahme: () => Promise<{ id: string }>) {
    const entfernen = vi.mocked(storage.removeFile).getMockImplementation()!;
    let erreicht!: () => void;
    const amEntfernen = new Promise<void>((r) => {
      erreicht = r;
    });
    let freigeben!: () => void;
    const frei = new Promise<void>((r) => {
      freigeben = r;
    });
    vi.mocked(storage.removeFile).mockImplementationOnce(async (hash) => {
      erreicht();
      await frei;
      return entfernen(hash);
    });
    try {
      const geloescht = loeschen();
      await amEntfernen;
      const uebernommen = uebernahme();
      await Promise.race([uebernommen, someoneWaitsForLock()]);
      freigeben();
      await geloescht;
      return await uebernommen;
    } finally {
      freigeben();
    }
  }

  it("Beleg löschen: das Original einer gleichzeitig übernommenen Rechnung mit derselben Datei bleibt im Speicher", async () => {
    const original = pdf("Ausgangsrechnung aus dem Fremdsystem, versehentlich auch als Beleg hochgeladen");
    const beleg = await belege.uploadDocument(actor, { bytes: original, filename: "ausgang.pdf" });
    const { id } = await uebernahmeWaehrendDesLoeschens(
      () => belege.deleteDocument(actor, beleg.id),
      () => uebernehmen("RE-2026-0042", original),
    );
    const { invoice } = (await invoices.getInvoice(id))!;
    expect(invoice.pdfSha256).toBe(storage.sha256Of(original));
    expect(await pdfOf(invoice)).toEqual(Buffer.from(original));
    expect((await fileCheck.runFileCheck()).problems).toEqual([]);
  });

  it("Beleg löschen: die Datei bleibt, wenn die Rechnung mit derselben Datei erst nach der Prüfung des Löschens festgeschrieben ist", async () => {
    const original = pdf("Ausgangsrechnung, deren Übernahme beim Löschen des Belegs noch läuft");
    const beleg = await belege.uploadDocument(actor, { bytes: original, filename: "ausgang.pdf" });
    // Die Übernahme hält an der Ablage an: Sie hat die Sperre auf den Hash, ihre Zeile sieht noch niemand
    const ablegen = vi.mocked(storage.storeFile).getMockImplementation()!;
    let erreicht!: () => void;
    const anDerAblage = new Promise<void>((r) => {
      erreicht = r;
    });
    let freigeben!: () => void;
    const frei = new Promise<void>((r) => {
      freigeben = r;
    });
    vi.mocked(storage.storeFile).mockImplementationOnce(async (bytes) => {
      erreicht();
      await frei;
      return ablegen(bytes);
    });
    try {
      const uebernommen = uebernehmen("RE-2026-0044", original);
      await anDerAblage;
      // Das Löschen sieht die Rechnung nicht, hält die Datei für ungenutzt und wartet vor dem Entfernen auf die Sperre
      const geloescht = belege.deleteDocument(actor, beleg.id);
      await Promise.race([geloescht, someoneWaitsForLock()]);
      freigeben();
      const { id } = await uebernommen;
      await geloescht;
      const { invoice } = (await invoices.getInvoice(id))!;
      expect(await pdfOf(invoice)).toEqual(Buffer.from(original));
      expect((await fileCheck.runFileCheck()).problems).toEqual([]);
    } finally {
      freigeben();
    }
  });

  it("Dauerbeleg löschen: das Original einer gleichzeitig übernommenen Rechnung mit derselben Datei bleibt im Speicher", async () => {
    const original = pdf("Dauerrechnung, als Vorlage hinterlegt und als Ausgangsrechnung übernommen");
    const vorlage = await belege.createDauerbeleg(
      actor,
      {
        name: "Wartung Hafenstraße",
        supplierName: "Hafen Immobilien GmbH",
        supplierUstId: "",
        reference: "WV-2026-17",
        category: "sonstiges",
        payment: "bank",
        amounts: [{ taxRate: 1900, net: 100_000, tax: 19_000 }],
        taxShown: true,
        note: "",
        recurrence: "P1M",
        nextDate: "2026-08-31",
        endDate: null,
        dueDays: 3,
      },
      { bytes: original, filename: "dauerrechnung.pdf" },
    );
    const { id } = await uebernahmeWaehrendDesLoeschens(
      () => belege.deleteDauerbeleg(actor, vorlage.id),
      () => uebernehmen("RE-2026-0043", original),
    );
    const { invoice } = (await invoices.getInvoice(id))!;
    expect(await pdfOf(invoice)).toEqual(Buffer.from(original));
    expect((await fileCheck.runFileCheck()).problems).toEqual([]);
  });
});
