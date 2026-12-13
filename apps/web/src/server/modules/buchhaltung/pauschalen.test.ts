import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Pauschalen (Postgres)", () => {
  let pauschalen: typeof import("./pauschalen.ts");
  let annual: typeof import("../jahreserklaerung/annual.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  type Zeile = Parameters<typeof pauschalen.tagespauschaleAusschlussAus>[0][number];
  // Die Jahrespauschale kennt die Monate selbst; [1..12] heißt das ganze Jahr
  const alleMonate = Array.from({ length: 12 }, (_, i) => i + 1);
  const today = "2026-10-03";

  beforeAll(async () => {
    sql = await setupTestDb();
    pauschalen = await import("./pauschalen.ts");
    annual = await import("../jahreserklaerung/annual.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate pauschalen, asset_depreciations, assets, allocations, bank_transactions, bank_imports, bank_accounts,
      journal_lines, journal_entries, document_amounts, documents, company cascade`;
    await sql`insert into company (id, name, versteuerung, kontenrahmen, bundesland) values (1, 'Testfirma', 'ist', 'SKR03', 'BW')`;
  });

  const linesOf = async (journalEntryId: string) =>
    (
      await sql`select e.date::text as date, e.locked_at is not null as locked, l.account, l.debit, l.credit from journal_lines l
      join journal_entries e on e.id = l.entry_id where e.id = ${journalEntryId} order by l.debit desc`
    ).map((r) => ({ ...r }));

  // Der einzige Schreibpfad, der einen Geldbetrag ohne Beleg erzeugt, und der einzige mit Jahresbezug: Der Test prüft
  // Betrag, Datum, Konto, Herkunft, die Einmal-je-Jahr-Sperre und dass ein Storno die Sperre wieder öffnet.
  it("bucht die Jahrespauschale Arbeitszimmer am 31.12. auf 4288 mit eigener Herkunft, einmal je Jahr (#2391)", async () => {
    const row = await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: alleMonate }, today);
    expect(row).toMatchObject({ art: "arbeitszimmer", date: "2025-12-31", amount: 126_000 });
    expect(await linesOf(row.journalEntryId!)).toEqual([
      { date: "2025-12-31", locked: true, account: "4288", debit: 126_000, credit: 0 },
      { date: "2025-12-31", locked: true, account: "1890", debit: 0, credit: 126_000 },
    ]);
    // Herkunft: Ohne sie böge kontenaenderungen.ts die Buchung auf 4287 um und sie landete in der Tagespauschale
    const [eintrag] = await sql`select source_type from journal_entries where id = ${row.journalEntryId}`;
    expect(eintrag!.source_type).toBe("pauschaleArbeitszimmer");

    // Elf Monate mit Mittelpunkt: 105 € weniger
    await pauschalen.reversePauschale(actor, row.id);
    const elf = await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: alleMonate.slice(0, 11) }, today);
    expect(elf.amount).toBe(115_500);

    // Einmal je Jahr, und nach dem Storno wieder
    await expect(pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: alleMonate }, today)).rejects.toThrow(/schon gebucht/);
    await pauschalen.reversePauschale(actor, elf.id);
    const neu = await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: alleMonate }, today);
    expect(neu.amount).toBe(126_000);

    // Vor 2023 gibt es die Pauschale nicht, und vor dem 31.12. des Jahres auch nicht
    await expect(pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2022, monate: alleMonate }, today)).rejects.toThrow(/erst ab 2023/);
    await expect(pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2027, monate: alleMonate }, today)).rejects.toThrow(/ab dem 31\.12\.2027/);
  });

  // Die Gegenbuchung trägt die Herkunft der aufgehobenen Buchung. Mit "pauschale" böge kontenaenderungen.ts sie
  // zu 4287 um: Die EÜR bekäme -1.260 € in E6006405 (ERiC lehnt das Vorzeichen ab), während das Arbeitszimmer in
  // E6003101 stehen bliebe.
  it("nimmt die Herkunft der Jahrespauschale in die Gegenbuchung und in die EÜR zurück (#2391)", async () => {
    const row = await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: alleMonate }, today);
    expect((await annual.euerYear(2025)).figures.arbeitszimmer).toBe(126_000);

    await pauschalen.reversePauschale(actor, row.id);
    const [storno] = await sql`select * from pauschalen where reverses_id = ${row.id}`;
    // Die Herkunft steht an der Gegenbuchung, nicht die Vorgabe "pauschale"
    const [gegen] = await sql`select source_type from journal_entries where id = ${storno!.journal_entry_id}`;
    expect(gegen!.source_type).toBe("pauschaleArbeitszimmer");
    expect(await linesOf(storno!.journal_entry_id)).toEqual([
      { date: "2025-12-31", locked: true, account: "1890", debit: 126_000, credit: 0 },
      { date: "2025-12-31", locked: true, account: "4288", debit: 0, credit: 126_000 },
    ]);

    // Nach dem Storno steht keine der beiden Figuren mehr da; `figures` lässt Nullwerte weg
    const euer = await annual.euerYear(2025);
    expect(euer.figures.arbeitszimmer ?? 0).toBe(0);
    expect(euer.figures.tagespauschale ?? 0).toBe(0);
  });

  // Die Gegenbuchung trägt die Herkunft der aufgehobenen Buchung. Mit „pauschale“ läse die EÜR ihr 4288/6348 als
  // Tagespauschale (kontenaenderungen.ts): Die Jahrespauschale bliebe in E6003101 stehen und die Tagespauschale würde
  // negativ. Von Hand: Tagespauschale März 10 × 6 € = 60 €, Jahrespauschale 12 × 105 € = 1.260 €, nach dem Storno 0 €.
  it.each(["SKR03", "SKR04"] as const)("%s: ein Storno der Jahrespauschale nimmt sie aus E6003101, die Tagespauschale bleibt (#2391)", async (kontenrahmen) => {
    await sql`update company set kontenrahmen = ${kontenrahmen}`;
    await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2025-03", tage: 10 }, today);
    const row = await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: alleMonate }, today);
    await pauschalen.reversePauschale(actor, row.id);
    const [storno] = await sql`select source_type from journal_entries where reverses_id = ${row.journalEntryId}`;
    expect(storno!.source_type).toBe("pauschaleArbeitszimmer");
    const euer = await annual.euerYear(2025);
    expect(euer.figures.arbeitszimmer ?? 0).toBe(0);
    expect(euer.figures.tagespauschale).toBe(6_000);
  });

  // Entscheidung des Maintainers zu #2391: Die Jahrespauschale gibt es erst ab dem 31.12. des Jahres. Vorher steht nicht
  // fest, in welchen Monaten das Arbeitszimmer der Mittelpunkt war (§ 4 Abs. 5 Satz 1 Nr. 6b Satz 4 EStG: Kürzung je
  // vollem Kalendermonat), und gebucht wird sie ohnehin zum 31.12.
  it.each([
    ["SKR03", "4288"],
    ["SKR04", "6348"],
  ] as const)("%s: bucht die Jahrespauschale erst ab dem 31.12. des Jahres, auf %s (#2391)", async (kontenrahmen, konto) => {
    await sql`update company set kontenrahmen = ${kontenrahmen}`;
    await expect(pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2026, monate: alleMonate }, "2026-12-30")).rejects.toThrow(
      "Die Jahrespauschale 2026 kannst du ab dem 31.12.2026 buchen. Erst dann steht fest, in welchen Monaten das Arbeitszimmer der Mittelpunkt deiner Arbeit war.",
    );
    await expect(pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2027, monate: alleMonate }, "2026-12-31")).rejects.toThrow(
      /ab dem 31\.12\.2027/,
    );
    expect(await sql`select 1 from pauschalen`).toHaveLength(0);

    const row = await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2026, monate: alleMonate }, "2026-12-31");
    expect(await linesOf(row.journalEntryId!)).toEqual([
      { date: "2026-12-31", locked: true, account: konto, debit: 126_000, credit: 0 },
      { date: "2026-12-31", locked: true, account: kontenrahmen === "SKR03" ? "1890" : "2180", debit: 0, credit: 126_000 },
    ]);
  });

  // Der Buchungstext steht im Journal, im DATEV-Export und in der Liste: Monatsnamen mit echtem Umlaut
  it("nennt die Monate der Jahrespauschale im Buchungstext mit ihrem Namen (#2391)", async () => {
    const row = await pauschalen.createPauschale(actor, { art: "arbeitszimmer", jahr: 2025, monate: [3, 4] }, today);
    const [eintrag] = await sql`select description from journal_entries where id = ${row.journalEntryId}`;
    expect(eintrag!.description).toBe("Arbeitszimmer 2025: Jahrespauschale, 2 Monate (März, April)");
  });

  // Nr. 6c Satz 3 sagt "soweit": Nur die Monate mit Mittelpunkt nehmen die Tagespauschale heraus. Wer ab Juli den
  // Mittelpunkt hat, verliert die Tagespauschale für Januar bis Juni nicht (BMF 15.8.2023, Rn. 21).
  // Die Rechnung hängt nicht an der Datenbank, deshalb steht sie hier ohne Postgres.
  it("nimmt die Tagespauschale nur für die Monate mit Mittelpunkt aus der Summe (#2391)", () => {
    const zeilen: Zeile[] = [
      { art: "homeoffice" as const, date: "2025-03-31", amount: 6000 as Zeile["amount"], details: { tage: 10 } },
      { art: "homeoffice" as const, date: "2025-09-30", amount: 7200 as Zeile["amount"], details: { tage: 12 } },
    ];
    expect(pauschalen.tagespauschaleAusschlussAus(zeilen)).toEqual({ betrag: 0, monate: [] });

    const mitArbeitszimmer: Zeile[] = [
      ...zeilen,
      {
        art: "arbeitszimmer" as const,
        date: "2025-12-31",
        amount: 63000 as Zeile["amount"],
        details: { jahr: 2025, monate: [7, 8, 9, 10, 11, 12] },
      },
    ];
    // Nur der September liegt in beiden: 72,00 Euro fallen heraus, die 60,00 Euro aus März bleiben
    // Die Liste nennt nur den September, weil nur dort eine Tagespauschale liegt
    expect(pauschalen.tagespauschaleAusschlussAus(mitArbeitszimmer)).toEqual({
      betrag: 7200,
      monate: [9],
    });
  });

  it("rechnet ganzjährig, wenn ein Arbeitszimmer den ganzen Zeitraum abdeckt (#2391)", () => {
    const zeilen: Zeile[] = [
      { art: "homeoffice" as const, date: "2025-03-31", amount: 6000 as Zeile["amount"], details: { tage: 10 } },
      { art: "homeoffice" as const, date: "2025-09-30", amount: 7200 as Zeile["amount"], details: { tage: 12 } },
      {
        art: "arbeitszimmer" as const,
        date: "2025-12-31",
        amount: 126000 as Zeile["amount"],
        details: { jahr: 2025, monate: alleMonate },
      },
    ];
    // Alle zwölf Monate mit Mittelpunkt: März und September fallen zusammen, sonst gibt es keine Tagespauschale
    expect(pauschalen.tagespauschaleAusschlussAus(zeilen)).toEqual({ betrag: 13200, monate: [3, 9] });
  });

  it("lässt ein storniertes Arbeitszimmer nicht im Ausschluss stehen (#2391)", () => {
    // Gebucht und wieder aufgehoben: netto null, also gibt es kein Arbeitszimmer und nichts auszuschließen
    const gebucht = { id: "az-1", art: "arbeitszimmer" as const, date: "2026-12-31", amount: 126000 as never, details: { jahr: 2026, monate: alleMonate } };
    const storno = {
      id: "az-2",
      art: "arbeitszimmer" as const,
      date: "2026-12-31",
      amount: -126000 as never,
      details: { jahr: 2026, monate: alleMonate },
      reversesId: "az-1",
    };
    const september = { art: "homeoffice" as const, date: "2026-09-14", amount: 7200 as never, details: { tage: 12 } };
    expect(pauschalen.tagespauschaleAusschlussAus([gebucht, storno, september])).toEqual({
      betrag: 0,
      monate: [],
    });
  });

  it("nimmt einen Monat aus der Liste, wenn die Gegenzeile ihn leert (#2391)", () => {
    // Nur September gebucht und wieder aufgehoben: der Monat darf nicht in der Liste stehen bleiben, obwohl nichts
    // zu kürzen ist. Der Fall hält Auflösung und Monatsfilter zusammen fest. Die Auflösung allein deckt der Test
    // weiter oben ab (Arbeitszimmer gebucht und storniert), den Filter hier greift er, weil die Monatssumme 0 ist.
    const az = { id: "az-1", art: "arbeitszimmer" as const, date: "2026-12-31", amount: 126000 as never, details: { jahr: 2026, monate: alleMonate } };
    const sept1 = { id: "ho-1", art: "homeoffice" as const, date: "2026-09-14", amount: 7200 as never, details: { tage: 12 } };
    const sept1Storno = { id: "ho-2", art: "homeoffice" as const, date: "2026-09-14", amount: -7200 as never, details: { tage: 12 }, reversesId: "ho-1" };
    expect(pauschalen.tagespauschaleAusschlussAus([az, sept1, sept1Storno])).toEqual({
      betrag: 0,
      monate: [],
    });
  });

  it("verliert bei einer stornierten Tagespauschale nur die verbliebene (#2391)", () => {
    const az = { id: "az-1", art: "arbeitszimmer" as const, date: "2026-12-31", amount: 126000 as never, details: { jahr: 2026, monate: alleMonate } };
    const sept1 = { id: "ho-1", art: "homeoffice" as const, date: "2026-09-14", amount: 7200 as never, details: { tage: 12 } };
    // `reversePauschale` schreibt das Datum der Ausgangszeile, nicht das des Stornotags (pauschalen.ts:280)
    const sept1Storno = { id: "ho-2", art: "homeoffice" as const, date: "2026-09-14", amount: -7200 as never, details: { tage: 12 }, reversesId: "ho-1" };
    const sept2 = { id: "ho-3", art: "homeoffice" as const, date: "2026-09-20", amount: 6000 as never, details: { tage: 10 } };
    expect(pauschalen.tagespauschaleAusschlussAus([az, sept1, sept1Storno, sept2])).toEqual({
      betrag: 6000,
      monate: [9],
    });
  });

  it("bucht Homeoffice-Tage zum Monatsende an Privateinlage", async () => {
    const row = await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-03", tage: 12 }, today);
    expect(row).toMatchObject({ art: "homeoffice", date: "2026-03-31", amount: 7200, details: { tage: 12 } });
    expect(await linesOf(row.journalEntryId)).toEqual([
      { date: "2026-03-31", locked: true, account: "4287", debit: 7200, credit: 0 },
      { date: "2026-03-31", locked: true, account: "1890", debit: 0, credit: 7200 },
    ]);
  });

  it("hält Monats- und Jahresgrenze der Homeoffice-Tage ein", async () => {
    await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-02", tage: 20 }, today);
    await expect(pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-02", tage: 9 }, today)).rejects.toThrow(/nur 28 Tage/);
    for (const month of ["01", "03", "04", "05", "06", "07", "08", "09"]) {
      await pauschalen.createPauschale(actor, { art: "homeoffice", month: `2026-${month}`, tage: 23 }, today);
    }
    // 20 + 8 × 23 = 204 Tage; 7 weitere wären 211
    await expect(pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-10", tage: 7 }, today)).rejects.toThrow(/höchstens 210 Tage/);
    await expect(pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-11", tage: 1 }, today)).rejects.toThrow(/Zukunft/);
    await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-10", tage: 6 }, today);
    const list = await pauschalen.listPauschalen(2026);
    expect(list.homeoffice).toEqual({ tage: 210, maxTage: 210, proTag: 600 });
    expect(list.totals.homeoffice).toBe(126_000);
    await expect(pauschalen.createPauschale(actor, { art: "homeoffice", month: "2019-05", tage: 1 }, today)).rejects.toThrow(/erst ab 2020/);
  });

  it("liest frühere Verpflegungsbuchungen mit Mahlzeiten und prüft deren Form", async () => {
    const row = await pauschalen.createPauschale(actor, { art: "verpflegung", date: "2026-04-15", description: "Termin", tag: "ganztag" }, today);
    const insert = (details: object) =>
      sql`insert into pauschalen (art, date, description, details, amount, journal_entry_id)
          values ('verpflegung', '2026-04-14', 'Altbestand', ${JSON.stringify(details)}::jsonb, 1400, ${row.journalEntryId}) returning id`;
    const alt = { tag: "ganztag", fruehstueck: true, mittag: false, abend: false };
    const [buchung] = await insert(alt);
    expect((await pauschalen.listPauschalen(2026)).entries.find((p) => p.id === buchung!.id)?.details).toEqual(alt);
    await insert({ ...alt, mittag: "nein" });
    await expect(pauschalen.listPauschalen(2026)).rejects.toThrow();
  });

  it("rechnet Fahrten hin und zurück und kürzt Unternehmerverpflegung nicht um gestellte Mahlzeiten", async () => {
    const fahrt = await pauschalen.createPauschale(
      actor,
      { art: "fahrt", date: "2026-04-14", description: "Workshop Kunde, Karlsruhe", km: 42.5, fahrzeug: "pkw", hinUndZurueck: true },
      today,
    );
    expect(fahrt.amount).toBe(2550);
    expect((await linesOf(fahrt.journalEntryId)).map((l) => l.account)).toEqual(["4673", "1890"]);
    // Satz und Rechtsstand bleiben an der Buchung (#2359)
    expect(fahrt.details).toEqual({ km: 42.5, fahrzeug: "pkw", hinUndZurueck: true, satz: 30, stand: "brkg" });
    // Eine Fahrzeugart, die das Kilometergeld des Landes nicht kennt, wird nicht gebucht, auch nicht mit einem deutschen Ersatzsatz
    await expect(
      pauschalen.createPauschale(actor, { art: "fahrt", date: "2026-04-14", description: "Kunde", km: 10, fahrzeug: "fahrrad", hinUndZurueck: false }, today),
    ).rejects.toThrow(/keinen Kilometersatz/);

    const verpflegung = await pauschalen.createPauschale(
      actor,
      { art: "verpflegung", date: "2026-04-15", description: "Kundenprojekt München", tag: "ganztag", ...{ fruehstueck: true } },
      today,
    );
    expect(verpflegung.amount).toBe(2800);
    const abreise = await pauschalen.createPauschale(
      actor,
      { art: "verpflegung", date: "2026-04-16", description: "München", tag: "abreise", ...{ mittag: true, abend: true } },
      today,
    );
    expect(abreise.amount).toBe(1400);
  });

  // #676: Sätze aus dem BMF-Schreiben des Jahres; Beispiel und Beträge aus dem Schreiben vom 5. Dezember 2025 (BStBl I 2025 S. 2078)
  it.each([
    { kontenrahmen: "SKR04", versteuerung: "ist", aufwand: "6674", einlage: "2180" },
    { kontenrahmen: "SKR03", versteuerung: "soll", aufwand: "4674", einlage: "1890" },
  ])(
    "bucht den ungekürzten Unternehmersatz auch bei Kundenfrühstück ($kontenrahmen/$versteuerung)",
    async ({ kontenrahmen, versteuerung, aufwand, einlage }) => {
      await sql`update company set kontenrahmen = ${kontenrahmen}, versteuerung = ${versteuerung}`;
      // Anreisetag Kopenhagen: 50 €, keine Arbeitnehmerkürzung (BMF 23.12.2014, Rn. 12).
      const anreise = await pauschalen.createPauschale(
        actor,
        { art: "verpflegung", date: "2026-04-20", description: "Workshop, Kopenhagen", tag: "anreise", ausland: "Dänemark", ...{ fruehstueck: true } },
        today,
      );
      expect(anreise.amount).toBe(5000);
      expect(anreise.details).toMatchObject({ tag: "anreise", ausland: "Dänemark", quelle: expect.stringContaining("5. Dezember 2025") });
      expect((await linesOf(anreise.journalEntryId)).map((l) => [l.account, l.debit, l.credit])).toEqual([
        [aufwand, 5000, 0],
        [einlage, 0, 5000],
      ]);
      const steuer = await sql`select count(*)::int as n from journal_lines where entry_id = ${anreise.journalEntryId} and tax_code is not null`;
      expect(steuer[0]!.n).toBe(0);
      const bern = await pauschalen.createPauschale(
        actor,
        // BMF 23.12.2014 Rn. 12 (EStH 2025, Anhang 16 XVII): kostenloses Kundenfrühstück kürzt die Pauschale des Unternehmers nicht.
        { art: "verpflegung", date: "2026-04-21", description: "Workshop", tag: "ganztag", ausland: "Schweiz – Bern", ...{ fruehstueck: true } },
        today,
      );
      expect(bern.amount).toBe(8200);
      expect(bern.details).not.toHaveProperty("fruehstueck");
      expect((await linesOf(bern.journalEntryId)).map((l) => [l.account, l.debit, l.credit])).toEqual([
        [aufwand, 8200, 0],
        [einlage, 0, 8200],
      ]);
      expect(await sql`select description from journal_entries where id = ${bern.journalEntryId}`).toEqual([
        { description: "Verpflegung Workshop: Voller Tag (24 Stunden unterwegs), Schweiz – Bern" },
      ]);
      // Ein Ort, den das Schreiben des Jahres nicht nennt, und ein Jahr ohne Schreiben in Haben werden nicht gebucht
      await expect(
        pauschalen.createPauschale(actor, { art: "verpflegung", date: "2026-04-22", description: "Kunde", tag: "ganztag", ausland: "China – Chengdu" }, today),
      ).rejects.toThrow(/keinen Satz aus dem BMF-Schreiben/);
      await expect(
        pauschalen.createPauschale(actor, { art: "verpflegung", date: "2019-04-22", description: "Kunde", tag: "ganztag", ausland: "Dänemark" }, today),
      ).rejects.toThrow(/2019 keinen Satz/);
      expect((await pauschalen.listPauschalen(2026)).auslandsorte).toContainEqual({ name: "Schweiz – Genf", gross: 7000, klein: 4700 });
    },
  );

  it.each([
    { ausland: "Mikronesien", amount: 4100 },
    { ausland: "Grenada", amount: 6600 },
  ])("bucht den im BMF-Fließtext zugeordneten Satz für $ausland", async ({ ausland, amount }) => {
    const row = await pauschalen.createPauschale(
      actor,
      { art: "verpflegung", date: "2026-04-20", description: "Kundenprojekt", tag: "ganztag", ausland },
      today,
    );
    expect(row.amount).toBe(amount);
    expect(row.details).toMatchObject({ ausland });
  });

  it("storniert per Gegenzeile und Gegenbuchung, nur einmal", async () => {
    const row = await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-05", tage: 10 }, today);
    await pauschalen.reversePauschale(actor, row.id);
    await expect(pauschalen.reversePauschale(actor, row.id)).rejects.toThrow(/bereits storniert/);

    const [reversal] = await sql`select * from pauschalen where reverses_id = ${row.id}`;
    expect(reversal).toMatchObject({ amount: -6000, date: "2026-05-31" });
    expect(await linesOf(reversal!.journal_entry_id)).toEqual([
      { date: "2026-05-31", locked: true, account: "1890", debit: 6000, credit: 0 },
      { date: "2026-05-31", locked: true, account: "4287", debit: 0, credit: 6000 },
    ]);
    await expect(pauschalen.reversePauschale(actor, reversal!.id)).rejects.toThrow(/nicht gefunden/);

    const list = await pauschalen.listPauschalen(2026);
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]).toMatchObject({ id: row.id, storniert: true });
    expect(list.homeoffice.tage).toBe(0);
    expect(list.totals.homeoffice).toBe(0);
    // Die stornierten Tage sind wieder frei
    await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-05", tage: 31 }, today);
  });

  it("ist nur anzuhängen", async () => {
    const row = await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-01", tage: 3 }, today);
    await expect(sql`update pauschalen set amount = 1 where id = ${row.id}`).rejects.toThrow();
    await expect(sql`delete from pauschalen where id = ${row.id}`).rejects.toThrow();
  });

  it("landet in den Zeilen der Anlage EÜR und als Einlage", async () => {
    await pauschalen.createPauschale(actor, { art: "homeoffice", month: "2026-03", tage: 10 }, today);
    await pauschalen.createPauschale(actor, { art: "fahrt", date: "2026-03-10", description: "Kunde", km: 100, fahrzeug: "pkw", hinUndZurueck: false }, today);
    await pauschalen.createPauschale(actor, { art: "verpflegung", date: "2026-03-10", description: "Kunde", tag: "eintaegig" }, today);
    const storno = await pauschalen.createPauschale(actor, { art: "verpflegung", date: "2026-03-11", description: "Kunde", tag: "eintaegig" }, today);
    await pauschalen.reversePauschale(actor, storno.id);

    const euer = await annual.euerYear(2026);
    expect(euer.figures).toMatchObject({ tagespauschale: 6000, fahrtNutzungseinlage: 3000, verpflegung: 1400, einlagen: 10_400 });
    expect(euer.ausgaben).toBe(10_400);
    expect(euer.gewinn).toBe(-10_400);
  });

  // Wege Wohnung–Betriebsstätte (#895): Entfernungspauschale, § 4 Abs. 5 Satz 1 Nr. 6 Satz 2 i. V. m. § 9 Abs. 1 Satz 3 Nr. 4 EStG
  const wege = (month: string, tage: number, km: number, betriebsstaette = "Praxis Musterstadt") => ({
    art: "entfernung" as const,
    month,
    tage,
    km,
    betriebsstaette,
  });

  it("bucht die Entfernungspauschale eines Monats auf 4678 (SKR03) an Privateinlage", async () => {
    const row = await pauschalen.createPauschale(actor, wege("2026-03", 15, 12), today);
    // 15 Tage × 12 km × 0,38 € (ab 2026 vom ersten Kilometer)
    expect(row).toMatchObject({
      art: "entfernung",
      date: "2026-03-31",
      amount: 6840,
      description: "Praxis Musterstadt",
      details: { tage: 15, km: 12, betriebsstaette: "Praxis Musterstadt" },
    });
    expect(await linesOf(row.journalEntryId)).toEqual([
      { date: "2026-03-31", locked: true, account: "4678", debit: 6840, credit: 0 },
      { date: "2026-03-31", locked: true, account: "1890", debit: 0, credit: 6840 },
    ]);
  });

  it("bucht dieselbe Pauschale in SKR04 auf 6688 und bei Soll-Versteuerung ohne Umsatzsteuer, 2025 mit 0,30 € bis 20 km", async () => {
    await sql`update company set kontenrahmen = 'SKR04', versteuerung = 'soll' where id = 1`;
    const row = await pauschalen.createPauschale(actor, wege("2025-06", 10, 25), today);
    // 10 Tage × (20 km × 0,30 € + 5 km × 0,38 €)
    expect(row.amount).toBe(7900);
    expect(await linesOf(row.journalEntryId)).toEqual([
      { date: "2025-06-30", locked: true, account: "6688", debit: 7900, credit: 0 },
      { date: "2025-06-30", locked: true, account: "2180", debit: 0, credit: 7900 },
    ]);
    const steuer = await sql`select count(*)::int as n from journal_lines where entry_id = ${row.journalEntryId} and tax_code is not null`;
    expect(steuer[0]!.n).toBe(0);

    // Fahrt in SKR04 und Soll: Betrag wie in SKR03, Konto 6673 an Privateinlage (#2359)
    const fahrt = await pauschalen.createPauschale(
      actor,
      { art: "fahrt", date: "2025-06-12", description: "Kunde", km: 12.34, fahrzeug: "andere", hinUndZurueck: false },
      today,
    );
    expect(fahrt.amount).toBe(246);
    expect(fahrt.details).toEqual({ km: 12.3, fahrzeug: "andere", hinUndZurueck: false, satz: 20, stand: "brkg" });
    expect(await linesOf(fahrt.journalEntryId)).toEqual([
      { date: "2025-06-12", locked: true, account: "6673", debit: 246, credit: 0 },
      { date: "2025-06-12", locked: true, account: "2180", debit: 0, credit: 246 },
    ]);
  });

  it("schreibt den Buchungstext einer Fahrt wie bisher: gefahrene Strecke auf eine Nachkommastelle und Fahrzeug (#2359)", async () => {
    const buchungstext = async (km: number, fahrzeug: string, hinUndZurueck: boolean) => {
      const row = await pauschalen.createPauschale(actor, { art: "fahrt", date: "2026-04-14", description: "Kunde", km, fahrzeug, hinUndZurueck }, today);
      return (await sql`select description from journal_entries where id = ${row.journalEntryId}`)[0]!.description;
    };
    // 42,5 km hin und zurück: 85 km; 12,35 km werden 12,4 km, hin und zurück 24,8 km; 12,34 km werden 12,3 km
    expect(await buchungstext(42.5, "pkw", true)).toBe("Fahrt Kunde: 85 km Auto");
    expect(await buchungstext(12.35, "pkw", true)).toBe("Fahrt Kunde: 24,8 km Auto");
    expect(await buchungstext(12.34, "andere", false)).toBe("Fahrt Kunde: 12,3 km Motorrad, Roller oder Moped");
  });

  it("rechnet nur volle Kilometer und hält die Tage des Monats ein", async () => {
    const row = await pauschalen.createPauschale(actor, wege("2026-02", 20, 12.9), today);
    expect(row.amount).toBe(20 * 12 * 38);
    expect(row.details).toMatchObject({ km: 12 });
    await expect(pauschalen.createPauschale(actor, wege("2026-02", 9, 12), today)).rejects.toThrow(/nur 28 Tage/);
    await pauschalen.createPauschale(actor, wege("2026-02", 8, 5, "Lager Nordstadt"), today);
    await expect(pauschalen.createPauschale(actor, wege("2026-11", 1, 12), today)).rejects.toThrow(/Zukunft/);
  });

  it("lehnt leere Angaben ab: keine Tage, unter einem Kilometer, keine Betriebsstätte", async () => {
    await expect(pauschalen.createPauschale(actor, wege("2026-03", 0, 12), today)).rejects.toThrow(/Mindestens ein Tag/);
    await expect(pauschalen.createPauschale(actor, wege("2026-03", 5, 0.5), today)).rejects.toThrow(/Mindestens ein voller Kilometer/);
    await expect(pauschalen.createPauschale(actor, wege("2026-03", 5, 12, "  "), today)).rejects.toThrow(/Betriebsstätte fehlt/);
    expect((await pauschalen.listPauschalen(2026)).entries).toHaveLength(0);
  });

  it("storniert die Entfernungspauschale und gibt die Tage des Monats wieder frei", async () => {
    const row = await pauschalen.createPauschale(actor, wege("2026-05", 31, 12), today);
    await pauschalen.reversePauschale(actor, row.id);
    const [reversal] = await sql`select * from pauschalen where reverses_id = ${row.id}`;
    expect(reversal).toMatchObject({ amount: -(31 * 12 * 38), date: "2026-05-31" });
    expect(await linesOf(reversal!.journal_entry_id)).toEqual([
      { date: "2026-05-31", locked: true, account: "1890", debit: 14_136, credit: 0 },
      { date: "2026-05-31", locked: true, account: "4678", debit: 0, credit: 14_136 },
    ]);
    expect((await pauschalen.listPauschalen(2026)).totals.entfernung).toBe(0);
    await pauschalen.createPauschale(actor, wege("2026-05", 31, 12), today);
  });

  it("weist die Entfernungspauschale in eigener Zeile der Anlage EÜR aus, nicht als Nutzungseinlage der Fahrten", async () => {
    await pauschalen.createPauschale(actor, wege("2026-03", 15, 12), today);
    await pauschalen.createPauschale(actor, { art: "fahrt", date: "2026-03-10", description: "Kunde", km: 100, fahrzeug: "pkw", hinUndZurueck: false }, today);

    const euer = await annual.euerYear(2026);
    expect(euer.figures).toMatchObject({ entfernungspauschale: 6840, fahrtNutzungseinlage: 3000, einlagen: 9840 });
    expect(euer.ausgaben).toBe(9840);
    expect(euer.gewinn).toBe(-9840);
  });
});
