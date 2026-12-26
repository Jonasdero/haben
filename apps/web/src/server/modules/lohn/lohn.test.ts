import { lohnabrechnung } from "@haben/core";
import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LeseAnfrage } from "../../lese-route.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { EmployeeInput } from "./employees.ts";
import { loadFile } from "../../storage.ts";

// Der Test zu den Kopfzeilen ruft die Routen als Inhaber auf
vi.mock("../../rollen.ts", async (original) => ({
  ...(await original<typeof import("../../rollen.ts")>()),
  requireUser: async () => ({ id: "test-user", name: "Inhaber", email: "inhaber@example.de", role: "inhaber" }),
}));

/*
 * Lohnabrechnung mit Postgres: Entwürfe aus den Stammdaten, Festschreiben mit PDF, Sperre und Siegel, Storno mit neuer
 * Abrechnung, Audit-Log und Lohnkonto (docs/lohn-plan.md, PR 3).
 */

const GGF: EmployeeInput = {
  vorname: "Erika",
  nachname: "Muster",
  strasse: "Lindenweg 1",
  plz: "28195",
  ort: "Bremen",
  geburtsdatum: "1980-04-12",
  steuerId: "86095742719",
  steuerklasse: 1,
  konfession: "ev",
  art: "ggf",
  monatsgehalt: 6000_00,
  krankenversicherung: "gesetzlich",
  zusatzbeitrag: 290,
  kinderlosenzuschlag: true,
  statusfeststellung: "versicherungsfrei",
  eintritt: "2024-01-01",
  iban: "DE89 3704 0044 0532 0130 00",
};

const ANGESTELLT: EmployeeInput = {
  ...GGF,
  vorname: "Max",
  nachname: "Beispiel",
  steuerId: "47291830467",
  konfession: null,
  art: "beschaeftigt",
  monatsgehalt: 4000_00,
  krankenkasse: "Techniker Krankenkasse",
  krankenkasseBetriebsnummer: "15027365",
  kinderlosenzuschlag: false,
  kinderUnter25: 1,
  u1Satz: 160,
  u2Satz: 44,
  personengruppe: "101",
  beitragsgruppen: "1111",
  taetigkeitsschluessel: "431143111",
  svNummer: "12120480m123",
  statusfeststellung: "",
};

