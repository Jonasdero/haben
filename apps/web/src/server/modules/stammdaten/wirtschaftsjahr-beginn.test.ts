import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

/** Fehlermeldung samt Ursache: Drizzle verpackt den Fehler der Datenbank in „Failed query“ */
async function failure(work: Promise<unknown>): Promise<string> {
  try {
    await work;
  } catch (error) {
    const e = error as Error & { cause?: Error };
    return `${e.message} ${e.cause?.message ?? ""}`;
  }
  throw new Error("Erwartet war ein Fehler");
}

/*
 * Beginn des Wirtschaftsjahres in den Firmendaten (#2881): nur GmbH und UG, frei bis zur ersten Buchung, danach in App und
 * Datenbank (drizzle/0491) fest.
 */
describe.skipIf(!testDatabaseUrl)("Beginn des Wirtschaftsjahres in den Firmendaten (Postgres)", () => {
  let sql: postgres.Sql;
  let company: typeof import("./company.ts");
  let guard: typeof import("../auswertungen/settings-guard.ts");
  let cash: typeof import("../bank/cash.ts");
  const actor = "test-user";
  const today = "2026-10-04";

  beforeAll(async () => {
    sql = await setupTestDb();
    company = await import("./company.ts");
    guard = await import("../auswertungen/settings-guard.ts");
    cash = await import("../bank/cash.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate cash_entries, journal_lines, journal_entries, year_closings, company cascade`;
    await sql`insert into company (id, name, strasse, plz, ort, email, steuernummer, bundesland, kontenrahmen, versteuerung, rechtsform)
      values (1, 'Nordlicht GmbH', 'Hafenallee 3', '28217', 'Bremen', 'rechnung@example.com', '60/145/12345', 'HB', 'SKR04', 'soll', 'gmbh')`;
  });

  const eingabe = async () => company.companySchema.parse(await company.loadCompany());

  it("gibt es nur für GmbH und UG", async () => {
    const gmbh = await eingabe();
    expect(company.companySchema.safeParse({ ...gmbh, wirtschaftsjahrBeginn: 10 }).success).toBe(true);
    expect(company.companySchema.safeParse({ ...gmbh, rechtsform: "ug", wirtschaftsjahrBeginn: 10 }).success).toBe(true);
    const einzel = company.companySchema.safeParse({ ...gmbh, rechtsform: "einzelunternehmen", wirtschaftsjahrBeginn: 10 });
    expect(einzel.error?.issues[0]).toMatchObject({
      path: ["wirtschaftsjahrBeginn"],
      message: "Ein abweichendes Wirtschaftsjahr gibt es in Haben nur für GmbH und UG",
    });
    expect(company.companySchema.safeParse({ ...gmbh, rechtsform: "einzelunternehmen", wirtschaftsjahrBeginn: 1 }).success).toBe(true);
    expect(company.companySchema.safeParse({ ...gmbh, wirtschaftsjahrBeginn: 13 }).success).toBe(false);
  });

  it("ist frei bis zur ersten Buchung, danach fest; ohne Angabe bleibt er", async () => {
    expect((await guard.settingsLocks(today)).wirtschaftsjahr).toBeNull();
    await guard.saveCompany(actor, { ...(await eingabe()), wirtschaftsjahrBeginn: 10 }, today);
    expect((await company.loadCompany()).wirtschaftsjahrBeginn).toBe(10);

    await cash.createCashEntry(actor, { kind: "einlage", date: "2026-10-01", amount: 5_000 }, today);
    expect((await guard.settingsLocks(today)).wirtschaftsjahr).toMatch(/nur vor der ersten Buchung festlegen/);
    const current = await eingabe();
    await expect(guard.saveCompany(actor, { ...current, wirtschaftsjahrBeginn: 1 }, today)).rejects.toThrow(
      /^Beginn des Wirtschaftsjahres: Es gibt schon Buchungen/,
    );
    // Andere Felder bleiben änderbar, mit dem gespeicherten Beginn oder ohne Angabe
    await guard.saveCompany(actor, { ...current, name: "Nordlicht Holding GmbH" }, today);
    await guard.saveCompany(actor, { ...current, wirtschaftsjahrBeginn: undefined, name: "Nordlicht GmbH" }, today);
    expect(await company.loadCompany()).toMatchObject({ name: "Nordlicht GmbH", wirtschaftsjahrBeginn: 10 });
  });

  it("ist auch nach einem Jahresabschluss ohne Buchungen fest", async () => {
    await guard.saveCompany(actor, { ...(await eingabe()), wirtschaftsjahrBeginn: 10 }, today);
    await sql`insert into year_closings (year) values (2026)`;
    expect((await guard.settingsLocks(today)).wirtschaftsjahr).toMatch(/nur vor der ersten Buchung festlegen/);
    await expect(guard.saveCompany(actor, { ...(await eingabe()), wirtschaftsjahrBeginn: 1 }, today)).rejects.toThrow(/^Beginn des Wirtschaftsjahres: /);
  });

  it("fällt beim Wechsel zu einer Rechtsform ohne abweichendes Wirtschaftsjahr auf Januar zurück, auch ohne Angabe", async () => {
    await guard.saveCompany(actor, { ...(await eingabe()), wirtschaftsjahrBeginn: 10 }, today);
    await guard.saveCompany(actor, { ...(await eingabe()), rechtsform: "einzelunternehmen", wirtschaftsjahrBeginn: undefined }, today);
    expect((await company.loadCompany()).wirtschaftsjahrBeginn).toBe(1);
  });

  it("Kontenrahmen: nach der ersten Buchung fest, in App und Datenbank (drizzle/0101), auch zum Kalenderjahreswechsel", async () => {
    await sql`update company set kontenrahmen = 'SKR03', wirtschaftsjahr_beginn = 10`;
    // Gebucht im Dezember 2025: Die Jahressperre (0457) greift im neuen Kalenderjahr nicht, der Wechsel wäre mitten im Wirtschaftsjahr
    await cash.createCashEntry(actor, { kind: "einlage", date: "2025-12-01", amount: 5_000 }, "2025-12-01");
    expect((await guard.settingsLocks("2026-01-02")).kontenrahmen).toMatch(/ab der ersten Buchung fest/);
    await expect(guard.saveCompany(actor, { ...(await eingabe()), kontenrahmen: "SKR04" }, "2026-01-02")).rejects.toThrow(/^Kontenrahmen: /);
    expect(await failure(sql`update company set kontenrahmen = 'SKR04'`)).toMatch(
      /Der Kontenrahmen einer GmbH oder UG lässt sich nur vor der ersten Buchung festlegen/,
    );
  });

  it("Ist/Soll und Kleinunternehmer bleiben bei Beginn Oktober im Kalenderjahr (§ 16 Abs. 1 Satz 2 UStG)", async () => {
    await sql`update company set wirtschaftsjahr_beginn = 10`;
    // Gebucht im November 2025: Wirtschaftsjahr 2026 (01.10.2025 bis 30.09.2026), Kalenderjahr 2025
    await cash.createCashEntry(actor, { kind: "einlage", date: "2025-11-03", amount: 5_000 }, "2025-11-03");
    // Am 02.01.2026 ist im Kalenderjahr 2026 noch nichts gebucht: Wechsel zum Jahreswechsel der Umsatzsteuer frei
    const locks = await guard.settingsLocks("2026-01-02");
    expect(locks).toMatchObject({ versteuerung: null, kleinunternehmer: null });
    await guard.saveCompany(actor, { ...(await eingabe()), versteuerung: "ist" }, "2026-01-02");
    expect((await company.loadCompany()).versteuerung).toBe("ist");
    // Eine Buchung im Kalenderjahr 2026 sperrt beides wieder
    await cash.createCashEntry(actor, { kind: "einlage", date: "2026-01-02", amount: 5_000 }, "2026-01-02");
    expect(await guard.settingsLocks("2026-01-02")).toMatchObject({
      versteuerung: expect.stringMatching(/Im Jahr 2026/),
      kleinunternehmer: expect.any(String),
    });
  });

  it("lehnt einen Wechsel des Kontenrahmens bei abweichendem Wirtschaftsjahr auch vor der ersten Buchung ab", async () => {
    // Zusammen mit dem Beginn festlegen geht (Einrichtung, Übernahme einer Einstellungsdatei)
    await guard.saveCompany(actor, { ...(await eingabe()), wirtschaftsjahrBeginn: 10, kontenrahmen: "SKR03" }, today);
    // Mit gespeichertem Beginn Oktober nicht mehr; das Feld nennt den Grund
    expect((await guard.settingsLocks(today)).kontenrahmen).toMatch(/erst den Beginn des Wirtschaftsjahres auf Januar stellen/);
    await expect(guard.saveCompany(actor, { ...(await eingabe()), kontenrahmen: "SKR04" }, today)).rejects.toThrow(
      /^Kontenrahmen: Bei abweichendem Wirtschaftsjahr lässt sich der Kontenrahmen nicht wechseln/,
    );
    // Zurück auf Januar, dann geht der Wechsel
    await guard.saveCompany(actor, { ...(await eingabe()), wirtschaftsjahrBeginn: 1 }, today);
    await guard.saveCompany(actor, { ...(await eingabe()), kontenrahmen: "SKR04" }, today);
    expect(await company.loadCompany()).toMatchObject({ kontenrahmen: "SKR04", wirtschaftsjahrBeginn: 1 });
  });
});
