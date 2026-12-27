import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { altbestandSchreiben, leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Werkzeug beleg (#2657) */
describe.skipIf(!testDatabaseUrl)("MCP: einen Beleg lesen (Postgres)", () => {
  let werkzeuge: typeof import("./belege.ts");
  let documents: typeof import("../belege/documents.ts");
  let eigeneKonten: typeof import("../eigene-konten/index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const link = (path: string) => `https://haben.example${path}`;
  let fileSeq = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    werkzeuge = await import("./belege.ts");
    documents = await import("../belege/documents.ts");
    eigeneKonten = await import("../eigene-konten/index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function reset(kontenrahmen: "SKR03" | "SKR04", kleinunternehmer = false) {
    await leeren(sql)`truncate own_accounts, journal_lines, journal_entries, document_splits, document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, versteuerung, kontenrahmen, kleinunternehmer)
      values (1, 'Testfirma', 'Musterstraße 1', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY', 'ist', ${kontenrahmen}, ${kleinunternehmer})`;
  }

  async function upload() {
    fileSeq++;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, fileSeq % 256, Math.floor(fileSeq / 256), 72]);
    return (await documents.uploadDocument(actor, { bytes, filename: `beleg-${fileSeq}.jpg` })).id;
  }

  type Eingabe = Parameters<typeof documents.updateDocument>[2];
  const felder = (extra: Partial<Eingabe>) =>
    ({
      supplierName: "Bürobedarf Weber",
      supplierUstId: "",
      invoiceNumber: `BW-${fileSeq}`,
      documentDate: "2026-09-15",
      dueDate: null,
      payment: "bank",
      note: "",
      reverseCharge: null,
      currency: "EUR",
      exchangeRate: null,
      amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
      positions: [{ category: "sonstiges", taxRate: 1900, net: 10_000 }],
      vorsteuerAnteil: 10_000,
      ...extra,
    }) as Eingabe;

  for (const [kontenrahmen, eigenes] of [
    ["SKR03", "4999"],
    ["SKR04", "6999"],
  ] as const) {
    it(`${kontenrahmen}: liefert Positionen mit eigenem Konto, Beträge und Vorsteueranteil je Satz, Privatanteil und offene Punkte`, async () => {
      await reset(kontenrahmen);
      const konto = await eigeneKonten.createOwnAccount(actor, { account: eigenes, name: "Cloud-Dienste", parentCategory: "software" });
      const id = await upload();
      await documents.updateDocument(
        actor,
        id,
        felder({
          note: "Toner und Fachbuch",
          dueDate: "2026-09-29",
          amounts: [
            { taxRate: 1900, net: 10_000, tax: 1_900, vorsteuerAnteil: 5_000 },
            { taxRate: 700, net: 5_000, tax: 350 },
          ],
          positions: [
            { category: "software", ownAccountId: konto, taxRate: 1900, net: 8_000, description: "Cloud-Speicher" },
            { category: "privatentnahme", taxRate: 1900, net: 2_000 },
            { category: "sonstiges", taxRate: 700, net: 5_000 },
          ],
        } as Partial<Eingabe>),
      );

      const beleg = await werkzeuge.beleg({ id }, link, "2026-09-20");
      expect(beleg).toMatchObject({
        status: "zu prüfen",
        auslesefehler: null,
        datei: expect.any(String),
        gebuchtAm: null,
        lieferant: "Bürobedarf Weber",
        datum: "2026-09-15",
        faellig: "2026-09-29",
        zahlweg: "bank",
        notiz: "Toner und Fachbuch",
        waehrung: "EUR",
        brutto: 172.5,
        kategorie: null,
        steuersaetze: [
          { satz: 19, netto: 100, steuer: 19, vorsteueranteil: 50 },
          { satz: 7, netto: 50, steuer: 3.5, vorsteueranteil: 100 },
        ],
        privatanteil: { steuersaetze: [{ satz: 19, netto: 20, steuer: 3.8 }] },
        link: `https://haben.example/belege/${id}`,
      });
      expect(beleg.positionen).toEqual([
        { kategorie: "software", eigenesKonto: eigenes, beschreibung: "Cloud-Speicher", satz: 19, vorsteueranteil: 50, netto: 80, steuer: 15.2 },
        { kategorie: "privatentnahme", eigenesKonto: null, beschreibung: null, satz: 19, vorsteueranteil: null, netto: 20, steuer: 3.8 },
        { kategorie: "sonstiges", eigenesKonto: null, beschreibung: null, satz: 7, vorsteueranteil: 100, netto: 50, steuer: 3.5 },
      ]);
      expect(beleg.offenePunkte).toEqual([]);
    });
  }

  it("Abrechnung mit verschiedenen Privatanteilen: nennt sie verschieden, statt den Privatanteil wegzulassen (#3005)", async () => {
    await reset("SKR03");
    const id = await upload();
    // 40 % und 20 % privat, je 100,00 € netto zu 19 %; Kosten 238,00 €, Zahlungen 119,00 €
    const position = (net: number, parentId: number | null = null, business = 0) => ({
      category: parentId ? "privatentnahme" : "miete",
      taxRate: 1900,
      net,
      parentId,
      ...(parentId ? { allocation: { kind: "area", business, total: 10 } } : {}),
    });
    const positions = [position(6_000), position(4_000, 1, 6), position(8_000), position(2_000, 3, 8)];
    const abrechnung = { aufwand: 23_800, zahlungen: [11_900], saldo: 11_900, kostensumme: 23_800, betrag: 11_900 };
    await documents.updateDocument(actor, id, felder({ amounts: [], positions, abrechnung } as unknown as Partial<Eingabe>));
    const beleg = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(beleg.privatanteil).toEqual({ verschieden: true });
    expect(beleg.offenePunkte).toEqual([expect.stringContaining("die Positionen tragen verschiedene")]);
  });

  it("Abrechnung mit einer Entnahme aus v0.19.1: nennt den Privatanteil unklar, solange ihre Steuer nicht stimmt (#3005)", async () => {
    await reset("SKR03");
    const id = await upload();
    // 1.000,00 € netto zu 19 %, 20 % privat, Differenz 119,00 €; die Entnahme trug die Steuer der Differenz (3,80 € statt 38,00 €)
    const positions = [
      { category: "miete", taxRate: 1900, net: 80_000 },
      { category: "privatentnahme", taxRate: 1900, net: 20_000, parentId: 1 },
    ];
    const abrechnung = { aufwand: 119_000, zahlungen: [107_100], saldo: 11_900, kostensumme: 119_000, betrag: 11_900 };
    await documents.updateDocument(actor, id, felder({ amounts: [], positions, abrechnung } as unknown as Partial<Eingabe>));
    await sql`update document_splits set tax = 380 where document_id = ${id} and parent_id is not null`;
    const beleg = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(beleg.privatanteil).toEqual({ unklar: true });
    expect(beleg.offenePunkte).toEqual([expect.stringContaining("Die Steuer der Privatentnahme passt nicht")]);
    // Gebucht nennt er, was in den Büchern steht: 17,63 € + 3,35 € wie in v0.19.1
    await sql`update documents set locked_at = now(), status = 'gebucht' where id = ${id}`;
    const gebucht = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(gebucht.privatanteil).toEqual({ steuersaetze: [{ satz: 19, netto: 17.63, steuer: 3.35 }] });
  });

  it("Altbestand: Privatanteil als Prozent am Beleg, ohne daraus Beträge zu machen", async () => {
    await reset("SKR03");
    const id = await upload();
    await altbestandSchreiben(sql, (tx) => tx`update documents set private_share = 25 where id = ${id}`);
    expect((await werkzeuge.beleg({ id }, link, "2026-09-20")).privatanteil).toEqual({ prozent: 25 });
  });

  // § 19 Abs. 1 UStG: Vor dem Buchen steht am Beleg noch der Standard für den Abzug; maßgeblich ist die Firma wie beim Buchen
  it("Kleinunternehmer: der offene Beleg nennt den Vorsteueranteil, mit dem Haben bucht", async () => {
    await reset("SKR03", true);
    const id = await upload();
    await documents.updateDocument(actor, id, felder({}));
    const beleg = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(beleg).toMatchObject({ status: "zu prüfen", vorsteueranteil: 0, steuersaetze: [{ satz: 19, vorsteueranteil: 0 }] });
  });

  // § 15 Abs. 1a UStG: Die Vorsteuer auf nicht abziehbare Geschenke bucht Haben nie, auch gegen die Angabe am Beleg
  it("Geschenk: der Satz trägt den Vorsteueranteil 0, mit dem Haben bucht", async () => {
    await reset("SKR03");
    const id = await upload();
    await documents.updateDocument(
      actor,
      id,
      felder({
        amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900 }],
        positions: [{ category: "geschenkeNichtAbziehbar", taxRate: 1900, net: 10_000 }],
      } as Partial<Eingabe>),
    );
    const beleg = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(beleg.steuersaetze).toMatchObject([{ satz: 19, vorsteueranteil: 0 }]);
  });

  it("Fremdwährung ohne Kurs: Beträge in der Währung des Belegs, Euro erst mit Kurs", async () => {
    await reset("SKR03");
    const id = await upload();
    await documents.updateDocument(
      actor,
      id,
      felder({
        currency: "USD",
        exchangeRate: null,
        amounts: [{ taxRate: 0, net: 0, tax: 0, originalNet: 10_000, originalTax: 0 }],
        // Bei Fremdwährung stehen die Positionen in der Währung des Belegs
        positions: [
          { category: "sonstiges", taxRate: 0, net: 8_000 },
          { category: "privatentnahme", taxRate: 0, net: 2_000 },
        ],
        vorsteuerAnteil: null,
      } as Partial<Eingabe>),
    );
    const beleg = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(beleg).toMatchObject({ waehrung: "USD", netto: null, steuer: null, brutto: null });
    expect(beleg.steuersaetze).toEqual([{ satz: 0, netto: null, steuer: null, vorsteueranteil: 100, nettoWaehrung: 100, steuerWaehrung: 0 }]);
    expect(beleg.positionen).toEqual([
      expect.objectContaining({ kategorie: "sonstiges", netto: null, steuer: null, nettoWaehrung: 80 }),
      expect.objectContaining({ kategorie: "privatentnahme", netto: null, steuer: null, nettoWaehrung: 20 }),
    ]);
    expect(beleg.privatanteil).toEqual({ steuersaetze: [{ satz: 0, netto: null, steuer: null }] });
  });

  it("Euro: keine Beträge in Belegwährung; belege nennt die ID, die beleg erwartet", async () => {
    await reset("SKR03");
    const id = await upload();
    await documents.updateDocument(
      actor,
      id,
      felder({ amounts: [{ taxRate: 1900, net: 10_000, tax: 1_900, originalNet: 10_000, originalTax: 1_900 }] } as Partial<Eingabe>),
    );
    expect((await werkzeuge.beleg({ id }, link, "2026-09-20")).steuersaetze[0]).not.toHaveProperty("nettoWaehrung");
    expect((await werkzeuge.belege({ status: "alle", limit: 10, offset: 0 }, link)).belege).toEqual([expect.objectContaining({ id })]);
  });

  it("erfindet nichts: Felder, die am Beleg fehlen, sind null", async () => {
    await reset("SKR03");
    const beleg = await werkzeuge.beleg({ id: await upload() }, link, "2026-09-20");
    expect(beleg).toMatchObject({ lieferant: null, rechnungsnummer: null, datum: null, faellig: null, brutto: null, kategorie: null, privatanteil: null });
    expect(beleg.positionen).toEqual([]);
    expect(beleg.offenePunkte).toEqual(["Lieferant fehlt", "Belegdatum fehlt", "Kategorie fehlt", "Beträge fehlen"]);
  });

  it("ein gebuchter Beleg hat keine offenen Punkte; eine unbekannte ID sagt, dass der Beleg fehlt", async () => {
    await reset("SKR03");
    const id = await upload();
    await documents.updateDocument(actor, id, felder({}));
    await documents.bookDocument(actor, id);
    expect(await werkzeuge.beleg({ id }, link, "2026-09-20")).toMatchObject({
      status: "gebucht",
      gebuchtAm: expect.any(String),
      offenePunkte: [],
      privatanteil: null,
    });
    await expect(werkzeuge.beleg({ id: crypto.randomUUID() }, link, "2026-09-20")).rejects.toThrow("Beleg nicht gefunden.");
  });

  it("ein gebuchter Beleg behält seinen Vorsteueranteil, auch wenn die Firma später Kleinunternehmer wird", async () => {
    await reset("SKR03");
    const id = await upload();
    await documents.updateDocument(actor, id, felder({ documentDate: "2025-11-15", vorsteuerAnteil: null }));
    await documents.bookDocument(actor, id);
    await sql`update company set kleinunternehmer = true`;
    const beleg = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(beleg.vorsteueranteil).toBe(100);
    expect(beleg.steuersaetze).toMatchObject([{ satz: 19, vorsteueranteil: 100 }]);
  });

  it("storniert und neu erfasst: beleg nennt Status, Stornodatum und beide Verweise", async () => {
    await reset("SKR03");
    const id = await upload();
    await documents.updateDocument(actor, id, felder({}));
    await documents.bookDocument(actor, id);
    const belege = await import("../belege/index.ts");
    await belege.cancelDocument(actor, id, { reason: "Test", allocationIds: [] }, "2026-09-20");
    const neu = await belege.reenterDocument(actor, id);
    expect(await werkzeuge.beleg({ id }, link, "2026-09-20")).toMatchObject({
      status: "storniert",
      storniertAm: "2026-09-15",
      offenePunkte: [],
      ersetztDurch: neu,
      ersetzt: null,
    });
    expect(await werkzeuge.beleg({ id: neu }, link, "2026-09-20")).toMatchObject({ status: "zu prüfen", ersetzt: id, ersetztDurch: null });
  });

  it("verschiedene Betriebe je Steuersatz: gebucht bleibt vorsteueranteil am Beleg null", async () => {
    await reset("SKR03");
    const kostenstellen = await import("../kostenstellen/index.ts");
    await kostenstellen.setBetriebe(actor, true);
    const [pv] = await kostenstellen.listBetriebe();
    const lehre = await kostenstellen.createBetrieb(actor, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig", ohneVorsteuerabzug: true });
    const pvKost = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "PV1", name: "Photovoltaik", betriebId: pv!.id });
    const lehreKost = await kostenstellen.createCostCenter(actor, { dimension: "kost1", code: "LEHRE", name: "Lehrtätigkeit", betriebId: lehre });
    const id = await upload();
    await documents.updateDocument(
      actor,
      id,
      felder({
        vorsteuerAnteil: null,
        amounts: [
          { taxRate: 1900, net: 4_000, tax: 760 },
          { taxRate: 700, net: 2_000, tax: 140 },
        ],
        positions: [
          { category: "buero", kost1Id: pvKost, taxRate: 1900, net: 4_000 },
          { category: "literatur", kost1Id: lehreKost, taxRate: 700, net: 2_000 },
        ],
      }),
    );
    await documents.bookDocument(actor, id);
    const gelesen = await werkzeuge.beleg({ id }, link, "2026-09-20");
    expect(gelesen.vorsteueranteil).toBeNull();
    expect(gelesen.steuersaetze.map((s) => [s.satz, s.vorsteueranteil])).toEqual([
      [19, 100],
      [7, 0],
    ]);
    expect(gelesen.positionen.map((p) => p.vorsteueranteil)).toEqual([100, 0]);
  });
});
