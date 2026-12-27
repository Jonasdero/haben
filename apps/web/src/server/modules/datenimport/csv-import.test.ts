import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("CSV-Import (Postgres)", () => {
  let csv: typeof import("./csv-import.ts");
  let assets: typeof import("../buchhaltung/assets.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const bytes = (text: string) => new TextEncoder().encode(text);
  const options = (kind: "kontakte" | "artikel" | "anlagen", extra: Record<string, unknown> = {}) => csv.csvImportOptionsSchema.parse({ kind, ...extra });

  beforeAll(async () => {
    sql = await setupTestDb();
    csv = await import("./csv-import.ts");
    assets = await import("../buchhaltung/assets.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function company(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll" = "ist") {
    await leeren(
      sql,
    )`truncate asset_depreciations, assets, journal_lines, journal_entries, year_closings, reserved_ledger_accounts, contact_tags, tags, contacts, articles, company cascade`;
    await sql`insert into company (id, name, versteuerung, kontenrahmen, bundesland, customer_number_format, customer_number_next)
      values (1, 'Testfirma', ${versteuerung}, ${kontenrahmen}, 'BY', 'K-{n}', 1)`;
  }

  beforeEach(() => company("SKR03"));

  const KONTAKTE = [
    "Kundennummer;Lieferantennummer;Firmenname;Vorname;Nachname;Straße;PLZ;Ort;Land;E-Mail;USt-IdNr.;IBAN",
    "10001;;Müller & Söhne GmbH;;;Hauptstraße 5;50667;Köln;DE;rechnung@mueller.example;DE136695976;DE89 3704 0044 0532 0130 00",
    ";;;Erika;Mustermann;Lindenweg 2;80331;München;;erika@mustermann.example, chef@mustermann.example;;",
    ";70001;Papierwerk Süd AG;;;Industriestr. 9;70173;Stuttgart;276;buchhaltung@papierwerk.example;;",
    "10004;;Kaputt GmbH;;;;;;;keine-adresse;;",
    "10005;;Doppelt GmbH;;;;;;;RECHNUNG@mueller.example;;",
  ].join("\r\n");

  it("Kontakte: Vorschau mit Vorschlag der Spalten, Fehlern und Dubletten; Import legt nur neue an, mit Kundennummer und Audit", async () => {
    await sql`insert into contacts (name, land, kundennummer, email) values ('Bestand KG', 'DE', '10001', 'alt@bestand.example')`;
    const preview = await csv.previewCsvImport(bytes(KONTAKTE), options("kontakte"));
    expect(preview).toMatchObject({ encoding: "UTF-8", delimiter: "Semikolon", problem: null, counts: { neu: 3, dublette: 1, fehler: 1 } });
    expect(preview.mapping).toMatchObject({ kundennummer: 0, lieferantennummer: 1, firma: 2, vorname: 3, nachname: 4, iban: 11, rolle: null });
    expect(preview.rows.map((r) => [r.line, r.status, r.message])).toEqual([
      [2, "dublette", "Gibt es schon (Kundennummer 10001)"],
      [3, "neu", null],
      [4, "neu", null],
      [5, "fehler", "E-Mail: Keine gültige E-Mail-Adresse"],
      // Zeile 2 wird nicht übernommen, ihre E-Mail zählt deshalb nicht als schon in der Datei
      [6, "neu", null],
    ]);
  });

  it("Kontakte: E-Mail der Datei gegen den Bestand, Kundennummer automatisch nur für Kunden", async () => {
    await sql`insert into contacts (name, land, email) values ('Bestand KG', 'DE', 'rechnung@mueller.example')`;
    const result = await csv.runCsvImport(actor, bytes(KONTAKTE), options("kontakte"));
    expect(result).toEqual({ created: 2, duplicates: 2, failed: 1 });
    const rows = await sql`select name, kundennummer, lieferantennummer, is_customer, is_supplier, email, land, iban, ust_id from contacts order by name`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      expect.objectContaining({ name: "Bestand KG" }),
      {
        name: "Erika Mustermann",
        kundennummer: "K-1",
        lieferantennummer: null,
        is_customer: true,
        is_supplier: false,
        email: "erika@mustermann.example, chef@mustermann.example",
        land: "DE",
        iban: "",
        ust_id: "",
      },
      {
        name: "Papierwerk Süd AG",
        kundennummer: null,
        lieferantennummer: "70001",
        is_customer: false,
        is_supplier: true,
        email: "buchhaltung@papierwerk.example",
        land: "DE",
        iban: "",
        ust_id: "",
      },
    ]);
    const audit = await sql`select distinct actor from audit_log where table_name = 'contacts' and action = 'INSERT' and actor is not null`;
    expect(audit.map((a) => a.actor)).toEqual([actor]);
    // Ein zweiter Lauf mit derselben Datei legt nichts mehr an
    await expect(csv.runCsvImport(actor, bytes(KONTAKTE), options("kontakte"))).rejects.toThrow("Nichts zu übernehmen");
  });

  describe("Kontakte: gleiche E-Mail-Adresse trotzdem anlegen (#4167)", () => {
    const LINDNER = [
      "Kundennummer;Debitorennummer;Firmenname;Ort;E-Mail;Tags",
      "K-501;10501;Lindner Immobilien GmbH;Freiburg;post@lindner.example;",
      "K-502;10502;Lindner Verwaltung GmbH;Freiburg;post@lindner.example;Hausverwaltung",
      "K-503;10503;Lindner Hosting GmbH;Hamburg;technik@bestand.example;",
    ].join("\r\n");
    const angelegt = () => sql`select name, kundennummer, debitor_nr, ort, email from contacts order by name`.then((rows) => rows.map((r) => Object.values(r)));

    beforeEach(() => sql`insert into contacts (name, land, email) values ('Bestand KG', 'DE', 'technik@bestand.example')`);

    it("ohne Wahl bleibt es bei der Dublette, die Vorschau bietet die Wahl an", async () => {
      // Die Vorschau rechnet ohne die Wahl, auch wenn der Browser sie mitschickt
      const preview = await csv.previewCsvImport(bytes(LINDNER), options("kontakte", { createNew: [3] }));
      expect(preview.counts).toEqual({ neu: 1, dublette: 2, fehler: 0 });
      expect(preview.rows.map((r) => [r.line, r.status, r.canCreate])).toEqual([
        [2, "neu", false],
        [3, "dublette", true],
        [4, "dublette", true],
      ]);
      expect(await csv.runCsvImport(actor, bytes(LINDNER), options("kontakte"))).toEqual({ created: 1, duplicates: 2, failed: 0 });
      expect(await angelegt()).toHaveLength(2);
    });

    it("legt die gewählten mit allen Angaben an; ein zweiter Import derselben Datei legt nichts doppelt an", async () => {
      expect(await csv.runCsvImport(actor, bytes(LINDNER), options("kontakte", { createNew: [3, 4] }))).toEqual({ created: 3, duplicates: 0, failed: 0 });
      const kontakte = [
        ["Bestand KG", null, null, "", "technik@bestand.example"],
        ["Lindner Hosting GmbH", "K-503", 10503, "Hamburg", "technik@bestand.example"],
        ["Lindner Immobilien GmbH", "K-501", 10501, "Freiburg", "post@lindner.example"],
        ["Lindner Verwaltung GmbH", "K-502", 10502, "Freiburg", "post@lindner.example"],
      ];
      expect(await angelegt()).toEqual(kontakte);
      expect((await sql`select c.name from contact_tags ct join contacts c on c.id = ct.contact_id`).map((r) => r.name)).toEqual(["Lindner Verwaltung GmbH"]);

      const zweite = await csv.previewCsvImport(bytes(LINDNER), options("kontakte"));
      expect(zweite.rows.map((r) => [r.status, r.message, r.canCreate])).toEqual([
        ["dublette", "Gibt es schon (Kundennummer k-501)", false],
        ["dublette", "Gibt es schon (Kundennummer k-502)", false],
        ["dublette", "Gibt es schon (Kundennummer k-503)", false],
      ]);
      await expect(csv.runCsvImport(actor, bytes(LINDNER), options("kontakte", { createNew: [2, 3, 4] }))).rejects.toThrow("Nichts zu übernehmen");
      expect(await angelegt()).toEqual(kontakte);
    });

    it("übernimmt auch nur gewählte Dubletten; was inzwischen angelegt ist, bleibt eine Dublette", async () => {
      expect(await csv.runCsvImport(actor, bytes(LINDNER), options("kontakte"))).toMatchObject({ created: 1 });
      // Zwischen Vorschau und Klick legt jemand den Kontakt aus Zeile 4 von Hand an
      await sql`insert into contacts (name, land) values ('Lindner Hosting GmbH', 'DE')`;
      expect(await csv.runCsvImport(actor, bytes(LINDNER), options("kontakte", { createNew: [3, 4] }))).toEqual({ created: 1, duplicates: 2, failed: 0 });
      expect((await sql`select count(*)::int as n from contacts where name = 'Lindner Hosting GmbH'`)[0]!.n).toBe(1);
    });

    it("bietet die Wahl nicht an, wenn der Debitor freigehalten ist", async () => {
      await sql`insert into reserved_ledger_accounts (role, number, source, partner_name) values ('debitor', 10503, 'sevdesk', 'Früher GmbH')`;
      const preview = await csv.previewCsvImport(bytes(LINDNER), options("kontakte"));
      expect(preview.rows[2]).toMatchObject({ status: "dublette", canCreate: false, message: expect.stringContaining("Debitor 10503 ist freigehalten") });
      expect(await csv.runCsvImport(actor, bytes(LINDNER), options("kontakte", { createNew: [4] }))).toEqual({ created: 1, duplicates: 2, failed: 0 });
    });
  });

  it("Kontakte: eine automatische Kundennummer nimmt keine Nummer, die weiter unten in derselben Datei steht", async () => {
    const file = "Kundennummer;Firmenname\n;Ohne Nummer GmbH\nK-1;Mit Nummer GmbH\n";
    expect(await csv.runCsvImport(actor, bytes(file), options("kontakte"))).toEqual({ created: 2, duplicates: 0, failed: 0 });
    const rows = await sql`select name, kundennummer from contacts order by name`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { name: "Mit Nummer GmbH", kundennummer: "K-1" },
      { name: "Ohne Nummer GmbH", kundennummer: "K-2" },
    ]);
  });

  it("Kontakte: übernimmt Tags neuer Kontakte mit Hinweis auf gekürzte; ein vorhandener Kontakt behält seine (#2377)", async () => {
    await csv.runCsvImport(actor, bytes("Firmenname;Tags\nBestand KG;Messe\n"), options("kontakte"));
    const datei = ["Firmenname;Tags", 'Nordwerk GmbH;"messe, Stammkunde"', "Bestand KG;Stammkunde", `Lang AG;${"x".repeat(41)}`, "Ohne GmbH;"].join("\r\n");
    const preview = await csv.previewCsvImport(bytes(datei), options("kontakte"));
    expect(preview.rows.map((r) => [r.line, r.status, r.message])).toEqual([
      [2, "neu", null],
      [3, "dublette", "Gibt es schon (Name bestand kg)"],
      [4, "neu", `Auf 40 Zeichen gekürzt: Tag „${"x".repeat(40)}“`],
      [5, "neu", null],
    ]);
    expect(await csv.runCsvImport(actor, bytes(datei), options("kontakte"))).toEqual({ created: 3, duplicates: 1, failed: 0 });
    const rows = await sql`select c.name, array_agg(t.name order by t.name) as tags from contacts c
      join contact_tags ct on ct.contact_id = c.id join tags t on t.id = ct.tag_id group by c.name order by c.name`;
    expect(rows.map((r) => ({ ...r }))).toEqual([
      { name: "Bestand KG", tags: ["Messe"] },
      { name: "Lang AG", tags: ["x".repeat(40)] },
      { name: "Nordwerk GmbH", tags: ["Messe", "Stammkunde"] },
    ]);
    expect((await sql`select distinct actor from audit_log where table_name in ('tags', 'contact_tags')`).map((r) => r.actor)).toEqual([actor]);
  });

  it("Kontakte: Telefonnummern mit Plus lassen sich aus dem Export von Haben wieder importieren (#4166)", async () => {
    const { masterDataFiles } = await import("../archiv/export-master-data.ts");
    const nummern = ["+49 (0)171/234-5678", "+49 221 123456", "+49-171-2345678", "0221 123456"];
    const datei = ["Firmenname;Telefon", ...nummern.map((nummer, i) => `Firma ${i};${nummer}`)].join("\r\n");
    expect(await csv.runCsvImport(actor, bytes(datei), options("kontakte"))).toEqual({ created: 4, duplicates: 0, failed: 0 });

    const { value: kontakte } = await masterDataFiles(2026, undefined, []).next();
    if (kontakte?.path !== "stammdaten/kontakte.csv" || !(kontakte.content instanceof Uint8Array)) throw new Error("Export ohne Kontakte");
    // Der Export schützt weiter vor dem Rechnen in Excel
    expect(new TextDecoder().decode(kontakte.content)).toContain(";'+49-171-2345678;");

    await company("SKR03");
    expect(await csv.runCsvImport(actor, kontakte.content, options("kontakte"))).toEqual({ created: 4, duplicates: 0, failed: 0 });
    expect((await sql`select telefon from contacts order by name`).map((r) => r.telefon)).toEqual(nummern);
  });

  it("legt alle Zeilen in einer Transaktion an: scheitert eine in der Datenbank, bleibt keine", async () => {
    await sql`alter table articles add constraint test_kein_kaputt check (description <> 'Kaputt')`;
    try {
      const file = "Artikelnummer;Bezeichnung;Nettopreis;Steuersatz\nA-1;Beratung;95,00;19\nA-2;Kaputt;1,00;19\n";
      await expect(csv.runCsvImport(actor, bytes(file), options("artikel"))).rejects.toThrow();
      expect(await sql`select id from articles`).toHaveLength(0);
    } finally {
      await sql`alter table articles drop constraint test_kein_kaputt`;
    }
  });

  it("Kontakte: übernimmt DATEV-Debitor und -Kreditor und zeigt eine schon vergebene Nummer als Konflikt (#327)", async () => {
    await sql`insert into contacts (name, land, debitor_nr) values ('Bestand KG', 'DE', 10042)`;
    const datei = ["Kundennummer;Debitorennummer;Kreditorennummer;Firmenname", "K-42;10043;70087;Musterpartner GmbH", ";10042;;Zweiter Name GmbH"].join("\r\n");
    const preview = await csv.previewCsvImport(bytes(datei), options("kontakte"));
    expect(preview.rows.map((r) => [r.line, r.status, r.message])).toEqual([
      [2, "neu", null],
      [3, "dublette", "Gibt es schon (Debitor 10042)"],
    ]);
    expect(await csv.runCsvImport(actor, bytes(datei), options("kontakte"))).toEqual({ created: 1, duplicates: 1, failed: 0 });
    const [partner] = await sql`select kundennummer, debitor_nr, kreditor_nr, is_customer, is_supplier from contacts where name = 'Musterpartner GmbH'`;
    expect({ ...partner }).toEqual({ kundennummer: "K-42", debitor_nr: 10043, kreditor_nr: 70087, is_customer: true, is_supplier: true });
  });

  it("Kontakte: eine freigehaltene Nummer wird ein Fehler, eine Dublette bleibt eine Dublette (Refs #2315)", async () => {
    await sql`insert into contacts (name, land, kundennummer, kreditor_nr) values ('Bestand KG', 'DE', 'K-7', 70070)`;
    await sql`insert into reserved_ledger_accounts (role, number, source, partner_name) values ('kreditor', 70070, 'sevdesk', 'Alte Firma KG'), ('kreditor', 70071, 'sevdesk', null)`;
    const datei = ["Kundennummer;Kreditorennummer;Firmenname", "K-7;70070;Bestand KG", ";70071;Neu GmbH", ";70072;Frei GmbH"].join("\r\n");
    const preview = await csv.previewCsvImport(bytes(datei), options("kontakte"));
    expect(preview.rows.map((r) => [r.line, r.status, r.message])).toEqual([
      [2, "dublette", "Gibt es schon (Kundennummer k-7)"],
      [3, "fehler", "Kreditor 70071 ist freigehalten: In sevDesk gehörte sie einem gelöschten Kontakt."],
      [4, "neu", null],
    ]);
    expect(await csv.runCsvImport(actor, bytes(datei), options("kontakte"))).toEqual({ created: 1, duplicates: 1, failed: 1 });
  });

  it("Artikel: Windows-1252 mit Tabulator, eigene Zuordnung, Dubletten nach Artikelnummer", async () => {
    await sql`insert into articles (number, description, unit, unit_price, tax_rate) values ('A-1', 'Alt', 'Std.', 100, 1900)`;
    // Ü ist in Windows-1252 das Byte 0xDC, wie in Latin-1
    const file = Uint8Array.from("Nr\tText\tPreis\tUSt\tEinheit\nA-1\tBeratung\t95,00\t19\tStunde\nA-2\tÜbersetzung\t1.200,00\t7\tPauschal\n", (c) =>
      c.charCodeAt(0),
    );
    const auto = await csv.previewCsvImport(file, options("artikel"));
    expect(auto).toMatchObject({ encoding: "Windows-1252", delimiter: "Tabulator", mapping: { number: null, description: null, unit: 4 } });
    const mapping = { number: 0, description: 1, netPrice: 2, taxRate: 3, unit: 4 };
    expect(await csv.runCsvImport(actor, file, options("artikel", { mapping }))).toEqual({ created: 1, duplicates: 1, failed: 0 });
    const [row] = await sql`select description, unit, unit_price, tax_rate, price_includes_tax from articles where number = 'A-2'`;
    expect({ ...row }).toEqual({ description: "Übersetzung", unit: "Psch.", unit_price: 120000, tax_rate: 700, price_includes_tax: false });
    await expect(csv.previewCsvImport(file, options("artikel", { mapping: { number: 0, description: 0 } }))).rejects.toThrow(/Artikelnummer und Bezeichnung/);
  });

  it("Artikel: eine Zeile ohne Nummer ist Dublette eines gleichnamigen Artikels mit Nummer; mit anderer Nummer nicht", async () => {
    await sql`insert into articles (number, description, unit, unit_price, tax_rate) values ('A-1', 'Beratung', 'Std.', 100, 1900)`;
    const file = "Artikelnummer;Bezeichnung;Nettopreis;Steuersatz\n;beratung;95,00;19\nB-2;Beratung;95,00;19\n";
    const preview = await csv.previewCsvImport(bytes(file), options("artikel"));
    expect(preview.rows.map((r) => [r.status, r.message])).toEqual([
      ["dublette", "Gibt es schon (Bezeichnung beratung)"],
      ["neu", null],
    ]);
  });

  it("Artikel: aktualisiert nur eindeutige Artikelnummern und erhält nicht importierte Werte", async () => {
    await sql`insert into articles (number, description, detail, unit, unit_price, tax_rate, note, arbeitskosten, archived_at)
      values ('A-1', 'Beratung', 'Alt', 'Std.', 100, 1900, 'Alt', true, now()), ('BEHALTEN', 'Bleibt', '', 'Stk.', 300, 1900, '', false, null)`;
    const file = bytes(
      [
        "Artikelnummer;Bezeichnung;Beschreibung;Einheit;Nettopreis;Steuersatz;Notiz",
        "A-1;Beratung neu;Neu;Stunde;95,00;19;Importiert",
        "A-2;Neu;Text;Stück;12,00;7;",
      ].join("\n"),
    );
    const update = options("artikel", { existingArticles: "aktualisieren" });

    const preview = await csv.previewCsvImport(file, update);
    expect(preview).toMatchObject({ counts: { neu: 1, geaendert: 1, unveraendert: 0, fehler: 0 } });
    expect(preview.rows.map((row) => [row.status, row.message])).toEqual([
      ["geaendert", "Ändert: Bezeichnung, Beschreibung, Preis, Notiz"],
      ["neu", null],
    ]);
    expect(await csv.runCsvImport(actor, file, update)).toEqual({ created: 1, updated: 1, duplicates: 0, failed: 0 });
    const rows =
      await sql`select number, description, detail, unit, unit_price, tax_rate, note, arbeitskosten, archived_at is not null as archived from articles order by number`;
    expect(rows.map((row) => ({ ...row }))).toEqual([
      {
        number: "A-1",
        description: "Beratung neu",
        detail: "Neu",
        unit: "Std.",
        unit_price: 9500,
        tax_rate: 1900,
        note: "Importiert",
        arbeitskosten: true,
        archived: true,
      },
      { number: "A-2", description: "Neu", detail: "Text", unit: "Stk.", unit_price: 1200, tax_rate: 700, note: "", arbeitskosten: false, archived: false },
      { number: "BEHALTEN", description: "Bleibt", detail: "", unit: "Stk.", unit_price: 300, tax_rate: 1900, note: "", arbeitskosten: false, archived: false },
    ]);
    expect(await sql`select actor from audit_log where table_name = 'articles' and action = 'UPDATE'`).toEqual([{ actor }]);

    expect((await csv.previewCsvImport(file, update)).counts).toMatchObject({ neu: 0, geaendert: 0, unveraendert: 2 });
    await expect(csv.runCsvImport(actor, file, update)).rejects.toThrow("Alle Zeilen sind Dubletten oder fehlerhaft");
  });

  it("Artikel: Aktualisieren übernimmt die englischen Spalten und lässt sie ohne Spalte stehen (#2150)", async () => {
    await sql`insert into articles (number, description, description_en, detail_en, unit, unit_price, tax_rate)
      values ('A-1', 'Schulung', '', '', 'Std.', 9500, 1900), ('A-2', 'Beratung', 'Consulting', 'On site', 'Std.', 9500, 1900)`;
    const update = options("artikel", { existingArticles: "aktualisieren" });
    const mitEnglisch = bytes(
      ["Artikelnummer;Bezeichnung;Bezeichnung englisch;Beschreibung englisch;Nettopreis;Steuersatz", "A-1;Schulung;Training;One day;95,00;19"].join("\n"),
    );
    const preview = await csv.previewCsvImport(mitEnglisch, update);
    expect(preview.rows.map((row) => row.status)).toEqual(["geaendert"]);
    await csv.runCsvImport(actor, mitEnglisch, update);
    // Eine Datei ohne die englischen Spalten ändert sie nicht
    await csv.runCsvImport(actor, bytes("Artikelnummer;Bezeichnung;Nettopreis;Steuersatz\nA-2;Beratung;99,00;19\n"), update);
    const rows = await sql`select number, description_en, detail_en from articles order by number`;
    expect(rows.map((row) => ({ ...row }))).toEqual([
      { number: "A-1", description_en: "Training", detail_en: "One day" },
      { number: "A-2", description_en: "Consulting", detail_en: "On site" },
    ]);
  });

  it("Artikel: ohne Nummer bleiben Dubletten, doppelte Nummern und fehlerhafte Zeilen unverändert", async () => {
    await sql`insert into articles (number, description, unit, unit_price, tax_rate) values ('A-1', 'Beratung', 'Std.', 100, 1900)`;
    const update = options("artikel", { existingArticles: "aktualisieren" });
    const withoutNumber = bytes("Artikelnummer;Bezeichnung;Nettopreis;Steuersatz\n;Beratung;95,00;19\n");
    expect((await csv.previewCsvImport(withoutNumber, update)).rows[0]).toMatchObject({ status: "dublette" });
    const conflicting = bytes(
      ["Artikelnummer;Bezeichnung;Nettopreis;Steuersatz", "A-2;Erster;10,00;19", "a-2;Zweiter;11,00;19", "A-3;Fehler;kaputt;19"].join("\n"),
    );
    const preview = await csv.previewCsvImport(conflicting, update);
    expect(preview.rows.map((row) => row.status)).toEqual(["fehler", "fehler", "fehler"]);
    expect(await sql`select number, unit_price from articles order by number`).toEqual([{ number: "A-1", unit_price: 100 }]);
    await expect(csv.runCsvImport(actor, conflicting, update)).rejects.toThrow("Nichts zu übernehmen");
  });

  it("Artikel: eine fehlerhafte doppelte Artikelnummer verhindert auch das andere Update", async () => {
    await sql`insert into articles (number, description, unit, unit_price, tax_rate) values ('A-1', 'Alt', 'Std.', 100, 1900)`;
    const update = options("artikel", { existingArticles: "aktualisieren" });
    const file = bytes(["Artikelnummer;Bezeichnung;Nettopreis;Steuersatz", "A-1;Neu;95,00;19", "a-1;Defekt;kein Preis;19"].join("\n"));

    expect((await csv.previewCsvImport(file, update)).rows.map((row) => row.status)).toEqual(["fehler", "fehler"]);
    await expect(csv.runCsvImport(actor, file, update)).rejects.toThrow("Nichts zu übernehmen");
    expect(await sql`select description, unit_price from articles where number = 'A-1'`).toEqual([{ description: "Alt", unit_price: 100 }]);
  });

  it("Artikel: nicht zugeordnete optionale Spalten bleiben beim Aktualisieren erhalten", async () => {
    await sql`insert into articles (number, description, detail, unit, unit_price, tax_rate, note, arbeitskosten)
      values ('A-1', 'Beratung', 'Bleibt', 'Std.', 100, 1900, 'Intern', true)`;
    const file = bytes("Artikelnummer;Bezeichnung;Nettopreis;Steuersatz\nA-1;Beratung;95,00;19\n");
    const update = options("artikel", { existingArticles: "aktualisieren" });
    expect(await csv.runCsvImport(actor, file, update)).toEqual({ created: 0, updated: 1, duplicates: 0, failed: 0 });
    expect(await sql`select detail, unit, note, arbeitskosten, unit_price from articles where number = 'A-1'`).toEqual([
      { detail: "Bleibt", unit: "Std.", note: "Intern", arbeitskosten: true, unit_price: 9500 },
    ]);
  });

  it("Artikel: lehnt mehrdeutige Artikelnummer im Bestand ab und erkennt Wechsel der Preisart", async () => {
    await sql`insert into articles (number, description, unit, unit_price, tax_rate, price_includes_tax) values
      ('DOPPELT', 'Erster', 'Std.', 1000, 1900, false),
      ('doppelt', 'Zweiter', 'Std.', 2000, 1900, false),
      ('BRUTTO-1', 'Endpreis', 'Stk.', 11900, 1900, false)`;
    const update = options("artikel", { existingArticles: "aktualisieren" });
    const file = bytes(
      ["Artikelnummer;Bezeichnung;Einheit;Bruttopreis;Steuersatz", "DOPPELT;Geändert;Stunde;50,00;19", "BRUTTO-1;Endpreis;Stück;119,00;19"].join("\n"),
    );

    const preview = await csv.previewCsvImport(file, update);
    expect(preview.rows.map((row) => [row.status, row.message])).toEqual([
      ["fehler", "Artikelnummer DOPPELT ist nicht eindeutig"],
      ["geaendert", "Ändert: Preisart"],
    ]);
    expect(await csv.runCsvImport(actor, file, update)).toEqual({ created: 0, updated: 1, duplicates: 0, failed: 1 });
    expect(await sql`select number, unit_price, price_includes_tax from articles order by unit_price`).toEqual([
      { number: "DOPPELT", unit_price: 1000, price_includes_tax: false },
      { number: "doppelt", unit_price: 2000, price_includes_tax: false },
      { number: "BRUTTO-1", unit_price: 11900, price_includes_tax: true },
    ]);
  });

  const ANLAGEN = [
    "Bezeichnung;Art;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Restbuchwert",
    "Pkw;Fahrzeug;15.03.2024;36.000,00;6;25.000,00",
    "Schreibtisch;Büromöbel;01.07.2023;1.300,00;13;1.050,00",
    "Laptop neu;Computer;10.01.2026;1.500,00;;1.500,00",
  ].join("\n");

  it("Anlagen: acht baugleiche Stücke mit eigenen Inventarnummern einmal übernehmen", async () => {
    const kopf = "Bezeichnung;Art;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Restbuchwert;Inventarnummer";
    const stuhl = "Stuhl;Büromöbel;15.03.2024;300,00;13;250,00";
    const nummern = Array.from({ length: 8 }, (_, i) => `INV-${i + 1}`);
    const file = bytes([kopf, ...nummern.map((nummer) => `${stuhl};${nummer}`), `${stuhl}; inv-1 `].join("\n"));
    const config = options("anlagen", { stichtag: "2026-01-01" });

    expect((await csv.previewCsvImport(file, config)).counts).toEqual({ neu: 8, dublette: 1, fehler: 0 });
    expect(await csv.runCsvImport(actor, file, config)).toEqual({ created: 8, duplicates: 1, failed: 0 });
    expect((await sql`select note from assets order by note`).map(({ note }) => note)).toEqual(nummern);

    const ohneNummer = bytes([kopf, `${stuhl};`, `${stuhl}; `].join("\n"));
    expect((await csv.previewCsvImport(file, config)).counts).toEqual({ neu: 0, dublette: 9, fehler: 0 });
    await expect(csv.runCsvImport(actor, file, config)).rejects.toThrow("Alle Zeilen sind Dubletten");
    expect((await csv.previewCsvImport(ohneNummer, config)).counts).toEqual({ neu: 0, dublette: 2, fehler: 0 });
  });

  it.each([true, false])("Anlagen: nummerierte Zeilen haben Vorrang vor gleichartigen Leerzeilen (Leerzeile zuerst: %s)", async (leerZuerst) => {
    const kopf = "Bezeichnung;Art;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Restbuchwert;Inventarnummer";
    const stuhl = "Stuhl;Büromöbel;15.03.2024;300,00;13;250,00";
    const nummeriert = [`${stuhl};INV-1`, `${stuhl};INV-2`];
    const zeilen = leerZuerst ? [`${stuhl};`, ...nummeriert] : [...nummeriert, `${stuhl};`];
    const file = bytes([kopf, ...zeilen].join("\n"));
    const config = options("anlagen", { stichtag: "2026-01-01" });
    const vorschau = await csv.previewCsvImport(file, config);
    expect(vorschau.rows.map((row) => row.status)).toEqual(leerZuerst ? ["dublette", "neu", "neu"] : ["neu", "neu", "dublette"]);
    expect(vorschau.rows[leerZuerst ? 0 : 2]!.message).toContain(`Wie Zeile ${leerZuerst ? 3 : 2}`);
    expect(await csv.runCsvImport(actor, file, config)).toEqual({ created: 2, duplicates: 1, failed: 0 });
  });

  it("Anlagen: Trenner in Bezeichnung und Inventarnummer führen nicht zur gleichen Anlage", async () => {
    const kopf = "Bezeichnung;Art;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Restbuchwert;Inventarnummer";
    const anschaffung = "Büromöbel;15.03.2024;300,00;13;250,00";
    const file = bytes([kopf, `Stuhl;${anschaffung};A · 15.03.2024 · 300,00 € · INV-1`, `Stuhl · 15.03.2024 · 300,00 € · A;${anschaffung};INV-1`].join("\n"));
    const config = options("anlagen", { stichtag: "2026-01-01" });

    expect((await csv.previewCsvImport(file, config)).counts).toEqual({ neu: 2, dublette: 0, fehler: 0 });
    expect(await csv.runCsvImport(actor, file, config)).toEqual({ created: 2, duplicates: 0, failed: 0 });
    expect((await csv.previewCsvImport(file, config)).counts).toEqual({ neu: 0, dublette: 2, fehler: 0 });
  });

  it("Anlagen: ohne Inventarnummer bleiben gleiche Zeilen Dubletten", async () => {
    const kopf = "Bezeichnung;Art;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Restbuchwert";
    const stuhl = "Stuhl;Büromöbel;15.03.2024;300,00;13;250,00";
    const file = bytes([kopf, stuhl, stuhl].join("\n"));
    const config = options("anlagen", { stichtag: "2026-01-01" });
    expect(await csv.runCsvImport(actor, file, config)).toEqual({ created: 1, duplicates: 1, failed: 0 });
    expect((await csv.previewCsvImport(file, config)).counts).toEqual({ neu: 0, dublette: 2, fehler: 0 });
  });

  for (const [kontenrahmen, versteuerung, konto, vortrag] of [
    ["SKR03", "ist", "0320", "9000"],
    ["SKR04", "soll", "0520", "9000"],
  ] as const) {
    it(`Anlagen (${kontenrahmen}, ${versteuerung}): Übernahme zum ersten Tag in Haben ohne Buchung; die Eröffnung entsteht erst mit der AfA`, async () => {
      await company(kontenrahmen, versteuerung);
      const stichtag = { stichtag: "2026-01-01" };
      const preview = await csv.previewCsvImport(bytes(ANLAGEN), options("anlagen", stichtag));
      expect(preview.counts).toEqual({ neu: 2, dublette: 0, fehler: 1 });
      expect(preview.rows[2]!.message).toMatch(/als Beleg mit der Kategorie Anlagegut buchen/);
      expect(await csv.runCsvImport(actor, bytes(ANLAGEN), options("anlagen", stichtag))).toEqual({ created: 2, duplicates: 0, failed: 1 });

      const [pkw] = await sql`select id, account, opening_date::text as opening, opening_book_value, opening_entry_id from assets where name = 'Pkw'`;
      expect({ ...pkw, id: undefined }).toEqual({
        id: undefined,
        account: konto,
        opening: "2026-01-01",
        opening_book_value: 2_500_000,
        opening_entry_id: null,
      });
      expect(await sql`select id from journal_entries`).toHaveLength(0);

      // Wie bei „Anlage übernehmen“: erst die AfA bucht die Eröffnung gegen den Saldenvortrag
      await assets.bookDepreciation(actor, 2026, "2026-12-01");
      const opening = await sql`select l.account, l.debit, l.credit from journal_lines l join journal_entries e on e.id = l.entry_id
        where e.source_id = ${pkw!.id} and e.date = '2026-01-01' order by l.debit desc`;
      expect(opening.map((r) => ({ ...r }))).toEqual([
        { account: konto, debit: 2_500_000, credit: 0 },
        { account: vortrag, debit: 0, credit: 2_500_000 },
      ]);

      // Nach gebuchter AfA 2026 kein erster Tag in Haben mehr in 2026: das änderte ein gebuchtes Jahr
      const later = await csv.previewCsvImport(bytes(ANLAGEN.replace("Pkw", "Pkw 2")), options("anlagen", stichtag));
      expect(later.problem).toBe("Für 2026 ist die AfA schon gebucht; der erste Tag in Haben muss danach liegen, frühestens am 01.01.2027.");
      await expect(csv.runCsvImport(actor, bytes(ANLAGEN.replace("Pkw", "Pkw 2")), options("anlagen", stichtag))).rejects.toThrow("AfA schon gebucht");
    });
  }

  it("Anlagen der GmbH: die Vorschau lehnt die Staffel nach § 7 Abs. 2a EStG ab, nicht erst der Import", async () => {
    await sql`update company set rechtsform = 'gmbh'`;
    const file = [
      "Bezeichnung;Art;Abschreibung;Anschaffungsdatum;Anschaffungskosten;Nutzungsdauer;Restbuchwert",
      "E-Transporter;Fahrzeug;Elektro;01.08.2025;40.000,00;;10.000,00",
      "Drehbank;Sonstige;degressiv;10.04.2024;50.000,00;10;34.000,00",
    ].join("\n");
    const preview = await csv.previewCsvImport(bytes(file), options("anlagen", { stichtag: "2026-01-01" }));
    expect(preview.counts).toEqual({ neu: 1, dublette: 0, fehler: 1 });
    expect(preview.rows[0]!.message).toMatch(/§ 7 Abs. 2a EStG nur im Einzelunternehmen/);
  });

  it("Anlagen: erster Tag in Haben ist Pflicht und ein Monatserster, nicht in einem abgeschlossenen Jahr", async () => {
    await sql`insert into year_closings (year) values (2025)`;
    const preview = await csv.previewCsvImport(bytes(ANLAGEN), options("anlagen", { stichtag: "2025-06-01" }));
    expect(preview.problem).toBe("Das Jahr 2025 ist abgeschlossen; der erste Tag in Haben muss danach liegen.");
    await expect(csv.previewCsvImport(bytes(ANLAGEN), options("anlagen"))).rejects.toThrow("erste Tag in Haben");
    const silvester = await csv.previewCsvImport(bytes(ANLAGEN), options("anlagen", { stichtag: "2024-12-31" }));
    expect(silvester.problem).toBe(
      "Der 31.12.2024 ist der letzte Tag des Jahres: Nimm den 01.01.2025 als ersten Tag in Haben; der Restbuchwert gilt zum Vortag.",
    );
    await expect(csv.runCsvImport(actor, bytes(ANLAGEN), options("anlagen", { stichtag: "2024-12-31" }))).rejects.toThrow("letzte Tag des Jahres");
  });
});
