import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildGesellschafterbeschlussPdf } from "@haben/dokumente";
import type { LeseAnfrage } from "../../lese-route.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { problems, rolledBack, tamper } from "../auswertungen/test-anhaengbar.ts";

// Die Tests zum Dateinamen rufen die Route als Inhaber auf
vi.mock("../../rollen.ts", async (original) => ({
  ...(await original<typeof import("../../rollen.ts")>()),
  requireUser: async () => ({ id: "test-user", name: "Inhaber", email: "inhaber@example.de", role: "inhaber" }),
}));

const heute = "2026-06-30";
const eingabe = {
  year: 2025,
  gesellschafter: "Erika Muster",
  ort: "Bremen",
  datum: heute,
  fassungDatum: "2026-06-25",
  fassungBezeichnung: "Abschluss mit Bilanz, GuV und Angaben unter der Bilanz",
  alleinigerGesellschafter: true as const,
  geprueft: true as const,
};
describe.skipIf(!testDatabaseUrl)("Gesellschafterprotokoll (Postgres)", () => {
  let sql: postgres.Sql;
  let mod: typeof import("./gesellschafterbeschluss.ts");
  let abschluss: typeof import("../jahresabschluss/index.ts");
  let manual: typeof import("../buchhaltung/manual.ts");
  beforeAll(async () => {
    sql = await setupTestDb();
    mod = await import("./gesellschafterbeschluss.ts");
    abschluss = await import("../jahresabschluss/index.ts");
    manual = await import("../buchhaltung/manual.ts");
  }, 30000);
  afterAll(async () => {
    await sql?.end();
  });
  async function setup(kr: "SKR03" | "SKR04" = "SKR03", art: "ist" | "soll" = "ist", rechtsform: "gmbh" | "ug" = "gmbh", eroeffnungsjahr = 2025, beginn = 1) {
    await leeren(sql)`truncate seals, audit_log, audit_chain, company, journal_entries, year_closings, shareholder_resolutions, corporate_tax_inputs cascade`;
    await sql`insert into company(id,name,strasse,plz,ort,sitz,registergericht,registernummer,rechtsform,kontenrahmen,versteuerung,wirtschaftsjahr_beginn)
      values(1,'Nordlicht GmbH','Hafenstraße 1','28195','Bremen','Bremen','Amtsgericht Bremen','HRB 12345 HB',${rechtsform},${kr},${art},${beginn})`;
    const k =
      kr === "SKR03"
        ? { bank: "1200", gegenkonto: "0730", kapital: "0800", verlust: "0868", aufwand: "4900" }
        : { bank: "1800", gegenkonto: "3510", kapital: "2900", verlust: "2978", aufwand: "6300" };
    await manual.createManualEntry(
      "test-user",
      {
        kind: "eroeffnung",
        date: `${eroeffnungsjahr}-${String(beginn).padStart(2, "0")}-01`,
        description: "Eröffnung",
        lines: [
          { account: k.bank, debit: 2250000, credit: 0 },
          { account: k.verlust, debit: 250000, credit: 0 },
          { account: k.kapital, debit: 0, credit: 2500000 },
        ],
      },
      heute,
    );
    await manual.createManualEntry(
      "test-user",
      {
        kind: "umbuchung",
        date: "2025-12-30",
        description: "Abschlusskosten",
        lines: [
          { account: k.aufwand, debit: 100000, credit: 0 },
          { account: k.gegenkonto, debit: 0, credit: 100000 },
        ],
      },
      heute,
    );
  }
  async function erstellen() {
    await abschluss.closeYear("test-user", 2025, heute);
    return mod.erstelleBeschluss("test-user", eingabe, heute);
  }
  it("übernimmt nur unterschrieben abgelegte Feststellungen in die Hinterlegung, auch nach erneutem Einlesen", async () => {
    await setup();
    const id = await erstellen();
    const hinterlegung = await import("./hinterlegung.ts");
    const restlaufzeiten = await import("./restlaufzeiten.ts");
    await restlaufzeiten.saveRestlaufzeiten("test-user", 2025, { jahr: [{ account: "0730", ueber1Jahr: 0 }], vorjahr: [] });
    const angaben = { haftungsverhaeltnisse: "", organkredite: "", festgestelltAm: "2026-06-26" };
    expect((await hinterlegung.hinterlegungBilanzFuer(2025, angaben, heute)).feststellung).toBe(angaben.festgestelltAm);
    const v = (await mod.beschlussStand(2025)).vorlagen[0]!;
    await mod.beschlussUnterschrift(
      "test-user",
      { id, unterschrieben: true },
      {
        filename: "unterschrieben.pdf",
        bytes: buildGesellschafterbeschlussPdf({ ...v.snapshot, ort: "Unterschriebenes Testexemplar" }),
      },
      heute,
    );
    expect((await hinterlegung.hinterlegungBilanzFuer(2025, angaben, heute)).feststellung).toBe(eingabe.datum);
    expect(await hinterlegung.hinterlegungStand(2025, heute)).toMatchObject({ festgestelltAm: eingabe.datum });
    expect(await hinterlegung.hinterlegungStand(2024, heute)).toMatchObject({ festgestelltAm: null });
    // Eine neu erzeugte, noch nicht unterschriebene Vorlage ändert die abgelegte Feststellung nicht.
    const neuer = await mod.erstelleBeschluss("test-user", { ...eingabe, datum: "2026-07-01" }, "2026-07-01");
    expect((await hinterlegung.hinterlegungBilanzFuer(2025, angaben, "2026-07-01")).feststellung).toBe(eingabe.datum);
    expect(hinterlegung.hinterlegungAngabenSchema.safeParse({ haftungsverhaeltnisse: "", organkredite: "" }).success).toBe(true);
    expect((await hinterlegung.hinterlegungBilanzFuer(2025, { haftungsverhaeltnisse: "", organkredite: "" }, heute)).feststellung).toBe(eingabe.datum);
    const neu = (await mod.beschlussStand(2025)).vorlagen.find((vorlage) => vorlage.id === neuer)!;
    await mod.beschlussUnterschrift(
      "test-user",
      { id: neuer, unterschrieben: true },
      {
        filename: "neuer-beschluss.pdf",
        bytes: buildGesellschafterbeschlussPdf({ ...neu.snapshot, ort: "Neuer unterschriebener Beschluss" }),
      },
      "2026-07-01",
    );
    // Ein späterer, besser lesbarer Scan der alten Niederschrift setzt das Feststellungsdatum nicht zurück.
    await mod.beschlussUnterschrift(
      "test-user",
      { id, unterschrieben: true, note: "Besser lesbarer Scan" },
      {
        filename: "alter-beschluss-neuer-scan.pdf",
        bytes: buildGesellschafterbeschlussPdf({ ...v.snapshot, ort: "Verbesserter alter Scan" }),
      },
      "2026-07-02",
    );
    expect((await hinterlegung.hinterlegungBilanzFuer(2025, angaben, "2026-07-02")).feststellung).toBe("2026-07-01");
  });
  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)("%s/%s: friert Abschlusszahlen und PDF ein, bewahrt unterschriebene Fassungen und Audit", async (kr, art) => {
    await setup(kr, art);
    const id = await erstellen();
    const v = (await mod.beschlussStand(2025)).vorlagen[0]!;
    expect(v.snapshot).toMatchObject({ year: 2025, ergebnisvortrag: -250000, jahresergebnis: -100000, neuerVortrag: -350000, bilanzsumme: 2250000 });
    const original = await mod.beschlussDatei(id, "vorlage");
    expect(original!.filename).toBe("Gesellschafterbeschluss-2025-Nordlicht-GmbH.pdf");
    expect(original!.bytes.subarray(0, 5).toString()).toBe(Buffer.from("%PDF-").toString());
    await sql`update company set name='Neuer Firmenname' where id=1`;
    expect((await mod.beschlussStand(2025)).vorlagen[0]!.snapshot.firma.name).toBe("Nordlicht GmbH");
    await expect(mod.beschlussUnterschrift("test-user", { id, unterschrieben: true }, { filename: "leer.pdf", bytes: original!.bytes }, heute)).rejects.toThrow(
      /unveränderte Vorlage/,
    );
    const datei = { filename: "unterschrieben.pdf", bytes: buildGesellschafterbeschlussPdf({ ...v.snapshot, ort: "Bremen (unterschriebenes Testexemplar)" }) };
    await mod.beschlussUnterschrift("test-user", { id, unterschrieben: true }, datei, heute);
    await expect(mod.beschlussUnterschrift("test-user", { id, unterschrieben: true }, datei, heute)).rejects.toThrow(/bereits abgelegt/);
    const zweite = { filename: "scan2.pdf", bytes: buildGesellschafterbeschlussPdf({ ...v.snapshot, ort: "Bremen (verbesserter Testscan)" }) };
    await expect(mod.beschlussUnterschrift("test-user", { id, unterschrieben: true }, zweite, heute)).rejects.toThrow(/erläutern/);
    await mod.beschlussUnterschrift("test-user", { id, unterschrieben: true, note: "Besser lesbarer Scan" }, zweite, heute);
    const danach = (await mod.beschlussStand(2025)).vorlagen[0]!;
    expect(danach.dateien).toHaveLength(2);
    expect((await mod.beschlussDatei(danach.dateien[0]!.id, "unterschrift"))!.bytes).toEqual(Buffer.from(datei.bytes));
    for (const table of ["shareholder_resolutions", "shareholder_resolution_files"]) {
      await expect(sql.unsafe(`update ${table} set filename='ersetzt.pdf'`)).rejects.toThrow();
      await expect(sql.unsafe(`delete from ${table}`)).rejects.toThrow();
      await expect(sql.unsafe(`truncate ${table} cascade`)).rejects.toThrow();
    }
    expect(await problems(sql)).toEqual([]);
    const found = await rolledBack(sql, async (tx) => {
      await tamper(tx, () => tx`update shareholder_resolutions set snapshot=jsonb_set(snapshot,'{neuerVortrag}','1') where id=${id}`);
      return problems(tx);
    });
    expect(found).toContainEqual(expect.objectContaining({ tabelle: "shareholder_resolutions", art: "siegel" }));
    expect(await sql`select id from annual_submissions`).toHaveLength(0);
  });
  it.each([
    ["SKR03", "ist", "4900", "0730"],
    ["SKR04", "soll", "6300", "3510"],
  ] as const)("%s/%s: weist die Bilanzsumme einschließlich des nicht gedeckten Fehlbetrags aus", async (kr, art, aufwand, gegenkonto) => {
    await setup(kr, art);
    await manual.createManualEntry(
      "test-user",
      {
        kind: "umbuchung",
        date: "2025-12-31",
        description: "Zusätzlicher Verlust über das Eigenkapital hinaus",
        lines: [
          { account: aufwand, debit: 3000000, credit: 0 },
          { account: gegenkonto, debit: 0, credit: 3000000 },
        ],
      },
      heute,
    );
    await erstellen();
    // 22.500 € Vermögen + 8.500 € ungedeckter Fehlbetrag = 31.000 € Bilanzsumme (§ 268 Abs. 3 HGB).
    expect((await mod.beschlussStand(2025)).vorlagen[0]!.snapshot).toMatchObject({
      bilanzsumme: 3100000,
      ergebnisvortrag: -250000,
      jahresergebnis: -3100000,
      neuerVortrag: -3350000,
    });
  });
  it("sperrt offene Jahre und nicht bestätigte Eingaben ohne neue Daten", async () => {
    await setup();
    await expect(mod.erstelleBeschluss("test-user", eingabe, heute)).rejects.toThrow(/zuerst ab/);
    await abschluss.closeYear("test-user", 2025, heute);
    await expect(mod.erstelleBeschluss("test-user", { ...eingabe, geprueft: false as true }, heute)).rejects.toThrow(/prüfen/);
    await expect(mod.erstelleBeschluss("test-user", { ...eingabe, alleinigerGesellschafter: false as true }, heute)).rejects.toThrow(/alleiniger/);
    await expect(mod.erstelleBeschluss("test-user", { ...eingabe, datum: "2027-01-01" }, heute)).rejects.toThrow(/Zukunft/);
    await expect(mod.erstelleBeschluss("test-user", { ...eingabe, fassungDatum: "2026-07-01" }, heute)).rejects.toThrow(/Abschlussfassung/);
    expect(await sql`select id from shareholder_resolutions`).toHaveLength(0);
  });
  it("prüft gespeicherte Beteiligungen und übernimmt nur den passenden Alleingesellschafter", async () => {
    await setup();
    const { saveKapgErklaerungAngaben } = await import("../koerperschaft/index.ts");
    const erika = { name: "Erika Muster", strasse: "Hafenstraße 7", plzOrt: "28195 Bremen", idnr: "86095742719", beteiligung: 2500000, anteil: 10000 };
    await saveKapgErklaerungAngaben("test-user", 2025, { anteilseigner: [erika] });
    expect(await mod.beschlussStand(2025)).toMatchObject({ gesellschafter: "Erika Muster", hinweis: null });
    await abschluss.closeYear("test-user", 2025, heute);
    await expect(mod.erstelleBeschluss("test-user", { ...eingabe, gesellschafter: "Max Muster" }, heute)).rejects.toThrow(/gespeicherten Beteiligungen/);
    const id = await mod.erstelleBeschluss("test-user", eingabe, heute);
    expect((await mod.beschlussStand(2025)).vorlagen[0]).toMatchObject({ id, snapshot: { gesellschafter: "Erika Muster" } });
    await saveKapgErklaerungAngaben("test-user", 2025, {
      anteilseigner: [
        { ...erika, beteiligung: 1500000, anteil: 6000 },
        { ...erika, name: "Max Muster", beteiligung: 1000000, anteil: 4000 },
      ],
    });
    expect(await mod.beschlussStand(2025)).toMatchObject({ gesellschafter: "", hinweis: expect.stringMatching(/genau einem Gesellschafter/) });
    await expect(mod.erstelleBeschluss("test-user", eingabe, heute)).rejects.toThrow(/gespeicherten Beteiligungen/);
    expect(await sql`select id from shareholder_resolutions`).toHaveLength(1);
  });
  it("lehnt eine UG und manipulierte abgeschlossene Buchungen ab", async () => {
    await setup("SKR03", "ist", "ug");
    await abschluss.closeYear("test-user", 2025, heute);
    await expect(mod.erstelleBeschluss("test-user", eingabe, heute)).rejects.toThrow(/Einpersonen-GmbH/);
    await setup();
    await abschluss.closeYear("test-user", 2025, heute);
    await sql.begin(async (tx) => {
      await tamper(tx, () => tx`update journal_lines set debit=debit+1 where debit>0`);
    });
    await expect(mod.erstelleBeschluss("test-user", eingabe, heute)).rejects.toThrow(/Jahresabschluss nicht bestätigen/);
  });
  it("lehnt die Unterschrift zu überholten Vorträgen aus einem noch offenen Vorjahr ab", async () => {
    await setup("SKR03", "ist", "gmbh", 2024);
    const id = await erstellen();
    const vorlage = (await mod.beschlussStand(2025)).vorlagen[0]!;
    await manual.createManualEntry(
      "test-user",
      {
        kind: "umbuchung",
        date: "2024-12-31",
        description: "Nachträgliche Abschlusskosten des noch offenen Vorjahrs",
        lines: [
          { account: "4900", debit: 70000, credit: 0 },
          { account: "0730", debit: 0, credit: 70000 },
        ],
      },
      heute,
    );
    const aktuell = await abschluss.jahresabschluss(2025, heute);
    expect(aktuell.kapitalgesellschaft && aktuell.status?.intact).toBe(true);
    expect(aktuell.kapitalgesellschaft && aktuell.report.bilanz["passiva.A"]).toBe(2080000);
    expect(vorlage.snapshot.ergebnisvortrag).toBe(-250000);
    await expect(
      mod.beschlussUnterschrift(
        "test-user",
        { id, unterschrieben: true },
        { filename: "unterschrieben.pdf", bytes: buildGesellschafterbeschlussPdf({ ...vorlage.snapshot, ort: "Unterschriebenes Testexemplar" }) },
        heute,
      ),
    ).rejects.toThrow(/Vorlage.*Jahresabschluss/);
    expect((await mod.beschlussStand(2025)).vorlagen[0]!.dateien).toHaveLength(0);
  });
  it("übernimmt nach geänderten Vorträgen keinen überholten Beschluss in die Hinterlegung", async () => {
    await setup("SKR03", "ist", "gmbh", 2024);
    const id = await erstellen();
    const vorlage = (await mod.beschlussStand(2025)).vorlagen[0]!;
    await mod.beschlussUnterschrift(
      "test-user",
      { id, unterschrieben: true },
      { filename: "unterschrieben.pdf", bytes: buildGesellschafterbeschlussPdf({ ...vorlage.snapshot, ort: "Unterschriebenes Testexemplar" }) },
      heute,
    );
    await manual.createManualEntry(
      "test-user",
      {
        kind: "umbuchung",
        date: "2024-12-31",
        description: "Nachträgliche Abschlusskosten des noch offenen Vorjahrs",
        lines: [
          { account: "4900", debit: 70000, credit: 0 },
          { account: "0730", debit: 0, credit: 70000 },
        ],
      },
      heute,
    );
    const hinterlegung = await import("./hinterlegung.ts");
    const { saveRestlaufzeiten } = await import("./restlaufzeiten.ts");
    await saveRestlaufzeiten("test-user", 2025, { jahr: [{ account: "0730", ueber1Jahr: 0 }], vorjahr: [{ account: "0730", ueber1Jahr: 0 }] });
    await expect(hinterlegung.hinterlegungBilanzFuer(2025, { haftungsverhaeltnisse: "", organkredite: "" }, heute)).rejects.toThrow(/Vorlage.*Jahresabschluss/);
    expect((await hinterlegung.hinterlegungStand(2025, heute))?.maengel).toEqual(expect.arrayContaining([expect.stringMatching(/Vorlage.*Jahresabschluss/)]));
  });
  it("bewahrt alte Vorlagen ohne Zahlenprüfwert, sperrt aber ihre erneute Bestätigung und automatische Feststellung", async () => {
    await setup();
    const id = await erstellen();
    const v = (await mod.beschlussStand(2025)).vorlagen[0]!;
    await mod.beschlussUnterschrift(
      "test-user",
      { id, unterschrieben: true },
      { filename: "unterschrieben.pdf", bytes: buildGesellschafterbeschlussPdf({ ...v.snapshot, ort: "Unterschriebenes Testexemplar" }) },
      heute,
    );
    const snapshot = { ...v.snapshot };
    delete snapshot.abschlussZahlenPruefwert;
    // Früher gespeicherte Zeilen nachstellen, ohne bestehende Vorlagen oder Schutztrigger zu ändern.
    const legacyId = await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'test-user', true)`;
      const [legacy] = await tx`insert into shareholder_resolutions (year,snapshot,filename,sha256,size)
        values(2025,${JSON.stringify(snapshot)}::jsonb,${v.filename},${v.sha256},${v.size}) returning id`;
      await tx`insert into shareholder_resolution_files (resolution_id,filename,sha256,size)
        select ${legacy!.id},filename,sha256,size from shareholder_resolution_files where resolution_id=${id}`;
      return legacy!.id as string;
    });
    const alteDatei = await mod.beschlussDatei(legacyId, "vorlage");
    expect(alteDatei!.bytes).toEqual((await mod.beschlussDatei(id, "vorlage"))!.bytes);
    await expect(
      mod.beschlussUnterschrift(
        "test-user",
        { id: legacyId, unterschrieben: true, note: "Lesbarerer Scan" },
        { filename: "scan.pdf", bytes: alteDatei!.bytes },
        heute,
      ),
    ).rejects.toThrow(/noch keinen Prüfwert/);
    const hinterlegung = await import("./hinterlegung.ts");
    const stand = await hinterlegung.hinterlegungStand(2025, heute);
    expect(stand?.festgestelltAm).toBeNull();
    expect(stand?.maengel).toEqual(expect.arrayContaining([expect.stringMatching(/noch keinen Prüfwert/)]));
    await expect(hinterlegung.hinterlegungBilanzFuer(2025, { haftungsverhaeltnisse: "", organkredite: "", festgestelltAm: heute }, heute)).rejects.toThrow(
      /noch keinen Prüfwert/,
    );
  });
  it("Dateiname: der Name in der Vorlage, auch nach einer Umfirmierung; frühere Vorlagen und die Unterschrift behalten ihren (#2535)", async () => {
    await setup("SKR04", "soll");
    const { Route } = await import("../../../routes/api/gesellschafterbeschluss/$id.ts");
    const { handlers } = Route.options.server as { handlers: { GET: (args: LeseAnfrage<"id">) => Promise<Response> } };
    const abruf = (id: string, abfrage: string) =>
      handlers.GET({ request: new Request(`http://localhost/api/gesellschafterbeschluss${abfrage}`), params: { id } });
    const dateiname = async (id: string, art = "vorlage") => {
      const antwort = await abruf(id, `?art=${art}`);
      expect(antwort.status).toBe(200);
      const header = antwort.headers.get("Content-Disposition")!;
      expect(header).toMatch(/^attachment; filename\*=UTF-8''[A-Za-z0-9\-._~!%]+$/);
      return decodeURIComponent(header.split("''")[1]!);
    };
    const id = await erstellen();
    await sql`update company set name = ${'Müller · "Bau"\r\n& Söhne; ../GmbH.'} where id = 1`;
    expect(await dateiname(id)).toBe("Gesellschafterbeschluss-2025-Nordlicht-GmbH.pdf");
    const zweite = await mod.erstelleBeschluss("test-user", eingabe, heute);
    expect(await dateiname(zweite)).toBe("Gesellschafterbeschluss-2025-Müller-Bau-&-Söhne;-..-GmbH.pdf");
    // 200 Byte − 28 − „-“ − „.pdf“ = 167: 83 Umlaute
    await sql`update company set name = ${"ü".repeat(200)} where id = 1`;
    expect(await dateiname(await mod.erstelleBeschluss("test-user", eingabe, heute))).toBe(`Gesellschafterbeschluss-2025-${"ü".repeat(83)}.pdf`);

    // Vor #2535 erstellte Vorlagen sind mit ihrem Dateinamen gespeichert und unveränderlich
    const frueher = await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'test-user', true)`;
      const [row] = await tx`insert into shareholder_resolutions (year, snapshot, filename, sha256, size)
        select year, snapshot, 'Gesellschafterbeschluss-2025.pdf', sha256, size from shareholder_resolutions where id = ${id} returning id`;
      return row!.id as string;
    });
    expect(await dateiname(frueher)).toBe("Gesellschafterbeschluss-2025.pdf");

    const v = (await mod.beschlussStand(2025)).vorlagen.find((x) => x.id === id)!;
    const scan = { filename: "Scan vom Notar.pdf", bytes: buildGesellschafterbeschlussPdf({ ...v.snapshot, ort: "Unterschriebenes Testexemplar" }) };
    await mod.beschlussUnterschrift("test-user", { id, unterschrieben: true }, scan, heute);
    const [unterschrift] = (await mod.beschlussStand(2025)).vorlagen.find((x) => x.id === id)!.dateien;
    expect(await dateiname(unterschrift!.id, "unterschrift")).toBe("Scan vom Notar.pdf");
    // Andere Angaben der Adresse zählen nicht, eine unpassende gibt keinen Dateinamen
    expect(await dateiname(id, "vorlage&filename=e.exe")).toBe("Gesellschafterbeschluss-2025-Nordlicht-GmbH.pdf");
    for (const [wer, abfrage] of [
      ["abc", "?art=vorlage"],
      [`${id}\r\nSet-Cookie: a=1`, "?art=vorlage"],
      [id, ""],
      [id, "?art=vorlage%0d%0a"],
      [id, "?art=unterschrift"],
    ] as const) {
      const unpassend = await abruf(wer, abfrage);
      expect([wer, abfrage, unpassend.status, unpassend.headers.get("Content-Disposition")]).toEqual([wer, abfrage, 404, null]);
    }
    expect(await problems(sql)).toEqual([]);
  });
  it("Dateiname bei abweichendem Wirtschaftsjahr: das Jahr, in dem es endet (#2535)", async () => {
    // Das Wirtschaftsjahr 2025 läuft vom 01.10.2024 bis 30.09.2025
    await setup("SKR03", "ist", "gmbh", 2024, 10);
    expect((await mod.beschlussDatei(await erstellen(), "vorlage"))!.filename).toBe("Gesellschafterbeschluss-2025-Nordlicht-GmbH.pdf");
  });
  it("nimmt keine beliebigen oder unbestätigten Dateien als Unterschrift an", async () => {
    await setup();
    const id = await erstellen();
    await expect(
      mod.beschlussUnterschrift("test-user", { id, unterschrieben: false as true }, { filename: "text.pdf", bytes: Buffer.from("kein PDF") }, heute),
    ).rejects.toThrow(/unterschrieben/);
    await expect(
      mod.beschlussUnterschrift("test-user", { id, unterschrieben: true }, { filename: "text.pdf", bytes: Buffer.from("kein PDF") }, heute),
    ).rejects.toThrow(/PDF-Dateien/);
  });
});
