import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { altbestandSchreiben, leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { ExtractedFields } from "./extraction.ts";
import { alsBeleg, mitKontierung } from "./test-kontierung.ts";

/*
 * Vorschläge für Belege aus allen früheren Belegen desselben Lieferanten (#295), mit Postgres: Kategorie (auch aus
 * aufgeteilten Belegen) und Bezahlung, mit Anzahl und Zeitpunkt der letzten Buchung; Lieferant über USt-IdNr., Namen
 * oder den gewählten Kontakt. Gebucht wird nichts von selbst. Die Buchung selbst in SKR03 und SKR04, bei Ist und Soll.
 */

// Die KI wird nicht aufgerufen; die Auslesung liefert feste Werte
vi.mock("./extraction.ts", async (importOriginal) => {
  const original = await importOriginal<typeof import("./extraction.ts")>();
  return {
    ...original,
    extractionAvailable: () => true,
    extractDocument: vi.fn(async () => ({
      extraction: { quelle: "test" },
      fields: {
        supplierName: "Kiosk am Markt",
        supplierUstId: "",
        invoiceNumber: "Q-1",
        documentDate: "2026-10-05",
        dueDate: null,
        currency: "EUR",
        category: "sonstiges" as const,
        amounts: [{ taxRate: 1900 as const, net: 1_000, tax: 190 }],
        warnings: [],
      },
    })),
  };
});

let fileSeq = 0;
const jpeg = () => {
  fileSeq++;
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 83]);
};

