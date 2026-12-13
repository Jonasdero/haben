import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { EricGeprueftClient } from "../../test-eric.ts";

/*
 * Körperschaft- und Gewerbesteuererklärung einer GmbH aus den Buchungen: Angaben, Prüfen mit ERiC (wenn vorhanden,
 * test-eric.ts), Protokoll, echt erst nach dem Abschluss des Jahres und nur einmal.
 */
describe.skipIf(!testDatabaseUrl)("Erklärungen der GmbH (Postgres)", () => {
  let sql: postgres.Sql;
  let erklaerung: typeof import("./kapg-erklaerung.ts");
  let kst: typeof import("../koerperschaft/koerperschaft.ts");
  let ledger: typeof import("../buchhaltung/ledger.ts");
  let abschluss: typeof import("../jahresabschluss/abschluss.ts");
  let crypto: typeof import("../../crypto.ts");
  const actor = "test-user";
  const today = "2026-02-10";

  beforeAll(async () => {
    sql = await setupTestDb();
    erklaerung = await import("./kapg-erklaerung.ts");
    kst = await import("../koerperschaft/koerperschaft.ts");
    ledger = await import("../buchhaltung/ledger.ts");
    abschluss = await import("../jahresabschluss/abschluss.ts");
    crypto = await import("../../crypto.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function setup(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll") {
    await leeren(sql)`truncate journal_lines, journal_entries, document_amounts, documents, asset_depreciations, assets, iab_abzuege, corporate_tax_inputs,
      elster_certificates, company cascade`;
    await sql.begin(async (tx) => {
      for (const table of ["year_closings", "annual_submissions"]) {
        await tx.unsafe(`alter table ${table} disable trigger ${table}_append_only`);
        await tx.unsafe(`delete from ${table}`);
        await tx.unsafe(`alter table ${table} enable trigger ${table}_append_only`);
      }
    });
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform, taetigkeit)
      values (1, 'Nordlicht GmbH', 'Hafenallee 3', '93047', 'Regensburg', 'rechnung@example.com', '198/113/10010', 'BY',
              ${kontenrahmen}, ${versteuerung}, 'gmbh', 'Entwicklung von Software')`;
  }

  async function book(date: string, lines: [string, number, number][]) {
    const { withActor } = await import("../../db/actor.ts");
    return withActor(actor, async (tx) =>
      ledger.post(tx, await ledger.openBooks(tx), {
        date,
        description: "Test",
        sourceType: "document",
        sourceId: globalThis.crypto.randomUUID(),
        lines: lines.map(([account, debit, credit]) => ({ account, debit, credit, taxCode: null })),
      }),
    );
  }

  const anteilseigner = {
    name: "Erika Gesellschafter",
    strasse: "Hafenallee 3",
    plzOrt: "93047 Regensburg",
    idnr: "86095742719",
    beteiligung: 2_500_000,
    anteil: 10_000,
    geaendert: false,
  };

  it.each(["gmbh", "ug"] as const)(
    "uebernimmt den IAB bei %s in KSt und GewSt",
    async (rechtsform) => {
      await setup("SKR03", "soll");
      await sql`update company set rechtsform = ${rechtsform}`;
      await book("2025-03-01", [
        ["1200", 4_000_000, 0],
        ["8400", 0, 4_000_000],
      ]);
      const { iabErfassen, iabRestZuruecknehmen } = await import("../buchhaltung/iab.ts");
      const abzug = await iabErfassen(actor, {
        art: "neu",
        jahr: 2025,
        betrag: 500_000,
        kosten: 1_000_000,
        gewinn: 4_000_000,
        bestandVollstaendig: true,
      });
      await kst.saveKapgAngaben(actor, 2025, { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 });
      await kst.saveKapgErklaerungAngaben(actor, 2025, { anteilseigner: [anteilseigner] });
      for (const form of ["kst", "gewst"] as const) {
        const result = await erklaerung.submitKapg(actor, form, 2025, new EricGeprueftClient(), { kind: "validate", today });
        expect(result.ok).toBe(true);
      }
      const protokoll = await sql`select form, request_xml from annual_submissions`;
      expect(protokoll.find((row) => row.form === "kst")?.request_xml).toContain("<E8002602>5000</E8002602>");
      expect(protokoll.find((row) => row.form === "gewst")?.request_xml).toContain("<E4001703>35000</E4001703>");
      await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml)
        select form, year, 'send', ok, code, message, figures, request_xml, response_xml, server_response_xml
        from annual_submissions where kind = 'validate'`;
      const options = { kind: "validate" as const, today, berichtigung: true };
      await expect(erklaerung.submitKapg(actor, "kst", 2025, new EricGeprueftClient(), options)).rejects.toThrow(/keine Änderung durch IAB oder Sonder-AfA/);
      await iabRestZuruecknehmen(actor, abzug.id);
      for (const form of ["kst", "gewst"] as const) {
        expect((await erklaerung.submitKapg(actor, form, 2025, new EricGeprueftClient(), options)).ok).toBe(true);
      }
      const berichtigungen = await sql`select form, request_xml from annual_submissions where corrects_id is not null`;
      expect(berichtigungen.find((row) => row.form === "kst")?.request_xml).not.toContain("<E8002602>");
      expect(berichtigungen.find((row) => row.form === "gewst")?.request_xml).toContain("<E4001703>40000</E4001703>");
    },
    30_000,
  );

  it("übernimmt Sonder-AfA in die Steuerberechnung und in beide Erklärungen", async () => {
    await setup("SKR03", "soll");
    await book("2025-03-01", [
      ["1200", 4_000_000, 0],
      ["8400", 0, 4_000_000],
    ]);
    const [anlage] = await sql<{ id: string }[]>`insert into assets (name, kind, method, account, acquisition_date, cost, useful_life_months)
      values ('Maschine', 'sonstiges', 'linear', '0490', '2025-01-01', 1000000, 120) returning id`;
    const { updateAsset, bookDepreciation } = await import("../buchhaltung/assets.ts");
    await updateAsset(actor, anlage!.id, { name: "Maschine", specialDepreciation: [{ year: 2025, amount: 200_000 }] });
    await bookDepreciation(actor, 2025, today);
    await kst.saveKapgAngaben(actor, 2025, { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 });
    await kst.saveKapgErklaerungAngaben(actor, 2025, { anteilseigner: [anteilseigner] });
    expect((await kst.kapgSteuernJahr(2025))?.steuern).toMatchObject({ zvE: 3_700_000, gewerbeertrag: 3_700_000 });
    for (const form of ["kst", "gewst"] as const) {
      expect((await erklaerung.submitKapg(actor, form, 2025, new EricGeprueftClient(), { kind: "validate", today })).ok).toBe(true);
    }
    const protokoll = await sql`select form, request_xml from annual_submissions`;
    expect(protokoll.find((row) => row.form === "kst")?.request_xml).toContain("<E8002001>37000</E8002001>");
    expect(protokoll.find((row) => row.form === "gewst")?.request_xml).toContain("<E4001703>37000</E4001703>");
  });

  describe.each([
    [
      "SKR03",
      {
        bank: "1200",
        erloes: "8400",
        ust: "1776",
        miete: "4210",
        mieteGesellschafter: "4222",
        elektro: "4575",
        kontokorrent: "2118",
        darlehenGesellschafter: "2114",
        renten: "2127",
        beteiligung: "2493",
        bewirtung: "4650",
      },
    ],
    [
      "SKR04",
      {
        bank: "1800",
        erloes: "4400",
        ust: "3806",
        miete: "6310",
        mieteGesellschafter: "6313",
        elektro: "6565",
        kontokorrent: "7318",
        darlehenGesellschafter: "7316",
        renten: "7327",
        beteiligung: "7399",
        bewirtung: "6640",
      },
    ],
  ] as const)("%s", (kontenrahmen, k) => {
    it.each([120_000, -120_000])("übernimmt den Anteil stiller Gesellschafter mit Vorzeichen (%i Cent) in Zeile 52", async (betrag) => {
      await setup(kontenrahmen, "soll");
      await book("2025-03-01", [
        [k.miete, 300_000, 0],
        [k.bank, 0, 300_000],
      ]);
      const soll = Math.max(0, betrag);
      const haben = Math.max(0, -betrag);
      await book("2025-06-01", [
        [k.beteiligung, soll, haben],
        [k.bank, haben, soll],
      ]);
      await kst.saveKapgAngaben(actor, 2025, { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 });
      const result = await erklaerung.submitKapg(actor, "gewst", 2025, new EricGeprueftClient(), { kind: "validate", today });
      expect(result.ok).toBe(true);
      const [row] = await sql`select request_xml from annual_submissions where form = 'gewst'`;
      expect(row!.request_xml).toContain(`<E4003407>${betrag / 100}</E4003407>`);
    });

    it("weist gewinnmindernd gebuchte Umsatzsteuerzinsen bei den Entgelten für Schulden aus", async () => {
      await setup(kontenrahmen, "soll");
      const { withActor } = await import("../../db/actor.ts");
      const { steuerbuchung } = await import("../bank/steuerzahlung.ts");
      const datum = "2025-07-01";
      const zinsteil = await withActor(actor, (tx) =>
        steuerbuchung(
          tx,
          { kontenrahmen, rechtsform: "gmbh" },
          { bookingDate: datum, counterpartyName: "Finanzamt", purpose: null },
          { art: "ust", jahr: 2024, posten: "zinsen233a" },
          -80_000,
        ),
      );
      await book(
        datum,
        zinsteil.lines.map(({ account, debit, credit }) => [account, debit, credit]),
      );
      await kst.saveKapgAngaben(actor, 2025, { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 });

      const client = new EricGeprueftClient();
      expect((await erklaerung.submitKapg(actor, "gewst", 2025, client, { kind: "validate", today })).ok).toBe(true);
      const [submission] = await sql`select request_xml from annual_submissions where form = 'gewst'`;
      expect(submission?.request_xml).toContain("<E4003202>800</E4003202>");
    });

    // Entscheidung des Maintainers zu #2100: In ein abgeschlossenes Jahr lässt sich nichts mehr buchen, korrigieren geht nicht mehr
    it("Bilanzfehler sperren die Erklärung nur, solange das Jahr offen ist", async () => {
      await setup(kontenrahmen, "soll");
      await book("2025-01-01", [
        [k.bank, 100_000, 0],
        ["9000", 0, 100_000],
      ]);
      await book("2025-03-01", [
        [k.miete, 30_000, 0],
        [k.bank, 0, 30_000],
      ]);
      await kst.saveKapgAngaben(actor, 2025, { hebesatz: 400, verlustvortragKst: 0, verlustvortragGewst: 0 });
      const pruefen = () => erklaerung.submitKapg(actor, "gewst", 2025, new EricGeprueftClient(), { kind: "validate", today });
      await expect(pruefen()).rejects.toThrow(/9000.*nicht ausgeglichen/);
      // Vor dem Update ließ der Abschluss den offenen Vortrag als Hinweis zu
      await sql.begin(async (tx) => {
        await tx`select set_config('haben.actor', ${actor}, true)`;
        await tx`insert into year_closings (year) values (2025)`;
      });
      expect((await pruefen()).ok).toBe(true);
      const stand = await erklaerung.kapgErklaerungen(2025, today);
      expect(stand?.gewst.issues).toContainEqual(expect.objectContaining({ tone: "hinweis", text: expect.stringMatching(/9000.*nicht ausgeglichen/) }));
    });

    it.each(["ist", "soll"] as const)(
      "%s: Körperschaft- und Gewerbesteuererklärung prüfen, echt erst nach dem Abschluss",
      async (versteuerung) => {
        await setup(kontenrahmen, versteuerung);
        await book("2025-03-01", [
          [k.bank, 7_140_000, 0],
          [k.erloes, 0, 6_000_000],
          [k.ust, 0, 1_140_000],
        ]);
        // Ein Drittel der Miete an den Gesellschafter (Kennzeichen K im DATEV-Kontenrahmen, #1346)
        await book("2025-04-01", [
          [k.miete, 800_000, 0],
          [k.mieteGesellschafter, 400_000, 0],
          [k.bank, 0, 1_200_000],
        ]);
        await book("2025-05-01", [
          [k.bewirtung, 100_000, 0],
          [k.bank, 0, 100_000],
        ]);
        await book("2025-06-01", [
          [k.elektro, 960_000, 0],
          [k.bank, 0, 960_000],
        ]);
        await book("2025-07-01", [
          [k.kontokorrent, 100_000, 0],
          [k.darlehenGesellschafter, 200_000, 0],
          [k.renten, 120_000, 0],
          [k.bank, 0, 420_000],
        ]);

        let stand = await erklaerung.kapgErklaerungen(2025, today);
        expect(stand?.kst.issues.map((i) => i.text)).toEqual(
          expect.arrayContaining(["Hebesatz und Verlustvorträge fehlen; sie stehen beim Jahresabschluss.", "Die Anteilseigner fehlen."]),
        );
        await kst.saveKapgAngaben(actor, 2025, { hebesatz: 400, verlustvortragKst: 500_000, verlustvortragGewst: 0 });
        await expect(kst.saveKapgErklaerungAngaben(actor, 2025, { anteilseigner: [{ ...anteilseigner, anteil: 5000 }] })).rejects.toThrow("nicht 100 %");
        await kst.saveKapgErklaerungAngaben(actor, 2025, {
          anteilseigner: [anteilseigner],
          vertraege: [{ art: "Geschäftsführervertrag", datum: "2024-01-02", partner: "Erika Gesellschafter", verguetung: 0 }],
        });

        stand = await erklaerung.kapgErklaerungen(2025, today);
        expect(stand?.kst.issues).toEqual([expect.objectContaining({ tone: "hinweis", text: expect.stringContaining("erst, wenn 2025 abgeschlossen") })]);
        // 60.000 − 12.000 − 1.000 − 9.600 − 3.000 − 1.200 = 33.200; + 300 Bewirtung; − 5.000 Vortrag; 15 %
        expect(stand?.kst.werte).toMatchObject({ einkuenfte: 33_500, zvE: 28_500, kst: 4275, verlust: { anfang: 5000, ende: 0 } });

        const client = new EricGeprueftClient();
        for (const form of ["kst", "gewst"] as const) {
          expect((await erklaerung.submitKapg(actor, form, 2025, client, { kind: "validate", today })).ok).toBe(true);
        }
        const rows = await sql`select form, request_xml from annual_submissions order by created_at`;
        expect(rows.map((r) => r.form)).toEqual(["kst", "gewst"]);
        // Miete in voller Höhe, mit der an den Gesellschafter; den Hinzurechnungsbetrag ermittelt das Finanzamt
        expect(rows[1]!.request_xml).toContain("<E4003602>12000</E4003602>");
        // Leasing für Elektrofahrzeuge und Fahrräder in Zeile 54, nicht in Zeile 53
        expect(rows[1]!.request_xml).toContain("<E4004402>9600</E4004402>");
        expect(rows[1]!.request_xml).not.toContain("E4003502");
        // Kontokorrentzinsen und Zinsen für das Gesellschafterdarlehen bei den Entgelten für Schulden (Zeile 50), Renten und
        // dauernde Lasten in Zeile 51
        expect(rows[1]!.request_xml).toContain("<E4003202>3000</E4003202>");
        expect(rows[1]!.request_xml).toContain("<E4003302>1200</E4003302>");
        expect(rows[0]!.request_xml).toContain("<E8101301>300</E8101301>");

        await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${crypto.encrypt(new Uint8Array([1, 2, 3]))})`;
        const realClient = {
          validate: client.validate.bind(client),
          send: client.send.bind(client),
          fetchPostfach: client.fetchPostfach.bind(client),
        };
        const send = () => erklaerung.submitKapg(actor, "kst", 2025, realClient, { kind: "send", pin: "1234", herstellerId: "12345", today });
        await expect(send()).rejects.toThrow("Das Jahr 2025 ist noch nicht abgeschlossen.");
        await abschluss.closeYear(actor, 2025, today);
        expect((await send()).ok).toBe(true);
        await expect(send()).rejects.toThrow("schon übermittelt");
        // Der Stand nennt den Zeitpunkt der erfolgreichen Sendung; eine abgelehnte Sendung zählt nicht als übermittelt (#2115)
        await sql`insert into annual_submissions (form, year, kind, ok, code, message, figures, request_xml, response_xml, server_response_xml, created_at)
          values ('gewst', 2025, 'send', false, 610301202, 'abgelehnt', '{}', '', '', '', '2026-01-05T09:00:00Z')`;
        const [gesendet] = await sql`select to_json(created_at) #>> '{}' as zeit from annual_submissions where form = 'kst' and kind = 'send' and ok`;
        const nachSendung = await erklaerung.kapgErklaerungen(2025, today);
        expect(nachSendung?.kst.sent).toMatchObject({ createdAt: new Date(gesendet!.zeit) });
        expect(nachSendung?.gewst.sent).toBeNull();

        // Die Gewerbesteuer gab die Steuerberatung ab (#2174): vermerkt, steht im Stand, und Senden aus Haben ist danach abgelehnt
        const { vermerkeJahresabgabe } = await import("./vermerk.ts");
        await vermerkeJahresabgabe(
          actor,
          "gewst",
          2025,
          { filedOn: "2026-02-05", transferTicket: "GEW123456789", note: "Von der Steuerberatung übermittelt." },
          today,
        );
        expect((await erklaerung.kapgErklaerungen(2025, today))?.gewst.submitted).toMatchObject({ filedOn: "2026-02-05", amount: null });
        const gewst = () => erklaerung.submitKapg(actor, "gewst", 2025, realClient, { kind: "send", pin: "1234", herstellerId: "12345", today });
        await expect(gewst()).rejects.toThrow("außerhalb von Haben abgegeben");

        // 2026 übernimmt Anteilseigner und Verträge aus 2025, kennt das Formular aber noch nicht
        const folge = await erklaerung.kapgErklaerungen(2026, "2027-02-10");
        expect(folge?.angaben.anteilseigner).toHaveLength(1);
        expect(folge?.kst.issues.map((i) => i.text)).toContain("Die Körperschaftsteuererklärung kennt Haben für 2025, nicht für 2026.");
      },
      60_000,
    );
  });

  it("fehlende Firmendaten in einem Satz, die Gewerbesteuer mit dem Gegenstand des Unternehmens", async () => {
    await setup("SKR04", "ist");
    await sql`update company set steuernummer = '', taetigkeit = ''`;
    const stand = await erklaerung.kapgErklaerungen(2025, today);
    const firma = (issues: { bereich?: string; text: string }[] = []) => issues.filter((i) => i.bereich === "firma").map((i) => i.text);
    expect(firma(stand?.kst.issues)).toEqual(["In den Firmendaten fehlt Steuernummer."]);
    expect(firma(stand?.gewst.issues)).toEqual(["In den Firmendaten fehlen Steuernummer und Art des Betriebs."]);
    // „Zu den Firmendaten“ springt ins erste leere Feld
    expect(stand?.gewst.issues.find((i) => i.bereich === "firma")?.feld).toBe("steuernummer");
  });

  it("Einzelunternehmen haben diese Erklärungen nicht", async () => {
    await setup("SKR04", "ist");
    await sql`update company set rechtsform = 'einzelunternehmen'`;
    expect(await erklaerung.kapgErklaerungen(2025, today)).toBeNull();
    await expect(erklaerung.submitKapg(actor, "gewst", 2025, new EricGeprueftClient(), { kind: "validate", today })).rejects.toThrow("nur für GmbH und UG");
  });
});
