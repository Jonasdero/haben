import { buildEInvoice } from "@haben/dokumente";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sampleDocument } from "../../../../../../packages/dokumente/src/samples.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { pdfOhneEInvoice } from "../../test-pdf.ts";
import { kleinunternehmerStand } from "../auswertungen/test-umsatz-stand.ts";

/*
 * Mehrere Ausgangsrechnungen auf einmal hochladen (#4170): Jede Datei wartet danach unter „Zu übernehmen“, gebucht wird nichts.
 * Je Datei nennt Haben die Nummer aus der E-Rechnung und was auffällt. Alle Namen und Beträge sind erfunden.
 */
describe.skipIf(!testDatabaseUrl)("Mehrere Ausgangsrechnungen hochladen (Postgres)", () => {
  let belege: typeof import("./index.ts");
  let foreign: typeof import("../rechnungen/fremdrechnung.ts");
  let contacts: typeof import("../stammdaten/contacts.ts");
  let sql: postgres.Sql;
  const actor = "test-user";

  beforeAll(async () => {
    sql = await setupTestDb();
    belege = await import("./index.ts");
    foreign = await import("../rechnungen/fremdrechnung.ts");
    contacts = await import("../stammdaten/contacts.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate inbox_outgoing, documents, write_offs, allocations, journal_lines, journal_entries, invoice_lines, invoices,
      invoice_number_counters, contact_versions, contacts, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen,
                                   payment_term_days, skonto, kleinunternehmer)
      values (1, 'Erika Mustermann', 'Lindenstraße 12', '10969', 'Berlin', 'rechnung@mustermann.example', '+49 30 1234567', '13/345/67890',
              'DE123456789', 'BE', 'DE89370400440532013000', 'ist', 'SKR03', 14, '[]'::jsonb, false)`;
  });

  const eRechnung = async (number: string) => ({ bytes: (await buildEInvoice(sampleDocument({ number }))).pdf, filename: `${number}.pdf` });
  /** Ein PDF ohne E-Rechnung; der Kommentar am Ende gibt jeder Datei eigene Bytes */
  const ohneERechnung = (name: string) => ({
    bytes: Uint8Array.from([...pdfOhneEInvoice(), ...new TextEncoder().encode(`\n% ${name}`)]),
    filename: `${name}.pdf`,
  });
  const datei = (file: { bytes: Uint8Array; filename: string }) => new File([new Uint8Array(file.bytes)], file.filename);
  const hochladen = (...files: { bytes: Uint8Array; filename: string }[]) => belege.hochladenAusgang(actor, files.map(datei));

  const anzahl = async (tabelle: string) => (await sql<{ n: number }[]>`select count(*)::int as n from ${sql(tabelle)}`)[0]!.n;

  /** Eine Rechnung direkt übernommen, wie mit „Ausgangsrechnung hochladen“ und einer Datei */
  async function uebernommen(number: string, bytes: Uint8Array) {
    const { id } = await contacts.createContact(actor, {
      kundennummer: "",
      name: "Beispiel GmbH",
      strasse: "Hafenweg 3",
      plz: "20457",
      ort: "Hamburg",
      land: "DE",
      email: "",
      ustId: "",
      iban: "",
      leitwegId: "",
      defaultFormat: null,
    });
    await foreign.adoptForeignInvoice(
      actor,
      { number, issueDate: "2026-03-02", dueDate: "2026-03-16", contactId: id, taxes: [{ rate: 1900, net: 10_000, tax: 1_900 }] },
      bytes,
      kleinunternehmerStand,
    );
  }

  it("legt jede Datei wartend ab, nennt die Nummer aus der E-Rechnung und bucht nichts", async () => {
    const ergebnis = await hochladen(await eRechnung("SHOP-1"), ohneERechnung("scan"));
    expect(ergebnis).toMatchObject([
      { filename: "SHOP-1.pdf", stand: "neu", nummer: "SHOP-1", nummerVergeben: false, grund: null },
      { filename: "scan.pdf", stand: "neu", nummer: null, nummerVergeben: false },
    ]);
    const wartend = await belege.listOutgoing();
    expect(wartend.map((r) => [r.filename, r.herkunft, r.sender, r.status])).toEqual([
      ["SHOP-1.pdf", "upload", "", "offen"],
      ["scan.pdf", "upload", "", "offen"],
    ]);
    expect([await anzahl("invoices"), await anzahl("journal_entries"), await anzahl("documents")]).toEqual([0, 0, 0]);
  });

  it("eine abgelehnte Datei hält die anderen nicht auf, der Grund steht dabei", async () => {
    const png = { bytes: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), filename: "foto.png" };
    const leer = { bytes: new Uint8Array(), filename: "leer.pdf" };
    const gross = { bytes: new Uint8Array(20 * 1024 * 1024 + 1), filename: "gross.pdf" };
    const text = { bytes: new TextEncoder().encode("kein PDF"), filename: "notiz.pdf" };
    const ergebnis = await hochladen(png, leer, gross, text, await eRechnung("SHOP-2"));
    expect(ergebnis.map((r) => [r.filename, r.stand, r.grund])).toEqual([
      ["foto.png", "abgelehnt", "Ausgangsrechnungen übernimmt Haben nur als PDF."],
      ["leer.pdf", "abgelehnt", "Die Datei ist leer."],
      ["gross.pdf", "abgelehnt", "Größer als 20 MB."],
      ["notiz.pdf", "abgelehnt", "Ausgangsrechnungen übernimmt Haben nur als PDF."],
      ["SHOP-2.pdf", "neu", null],
    ]);
    expect(await anzahl("inbox_outgoing")).toBe(1);
  });

  it("dieselbe Datei noch einmal: kein zweiter Eintrag, sie wartet schon", async () => {
    const file = await eRechnung("SHOP-3");
    const ergebnis = await hochladen(file, { ...file, filename: "kopie.pdf" });
    expect(ergebnis.map((r) => r.stand)).toEqual(["neu", "wartet"]);
    expect(ergebnis[0]!.sha256).toBe(ergebnis[1]!.sha256);
    expect(await anzahl("inbox_outgoing")).toBe(1);
  });

  it("eine vergebene Nummer steht dabei, die Datei wartet trotzdem", async () => {
    await uebernommen("SHOP-4", ohneERechnung("altes-original").bytes);
    const [ergebnis] = await hochladen(await eRechnung("SHOP-4"));
    expect(ergebnis).toMatchObject({ stand: "neu", nummer: "SHOP-4", nummerVergeben: true });
    expect(await anzahl("invoices")).toBe(1);
  });

  it("das Original einer schon übernommenen Rechnung wird nicht noch einmal abgelegt", async () => {
    const file = ohneERechnung("original");
    await uebernommen("SHOP-5", file.bytes);
    const [ergebnis] = await hochladen(file);
    expect(ergebnis).toMatchObject({ stand: "vorhanden", rechnung: "SHOP-5" });
    expect(await anzahl("inbox_outgoing")).toBe(0);
  });

  it("eine früher verworfene Datei wartet wieder", async () => {
    const file = await eRechnung("SHOP-6");
    await hochladen(file);
    const [eintrag] = await belege.listOutgoing();
    await belege.discardOutgoing(actor, eintrag!.id);
    const [ergebnis] = await hochladen(file);
    expect(ergebnis).toMatchObject({ stand: "wieder", nummer: "SHOP-6" });
    expect((await belege.listOutgoing()).map((r) => r.id)).toEqual([eintrag!.id]);
  });

  it("ein schon übernommener Eintrag ohne Rechnung bleibt erledigt", async () => {
    const file = await eRechnung("SHOP-7");
    await hochladen(file);
    await sql`update inbox_outgoing set status = 'uebernommen'`;
    const [ergebnis] = await hochladen(file);
    expect(ergebnis).toMatchObject({ stand: "uebernommen" });
    expect(await belege.listOutgoing()).toEqual([]);
  });

  it("zwei gleichzeitige Uploads einer verworfenen Datei melden beide, dass sie wartet (TDD-Review)", async () => {
    for (const name of ["gleichzeitig-1", "gleichzeitig-2", "gleichzeitig-3"]) {
      const file = ohneERechnung(name);
      await hochladen(file);
      const eintrag = (await belege.listOutgoing()).find((r) => r.filename === file.filename)!;
      await belege.discardOutgoing(actor, eintrag.id);
      const staende = (await Promise.all([hochladen(file), hochladen(file)])).map(([e]) => e!.stand);
      expect(staende).not.toContain("uebernommen");
    }
  });

  it("ein NUL im Dateinamen hält die anderen Dateien nicht auf (Nachprüfung #4206)", async () => {
    const ergebnis = await hochladen({ ...ohneERechnung("nul"), filename: "nu\u0000l.pdf" }, ohneERechnung("danach"));
    expect(ergebnis.map((e) => [e.filename, e.stand])).toEqual([
      ["nul.pdf", "neu"],
      ["danach.pdf", "neu"],
    ]);
    expect((await belege.listOutgoing()).map((r) => r.filename).sort()).toEqual(["danach.pdf", "nul.pdf"]);
  });

  it("eine zu große Datei ohne Namen heißt wie die anderen ohne Namen (Nachprüfung #4206)", async () => {
    const gross = new File([new Uint8Array(20 * 1024 * 1024 + 1)], "");
    const [ergebnis] = await belege.hochladenAusgang(actor, [gross]);
    expect(ergebnis).toMatchObject({ filename: "Rechnung.pdf", stand: "abgelehnt", grund: "Größer als 20 MB." });
  });

  it("nimmt höchstens 50 Dateien auf einmal an, auch ohne die Oberfläche (Nachprüfung #4206)", () => {
    const form = (n: number) => {
      const data = new FormData();
      for (let i = 0; i < n; i++) data.append("files", new File([new Uint8Array([1])], `${i}.pdf`));
      return data;
    };
    expect(belege.ausgangsDateien(form(50))).toHaveLength(50);
    expect(() => belege.ausgangsDateien(form(51))).toThrow("Höchstens 50 Dateien auf einmal.");
    expect(() => belege.ausgangsDateien(form(0))).toThrow("Keine Datei ausgewählt.");
    expect(() => belege.ausgangsDateien({})).toThrow("FormData erwartet");
  });
});