describe.skipIf(!testDatabaseUrl)("Lohnabrechnung (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-10-27";
  const oktober = { year: 2026, month: 10, zahltag: "2026-10-28" };

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate payslip_cancellations, payslips, payroll_runs, employees, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  async function payslipsOf(employeeId: string) {
    return sql<{ id: string; locked_at: Date | null; replaces_id: string | null; lohnsteuer: number; netto: number; brutto: number }[]>`
      select id, locked_at, replaces_id, lohnsteuer, netto, brutto from payslips where employee_id = ${employeeId} order by created_at`;
  }

  it("legt Entwürfe aus den Stammdaten an, mit denselben Werten wie die Rechnung in @haben/core", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    expect(await lohn.abrechnen(actor, oktober)).toEqual({ angelegt: 1, fehler: [] });
    const [p] = await payslipsOf(id);
    const erwartet = lohnabrechnung({
      jahr: 2026,
      monat: 10,
      bundesland: "HB",
      stammdaten: {
        art: "ggf",
        monatsgehalt: 6000_00,
        eintritt: "2024-01-01",
        austritt: null,
        steuerklasse: 1,
        faktor: 1000,
        kinderfreibetraege: 0,
        konfession: "ev",
        kv: { art: "gesetzlich", zusatzbeitrag: 290 },
        pflege: { kinderlosenzuschlag: true, kinderUnter25: 0 },
        umlagen: { u1: null, u2: 0 },
        minijob: { rvBefreit: false, pauschsteuer: true },
      },
    });
    expect(erwartet.ok && [p!.brutto, p!.lohnsteuer, p!.netto]).toEqual(erwartet.ok && [erwartet.brutto, erwartet.lohnsteuer, erwartet.netto]);
    // BMF-Steuerrechner: 1.289,33 € Lohnsteuer (siehe lohnabrechnung.test.ts)
    expect(p!.lohnsteuer).toBe(1289_33);
    // Ein zweiter Lauf legt nichts doppelt an
    expect(await lohn.abrechnen(actor, oktober)).toEqual({ angelegt: 0, fehler: [] });
    // Audit-Log: Mitarbeiter, Lohnlauf und Abrechnung
    const audit = await sql`select table_name, action from audit_log where table_name in ('employees', 'payroll_runs', 'payslips') order by seq`;
    expect(audit.map((a) => `${a.table_name}:${a.action}`)).toEqual(["employees:INSERT", "payroll_runs:INSERT", "payslips:INSERT"]);
  });

  // Hinter dem ersten Test: dessen Audit-Log erwartet nur seinen eigenen Mitarbeiter
  it("kennt Mitarbeiter erst ab dem ersten angelegten, ausgetretene zählen mit (Menüpunkt SV-Meldeportal)", async () => {
    expect(await lohn.hasEmployees()).toBe(false);
    await lohn.saveEmployee(actor, null, { ...GGF, austritt: "2025-12-31" });
    expect(await lohn.hasEmployees()).toBe(true);
  });

  it("legt für einen Teilmonat keinen Entwurf an und nennt den Grund", async () => {
    await lohn.saveEmployee(actor, null, { ...GGF, eintritt: "2026-10-15" });
    const r = await lohn.abrechnen(actor, oktober);
    expect(r.angelegt).toBe(0);
    expect(r.fehler).toEqual([{ name: "Erika Muster", meldung: "Ein Teilmonat (Eintritt oder Austritt im Oktober 2026) ist nicht unterstützt." }]);
    const uebersicht = await lohn.monatsuebersicht(2026, 10);
    expect(uebersicht.zeilen[0]?.vorschau).toMatchObject({ ok: false, grund: "nicht-unterstuetzt" });
  });

  it("schreibt fest mit PDF, sperrt und versiegelt; Änderungen lehnt die Datenbank ab", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    const [row] = await sql`select locked_at, sha256, pdf from payslips where id = ${p!.id}`;
    expect(row!.locked_at).not.toBeNull();
    // Das PDF liegt im Dokumentenspeicher, nicht in der Zeile (#2835)
    expect(row!.pdf).toBeNull();
    const gespeichert = await loadFile(row!.sha256);
    expect(gespeichert.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(await sql`select count(*)::int as n from seals where table_name = 'payslips' and row_id = ${p!.id}`).toEqual([{ n: 1 }]);
    await expect(sql`update payslips set netto = 1 where id = ${p!.id}`).rejects.toThrow(/festgeschrieben/);
    await expect(sql`delete from payslips where id = ${p!.id}`).rejects.toThrow(/festgeschrieben/);
    await expect(lohn.entwurfNeuBerechnen(actor, { id: p!.id })).rejects.toThrow(/festgeschrieben/);
    expect(await sql`select art, befund from haben_integrity_problems(100) where zeile = ${p!.id}::text`).toEqual([]);
    // Das PDF zum Herunterladen ist das gespeicherte
    const datei = await lohn.abrechnungDatei(p!.id, "2026-12-01");
    expect(Buffer.from(datei!.data).equals(gespeichert)).toBe(true);
    expect(datei!.filename).toBe("Entgeltabrechnung-2026-10-Muster-Erika-Nordlicht-Software-GmbH.pdf");
  });

  it("erkennt eine Änderung an Haben vorbei am Siegel", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    await sql.begin(async (tx) => {
      await tx.unsafe("alter table payslips disable trigger payslips_locked");
      await tx`update payslips set netto = netto + 100 where id = ${p!.id}`;
      await tx.unsafe("alter table payslips enable trigger payslips_locked");
    });
    expect(await sql`select befund from haben_integrity_problems(100) where zeile = ${p!.id}::text`).toEqual([{ befund: "Tabellen weichen vom Dokument ab" }]);
  });

  it("schreibt nicht fest, solange Angaben für die Entgeltbescheinigung fehlen", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...GGF, steuerId: "", strasse: "" });
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    await expect(lohn.festschreiben(actor, { id: p!.id }, heute)).rejects.toThrow("Für die Entgeltbescheinigung fehlt: Anschrift, Steuer-ID.");
  });

  it("verlangt einen neu gerechneten Entwurf, wenn sich die Stammdaten geändert haben", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await lohn.abrechnen(actor, oktober);
    await lohn.saveEmployee(actor, id, { ...GGF, monatsgehalt: 6500_00 });
    const [p] = await payslipsOf(id);
    await expect(lohn.festschreiben(actor, { id: p!.id }, heute)).rejects.toThrow(/seit dem Entwurf geändert/);
    await lohn.entwurfNeuBerechnen(actor, { id: p!.id });
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    expect((await payslipsOf(id))[0]?.brutto).toBe(6500_00);
  });

  it("rechnet einen Entwurf mit anderem Entgelt des Monats und löscht Entwürfe", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    await lohn.entwurfNeuBerechnen(actor, { id: p!.id, entgelt: 7000_00 });
    expect((await payslipsOf(id))[0]?.brutto).toBe(7000_00);
    await lohn.entwurfLoeschen(actor, p!.id);
    expect(await payslipsOf(id)).toEqual([]);
  });

  it("Bestand vor #2835: das PDF kommt weiter aus der Spalte; festgeschrieben ohne SHA-256 lehnt die Datenbank ab", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    await expect(sql`update payslips set locked_at = now() where id = ${p!.id}`).rejects.toThrow(/payslips_final_has_pdf/);
    const bestand = Buffer.from("%PDF-1.7 Abrechnung im Bestand");
    await sql`update payslips set locked_at = now(), pdf = ${bestand}, sha256 = ${"b".repeat(64)} where id = ${p!.id}`;
    const datei = await lohn.abrechnungDatei(p!.id, "2026-12-01");
    expect(Buffer.from(datei!.data)).toEqual(bestand);
    expect(datei!.filename).toBe("Entgeltabrechnung-2026-10-Muster-Erika-Nordlicht-Software-GmbH.pdf");
  });

  it("weist Stufe C bei Anlage und Wechsel ab, auch in der Datenbank", async () => {
    await expect(lohn.saveEmployee(actor, null, ANGESTELLT)).rejects.toThrow("extern abrechnen");
    const id = await lohn.saveEmployee(actor, null, GGF);
    await expect(lohn.saveEmployee(actor, id, ANGESTELLT)).rejects.toThrow("extern abrechnen");
    await expect(sql`update employees set art = 'beschaeftigt' where id = ${id}`).rejects.toThrow(/Stufe C/);
    await lohn.abrechnen(actor, oktober);
    await expect(sql`update payslips set stufe = 'C'`).rejects.toThrow(/Stufe C/);
    await expect(sql`update payslips set mitarbeiter = jsonb_set(mitarbeiter, '{lohn,art}', '"beschaeftigt"')`).rejects.toThrow(/Stufe C/);
  });

  it("Storno: eigene, versiegelte Zeile, die Abrechnung bleibt unverändert, neue Abrechnung verweist auf die stornierte", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    await expect(lohn.stornieren(actor, { id: p!.id }, heute)).rejects.toThrow(/Entwurf wird nicht storniert/);
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    // Vor dem Storno lässt die Datenbank keine zweite Abrechnung desselben Monats zu
    await expect(
      sql`insert into payslips (run_id, employee_id, year, month, zahltag, mitarbeiter, bestandteile, brutto, steuer_brutto, sv_brutto,
            pauschal_brutto, lohnsteuer, soli, kirchensteuer, sv_arbeitnehmer, sv_arbeitgeber, pauschsteuer, sv, netto, auszahlung,
            steuertage, sv_tage, stufe, gegenpruefen)
          select run_id, employee_id, year, month, zahltag, mitarbeiter, bestandteile, brutto, steuer_brutto, sv_brutto, pauschal_brutto,
            lohnsteuer, soli, kirchensteuer, sv_arbeitnehmer, sv_arbeitgeber, pauschsteuer, sv, netto, auszahlung, steuertage, sv_tage,
            stufe, gegenpruefen from payslips where id = ${p!.id}`,
    ).rejects.toThrow(/schon eine Abrechnung/);

    await lohn.saveEmployee(actor, id, { ...GGF, steuerklasse: 3 });
    const r = await lohn.stornieren(actor, { id: p!.id, grund: "Steuerklasse rückwirkend geändert" }, "2026-11-03");
    expect(r.meldung).toBeNull();
    const [alt, neu] = await payslipsOf(id);
    expect(alt!.locked_at).not.toBeNull();
    expect(neu).toMatchObject({ id: r.entwurf, locked_at: null, replaces_id: p!.id });
    expect(neu!.lohnsteuer).toBeLessThan(alt!.lohnsteuer);

    const [storno] = await sql`select id, date, reason from payslip_cancellations where payslip_id = ${p!.id}`;
    expect(storno).toMatchObject({ reason: "Steuerklasse rückwirkend geändert" });
    expect(await sql`select count(*)::int as n from seals where table_name = 'payslip_cancellations' and row_id = ${storno!.id}`).toEqual([{ n: 1 }]);
    await expect(sql`update payslip_cancellations set reason = 'x' where id = ${storno!.id}`).rejects.toThrow(/nur ergänzt/);
    await expect(sql`delete from payslip_cancellations where id = ${storno!.id}`).rejects.toThrow(/nur ergänzt/);
    await expect(lohn.stornieren(actor, { id: p!.id }, heute)).rejects.toThrow(/schon storniert/);
    // Nur festgeschriebene Abrechnungen lassen sich stornieren, auch an der App vorbei
    await expect(sql`insert into payslip_cancellations (payslip_id, date) values (${neu!.id}, '2026-11-03')`).rejects.toThrow(/nicht festgeschrieben/);
    expect(await sql`select table_name from audit_log where table_name = 'payslip_cancellations'`).toHaveLength(1);

    // Lohnkonto: Abrechnung, Storno am Tag des Stornos, neue Abrechnung; die Summe zählt nur die neue
    await lohn.festschreiben(actor, { id: neu!.id }, "2026-11-03");
    const konto = await lohn.lohnkontoDesJahres(id, 2026);
    expect(konto!.konto.zeilen.map((z) => [z.zahltag, z.storno, z.lohnsteuer])).toEqual([
      ["2026-10-28", false, alt!.lohnsteuer],
      ["2026-10-28", false, neu!.lohnsteuer],
      ["2026-11-03", true, -alt!.lohnsteuer],
    ]);
    expect(konto!.konto.summe.lohnsteuer).toBe(neu!.lohnsteuer);
    expect(konto!.konto.summe.brutto).toBe(6000_00);
    const csv = await lohn.lohnkontoDatei(id, 2026, "csv", heute);
    expect(csv?.format === "csv" && csv.csv).toContain("03.11.2026;10/2026;Storno;StKl I, Kfb 0, ev;-6000,00");
    const pdf = await lohn.lohnkontoDatei(id, 2026, "pdf", heute);
    expect(pdf?.format === "pdf" && Buffer.from(pdf.pdf).toString("latin1").slice(0, 5)).toBe("%PDF-");
    expect(pdf!.filename).toBe("Lohnkonto-2026-Muster-Erika-Nordlicht-Software-GmbH.pdf");
  });

  it("nennt den Betrieb hinten im Dateinamen von Lohnkonto und Entgeltabrechnung, im Entwurf nicht (#2535)", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...GGF, vorname: "Jörg (jun.)", nachname: "Groß-Müller" });
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    const name = async () => (await lohn.abrechnungDatei(p!.id, heute))!.filename;
    expect(await name()).toBe("Entgeltabrechnung-2026-10-Groß-Müller-Jörg-jun-Entwurf.pdf");
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    expect(await name()).toBe("Entgeltabrechnung-2026-10-Groß-Müller-Jörg-jun-Nordlicht-Software-GmbH.pdf");
    const gespeichert = (await lohn.abrechnungDatei(p!.id, heute))!.data;

    // Nach einer Umfirmierung nennt der Dateiname den heutigen Betrieb, das festgeschriebene PDF bleibt, wie es ist
    await sql`update company set name = 'Käthe Groß IT · Beratung e.K.' where id = 1`;
    expect(await name()).toBe("Entgeltabrechnung-2026-10-Groß-Müller-Jörg-jun-Käthe-Groß-IT-Beratung-e.K.pdf");
    expect(Buffer.from((await lohn.abrechnungDatei(p!.id, heute))!.data).equals(Buffer.from(gespeichert))).toBe(true);
    for (const format of ["pdf", "csv"] as const) {
      const konto = await lohn.lohnkontoDatei(id, 2026, format, heute);
      expect(konto!.filename).toBe(`Lohnkonto-2026-Groß-Müller-Jörg-jun-Käthe-Groß-IT-Beratung-e.K.${format}`);
    }
  });

  it("beginnt der Nachname mit einem Sonderzeichen, steht davor kein doppelter Bindestrich; der Monat ist zweistellig (#2535)", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...GGF, vorname: "Jan", nachname: "’t Hooft" });
    await lohn.abrechnen(actor, { year: 2026, month: 3, zahltag: "2026-03-27" });
    const [p] = await payslipsOf(id);
    expect((await lohn.abrechnungDatei(p!.id, heute))!.filename).toBe("Entgeltabrechnung-2026-03-t-Hooft-Jan-Entwurf.pdf");
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    expect((await lohn.abrechnungDatei(p!.id, heute))!.filename).toBe("Entgeltabrechnung-2026-03-t-Hooft-Jan-Nordlicht-Software-GmbH.pdf");
    expect((await lohn.lohnkontoDatei(id, 2026, "csv", heute))!.filename).toBe("Lohnkonto-2026-t-Hooft-Jan-Nordlicht-Software-GmbH.csv");
  });

  it("zerlegte Umlaute im Namen bleiben in Lohnkonto und Entgeltabrechnung ganz (#2535)", async () => {
    const id = await lohn.saveEmployee(actor, null, { ...GGF, vorname: "Ka\u0308the", nachname: "Mu\u0308ller" });
    await lohn.abrechnen(actor, { year: 2026, month: 3, zahltag: "2026-03-27" });
    const [p] = await payslipsOf(id);
    expect((await lohn.abrechnungDatei(p!.id, heute))!.filename).toBe("Entgeltabrechnung-2026-03-M\u00fcller-K\u00e4the-Entwurf.pdf");
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    expect((await lohn.abrechnungDatei(p!.id, heute))!.filename).toBe("Entgeltabrechnung-2026-03-M\u00fcller-K\u00e4the-Nordlicht-Software-GmbH.pdf");
    expect((await lohn.lohnkontoDatei(id, 2026, "csv", heute))!.filename).toBe("Lohnkonto-2026-M\u00fcller-K\u00e4the-Nordlicht-Software-GmbH.csv");
  });

  it("Zeilenumbruch, Anführungszeichen und Pfad im Namen des Mitarbeiters kommen nicht in den Header (#2535)", async () => {
    const konto = (await import("../../../routes/api/lohn/lohnkonto.$id.$jahr.$format.ts")).Route.options.server as unknown as {
      handlers: { GET: (args: LeseAnfrage<"id" | "jahr" | "format">) => Promise<Response> };
    };
    const abrechnung = (await import("../../../routes/api/lohn/abrechnung.$id.ts")).Route.options.server as unknown as {
      handlers: { GET: (args: LeseAnfrage<"id">) => Promise<Response> };
    };
    const dateiname = (antwort: Response) => {
      expect(antwort.status).toBe(200);
      expect(antwort.headers.get("Set-Cookie")).toBeNull();
      return decodeURIComponent(/^attachment; filename\*=UTF-8''([A-Za-z0-9\-._~!%]+)$/.exec(antwort.headers.get("Content-Disposition")!)![1]!);
    };
    const id = await lohn.saveEmployee(actor, null, { ...GGF, vorname: 'Max"; filename="../x.exe', nachname: "Muster\r\nSet-Cookie: a=1" });
    await lohn.abrechnen(actor, { year: 2026, month: 3, zahltag: "2026-03-27" });
    const [p] = await payslipsOf(id);
    const person = "Muster-Set-Cookie-a-1-Max-filename-x-exe";
    const abrechnungAbrufen = () =>
      abrechnung.handlers.GET({ request: new Request(`http://localhost/api/lohn/abrechnung/${p!.id}?download`), params: { id: p!.id } });
    expect(dateiname(await abrechnungAbrufen())).toBe(`Entgeltabrechnung-2026-03-${person}-Entwurf.pdf`);
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    expect(dateiname(await abrechnungAbrufen())).toBe(`Entgeltabrechnung-2026-03-${person}-Nordlicht-Software-GmbH.pdf`);
    const kontoAbrufen = (jahr: string, format: string) =>
      konto.handlers.GET({ request: new Request("http://localhost/api/lohn/lohnkonto"), params: { id, jahr, format } });
    for (const format of ["csv", "pdf"])
      expect(dateiname(await kontoAbrufen("2026", format))).toBe(`Lohnkonto-2026-${person}-Nordlicht-Software-GmbH.${format}`);
    for (const [jahr, format] of [
      ["2026", "exe"],
      ["../2026", "pdf"],
    ] as const) {
      const antwort = await kontoAbrufen(jahr, format);
      expect([antwort.status, antwort.headers.get("Content-Disposition")]).toEqual([404, null]);
    }
  });

  it("lässt auch per UPDATE an der App vorbei keine zweite aktive Abrechnung im Monat zu", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await lohn.abrechnen(actor, oktober);
    await lohn.abrechnen(actor, { year: 2026, month: 9, zahltag: "2026-09-28" });
    const [september, oktoberEntwurf] = await sql<{ id: string }[]>`select id from payslips where employee_id = ${id} order by month`;
    await expect(sql`update payslips set month = 10 where id = ${september!.id}`).rejects.toThrow(/schon eine Abrechnung/);
    await expect(sql`update payslips set replaces_id = ${september!.id} where id = ${oktoberEntwurf!.id}`).rejects.toThrow(/keine stornierte Abrechnung/);
  });

  it("schreibt keinen Entwurf fest, der mit einem anderen Bundesland gerechnet ist", async () => {
    const id = await lohn.saveEmployee(actor, null, GGF);
    await sql`update company set bundesland = 'BY'`;
    await lohn.abrechnen(actor, oktober);
    await sql`update company set bundesland = 'HB'`;
    const [p] = await payslipsOf(id);
    await expect(lohn.festschreiben(actor, { id: p!.id }, heute)).rejects.toThrow(/neu berechnen/);
    await lohn.entwurfNeuBerechnen(actor, { id: p!.id });
    await lohn.festschreiben(actor, { id: p!.id }, heute);
  });

  it("Lohnkonto: die Pauschsteuer steht nur in ihrer Spalte, nicht auch in den Beiträgen des Arbeitgebers", async () => {
    const id = await lohn.saveEmployee(actor, null, {
      ...ANGESTELLT,
      art: "minijob",
      monatsgehalt: 600_00,
      personengruppe: "109",
      beitragsgruppen: "6500",
      u1Satz: 80,
      u2Satz: 22,
      kinderUnter25: 0,
    });
    await lohn.abrechnen(actor, oktober);
    const [p] = await payslipsOf(id);
    await lohn.festschreiben(actor, { id: p!.id }, heute);
    const [zeile] = (await lohn.lohnkontoDesJahres(id, 2026))!.konto.zeilen;
    // 13 % KV + 15 % RV + U1 0,8 % + U2 0,22 % + Insolvenzgeldumlage 0,15 % von 600 €; Pauschsteuer 2 % eigens
    expect(zeile).toMatchObject({ pauschsteuer: 12_00, svArbeitgeber: 78_00 + 90_00 + 4_80 + 1_32 + 90 });
  });

  it("rechnet einen Geschäftsführer mit festgestellter Versicherungspflicht nicht ohne SV", async () => {
    await lohn.saveEmployee(actor, null, { ...GGF, statusfeststellung: "versicherungspflichtig" });
    const r = await lohn.abrechnen(actor, oktober);
    expect(r.fehler[0]?.meldung).toMatch(/Versicherungspflicht ergeben/);
  });

  it("Einzelunternehmen: keinen Gesellschafter-Geschäftsführer anlegen oder dazu ändern, andere Beschäftigte schon", async () => {
    // Die Rechtsform ist nach der ersten Buchung fest; die Buchungen der Tests davor weg
    await leeren(sql)`truncate journal_lines, journal_entries cascade`;
    await sql`update company set rechtsform = 'einzelunternehmen'`;
    await expect(lohn.saveEmployee(actor, null, GGF)).rejects.toThrow(/Gesellschafter-Geschäftsführer gibt es nur in GmbH und UG/);
    const id = await lohn.saveEmployee(actor, null, { ...ANGESTELLT, art: "minijob", monatsgehalt: 520_00 });
    await expect(lohn.saveEmployee(actor, id, { ...ANGESTELLT, art: "ggf" })).rejects.toThrow(/nur in GmbH und UG/);
    expect((await lohn.listEmployees()).map((e) => e.art)).toEqual(["minijob"]);
  });

  it("Einzelunternehmen: einen Gesellschafter-Geschäftsführer aus der Zeit vor der Rechtsform weiter ändern, etwa austreten lassen", async () => {
    // Das Formular lässt die gespeicherte Art wählbar (beschaeftigungsartenFor); speichern muss dann auch gehen
    await leeren(sql)`truncate journal_lines, journal_entries cascade`;
    const id = await lohn.saveEmployee(actor, null, GGF);
    await sql`update company set rechtsform = 'einzelunternehmen'`;
    await lohn.saveEmployee(actor, id, { ...GGF, austritt: "2026-12-31" });
    expect((await lohn.getEmployee(id))?.austritt).toBe("2026-12-31");
  });

  it("prüft Stammdaten: Steuer-ID, IBAN, Faktor nur in Klasse IV, Austritt nach Eintritt", async () => {
    await expect(lohn.saveEmployee(actor, null, { ...GGF, steuerId: "12345678901" })).rejects.toThrow(/Steuer-ID ist ungültig/);
    await expect(lohn.saveEmployee(actor, null, { ...GGF, iban: "DE00 1234" })).rejects.toThrow(/IBAN ist ungültig/);
    await expect(lohn.saveEmployee(actor, null, { ...GGF, faktor: 900 })).rejects.toThrow(/Steuerklasse IV/);
    await expect(lohn.saveEmployee(actor, null, { ...GGF, austritt: "2023-12-31" })).rejects.toThrow(/vor dem Eintritt/);
    const a = await lohn.saveEmployee(actor, null, GGF);
    const b = await lohn.saveEmployee(actor, null, { ...ANGESTELLT, art: "minijob", monatsgehalt: 520_00 });
    expect((await lohn.listEmployees()).map((e) => [e.id, e.personalnummer])).toEqual([
      [a, 1],
      [b, 2],
    ]);
    expect((await lohn.getEmployee(b))?.svNummer).toBe("12120480M123");
  });
});
