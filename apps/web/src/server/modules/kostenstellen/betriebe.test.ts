import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";

describe.skipIf(!testDatabaseUrl)("Betriebe (PostgreSQL, #484)", () => {
  let sql: postgres.Sql;
  let m: typeof import("./index.ts");
  const actor = "test-betriebe";

  beforeAll(async () => {
    sql = await setupTestDb();
    m = await import("./index.ts");
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  async function firma(rechtsform: string, taetigkeit = "Photovoltaik", einkunftsart: string | null = "gewerbe") {
    await leeren(sql)`truncate audit_log, cost_centers, betriebe, company cascade`;
    await sql`insert into company (id, name, rechtsform, taetigkeit, einkunftsart) values (1, 'Test', ${rechtsform}, ${taetigkeit}, ${einkunftsart})`;
  }

  beforeEach(() => firma("einzelunternehmen"));

  it("legt beim ersten Einschalten den Fallback-Betrieb aus den Firmendaten an, auch im e.K.", async () => {
    await m.setBetriebe(actor, true);
    expect(await m.listBetriebe()).toEqual([
      { id: expect.any(String), name: "Photovoltaik", einkunftsart: "gewerbe", isFallback: true, ohneVorsteuerabzug: null },
    ]);
    await firma("ek", "IT-Beratung", "selbstaendig");
    await m.setBetriebe(actor, true);
    expect(await m.listBetriebe()).toMatchObject([{ name: "IT-Beratung", einkunftsart: "selbstaendig", isFallback: true }]);
  });

  it("nennt den ersten Betrieb ohne Tätigkeit Hauptbetrieb und übernimmt eine fehlende Einkunftsart", async () => {
    await firma("einzelunternehmen", "", null);
    await m.setBetriebe(actor, true);
    expect(await m.listBetriebe()).toMatchObject([{ name: "Hauptbetrieb", einkunftsart: null, isFallback: true }]);
  });

  it("lehnt GbR, GmbH und UG ab und legt dabei nichts an", async () => {
    for (const rechtsform of ["gbr", "gmbh", "ug"]) {
      await firma(rechtsform);
      await expect(m.setBetriebe(actor, true)).rejects.toThrow(/Einzelunternehmen/);
      expect(await m.listBetriebe()).toEqual([]);
    }
  });

  it("legt beim Aus- und Wiedereinschalten keinen zweiten ersten Betrieb an und behält die Zuordnungen", async () => {
    await m.setBetriebe(actor, true);
    const [fallback] = await m.listBetriebe();
    const pv = await m.createCostCenter(actor, { dimension: "kost1", code: "PV1", name: "PV 1", betriebId: fallback!.id });
    await m.setBetriebe(actor, false);
    await m.setBetriebe(actor, true);
    await m.setBetriebe(actor, true);
    expect(await m.listBetriebe()).toHaveLength(1);
    expect((await m.listCostCenters()).find((k) => k.id === pv)?.betriebId).toBe(fallback!.id);
    expect(await sql`select mehrere_betriebe from company`).toEqual([{ mehrere_betriebe: true }]);
  });

  it("hält höchstens einen Fallback und die Namen ohne Rücksicht auf Groß- und Kleinschreibung eindeutig", async () => {
    await m.setBetriebe(actor, true);
    await expect(sql`insert into betriebe (name, is_fallback, created_by) values ('Zweiter', true, 'test')`).rejects.toThrow(/betriebe_is_fallback_key/);
    await expect(m.createBetrieb(actor, { name: "  photovoltaik ", einkunftsart: "gewerbe" })).rejects.toThrow(/gibt es schon/);
    const lehre = await m.createBetrieb(actor, { name: "Lehrtätigkeit", einkunftsart: "selbstaendig" });
    await expect(m.updateBetrieb(actor, lehre, { name: "PHOTOVOLTAIK", einkunftsart: "selbstaendig" })).rejects.toThrow(/gibt es schon/);
    expect((await m.listBetriebe()).map((b) => [b.name, b.isFallback])).toEqual([
      ["Photovoltaik", true],
      ["Lehrtätigkeit", false],
    ]);
  });

  it("sortiert den Fallback zuerst, dann nach der Anlage, und ändert die Reihenfolge beim Umbenennen nicht", async () => {
    await m.setBetriebe(actor, true);
    const zzz = await m.createBetrieb(actor, { name: "Zzz", einkunftsart: "gewerbe" });
    await m.createBetrieb(actor, { name: "Mmm", einkunftsart: "gewerbe" });
    await m.createBetrieb(actor, { name: "Bbb", einkunftsart: "gewerbe" });
    expect((await m.listBetriebe()).map((b) => b.name)).toEqual(["Photovoltaik", "Zzz", "Mmm", "Bbb"]);
    await m.updateBetrieb(actor, zzz, { name: "Aaa", einkunftsart: "gewerbe" });
    expect((await m.listBetriebe()).map((b) => b.name)).toEqual(["Photovoltaik", "Aaa", "Mmm", "Bbb"]);
  });

  it("speichert den Vorsteuerabzug dreiwertig: wie Firmendaten, ohne oder mit", async () => {
    await m.setBetriebe(actor, true);
    const [pv] = await m.listBetriebe();
    expect(pv).toMatchObject({ ohneVorsteuerabzug: null });
    const lehre = await m.createBetrieb(actor, { name: "Lehre", einkunftsart: "selbstaendig", ohneVorsteuerabzug: true });
    expect((await m.listBetriebe()).find((b) => b.id === lehre)).toMatchObject({ ohneVorsteuerabzug: true });
    await m.updateBetrieb(actor, lehre, { name: "Lehre", einkunftsart: "selbstaendig", ohneVorsteuerabzug: false });
    expect((await m.listBetriebe()).find((b) => b.id === lehre)).toMatchObject({ ohneVorsteuerabzug: false });
    await m.updateBetrieb(actor, lehre, { name: "Lehre", einkunftsart: "selbstaendig", ohneVorsteuerabzug: null });
    expect((await m.listBetriebe()).find((b) => b.id === lehre)).toMatchObject({ ohneVorsteuerabzug: null });
  });

  it("ändert nur die Einkunftsart oder nur die Schreibweise des eigenen Namens, ohne den Betrieb für einen anderen gleichen Namens zu halten", async () => {
    await m.setBetriebe(actor, true);
    const lehre = await m.createBetrieb(actor, { name: "Lehre", einkunftsart: "selbstaendig" });
    await m.updateBetrieb(actor, lehre, { name: "Lehre", einkunftsart: "gewerbe" });
    await m.updateBetrieb(actor, lehre, { name: "LEHRE", einkunftsart: "gewerbe" });
    expect((await m.listBetriebe()).find((b) => b.id === lehre)).toMatchObject({ name: "LEHRE", einkunftsart: "gewerbe" });
  });

  it("meldet beim Ändern einen Namen, den eine gleichzeitige Änderung belegt, als Fachfehler wie beim Anlegen", async () => {
    await m.setBetriebe(actor, true);
    const lehre = await m.createBetrieb(actor, { name: "Lehre", einkunftsart: "selbstaendig" });
    const [pv] = await m.listBetriebe();
    // Eine andere Sitzung benennt Photovoltaik in „Beratung“ um und hält ihre Transaktion offen: Die Prüfung in
    // updateBetrieb sieht den Namen noch nicht, erst der Index betriebe_name_key entscheidet nach ihrem Commit
    let freigeben!: () => void;
    const offen = new Promise<void>((resolve) => {
      freigeben = resolve;
    });
    let umbenannt!: () => void;
    const gesperrt = new Promise<void>((resolve) => {
      umbenannt = resolve;
    });
    const andere = sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'test', true)`;
      await tx`update betriebe set name = 'Beratung' where id = ${pv!.id}`;
      umbenannt();
      await offen;
    });
    await gesperrt;
    const aendern = m.updateBetrieb(actor, lehre, { name: "Beratung", einkunftsart: "selbstaendig" }).then(
      () => null,
      (error: unknown) => error,
    );
    for (let i = 0; i < 200; i++) {
      const [w] = await sql`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`;
      if (w!.n > 0) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    freigeben();
    await andere;
    const fehler = await aendern;
    expect(fehler).toBeInstanceOf(Error);
    expect((fehler as Error).message).toBe("Einen Betrieb „Beratung“ gibt es schon.");
    expect((await m.listBetriebe()).map((b) => b.name)).toEqual(["Beratung", "Lehre"]);
  });

  it("legt Betriebe nur bei eingeschalteten Betrieben an und prüft den Namen", async () => {
    await expect(m.createBetrieb(actor, { name: "Lehre", einkunftsart: "selbstaendig" })).rejects.toThrow(/nicht eingeschaltet/);
    await m.setBetriebe(actor, true);
    await expect(m.createBetrieb(actor, { name: " ", einkunftsart: "gewerbe" })).rejects.toThrow(/Name/);
    await expect(m.createBetrieb(actor, { name: "x".repeat(81), einkunftsart: "gewerbe" })).rejects.toThrow(/Name/);
  });

  it("zählt beim Namen Zeichen wie die Datenbank, nicht UTF-16-Einheiten", async () => {
    await m.setBetriebe(actor, true);
    const id = await m.createBetrieb(actor, { name: "Sonne", einkunftsart: "gewerbe" });
    await expect(m.createBetrieb(actor, { name: "🌞".repeat(81), einkunftsart: "gewerbe" })).rejects.toThrow(/Name/);
    await m.updateBetrieb(actor, id, { name: "🌞".repeat(80), einkunftsart: "gewerbe" });
    expect((await m.listBetriebe()).find((b) => b.id === id)?.name).toBe("🌞".repeat(80));
  });

  it("ändert Betriebe nur, solange sie eingeschaltet sind und die Rechtsform passt", async () => {
    await m.setBetriebe(actor, true);
    const [erster] = await m.listBetriebe();
    await m.setBetriebe(actor, false);
    await expect(m.updateBetrieb(actor, erster!.id, { name: "Aus", einkunftsart: "gewerbe" })).rejects.toThrow(/nicht eingeschaltet/);
    await m.setBetriebe(actor, true);
    await sql`update company set rechtsform = 'gmbh' where id = 1`;
    await expect(m.updateBetrieb(actor, erster!.id, { name: "GmbH", einkunftsart: "gewerbe" })).rejects.toThrow(/nicht eingeschaltet/);
    expect(await m.listBetriebe()).toMatchObject([{ name: "Photovoltaik", einkunftsart: "gewerbe" }]);
  });

  it("ändert Name und Einkunftsart, hält die Änderung im Audit-Log fest und lässt das Löschen nicht zu", async () => {
    await m.setBetriebe(actor, true);
    const [erster] = await m.listBetriebe();
    await m.updateBetrieb(actor, erster!.id, { name: "PV-Betrieb", einkunftsart: "selbstaendig" });
    expect(await m.listBetriebe()).toMatchObject([{ name: "PV-Betrieb", einkunftsart: "selbstaendig", isFallback: true }]);
    expect(await sql`select action, actor from audit_log where table_name = 'betriebe' order by seq`).toEqual([
      { action: "INSERT", actor },
      { action: "UPDATE", actor },
    ]);
    await expect(sql`delete from betriebe`).rejects.toThrow(/nicht löschen/);
    await expect(sql`truncate betriebe cascade`).rejects.toThrow();
  });
});