describe.skipIf(!testDatabaseUrl)("Vorschläge für Belege aus früheren Belegen (Postgres)", () => {
  let documents: typeof import("./documents.ts");
  let vorschlaege: typeof import("./vorschlaege.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    documents = await import("./documents.ts");
    vorschlaege = await import("./vorschlaege.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04" = "SKR03", versteuerung: "ist" | "soll" = "ist") {
    await leeren(sql)`truncate journal_lines, journal_entries, document_splits, document_amounts, documents, cash_entries, contact_versions, contacts,
      company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', ${kontenrahmen}, ${versteuerung})`;
  }

  beforeEach(() => firma());

  type Beleg = {
    supplierName?: string;
    supplierUstId?: string;
    supplierContactId?: string | null;
    category?: "telefon" | "internet" | "buero" | "software";
    payment?: "bank" | "privat" | "kasse";
    privateShare?: 20;
    splits?: { category: "telefon" | "internet" | "buero" | "software"; taxRate: 1900; net: number }[];
  };

  async function gebucht(beleg: Beleg = {}) {
    const { id } = await documents.uploadDocument(actor, { bytes: jpeg(), filename: `v${fileSeq}.jpg` });
    await documents.updateDocument(
      actor,
      id,
      mitKontierung({
        supplierName: beleg.supplierName ?? "Kiosk am Markt",
        supplierUstId: beleg.supplierUstId ?? "",
        supplierContactId: beleg.supplierContactId ?? null,
        invoiceNumber: `Q-${fileSeq}`,
        documentDate: "2026-10-01",
        dueDate: null,
        category: beleg.category ?? "telefon",
        payment: beleg.payment ?? "bank",
        privateShare: beleg.privateShare ?? 0,
        note: "",
        amounts: [{ taxRate: 1900, net: 1_000, tax: 190 }],
        ...(beleg.splits ? { positions: beleg.splits } : {}),
      }),
    );
    await documents.bookDocument(actor, id);
    return id;
  }

  const kiosk = { supplierName: "Kiosk am Markt", supplierUstId: "", supplierContactId: null };

  it("erkennt den Lieferanten auch an einer USt-IdNr., die mit Leerzeichen gespeichert ist, etwa aus einer E-Rechnung (#1599)", async () => {
    await sql`with beleg as (insert into documents (sha256, filename, mime_type, size, status, supplier_name, supplier_ust_id, payment)
      select 'ust-' || g, 'e-rechnung.xml', 'application/xml', 1000, 'gebucht', 'Netzwerk Hosting GmbH', 'de 987 654 328', 'privat'
        from generate_series(1, 2) g returning id)
      insert into document_splits (document_id, position, category, tax_rate, net, tax) select id, 1, 'internet', 1900, 0, 0 from beleg`;
    await sql`update documents set locked_at = now() where sha256 like 'ust-%'`;
    const lieferant = { supplierName: "Netzwerk Hosting", supplierUstId: "DE987654328", supplierContactId: null };
    expect(await vorschlaege.supplierCategory(lieferant)).toMatchObject({ category: "internet", count: 2 });
    expect(await vorschlaege.supplierPayment(lieferant)).toMatchObject({ payment: "privat", count: 2 });
  });

  it("lernt die Kategorie auch aus Altbestand ohne Positionen, sie steht am Beleg (#1975)", async () => {
    await altbestandSchreiben(
      sql,
      (tx) => tx`insert into documents (sha256, filename, mime_type, size, status, supplier_name, category, payment, locked_at)
        select 'alt-' || g, 'alt.pdf', 'application/pdf', 1000, 'gebucht', 'Kiosk am Markt', 'internet', 'privat', now() from generate_series(1, 2) g`,
    );
    expect(await vorschlaege.supplierCategory(kiosk)).toMatchObject({ category: "internet", count: 2, total: 2, unique: true });
  });

  it("Kategorie mit Anzahl und Zeitpunkt der letzten Buchung so", async () => {
    await gebucht({ category: "telefon" });
    const zuletzt = await gebucht({ category: "telefon" });
    await gebucht({ category: "buero" });
    const [doc] = await sql`select locked_at from documents where id = ${zuletzt}`;
    expect(await vorschlaege.supplierCategory(kiosk)).toEqual({
      category: "telefon",
      count: 2,
      total: 3,
      last: new Date(doc!.locked_at as string).toISOString(),
      unique: false,
    });
  });

  it("Aufgeteilte Belege zählen mit, jede Kategorie einmal je Beleg", async () => {
    await gebucht({ category: "internet" });
    await gebucht({
      splits: [
        { category: "internet", taxRate: 1900, net: 600 },
        { category: "telefon", taxRate: 1900, net: 400 },
      ],
    });
    // Zwei Belege, beide mit Internet; der aufgeteilte zählt einmal insgesamt. Eindeutig ist das nicht: einer hat auch Telefon
    expect(await vorschlaege.supplierCategory(kiosk)).toMatchObject({ category: "internet", count: 2, total: 2, unique: false });
  });

  // Welche Kategorie ein neu ausgelesener Beleg bekommt (#2832); die Auslesung nennt „software“
  describe("gelernte Kategorie und die der Auslesung (#2832)", () => {
    const fields = { supplierName: "Kiosk am Markt", supplierUstId: "", category: "software" } as unknown as ExtractedFields;
    const kategorie = async (categoryKnown = true, keineAusgabe = false) => {
      const { category, privateShare } = await vorschlaege.vorschlaege(fields, categoryKnown, keineAusgabe, { software: 10, telefon: 20 });
      return [category, privateShare];
    };

    it("alle Belege des Lieferanten in einer Kategorie: Die gelernte geht vor", async () => {
      await gebucht({ category: "telefon" });
      await gebucht({ category: "telefon" });
      expect(await vorschlaege.supplierCategory(kiosk)).toMatchObject({ category: "telefon", unique: true });
      expect(await kategorie()).toEqual(["telefon", 20]);
    });

    it("ein Privatanteil ist keine zweite Kategorie: Die gelernte geht weiter vor", async () => {
      await gebucht({ category: "telefon", privateShare: 20 });
      await gebucht({ category: "telefon", privateShare: 20 });
      expect(await vorschlaege.supplierCategory(kiosk)).toMatchObject({ category: "telefon", count: 2, total: 2, unique: true });
      expect(await kategorie()).toEqual(["telefon", 20]);
    });

    it("verschiedene Kategorien: Es gilt die der Auslesung samt ihrem Privatanteil; die häufigste bleibt als Hinweis", async () => {
      await gebucht({ category: "telefon" });
      await gebucht({ category: "telefon" });
      await gebucht({ category: "buero" });
      expect(await kategorie()).toEqual(["software", 10]);
      expect(await vorschlaege.supplierCategory(kiosk)).toMatchObject({ category: "telefon", count: 2, total: 3 });
    });

    it("ein aufgeteilter Beleg mit zwei Kategorien ist nicht eindeutig", async () => {
      await gebucht({
        splits: [
          { category: "internet", taxRate: 1900, net: 600 },
          { category: "telefon", taxRate: 1900, net: 400 },
        ],
      });
      expect(await kategorie()).toEqual(["software", 10]);
    });

    it("ohne Kategorie in der Auslesung, also bei einer E-Rechnung, gilt wie bisher die häufigste", async () => {
      await gebucht({ category: "telefon" });
      await gebucht({ category: "telefon" });
      await gebucht({ category: "buero" });
      expect(await kategorie(false)).toEqual(["telefon", 20]);
    });

    it("ohne frühere Belege gilt die der Auslesung, ohne beides und ohne Ausgabe keine", async () => {
      expect(await kategorie()).toEqual(["software", 10]);
      expect(await kategorie(false)).toEqual([null, 0]);
      expect(await kategorie(true, true)).toEqual([null, 0]);
    });
  });

  it("Lieferant auch über den gewählten Kontakt erkannt, wenn der Name auf dem Beleg anders lautet", async () => {
    const stammdaten = await import("../stammdaten/index.ts");
    const kontakt = await stammdaten.createContact(actor, {
      kundennummer: "",
      name: "Telekom Deutschland GmbH",
      strasse: "",
      plz: "",
      ort: "",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
      isCustomer: false,
      isSupplier: true,
    });
    await gebucht({ supplierName: "Telekom Deutschland GmbH", supplierContactId: kontakt.id, category: "internet" });
    await gebucht({ supplierName: "Telekom Deutschland GmbH", supplierContactId: kontakt.id, category: "internet" });
    expect(await vorschlaege.supplierCategory({ supplierName: "Telekom", supplierUstId: "", supplierContactId: kontakt.id })).toMatchObject({
      category: "internet",
      count: 2,
    });
  });

  it("Bezahlung: ab zwei Belegen mit Mehrheit, mit Zeitpunkt der letzten", async () => {
    await gebucht({ payment: "privat" });
    expect(await vorschlaege.supplierPayment(kiosk)).toBeNull();
    const zuletzt = await gebucht({ payment: "privat" });
    await gebucht({ payment: "bank" });
    const [doc] = await sql`select locked_at from documents where id = ${zuletzt}`;
    expect(await vorschlaege.supplierPayment(kiosk)).toEqual({ payment: "privat", count: 2, total: 3, last: new Date(doc!.locked_at as string).toISOString() });
    await gebucht({ payment: "bank" });
    // 2 von 4: keine Mehrheit
    expect(await vorschlaege.supplierPayment(kiosk)).toBeNull();
  });

  it("Stornierte Belege zählen nicht", async () => {
    await gebucht({ payment: "privat" });
    const falsch = await gebucht({ payment: "privat" });
    const cancellation = await import("./cancellation.ts");
    await cancellation.cancelDocument(actor, falsch, { reason: "falsch erfasst" }, "2026-10-05");
    expect(await vorschlaege.supplierPayment(kiosk)).toBeNull();
  });

  it.each([
    ["SKR03", "ist", { aufwand: "4920", vorsteuer: "1576", privat: "1890" }],
    ["SKR03", "soll", { aufwand: "4920", vorsteuer: "1576", privat: "1890" }],
    ["SKR04", "ist", { aufwand: "6805", vorsteuer: "1406", privat: "2180" }],
    ["SKR04", "soll", { aufwand: "6805", vorsteuer: "1406", privat: "2180" }],
  ] as const)(
    "%s, %s: ausgelesener Beleg übernimmt Kategorie und Bezahlung des Lieferanten, gebucht erst auf Bestätigung",
    async (kr, versteuerung, konten) => {
      await firma(kr, versteuerung);
      await gebucht({ category: "telefon", payment: "privat" });
      await gebucht({ category: "telefon", payment: "privat" });
      const { id } = await documents.uploadDocument(actor, { bytes: jpeg(), filename: "neu.jpg" });
      const geladen = (await documents.getDocument(id))!;
      const neu = alsBeleg(geladen);
      // Die KI sagt „sonstiges“; die Belege des Lieferanten, alle als Telefon gebucht, gehen vor, die Bezahlung ebenso
      expect(neu).toMatchObject({ category: "telefon", payment: "privat", status: "neu" });
      expect(await sql`select count(*)::int as n from journal_entries where source_id = ${id}`).toEqual([{ n: 0 }]);
      await documents.bookDocument(actor, id);
      const zeilen = await sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
      where e.source_id = ${id} order by l.account`;
      expect(zeilen.map((z) => [z.account, z.debit, z.credit])).toEqual(
        [
          [konten.aufwand, 1_000, 0],
          [konten.vorsteuer, 190, 0],
          [konten.privat, 0, 1_190],
        ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      );
    },
  );

  it("Eine einzelne private Zahlung stellt die Vorgabe Geschäftskonto beim Auslesen nicht um", async () => {
    await gebucht({ payment: "privat" });
    const { id } = await documents.uploadDocument(actor, { bytes: jpeg(), filename: "neu.jpg" });
    expect((await documents.getDocument(id))!.document.payment).toBe("bank");
  });
});
