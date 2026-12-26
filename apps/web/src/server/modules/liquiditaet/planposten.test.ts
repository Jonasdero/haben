import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { ACTOR, firma, kunde } from "./test-liquiditaet.ts";

/*
 * Planposten (#2760) gegen Postgres: anlegen, ändern und löschen mit Eintrag im Änderungsprotokoll, in der Vorschau mit Quelle
 * „Von Hand“, ohne Wirkung auf Journal und Umsatzsteuer, abgelaufen nach dem letzten Termin, im Szenario wegzulassen.
 */

const HEUTE = "2026-11-20";

describe.skipIf(!testDatabaseUrl)("Liquiditätsvorschau: Planposten (Postgres)", () => {
  let sql: postgres.Sql;
  let contacts: typeof import("../stammdaten/contacts.ts");
  let liquiditaet: typeof import("./index.ts");

  const ENTNAHME = {
    text: "Privatentnahme",
    richtung: "aus" as const,
    betrag: 300_000,
    ersterTermin: "2026-12-01",
    rhythmus: "P1M" as const,
    ende: null,
    sicherheit: "erwartet" as const,
  };
  const LAPTOP = { ...ENTNAHME, text: "Laptop", betrag: 250_000, ersterTermin: "2026-12-10", rhythmus: null };

  beforeAll(async () => {
    sql = await setupTestDb();
    contacts = await import("../stammdaten/contacts.ts");
    liquiditaet = await import("./index.ts");
  }, 30_000);

  beforeEach(async () => {
    await firma(sql, { kontenrahmen: "SKR03", versteuerung: "ist" });
    await leeren(sql)`truncate liquidity_plan_items`;
    await sql`insert into vat_frequencies (year, from_month, frequency) values (2026, 1, 'monatlich'), (2027, 1, 'monatlich') on conflict do nothing`;
    const [konto] = await sql<
      { id: string }[]
    >`insert into bank_accounts (name, purpose, iban) values ('Giro', 'geschaeft', 'DE02100100100006820101') returning id`;
    await sql`insert into bank_imports (bank_account_id, filename, sha256, format, period_from, period_to, closing_balance, added, skipped)
      values (${konto!.id}, 'a.csv', ${"0".repeat(64)}, 'camt', '2026-11-01', '2026-11-19', 2000000, 1, 0)`;
  });

  afterAll(async () => {
    await sql?.end();
  });

  const alle = (v: import("@haben/core").Vorschau) => v.zeitraeume.flatMap((z) => z.posten);
  const protokoll = () =>
    sql<{ action: string; actor: string; alt: Record<string, unknown> | null; neu: Record<string, unknown> | null }[]>`
      select action, actor, old_value as alt, new_value as neu from audit_log where table_name = 'liquidity_plan_items' order by seq`;

  it("anlegen, ändern und löschen stehen mit Person und Werten im Änderungsprotokoll", async () => {
    const vorher = (await protokoll()).length;
    const id = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...ENTNAHME, text: "  Privatentnahme  " });
    expect(await liquiditaet.listPlanposten()).toEqual([{ id, version: 1, ...ENTNAHME }]);

    expect(
      await liquiditaet.savePlanposten(ACTOR, { bestehend: { id, version: 1 }, ...ENTNAHME, betrag: 350_000, ende: "2027-06-30", sicherheit: "fest" }),
    ).toBe(id);
    expect(await liquiditaet.listPlanposten()).toEqual([{ id, version: 2, ...ENTNAHME, betrag: 350_000, ende: "2027-06-30", sicherheit: "fest" }]);

    await liquiditaet.deletePlanposten(ACTOR, { id, version: 2 });
    expect(await liquiditaet.listPlanposten()).toEqual([]);

    const eintraege = (await protokoll()).slice(vorher);
    expect(eintraege.map((e) => [e.action, e.actor])).toEqual([
      ["INSERT", ACTOR],
      ["UPDATE", ACTOR],
      ["DELETE", ACTOR],
    ]);
    expect(eintraege[1]).toMatchObject({ alt: { amount: 300_000, end_date: null }, neu: { amount: 350_000, end_date: "2027-06-30" } });
    expect(eintraege[2]!.alt).toMatchObject({ text: "Privatentnahme", first_date: "2026-12-01", recurrence: "P1M" });
  });

  it("listet nach dem ersten Termin, nicht nach dem Anlegen", async () => {
    await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP });
    await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...ENTNAHME });
    expect((await liquiditaet.listPlanposten()).map((p) => p.text)).toEqual(["Privatentnahme", "Laptop"]);
  });

  it("ändern und löschen treffen nur den einen", async () => {
    const entnahme = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...ENTNAHME });
    const laptop = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP });
    await liquiditaet.savePlanposten(ACTOR, { bestehend: { id: laptop, version: 1 }, ...LAPTOP, betrag: 300_000 });
    expect(await liquiditaet.listPlanposten()).toEqual([
      { id: entnahme, version: 1, ...ENTNAHME },
      { id: laptop, version: 2, ...LAPTOP, betrag: 300_000 },
    ]);
    await liquiditaet.deletePlanposten(ACTOR, { id: laptop, version: 2 });
    expect(await liquiditaet.listPlanposten()).toEqual([{ id: entnahme, version: 1, ...ENTNAHME }]);
  });

  it("überschreibt und löscht nichts, was ein zweites Fenster inzwischen geändert hat", async () => {
    const id = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP });
    const alterStand = { id, version: 1 };
    await liquiditaet.savePlanposten(ACTOR, { bestehend: alterStand, ...LAPTOP, betrag: 300_000 });
    const meldung = "Der Planposten wurde zwischenzeitlich geändert oder gelöscht.";
    await expect(liquiditaet.savePlanposten(ACTOR, { bestehend: alterStand, ...LAPTOP, text: "Notebook" })).rejects.toThrow(meldung);
    await expect(liquiditaet.deletePlanposten(ACTOR, alterStand)).rejects.toThrow(meldung);
    expect(await liquiditaet.listPlanposten()).toEqual([{ id, version: 2, ...LAPTOP, betrag: 300_000 }]);
  });

  it("ein gelöschter Planposten lässt sich nicht mehr ändern", async () => {
    const id = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP });
    await liquiditaet.deletePlanposten(ACTOR, { id, version: 1 });
    await expect(liquiditaet.savePlanposten(ACTOR, { bestehend: { id, version: 1 }, ...LAPTOP })).rejects.toThrow("zwischenzeitlich geändert oder gelöscht");
    // Zweimal löschen, etwa aus zwei Fenstern, ist kein Fehler
    await liquiditaet.deletePlanposten(ACTOR, { id, version: 1 });
    expect(await liquiditaet.listPlanposten()).toEqual([]);
  });

  it.each([
    ["ohne Text", { text: "   " }],
    ["Betrag 0", { betrag: 0 }],
    ["Betrag negativ", { betrag: -100 }],
    ["Ende vor dem ersten Termin", { ende: "2026-11-30" }],
    ["Ende bei einem einmaligen", { rhythmus: null, ende: "2027-01-31" }],
    ["unmöglicher Tag", { ersterTermin: "2027-02-30" }],
    ["vertipptes Jahr", { ersterTermin: "0206-12-01" }],
    ["Jahr nach 2099", { ersterTermin: "2100-01-01" }],
    ["Text über 200 Zeichen", { text: "x".repeat(201) }],
    ["Betrag über 1 Mrd. €", { betrag: 100_000_000_001 }],
  ])("lehnt ab: %s", async (_, falsch) => {
    // Schon das Schema, nicht erst die Datenbank: Nur dessen Meldung ist für die Person gedacht
    expect(liquiditaet.planpostenSchema.safeParse({ bestehend: null, ...ENTNAHME, ...falsch }).success).toBe(false);
    await expect(liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...ENTNAHME, ...falsch })).rejects.toThrow();
    expect(await liquiditaet.listPlanposten()).toEqual([]);
  });

  it("die Datenbank hält dieselben Regeln und lässt kein TRUNCATE zu", async () => {
    const neu = (werte: string) =>
      sql.unsafe(`insert into liquidity_plan_items (text, direction, amount, first_date, recurrence, end_date, certainty) values (${werte})`);
    await expect(neu(`' ', 'aus', 1, '2026-12-01', null, null, 'fest'`)).rejects.toThrow(/liquidity_plan_items_text/);
    await expect(neu(`'x', 'weg', 1, '2026-12-01', null, null, 'fest'`)).rejects.toThrow(/liquidity_plan_items_direction/);
    await expect(neu(`'x', 'aus', 0, '2026-12-01', null, null, 'fest'`)).rejects.toThrow(/liquidity_plan_items_amount/);
    await expect(neu(`'x', 'aus', 1, '2026-12-01', 'P1W', null, 'fest'`)).rejects.toThrow(/liquidity_plan_items_recurrence/);
    await expect(neu(`'x', 'aus', 1, '2026-12-01', null, '2026-12-31', 'fest'`)).rejects.toThrow(/liquidity_plan_items_end/);
    await expect(neu(`'x', 'aus', 1, '2026-12-01', 'P1M', '2026-11-30', 'fest'`)).rejects.toThrow(/liquidity_plan_items_end/);
    await expect(neu(`'x', 'aus', 1, '2026-12-01', null, null, 'sicher'`)).rejects.toThrow(/liquidity_plan_items_certainty/);
    await expect(sql`truncate liquidity_plan_items`).rejects.toThrow();
  });

  it("steht sechsmal in der Vorschau über 6 Monate und ändert weder Journal noch Umsatzsteuer", async () => {
    const contactId = await kunde(contacts);
    await sql`insert into invoices (kind, status, number, locked_at, issue_date, due_date, service_to, net, tax, gross, buyer, contact_id)
      values ('rechnung', 'final', 'RE-1', now(), '2026-11-16', '2026-11-30', '2026-11-16', 100000, 19000, 119000, '{"name":"Nordwerk"}'::jsonb, ${contactId})`;
    const buchungen = () => sql`select (select count(*)::int from journal_entries) as journal, (select count(*)::int from vat_returns) as ust`;
    const vorher = await liquiditaet.liquiditaetsvorschau(HEUTE, "6m");
    const buchungenVorher = await buchungen();
    const id = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...ENTNAHME });
    const nachher = await liquiditaet.liquiditaetsvorschau(HEUTE, "6m");

    const eigene = alle(nachher.vorschau).filter((p) => p.quelle.art === "planposten");
    expect(eigene.map((p) => [p.datum, p.richtung, p.betrag, p.text, p.quelle.id])).toEqual(
      ["2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01", "2027-04-01", "2027-05-01"].map((tag) => [tag, "aus", 300_000, "Privatentnahme", id]),
    );
    expect(alle(nachher.vorschau).filter((p) => p.quelle.art !== "planposten")).toEqual(alle(vorher.vorschau));
    expect(alle(vorher.vorschau).some((p) => p.quelle.art === "umsatzsteuer")).toBe(true);
    expect(nachher.vorschau.ende).toBe(vorher.vorschau.ende - 1_800_000);
    expect(await buchungen()).toEqual(buchungenVorher);
  });

  it("ein einmaliger mit Termin gestern zählt nicht und gilt als abgelaufen", async () => {
    const ohne = await liquiditaet.liquiditaetsvorschau(HEUTE, "13w");
    const id = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP, ersterTermin: "2026-11-19" });
    const mit = await liquiditaet.liquiditaetsvorschau(HEUTE, "13w");
    expect(mit.vorschau).toEqual(ohne.vorschau);
    expect(mit.planposten).toEqual([{ id, version: 1, ...LAPTOP, ersterTermin: "2026-11-19", abgelaufenAm: "2026-11-19", inVorschau: false }]);
    await liquiditaet.savePlanposten(ACTOR, { bestehend: { id, version: 1 }, ...LAPTOP });
    expect((await liquiditaet.liquiditaetsvorschau(HEUTE, "13w")).planposten).toMatchObject([{ abgelaufenAm: null, inVorschau: true }]);
  });

  it("warnt vor dem Mindestbestand, wenn erst ein Planposten ihn unterschreitet", async () => {
    await sql`update company set mindestbestand = 1800000`;
    expect(await liquiditaet.mindestbestandWarnung(HEUTE)).toBeNull();
    await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP });
    expect(await liquiditaet.mindestbestandWarnung(HEUTE)).toMatchObject({ datum: "2026-12-10", stand: 1_750_000 });
  });

  it("lässt im Szenario einen oder alle weg, die Vorschau daneben bleibt", async () => {
    expect((await liquiditaet.liquiditaetsvorschau(HEUTE, "4w", { ohnePlanposten: "alle" })).szenario).toBeNull();
    await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...ENTNAHME });
    const laptop = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP });
    const ohne = await liquiditaet.liquiditaetsvorschau(HEUTE, "4w");
    expect(ohne.szenario).toBeNull();
    const enden = async (id: string) => {
      const bericht = await liquiditaet.liquiditaetsvorschau(HEUTE, "4w", { ohnePlanposten: id });
      expect(bericht.vorschau).toEqual(ohne.vorschau);
      return bericht.szenario?.vorschau.ende ?? null;
    };
    expect(ohne.vorschau.ende).toBe(1_450_000);
    expect(await enden(laptop)).toBe(1_700_000);
    expect(await enden("alle")).toBe(2_000_000);
    // Aus einem alten Link: Diesen Planposten gibt es nicht mehr, dann gibt es auch kein Szenario
    expect(await enden("11111111-1111-4111-8111-111111111111")).toBeNull();
  });

  it("verbindet das Weglassen mit „Kunde zahlt später“", async () => {
    const contactId = await kunde(contacts);
    await sql`insert into invoices (kind, status, number, locked_at, issue_date, due_date, service_to, net, tax, gross, buyer, contact_id)
      values ('rechnung', 'final', 'RE-2', now(), '2026-11-16', '2026-11-30', '2026-11-16', 100000, 0, 100000, '{"name":"Nordwerk"}'::jsonb, ${contactId})`;
    const laptop = await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP });
    await liquiditaet.savePlanposten(ACTOR, { bestehend: null, ...LAPTOP, text: "Messe", betrag: 80_000 });
    const optionen = { szenario: { kunde: contactId, tage: 45 }, ohnePlanposten: laptop };
    const { vorschau, szenario } = await liquiditaet.liquiditaetsvorschau(HEUTE, "4w", optionen);
    expect([vorschau.eingaenge, vorschau.ausgaenge]).toEqual([100_000, 330_000]);
    expect([szenario!.vorschau.eingaenge, szenario!.vorschau.ausgaenge]).toEqual([0, 80_000]);
    // Nur die verschobene Rechnung kommt nach dem Ende, der weggelassene Planposten nie
    expect(szenario!.nachDemEnde).toEqual({ anzahl: 1, betrag: 100_000 });
  });
});
