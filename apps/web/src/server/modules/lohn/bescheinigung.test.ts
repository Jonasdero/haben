import type { ElsterClient } from "@haben/elster";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { LeseAnfrage } from "../../lese-route.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { beimSendenBeendet } from "../elster/test-abbruch.ts";
import { klaeren } from "../finanzamt/test-klaeren.ts";
import { EricGeprueftClient } from "../../test-eric.ts";
import { pdfText } from "../rechnungen/test-pdf-text.ts";
import type { EmployeeInput } from "./employees.ts";

// Die Tests zum Dateinamen rufen die Route als Inhaber auf
vi.mock("../../rollen.ts", async (original) => ({
  ...(await original<typeof import("../../rollen.ts")>()),
  requireUser: async () => ({ id: "test-user", name: "Inhaber", email: "inhaber@example.de", role: "inhaber" }),
}));

/*
 * Lohnsteuerbescheinigung mit Postgres (docs/lohn-plan.md, PR 7): Werte aus den festgeschriebenen Abrechnungen, Vermerk
 * einer Übermittlung im ELSTER-Portal (ab 2026), Korrektur nach Storno einer Abrechnung, Stornierung, Übermittlung über
 * ERiC bis 2025, Sperre der Historie, Audit, Frist und Ausdruck. SKR03 und SKR04, Ist und Soll: Die Bescheinigung hängt
 * weder vom Kontenrahmen noch von der Versteuerung ab.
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
  austritt: "2026-03-31",
  iban: "DE89 3704 0044 0532 0130 00",
};

const ZWEITER_GGF: EmployeeInput = {
  ...GGF,
  vorname: "Max",
  nachname: "Beispiel",
  steuerId: "47291830467",
  konfession: null,
  art: "ggf",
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
  statusfeststellung: "versicherungsfrei",
};

const MINIJOB: EmployeeInput = {
  ...ZWEITER_GGF,
  vorname: "Mia",
  nachname: "Aushilfe",
  steuerId: "57549285017",
  art: "minijob",
  monatsgehalt: 603_00,
  personengruppe: "109",
  beitragsgruppen: "6500",
  u1Satz: 80,
  u2Satz: 22,
  kinderUnter25: 0,
};

describe.skipIf(!testDatabaseUrl)("Lohnsteuerbescheinigung (Postgres)", () => {
  let lohn: typeof import("./index.ts");
  let fristen: typeof import("../finanzamt/fristen.ts");
  let crypto: typeof import("../../crypto.ts");
  let sql: postgres.Sql;
  const actor = "test-user";
  const heute = "2026-04-15";

  beforeAll(async () => {
    sql = await setupTestDb();
    lohn = await import("./index.ts");
    fristen = await import("../finanzamt/fristen.ts");
    crypto = await import("../../crypto.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(kontenrahmen: "SKR03" | "SKR04", versteuerung: "ist" | "soll", finanzamt = "Finanzamt Bremen") {
    await leeren(sql)`truncate lstb_submissions, elster_certificates, journal_lines, journal_entries, year_closings, payslip_cancellations, payslips,
      payroll_runs, employees, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, finanzamt, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht Software GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', ${finanzamt},
              ${kontenrahmen}, ${versteuerung}, 'gmbh')`;
    await sql`insert into elster_certificates (filename, ciphertext) values ('test.pfx', ${crypto.encrypt(Buffer.from("pfx"))})`;
  }

  /** Rechnet den Monat für alle Mitarbeiter und schreibt jede Abrechnung fest */
  async function abrechnen(year: number, month: number) {
    const zahltag = `${year}-${String(month).padStart(2, "0")}-28`;
    await lohn.abrechnen(actor, { year, month, zahltag });
    const drafts = await sql<{ id: string }[]>`select id from payslips where year = ${year} and month = ${month} and locked_at is null`;
    for (const d of drafts) await lohn.festschreiben(actor, { id: d.id }, zahltag);
  }

  const stand = async (name: string, year = 2026, tag = heute) => {
    const m = (await lohn.lstbUebersicht(year, tag)).mitarbeiter.find((x) => x.name === name);
    if (!m) throw new Error(`${name} fehlt`);
    return m;
  };

  let lastXml = "";
  const client = (): ElsterClient => {
    const fake = new EricGeprueftClient();
    return {
      validate: (xml) => {
        lastXml = xml;
        return fake.validate(xml);
      },
      send: (xml, ...rest) => {
        lastXml = xml;
        return fake.send(xml, ...rest);
      },
      fetchPostfach: (...args) => fake.fetchPostfach(...args),
    };
  };

  it.each([
    ["SKR03", "soll"],
    ["SKR03", "ist"],
    ["SKR04", "soll"],
    ["SKR04", "ist"],
  ] as const)(
    "%s, %s: Werte aus den Abrechnungen; Minijob mit Pauschsteuer ohne Bescheinigung; bis zum Austritt offen",
    async (kontenrahmen, versteuerung) => {
      await firma(kontenrahmen, versteuerung);
      for (const e of [GGF, { ...ZWEITER_GGF, austritt: null }, { ...MINIJOB, austritt: null }]) await lohn.saveEmployee(actor, null, e);
      for (const m of [1, 2, 3]) await abrechnen(2026, m);

      const ggf = await stand("Erika Muster");
      expect(ggf.status).toBe("bereit");
      expect(ggf.naechste).toBe("neu");
      expect(ggf.ausdruck).toBe("entwurf");
      const p = await sql<{ lohnsteuer: number; soli: number; kirchensteuer: number }[]>`
        select sum(p.lohnsteuer)::int as lohnsteuer, sum(p.soli)::int as soli, sum(p.kirchensteuer)::int as kirchensteuer
        from payslips p join employees e on e.id = p.employee_id where e.nachname = 'Muster'`;
      expect(ggf.ergebnis).toMatchObject({
        status: "bereit",
        werte: { jahr: 2026, von: "2026-01-01", bis: "2026-03-31", bruttoarbeitslohn: 18_000_00, ...p[0], rvArbeitnehmer: 0, kvArbeitnehmer: 0 },
      });

      const max = await stand("Max Beispiel");
      expect(max.status).toBe("offen");
      expect(max.ergebnis).toMatchObject({ meldung: expect.stringContaining("31.12.2026") });
      // Am Jahresende fehlen ihm die Monate ab April
      expect((await stand("Max Beispiel", 2026, "2027-01-10")).ergebnis).toMatchObject({ status: "offen", meldung: expect.stringContaining("April") });
      expect((await stand("Mia Aushilfe")).status).toBe("keine");

      // Die Frist: 28.2.2027 ist ein Sonntag
      const frist = (await fristen.listFristen(heute)).find((f) => f.id === "lstb-2026");
      expect(frist).toMatchObject({ datum: "2027-03-01", status: "offen", link: "/lohn/bescheinigung/2026" });
    },
    120_000,
  );

  it("ab 2026 nicht über ERiC, sondern Vermerk aus dem ELSTER-Portal; Korrektur nach Storno einer Abrechnung, dann Stornierung", async () => {
    await firma("SKR04", "soll");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);

    await expect(lohn.submitLstb(actor, client(), { kind: "validate", employeeId: id, year: 2026, heute, herstellerId: "12345" })).rejects.toThrow(
      /LSTMitteilung über ElsterKMV/,
    );
    await expect(lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "korrektur", datum: heute, transferTicket: "et1" }, heute)).rejects.toThrow(
      /keine übermittelte Bescheinigung/,
    );
    await expect(lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: "2026-04-16", transferTicket: "et1" }, heute)).rejects.toThrow(
      /Zukunft/,
    );
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et-neu-1" }, heute);
    let m = await stand("Erika Muster");
    expect([m.status, m.naechste, m.ausdruck]).toEqual(["uebermittelt", null, "uebermittelt"]);
    expect((await fristen.listFristen(heute)).find((f) => f.id === "lstb-2026")?.status).toBe("erledigt");
    await expect(lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et2" }, heute)).rejects.toThrow(
      /schon eine Bescheinigung/,
    );

    // Der Ausdruck nennt das Transferticket
    const pdf = await lohn.lstbAusdruck(id, 2026, heute);
    expect(pdf?.filename).toBe("Lohnsteuerbescheinigung-2026-Erika-Muster-Nordlicht-Software-GmbH.pdf");
    expect(Buffer.from(pdf!.pdf).subarray(0, 5).toString("latin1")).toBe("%PDF-");

    // Historie nur anhängbar, mit Audit-Log
    await expect(sql`update lstb_submissions set transfer_ticket = 'x'`).rejects.toThrow();
    await expect(sql`delete from lstb_submissions`).rejects.toThrow();
    const [audit] = await sql<{ n: number }[]>`select count(*)::int as n from audit_log where table_name = 'lstb_submissions'`;
    expect(audit!.n).toBe(1);

    // Storno der März-Abrechnung und neue mit anderem Gehalt: Die Werte weichen ab, eine Korrektur ist fällig
    await lohn.saveEmployee(actor, id, { ...GGF, monatsgehalt: 6500_00 });
    const [maerz] = await sql<{ id: string }[]>`select id from payslips where month = 3 and locked_at is not null`;
    await lohn.stornieren(actor, { id: maerz!.id, grund: "Gehalt korrigiert" }, heute);
    // Mit dem Entwurf steht noch nicht fest, was zu korrigieren ist
    expect((await stand("Erika Muster")).ergebnis.status).toBe("offen");
    const [neu] = await sql<{ id: string }[]>`select id from payslips where month = 3 and locked_at is null`;
    await lohn.festschreiben(actor, { id: neu!.id }, heute);
    m = await stand("Erika Muster");
    expect([m.status, m.naechste]).toEqual(["abweichend", "korrektur"]);
    expect((await fristen.listFristen(heute)).find((f) => f.id === "lstb-2026")?.status).toBe("offen");
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "korrektur", datum: heute, transferTicket: "et-kor-2" }, heute);
    m = await stand("Erika Muster");
    expect(m.status).toBe("uebermittelt");
    expect(m.ergebnis.status === "bereit" && m.ergebnis.werte.bruttoarbeitslohn).toBe(18_500_00);

    await lohn.vermerkeLstb(
      actor,
      { employeeId: id, year: 2026, art: "storno", datum: heute, transferTicket: "et-sto-3", grund: "falscher Arbeitnehmer" },
      heute,
    );
    m = await stand("Erika Muster");
    expect([m.status, m.naechste, m.ausdruck]).toEqual(["storniert", "neu", "uebermittelt"]);
    expect(m.verlauf.map((s) => [s.art, s.kind, s.refKmId])).toEqual([
      ["neu", "portal", null],
      ["korrektur", "portal", null],
      ["storno", "portal", null],
    ]);
  }, 120_000);

  it("Angaben zur Person aus der letzten nicht stornierten Abrechnung, auch im Lohnkonto (#4202, #4213)", async () => {
    await firma("SKR04", "soll");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2]) await abrechnen(2026, m);
    await lohn.saveEmployee(actor, id, { ...GGF, strasse: "Irrtumsweg 9" });
    await abrechnen(2026, 3);
    // Nachname und Austritt ändern, März stornieren und Entwurf löschen, Februar neu festschreiben (#4202)
    await lohn.saveEmployee(actor, id, { ...GGF, nachname: "Neu", austritt: "2026-02-28" });
    const [maerz] = await sql<{ id: string }[]>`select id from payslips where month = 3 and locked_at is not null`;
    await lohn.stornieren(actor, { id: maerz!.id, grund: "nach Austritt abgerechnet" }, heute);
    expect(await sql`select id from payslips where month = 3 and locked_at is null`).toHaveLength(0);
    const [februar] = await sql<{ id: string }[]>`select id from payslips where month = 2 and locked_at is not null`;
    await lohn.stornieren(actor, { id: februar!.id, grund: "Name korrigiert" }, heute);
    const [entwurfFebruar] = await sql<{ id: string }[]>`select id from payslips where month = 2 and locked_at is null`;
    await lohn.festschreiben(actor, { id: entwurfFebruar!.id }, heute);
    expect((await stand("Erika Neu")).status).toBe("bereit");
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et-4213" }, heute);
    const [neu] = (await stand("Erika Neu")).verlauf;
    expect(neu!.angaben.arbeitnehmer).toMatchObject({ nachname: "Neu", strasse: "Lindenweg 1" });
    const konto = await lohn.lohnkontoDesJahres(id, 2026);
    expect(konto!.konto.mitarbeiter).toMatchObject({ nachname: "Neu", austritt: "2026-02-28", anschrift: ["Lindenweg 1", "28195 Bremen"] });
  }, 120_000);

  const abruf = async (id: string, jahr: string) => {
    const { Route } = await import("../../../routes/api/lohn/bescheinigung.$id.$jahr.ts");
    const { handlers } = Route.options.server as { handlers: { GET: (args: LeseAnfrage<"id" | "jahr">) => Promise<Response> } };
    return handlers.GET({ request: new Request("http://localhost/api/lohn/bescheinigung"), params: { id, jahr } });
  };

  /** Der Ausdruck 2026 mit dem Dateinamen, wie ihn der Browser aus dem Header liest */
  const ueberRoute = async (id: string) => {
    const antwort = await abruf(id, "2026");
    expect(antwort.status).toBe(200);
    expect(antwort.headers.get("Set-Cookie")).toBeNull();
    const header = antwort.headers.get("Content-Disposition")!;
    expect(header).toMatch(/^attachment; filename\*=UTF-8''[A-Za-z0-9\-._~!%]+$/);
    return { pdf: Buffer.from(await antwort.arrayBuffer()), filename: decodeURIComponent(header.split("''")[1]!) };
  };

  it("Dateiname des Ausdrucks: Entwurf ohne Betrieb, übermittelt mit dem Namen aus der Übermittlung (#2535)", async () => {
    await firma("SKR04", "ist");
    await sql`update company set name = ${'Müller · "Bau"\r\n& Söhne; ../GmbH & Co. KG.'}`;
    const id = await lohn.saveEmployee(actor, null, { ...GGF, vorname: "„Erika“", nachname: "Groß (jun.)" });
    const zweiter = await lohn.saveEmployee(actor, null, ZWEITER_GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    const ausdruck = (wer = id) => ueberRoute(wer);
    expect((await ausdruck()).filename).toBe("Lohnsteuerbescheinigung-2026-Erika-Groß-jun-Entwurf.pdf");

    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et1" }, heute);
    const vorher = await ausdruck();
    expect(vorher.filename).toBe("Lohnsteuerbescheinigung-2026-Erika-Groß-jun-Müller-Bau-&-Söhne;-..-GmbH-&-Co.-KG.pdf");

    // Nach einer Umfirmierung bleiben Dateiname und Ausdruck beim Namen, mit dem übermittelt wurde, auch nach dem Storno
    await sql`update company set name = 'Neue Firma GmbH'`;
    const nachher = await ausdruck();
    expect(nachher.filename).toBe(vorher.filename);
    expect(nachher.pdf.equals(vorher.pdf)).toBe(true);
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "storno", datum: heute, transferTicket: "et2", grund: "Test" }, heute);
    expect((await ausdruck()).filename).toBe(vorher.filename);

    // Ein sehr langer Betrieb wird gekürzt, Jahr und Mitarbeiter bleiben ganz: 200 Byte − 41 − „-“ − „.pdf“ = 77 Umlaute
    await sql`update company set name = ${"ü".repeat(200)}`;
    await lohn.vermerkeLstb(actor, { employeeId: zweiter, year: 2026, art: "neu", datum: heute, transferTicket: "et3" }, heute);
    expect((await ausdruck(zweiter)).filename).toBe(`Lohnsteuerbescheinigung-2026-Max-Beispiel-${"ü".repeat(77)}.pdf`);
  }, 120_000);

  it("Dateiname mit ungewöhnlichem Namen des Mitarbeiters: im Entwurf und übermittelt sauber, übermittelt höchstens 200 Byte (#2535)", async () => {
    await firma("SKR03", "ist");
    const id = await lohn.saveEmployee(actor, null, { ...GGF, vorname: 'Max"; filename="../x.exe', nachname: "Muster\r\nSet-Cookie: a=1" });
    const langer = await lohn.saveEmployee(actor, null, { ...ZWEITER_GGF, vorname: "ü".repeat(100), nachname: "ü".repeat(100) });
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    const dateiname = async (wer = id) => (await ueberRoute(wer)).filename;
    expect(await dateiname()).toBe("Lohnsteuerbescheinigung-2026-Max-filename-x-exe-Muster-Set-Cookie-a-1-Entwurf.pdf");
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et1" }, heute);
    expect(await dateiname()).toBe("Lohnsteuerbescheinigung-2026-Max-filename-x-exe-Muster-Set-Cookie-a-1-Nordlicht-Software-GmbH.pdf");
    // Füllt der Name die 200 Byte, fällt der Betrieb weg: 200 − 29 − „.pdf“ = 83 Umlaute
    await lohn.vermerkeLstb(actor, { employeeId: langer, year: 2026, art: "neu", datum: heute, transferTicket: "et2" }, heute);
    expect(await dateiname(langer)).toBe(`Lohnsteuerbescheinigung-2026-${"ü".repeat(83)}.pdf`);
    // Eine unpassende Adresse gibt keinen Dateinamen
    for (const [wer, jahr] of [
      ["abc", "2026"],
      [`${id}\r\nSet-Cookie: a=1`, "2026"],
      [id, "../2026"],
      ["00000000-0000-4000-8000-000000000000", "2026"],
    ] as const) {
      const antwort = await abruf(wer, jahr);
      expect([antwort.status, antwort.headers.get("Content-Disposition")]).toEqual([404, null]);
    }
  }, 120_000);

  it("Dateiname nach einer Umbenennung des Mitarbeiters: übermittelt der Name aus der Übermittlung, wie im Ausdruck (#2535)", async () => {
    await firma("SKR04", "soll");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    const ausdruck = async () => (await lohn.lstbAusdruck(id, 2026, heute))!;
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et1" }, heute);
    await lohn.saveEmployee(actor, id, { ...GGF, nachname: "Neumann" });
    const { filename, pdf } = await ausdruck();
    expect(filename).toBe("Lohnsteuerbescheinigung-2026-Erika-Muster-Nordlicht-Software-GmbH.pdf");
    // Ohne pdftotext (null) nur der Dateiname
    const text = pdfText(pdf) ?? "Muster";
    expect(text).toContain("Muster");
    expect(text).not.toContain("Neumann");
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "storno", datum: heute, transferTicket: "et2", grund: "Test" }, heute);
    expect((await ausdruck()).filename).toBe(filename);
  }, 120_000);

  it("Dateiname, wenn in der Übermittlung Vor- und Nachname fehlen: der heutige Name; ist einer da, nur dieser (#2535)", async () => {
    await firma("SKR03", "ist");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    await lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et1" }, heute);
    await lohn.saveEmployee(actor, id, { ...GGF, nachname: "Neumann" });
    // Haben speichert den Namen immer mit; eine Zeile ohne ihn lässt sich nur an der App vorbei nachstellen
    const mitPerson = async (person: Record<string, string>) => {
      await sql`insert into lstb_submissions (employee_id, year, art, kind, werte, angaben, datum, ok, code, message, request_xml, response_xml, server_response_xml)
        select employee_id, year, 'korrektur', kind, werte, jsonb_set(angaben, '{arbeitnehmer}', (angaben -> 'arbeitnehmer') - 'vorname' - 'nachname' || ${JSON.stringify(person)}::jsonb),
          datum, ok, code, message, request_xml, response_xml, server_response_xml from lstb_submissions where art = 'neu'`;
      return (await lohn.lstbAusdruck(id, 2026, heute))!.filename;
    };
    expect(await mitPerson({})).toBe("Lohnsteuerbescheinigung-2026-Erika-Neumann-Nordlicht-Software-GmbH.pdf");
    expect(await mitPerson({ vorname: "", nachname: " " })).toBe("Lohnsteuerbescheinigung-2026-Erika-Neumann-Nordlicht-Software-GmbH.pdf");
    expect(await mitPerson({ nachname: "Muster" })).toBe("Lohnsteuerbescheinigung-2026-Muster-Nordlicht-Software-GmbH.pdf");
    expect(await mitPerson({ vorname: "Erika" })).toBe("Lohnsteuerbescheinigung-2026-Erika-Nordlicht-Software-GmbH.pdf");
    // Ein zerlegter Umlaut bleibt ganz
    expect(await mitPerson({ vorname: "Ka\u0308the", nachname: "Muster" })).toBe("Lohnsteuerbescheinigung-2026-K\u00e4the-Muster-Nordlicht-Software-GmbH.pdf");
  }, 120_000);

  it("Dateiname des Entwurfs: zerlegte Umlaute im Namen des Mitarbeiters bleiben ganz (#2535)", async () => {
    await firma("SKR04", "soll");
    const id = await lohn.saveEmployee(actor, null, { ...GGF, vorname: "Ka\u0308the", nachname: "Mu\u0308ller" });
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    expect((await lohn.lstbAusdruck(id, 2026, heute))!.filename).toBe("Lohnsteuerbescheinigung-2026-K\u00e4the-M\u00fcller-Entwurf.pdf");
  }, 120_000);

  it("Vermerk nach geänderten Firmendaten: neu und Korrektur mit den heutigen Angaben, Storno mit denen der stornierten (#4120)", async () => {
    await firma("SKR03", "soll");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    const vermerk = (art: "neu" | "korrektur" | "storno", transferTicket: string) =>
      lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art, datum: heute, transferTicket }, heute);
    const gespeichert = async () => (await lohn.lstbUebersicht(2026, heute)).mitarbeiter[0]!.verlauf.map((s) => s.angaben);
    const ausdruck = async () => {
      const { filename, pdf } = (await lohn.lstbAusdruck(id, 2026, heute))!;
      // Ohne pdftotext (null) nur der Dateiname
      return { filename, text: pdfText(pdf) };
    };
    await vermerk("neu", "et1");
    const [erste] = await gespeichert();

    await sql`update company set name = 'Neue Firma GmbH', strasse = 'Neuer Weg 5', plz = '27568', ort = 'Bremerhaven',
      steuernummer = '75/146/12345', finanzamt = 'Finanzamt Bremerhaven'`;
    // Die Angaben zur Person kommen aus der letzten festgeschriebenen Abrechnung: März neu mit neuem Namen und Gehalt
    await lohn.saveEmployee(actor, id, { ...GGF, nachname: "Neumann", strasse: "Am Deich 2", monatsgehalt: 6500_00 });
    const [maerz] = await sql<{ id: string }[]>`select id from payslips where month = 3 and locked_at is not null`;
    await lohn.stornieren(actor, { id: maerz!.id, grund: "Gehalt korrigiert" }, heute);
    const [neu] = await sql<{ id: string }[]>`select id from payslips where month = 3 and locked_at is null`;
    await lohn.festschreiben(actor, { id: neu!.id }, heute);
    await vermerk("korrektur", "et2");
    const [unveraendert, korrektur] = await gespeichert();
    expect(unveraendert).toEqual(erste);
    expect(korrektur).toEqual({
      arbeitnehmer: expect.objectContaining({ nachname: "Neumann", strasse: "Am Deich 2" }),
      arbeitgeber: {
        name: "Neue Firma GmbH",
        strasse: "Neuer Weg 5",
        plz: "27568",
        ort: "Bremerhaven",
        steuernummer13: "2475014612345",
        finanzamt: "Finanzamt Bremerhaven",
        bundesland: "HB",
      },
    });
    const nachKorrektur = await ausdruck();
    expect(nachKorrektur.filename).toBe("Lohnsteuerbescheinigung-2026-Erika-Neumann-Neue-Firma-GmbH.pdf");
    expect(nachKorrektur.text ?? "Neue Firma GmbH Neuer Weg 5 Finanzamt Bremerhaven").toContain("Neue Firma GmbH");
    expect(nachKorrektur.text ?? "Neuer Weg 5").toContain("Neuer Weg 5");
    expect(nachKorrektur.text ?? "Finanzamt Bremerhaven").toContain("Finanzamt Bremerhaven");
    expect(nachKorrektur.text ?? "").not.toContain("Nordlicht");

    // Das Storno nennt, was storniert wird, auch wenn die Firma inzwischen wieder anders heißt
    await sql`update company set name = 'Dritte Firma GmbH', strasse = 'Dritter Weg 7'`;
    await vermerk("storno", "et3");
    expect((await gespeichert())[2]).toEqual(korrektur);
    expect((await ausdruck()).filename).toBe(nachKorrektur.filename);

    await vermerk("neu", "et4");
    const alle = await gespeichert();
    expect(alle.slice(0, 3)).toEqual([erste, korrektur, korrektur]);
    expect(alle[3]).toEqual({
      arbeitgeber: expect.objectContaining({ name: "Dritte Firma GmbH", strasse: "Dritter Weg 7" }),
      arbeitnehmer: expect.objectContaining({ nachname: "Neumann" }),
    });
    const neue = await ausdruck();
    expect(neue.filename).toBe("Lohnsteuerbescheinigung-2026-Erika-Neumann-Dritte-Firma-GmbH.pdf");
    expect(neue.text ?? "Dritte Firma GmbH").toContain("Dritte Firma GmbH");
    expect(neue.text ?? "Steuernummer 2475014612345").toContain("Steuernummer 2475014612345");
  }, 120_000);

  it("ohne Finanzamt auch keine Korrektur, das Storno aber schon: Es behält die gespeicherten Angaben (#4120)", async () => {
    await firma("SKR04", "ist");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    const vermerk = (art: "neu" | "korrektur" | "storno") =>
      lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art, datum: heute, transferTicket: "et" }, heute);
    await vermerk("neu");
    await sql`update company set finanzamt = ''`;
    await expect(vermerk("korrektur")).rejects.toThrow("In den Firmendaten fehlt Finanzamt.");
    await vermerk("storno");
    const [neu, storno] = (await stand("Erika Muster")).verlauf;
    expect(storno!.angaben).toEqual(neu!.angaben);
  }, 120_000);

  it("nicht unterstützt: Vermerke ohne Werte, mit den Angaben wie sonst", async () => {
    await firma("SKR03", "ist");
    const id = await lohn.saveEmployee(actor, null, { ...GGF, austritt: null });
    // Dezember erst im Februar gezahlt: sonstiger Bezug des Folgejahres, das bescheinigt Haben nicht
    for (let m = 1; m <= 12; m++) {
      const zahltag = m === 12 ? "2027-02-10" : `2026-${String(m).padStart(2, "0")}-28`;
      await lohn.abrechnen(actor, { year: 2026, month: m, zahltag });
      const drafts = await sql<{ id: string }[]>`select id from payslips where year = 2026 and month = ${m} and locked_at is null`;
      for (const d of drafts) await lohn.festschreiben(actor, { id: d.id }, zahltag);
    }
    const tag = "2027-03-01";
    const vermerk = (art: "neu" | "korrektur" | "storno") =>
      lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art, datum: tag, transferTicket: art }, tag);
    await vermerk("neu");
    await sql`update company set name = 'Neue Firma GmbH'`;
    await vermerk("korrektur");
    await vermerk("storno");
    await vermerk("neu");
    const { verlauf } = await stand("Erika Muster", 2026, tag);
    expect(verlauf.map((s) => [s.art, s.werte, s.angaben.arbeitgeber.name])).toEqual([
      ["neu", null, "Nordlicht Software GmbH"],
      ["korrektur", null, "Neue Firma GmbH"],
      ["storno", null, "Neue Firma GmbH"],
      ["neu", null, "Neue Firma GmbH"],
    ]);
  }, 120_000);

  it("offener Entwurf: weder Korrektur noch neue Bescheinigung, das Storno schon", async () => {
    await firma("SKR04", "soll");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    const vermerk = (art: "neu" | "korrektur" | "storno") =>
      lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art, datum: heute, transferTicket: art }, heute);
    await vermerk("neu");
    const [maerz] = await sql<{ id: string }[]>`select id from payslips where month = 3 and locked_at is not null`;
    await lohn.stornieren(actor, { id: maerz!.id, grund: "Gehalt korrigiert" }, heute);
    await expect(vermerk("korrektur")).rejects.toThrow(/März/);
    await vermerk("storno");
    await expect(vermerk("neu")).rejects.toThrow(/März/);
    expect((await stand("Erika Muster")).verlauf.map((s) => [s.art, s.werte === null])).toEqual([
      ["neu", false],
      ["storno", true],
    ]);
  }, 120_000);

  it("ohne Finanzamt in den Firmendaten kein Vermerk", async () => {
    await firma("SKR03", "ist", "");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (const m of [1, 2, 3]) await abrechnen(2026, m);
    expect((await lohn.lstbUebersicht(2026, heute)).firmenfehler).toEqual(["In den Firmendaten fehlt Finanzamt."]);
    await expect(lohn.vermerkeLstb(actor, { employeeId: id, year: 2026, art: "neu", datum: heute, transferTicket: "et1" }, heute)).rejects.toThrow(
      "In den Firmendaten fehlt Finanzamt.",
    );
  }, 120_000);

  it.each([
    // R 39b.2 Abs. 1 Nr. 7 LStR: Lohn für Dezember, der bis drei Wochen nach Jahresende zufließt, ist laufender Arbeitslohn des Jahres
    [1, "2026-01-28", 12, "2027-01-21", "bereit"],
    // R 39b.2 Abs. 2 Satz 2 Nr. 8 LStR: später gezahlt ist er ein sonstiger Bezug des Zahlungsjahres (§ 38a Abs. 1 Satz 3 EStG)
    [1, "2026-01-28", 12, "2027-02-10", "nicht-unterstuetzt"],
    // Im Voraus im Vorjahr gezahlt: sonstiger Bezug des Vorjahres
    [1, "2025-12-20", 12, "2026-12-28", "nicht-unterstuetzt"],
  ] as const)(
    "Lohn über den Jahreswechsel: %i mit Zahltag %s, %i mit Zahltag %s → %s",
    async (erster, zahltagErster, letzter, zahltagLetzter, status) => {
      await firma("SKR03", "ist");
      await lohn.saveEmployee(actor, null, { ...GGF, austritt: null });
      for (let m = 1; m <= 12; m++) {
        const zahltag = m === erster ? zahltagErster : m === letzter ? zahltagLetzter : `2026-${String(m).padStart(2, "0")}-28`;
        await lohn.abrechnen(actor, { year: 2026, month: m, zahltag });
        const drafts = await sql<{ id: string }[]>`select id from payslips where year = 2026 and month = ${m} and locked_at is null`;
        for (const d of drafts) await lohn.festschreiben(actor, { id: d.id }, zahltag);
      }
      expect((await stand("Erika Muster", 2026, "2027-03-01")).ergebnis.status).toBe(status);
    },
    120_000,
  );

  it("eine geklärte Übermittlung steht mit Tag und Kennung da, auf die Korrektur und Storno verweisen (#2941)", async () => {
    await firma("SKR03", "soll");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (let monat = 1; monat <= 12; monat++) await abrechnen(2025, monat);
    const options = { kind: "send" as const, employeeId: id, year: 2025, herstellerId: "12345", pin: "1" };
    const abbruch = await beimSendenBeendet(sql, (c) => lohn.submitLstb(actor, c, { ...options, heute: "2026-02-10" }));

    const unklar = /\(Lohnsteuerbescheinigung 2025 für Erika Muster\) angekommen ist, ist unklar/;
    await expect(lohn.submitLstb(actor, client(), { ...options, heute: "2026-02-11" })).rejects.toThrow(unklar);
    await expect(lohn.stornoLstb(actor, client(), { ...options, heute: "2026-02-11", grund: "" })).rejects.toThrow(unklar);
    const vermerk = { employeeId: id, year: 2025, art: "neu" as const, datum: "2026-02-11", transferTicket: "et1" };
    await expect(lohn.vermerkeLstb(actor, vermerk, "2026-02-11")).rejects.toThrow(unklar);

    await klaeren(abbruch.id, "angekommen");
    const kmId = "2025-LST-86095742719-01013112-2460014512345-1-NEU-001";
    expect(await stand("Erika Muster", 2025, "2026-02-11")).toMatchObject({ status: "uebermittelt", aktuell: { kmId, datum: "2026-02-10" } });
    await lohn.stornoLstb(actor, client(), { ...options, heute: "2026-02-11", grund: "" });
    expect(lastXml).toContain(`<RefKmId>${kmId}</RefKmId>`);
  }, 120_000);

  it("SKR04, Soll: Zeile 28 übernimmt für 2025 die Mindestvorsorgepauschale aus der Abrechnung", async () => {
    await firma("SKR04", "soll");
    const id = await lohn.saveEmployee(actor, null, {
      ...GGF,
      monatsgehalt: 4500_00,
      steuerklasse: 3,
      krankenversicherung: "privat",
      pkvBasisbeitrag: 180_00,
      austritt: "2025-01-31",
    });
    await abrechnen(2025, 1);
    // BMF-PAP 2025, VKVLZZ bei 4.500 € Monatslohn in Klasse III ohne RV und ohne Zuschuss, siehe bmf-2025.json.
    const r = await lohn.submitLstb(actor, client(), { kind: "validate", employeeId: id, year: 2025, heute: "2025-02-10", herstellerId: "12345", pin: "1234" });
    expect(r.ok).toBe(true);
    expect(lastXml).toContain("<BeitrPrKrankVers>250.00</BeitrPrKrankVers>");
  });

  it("bis 2025 über ERiC: neu, Korrektur mit RefKmId, Storno; ohne Abweichung nichts zu senden", async () => {
    await firma("SKR03", "soll");
    const id = await lohn.saveEmployee(actor, null, GGF);
    for (let monat = 1; monat <= 12; monat++) await abrechnen(2025, monat);
    const tag = "2026-02-10";
    const senden = (kind: "validate" | "test" | "send") =>
      lohn.submitLstb(actor, client(), { kind, employeeId: id, year: 2025, heute: tag, herstellerId: "12345", pin: "1234" });

    expect((await senden("validate")).ok).toBe(true);
    expect(lastXml).toContain("<Testmerker>220000000</Testmerker>");
    expect(lastXml).toContain(`<Anweisung art="Neu"><KmId>2025-LST-86095742719-01013112-2460014512345-1-NEU-001</KmId></Anweisung>`);
    expect(lastXml).toContain("<ArbGFAName>Finanzamt Bremen</ArbGFAName>");
    const r = await senden("send");
    expect(r.ok).toBe(true);
    expect(lastXml).not.toContain("<Testmerker>");
    expect((await stand("Erika Muster", 2025, tag)).status).toBe("uebermittelt");
    await expect(senden("send")).rejects.toThrow(/nichts zu korrigieren/);
    // Der Ausdruck heißt nach dem bescheinigten Jahr, Person und Betrieb der zuletzt übermittelten Bescheinigung (#2535)
    const dateiname = async () => (await lohn.lstbAusdruck(id, 2025, tag))!.filename;
    expect(await dateiname()).toBe("Lohnsteuerbescheinigung-2025-Erika-Muster-Nordlicht-Software-GmbH.pdf");
    await sql`update company set name = 'Neue Firma GmbH'`;
    expect(await dateiname()).toBe("Lohnsteuerbescheinigung-2025-Erika-Muster-Nordlicht-Software-GmbH.pdf");

    // Eine Abrechnung 2025 storniert und neu: Korrektur der zuletzt übermittelten, Grund erst ab 1. März des Folgejahres
    const [dez] = await sql<{ id: string }[]>`select id from payslips where year = 2025 and month = 12`;
    await sql`insert into payslip_cancellations (payslip_id, date, reason) values (${dez!.id}, ${tag}, 'Test')`;
    await sql`insert into payslips (run_id, employee_id, year, month, zahltag, mitarbeiter, bestandteile, brutto, steuer_brutto, sv_brutto, pauschal_brutto,
        lohnsteuer, soli, kirchensteuer, sv_arbeitnehmer, sv_arbeitgeber, pauschsteuer, sv, netto, auszahlung, steuertage, sv_tage, stufe, gegenpruefen,
        gegengeprueft, hinweise, pdf, sha256, locked_at, replaces_id)
      select run_id, employee_id, year, month, zahltag, jsonb_set(mitarbeiter, '{nachname}', '"Neumann"'), bestandteile, brutto, steuer_brutto + 100, sv_brutto, pauschal_brutto,
        lohnsteuer + 30, soli, kirchensteuer, sv_arbeitnehmer, sv_arbeitgeber, pauschsteuer, sv, netto, auszahlung, steuertage, sv_tage, stufe,
        gegenpruefen, gegengeprueft, hinweise, pdf, sha256, locked_at, id
      from payslips where id = ${dez!.id}`;
    expect((await stand("Erika Muster", 2025, tag)).naechste).toBe("korrektur");
    await senden("send");
    expect(lastXml).toContain(
      `<Anweisung art="Korrektur"><KmId>2025-LST-86095742719-01013112-2460014512345-1-KOR-002</KmId><RefKmId>2025-LST-86095742719-01013112-2460014512345-1-NEU-001</RefKmId></Anweisung>`,
    );
    // Die Korrektur ist unter den neuen Namen von Firma und Person übermittelt, dabei bleibt es auch nach der nächsten Umfirmierung und dem Storno
    await sql`update company set name = 'Dritte Firma GmbH'`;
    expect(await dateiname()).toBe("Lohnsteuerbescheinigung-2025-Erika-Neumann-Neue-Firma-GmbH.pdf");

    await lohn.stornoLstb(actor, client(), { kind: "send", employeeId: id, year: 2025, heute: "2026-03-02", herstellerId: "12345", pin: "1234", grund: "" });
    expect(lastXml).toContain(`<RefKmId>2025-LST-86095742719-01013112-2460014512345-1-KOR-002</RefKmId></Anweisung><Zuflussjahr>2025</Zuflussjahr>`);
    const m = await stand("Erika Muster", 2025, "2026-03-02");
    expect([m.status, m.naechste]).toEqual(["storniert", "neu"]);
    expect(await dateiname()).toBe("Lohnsteuerbescheinigung-2025-Erika-Neumann-Neue-Firma-GmbH.pdf");
    // Nach dem Storno wieder neu; nach dem 1. März mit eigener KmId
    await lohn.submitLstb(actor, client(), { kind: "send", employeeId: id, year: 2025, heute: "2026-03-02", herstellerId: "12345", pin: "1234" });
    expect(lastXml).toContain("-1-NEU-004</KmId>");
    // Die Prüfungen und Tests stehen im Verlauf, zählen aber nicht als übermittelt
    expect(m.verlauf.filter((s) => s.kind === "validate")).toHaveLength(1);
  }, 120_000);
});
