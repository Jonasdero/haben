import { sql as raw } from "drizzle-orm";
import nodemailer from "nodemailer";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { erklaerbar } from "../../../lib/pruefbericht.ts";
import { runReadOnly } from "../../db/actor.ts";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { IntegrityProblem } from "./integrity.ts";

/*
 * Der Inhaber vermerkt einen Befund der Kettenprüfung als erklärt (#2267). Die Fälle bleiben festgeschrieben, weil
 * checkIntegrity über die eigene Verbindung der App liest; jeder Test sucht deshalb nur seine eigenen Zeilen.
 */
describe.skipIf(!testDatabaseUrl)("Erklärte Befunde der Kettenprüfung (Postgres, #2267)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  let integrity: typeof import("./integrity.ts");
  let erklaerung: typeof import("./befund-erklaerung.ts");
  let nr = 0;

  beforeAll(async () => {
    sql = await setupTestDb();
    integrity = await import("./integrity.ts");
    erklaerung = await import("./befund-erklaerung.ts");
    await sql`insert into "user" (id, name, email) values ('max', 'Max Muster', 'max@example.com')`;
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  /** An den Triggern vorbei, wie jemand mit Zugang zur Datenbank */
  const vorbei = (work: (tx: postgres.TransactionSql) => Promise<unknown>) =>
    sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await work(tx);
    });

  async function kassenzeile() {
    nr += 1;
    const [row] = await sql`insert into cash_entries (number, date, amount, kind, text)
      values (${nr}, '2026-03-01', 100, 'einlage', ${`Einlage ${nr}`}) returning id`;
    return row!.id as string;
  }

  /** Neue und erklärte Befunde zu einer Zeile */
  async function befunde(zeile: string) {
    const { problems, erklaert } = await integrity.checkIntegrity();
    return { neu: problems.filter((p) => p.zeile === zeile), erklaert: erklaert.filter((p) => p.zeile === zeile) };
  }

  const erklaere = (befund: IntegrityProblem, begruendung = "Mit der Steuerberatung geklärt") =>
    erklaerung.explainFinding("max", { ...erklaerbar(befund)!, begruendung });

  it("führt einen gelöschten Datensatz samt Siegel nach dem Vermerk als erklärt, mit Begründung, Datum und Benutzer", async () => {
    const id = await kassenzeile();
    await vorbei(async (tx) => {
      await tx`delete from cash_entries where id = ${id}`;
      await tx`delete from seals where row_id = ${id}`;
    });
    const vorher = await befunde(id);
    expect(vorher).toEqual({ neu: [expect.objectContaining({ befund: "Siegel fehlt, steht aber im Audit-Log", seq: expect.any(Number) })], erklaert: [] });

    await erklaere(vorher.neu[0]!, "  Doppelt erfasst und in der Datenbank entfernt ");

    const nachher = await befunde(id);
    expect(nachher.neu).toEqual([]);
    expect(nachher.erklaert).toEqual([
      {
        ...vorher.neu[0],
        erklaerung: { begruendung: "Doppelt erfasst und in der Datenbank entfernt", von: "Max Muster", am: expect.any(Date), nr: expect.any(Number) },
      },
    ]);
    const [eintrag] = await sql`select actor, new_value ->> 'reason' as grund from audit_log
      where table_name = 'integrity_explanations' and new_value ->> 'row_id' = ${id}`;
    expect(eintrag).toEqual({ actor: "max", grund: "Doppelt erfasst und in der Datenbank entfernt" });
  });

  it("meldet einen erklärten Datensatz wieder als neu, wenn ihn jemand noch einmal ändert", async () => {
    const id = await kassenzeile();
    const betrag = (amount: number) => vorbei((tx) => tx`update cash_entries set amount = ${amount} where id = ${id}`);
    await betrag(200);
    const [erster] = (await befunde(id)).neu;
    expect(erster!.befund).toBe("Tabellen weichen vom Dokument ab");
    await erklaere(erster!);
    expect((await befunde(id)).neu).toEqual([]);

    await betrag(300);
    const danach = await befunde(id);
    expect(danach.neu).toEqual([expect.objectContaining({ befund: "Tabellen weichen vom Dokument ab" })]);
    expect(danach.erklaert).toEqual([]);

    // Zurück auf den erklärten Stand: Der Vermerk passt wieder
    await betrag(200);
    expect((await befunde(id)).neu).toEqual([]);
  });

  it("meldet auch eine weitere Änderung am Dokument eines Siegels und am Siegel selbst", async () => {
    const id = await kassenzeile();
    const dokument = (text: string) => vorbei((tx) => tx`update seal_documents set body = ${text} where seal_id = (select id from seals where row_id = ${id})`);
    await dokument('{"id": 1}');
    // Beide Befunde haben denselben Stand; ein Vermerk gilt trotzdem nur für seinen
    const beide = (await befunde(id)).neu;
    expect(beide.map((p) => p.befund).sort()).toEqual(["Inhalt passt nicht zum Siegel", "Tabellen weichen vom Dokument ab"]);
    await erklaere(beide[0]!);
    expect((await befunde(id)).neu).toEqual([beide[1]]);
    await erklaere(beide[1]!);
    expect((await befunde(id)).neu).toEqual([]);
    await dokument('{"id": 2}');
    expect((await befunde(id)).neu.map((p) => p.befund)).toContain("Inhalt passt nicht zum Siegel");
    await dokument('{"id": 1}');
    expect((await befunde(id)).neu).toEqual([]);
    await vorbei((tx) => tx`update seals set digest = repeat('0', 64) where row_id = ${id}`);
    expect((await befunde(id)).neu.map((p) => p.befund)).toContain("Inhalt passt nicht zum Siegel");
  });

  it("erkennt eine weitere Änderung an einem erklärten Eintrag im Audit-Log", async () => {
    await kassenzeile();
    const [eintrag] = await sql`select id, seq from audit_log where table_name = 'cash_entries' order by seq desc limit 1`;
    const id = String(eintrag!.id);
    const akteur = (actor: string) => vorbei((tx) => tx`update audit_log set actor = ${actor} where id = ${id}`);
    await akteur("jemand");
    const [befund] = (await befunde(id)).neu;
    expect(befund).toMatchObject({ art: "kette", befund: "Inhalt passt nicht zum Hash" });
    await erklaere(befund!);
    expect((await befunde(id)).neu).toEqual([]);
    await akteur("jemand anderes");
    expect((await befunde(id)).neu).toHaveLength(1);
    await akteur("jemand");
    expect((await befunde(id)).neu).toEqual([]);

    // Der Vergleich mit einem Prüfwert von außerhalb nennt die Kette weiter beschädigt
    const kopf = (await integrity.chainHead())!;
    expect(await integrity.checkPruefwert(kopf.seq, kopf.hash)).toMatchObject({ status: "beschaedigt", first: Number(eintrag!.seq) });
  });

  it("erkennt eine weitere Änderung an einer nur anhängbaren Zeile ohne Siegel", async () => {
    const [konto] = await sql`insert into bank_accounts (name, iban) values ('Giro', 'DE89370400440532013000') returning id`;
    const [abruf] = await sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped)
      values (${konto!.id}, 'Auszug', ${"1".repeat(64)}, 'camt', 1, 0) returning id`;
    const id = abruf!.id as string;
    const name = (filename: string) => vorbei((tx) => tx`update bank_imports set filename = ${filename} where id = ${id}`);
    await name("Auszug A");
    const [befund] = (await befunde(id)).neu;
    expect(befund!.befund).toBe("Zeile weicht vom Audit-Log ab");
    await erklaere(befund!);
    expect((await befunde(id)).neu).toEqual([]);
    await name("Auszug B");
    expect((await befunde(id)).neu).toHaveLength(1);
  });

  it("lässt einen Vermerk nicht gelten, der nicht im Audit-Log steht oder von ihm abweicht", async () => {
    const [gefaelscht, geaendert] = [await kassenzeile(), await kassenzeile()];
    await vorbei((tx) => tx`update cash_entries set amount = 999 where id in (${gefaelscht}, ${geaendert})`);
    await erklaere((await befunde(geaendert)).neu[0]!);
    const [p] = (await befunde(gefaelscht)).neu;
    await vorbei(async (tx) => {
      await tx`insert into integrity_explanations (kind, table_name, row_id, finding, state_hash, reason, created_by)
        values (${p!.art}, ${p!.tabelle}, ${gefaelscht}, ${p!.befund}, ${p!.stand!}, 'Alles in Ordnung', 'max')`;
      await tx`update integrity_explanations set reason = 'Anders' where row_id = ${geaendert}`;
    });

    expect(await befunde(gefaelscht)).toEqual({ neu: [p], erklaert: [] });
    expect((await befunde(geaendert)).erklaert).toEqual([]);
    const { problems } = await integrity.checkIntegrity();
    const vermerke = problems.filter((x) => x.tabelle === "integrity_explanations");
    expect(vermerke.map((x) => x.befund).sort()).toEqual(["Zeile steht nicht im Audit-Log", "Zeile weicht vom Audit-Log ab"]);
    // Ein Vermerk über einen Vermerk gäbe der Fälschung ihre Wirkung zurück
    expect(vermerke.map((x) => x.stand)).toEqual([null, null]);
    await vorbei((tx) => tx`delete from integrity_explanations where row_id = ${gefaelscht}`);
  });

  it("lässt einen Vermerk nicht gelten, dessen Eintrag im Audit-Log von jemand anderem stammt, und nimmt danach einen echten an", async () => {
    const id = await kassenzeile();
    await vorbei((tx) => tx`update cash_entries set amount = 321 where id = ${id}`);
    const [p] = (await befunde(id)).neu;
    // Mit eingeschalteten Triggern, aber ohne Akteur: Das Protokoll nennt niemanden, der Vermerk nennt Max
    await sql`insert into integrity_explanations (kind, table_name, row_id, finding, state_hash, reason, created_by)
      values (${p!.art}, ${p!.tabelle}, ${id}, ${p!.befund}, ${p!.stand!}, 'Alles in Ordnung', 'max')`;
    expect(await befunde(id)).toEqual({ neu: [p], erklaert: [] });
    await erklaere(p!, "Vom Inhaber geklärt");
    const { neu, erklaert } = await befunde(id);
    expect(neu).toEqual([]);
    expect(erklaert.map((x) => x.erklaerung.begruendung)).toEqual(["Vom Inhaber geklärt"]);
  });

  it.each([
    ["Begründung", (tx: postgres.TransactionSql, id: string) => tx`update integrity_explanations set reason = 'Anders' where row_id = ${id}`],
    [
      "Datum",
      (tx: postgres.TransactionSql, id: string) => tx`update integrity_explanations set created_at = created_at - interval '1 year' where row_id = ${id}`,
    ],
  ])("lässt nach einem Vermerk mit geändertem Feld (%s) einen neuen zu", async (_feld, aendere) => {
    const id = await kassenzeile();
    await vorbei((tx) => tx`update cash_entries set amount = 654 where id = ${id}`);
    const [p] = (await befunde(id)).neu;
    await erklaere(p!, "Erster");
    await vorbei((tx) => aendere(tx, id));
    expect(await befunde(id)).toEqual({ neu: [p], erklaert: [] });
    await erklaere(p!, "Zweiter");
    expect((await befunde(id)).erklaert.map((x) => x.erklaerung.begruendung)).toEqual(["Zweiter"]);
  });

  it("verlangt, dass der Eintrag im Audit-Log jedes Feld des Vermerks nennt", async () => {
    const id = await kassenzeile();
    await vorbei((tx) => tx`update cash_entries set amount = 432 where id = ${id}`);
    const [p] = (await befunde(id)).neu;
    await erklaere(p!);
    const eintrag = () =>
      sql`select seq, new_value::text as inhalt from audit_log where table_name = 'integrity_explanations' and new_value ->> 'row_id' = ${id}`;
    const [vorher] = await eintrag();
    try {
      await vorbei((tx) => tx`update audit_log set new_value = new_value - 'reason' where seq = ${vorher!.seq}`);
      expect(await befunde(id)).toEqual({ neu: [p], erklaert: [] });
      // Ein Eintrag, der sich nicht als Vermerk lesen lässt, bricht die übrige Prüfung nicht ab
      for (const kaputt of ["5", "[]", `{"created_at": "gestern"}`]) {
        await vorbei((tx) => tx`update audit_log set new_value = ${kaputt}::text::jsonb where seq = ${vorher!.seq}`);
        expect(await befunde(id)).toEqual({ neu: [p], erklaert: [] });
      }
    } finally {
      await vorbei((tx) => tx`update audit_log set new_value = ${vorher!.inhalt}::text::jsonb where seq = ${vorher!.seq}`);
    }
    expect((await befunde(id)).erklaert).toHaveLength(1);
  });

  it("lässt einen Vermerk nach einem Update mit neuem Siegelformat gelten, bis jemand die neue Spalte ändert", async () => {
    const { db } = await import("../../db/index.ts");
    const id = await kassenzeile();
    await vorbei((tx) => tx`delete from seals where row_id = ${id}`);
    const offen = (await befunde(id)).neu;
    for (const p of offen) await erklaere(p);
    const zurueck = new Error("zurückrollen");
    const lauf = db.transaction(async (tx) => {
      const zahl = async () => {
        const { problems, erklaert } = await integrity.chainProblems(tx);
        return { neu: problems.filter((p) => p.zeile === id).length, erklaert: erklaert.filter((p) => p.zeile === id).length };
      };
      await tx.execute(raw`select haben_migration_begin()`);
      await tx.execute(raw`alter table cash_entries add column vermerk boolean not null default false`);
      const [neu] = await tx.execute<{ q: string }>(raw`select haben_seal_builder_sql('haben_doc_cash_entries_99', '{"tabelle": "cash_entries"}') as q`);
      await tx.execute(raw.raw(neu!.q));
      await tx.execute(raw`select haben_seal_format('cash_entries', 'haben_doc_cash_entries_99')`);
      expect(await zahl()).toEqual({ neu: 0, erklaert: offen.length });
      await tx.execute(raw`set local session_replication_role = replica`);
      await tx.execute(raw`update cash_entries set vermerk = true where id = ${id}`);
      expect(await zahl()).toEqual({ neu: offen.length, erklaert: 0 });
      throw zurueck;
    });
    await expect(lauf).rejects.toBe(zurueck);
    expect(offen.length).toBeGreaterThan(0);
  });

  it("meldet einen Abbruch der Prüfung, wenn die Tabelle der Vermerke fehlt, statt mit einem Fehler zu enden", async () => {
    await sql`alter table integrity_explanations rename to weg`;
    try {
      const { problems } = await integrity.checkIntegrity();
      expect(problems.map((p) => p.befund)).toContainEqual(expect.stringContaining("Prüfung von Kette und Siegeln abgebrochen"));
    } finally {
      await sql`alter table weg rename to integrity_explanations`;
    }
  });

  it("nimmt Befunde zu Sperren und zum Kopf der Kette nicht an", async () => {
    await sql`alter table year_closings disable trigger year_closings_append_only`;
    await vorbei((tx) => tx`update audit_chain set hash = decode(repeat('00', 32), 'hex')`);
    try {
      const { problems } = await integrity.checkIntegrity();
      const offen = problems.filter((p) => p.art === "sperre" || p.art === "kopf");
      expect(offen.map((p) => p.art).sort()).toEqual(["kopf", "sperre"]);
      for (const p of offen) {
        expect(erklaerbar(p)).toBeNull();
        await expect(
          erklaerung.explainFinding("max", { ...p, zeile: p.zeile ?? "", stand: `0:${"0".repeat(64)}`, begruendung: "Geht nicht" } as never),
        ).rejects.toThrow("Diesen Befund gibt es so nicht mehr.");
      }
    } finally {
      await sql`alter table year_closings enable trigger year_closings_append_only`;
      await vorbei((tx) => tx`update audit_chain set hash = (select row_hash from audit_log order by seq desc limit 1)`);
    }
  });

  it("verlangt eine Begründung und einen Befund, den es genau so gibt, und legt keinen Vermerk doppelt an", async () => {
    const id = await kassenzeile();
    await vorbei((tx) => tx`update cash_entries set amount = 555 where id = ${id}`);
    const [p] = (await befunde(id)).neu;
    await expect(erklaere(p!, "   ")).rejects.toThrow("Gib eine Begründung ein.");
    await expect(erklaere(p!, "a\u0000b")).rejects.toThrow("ungültiges Zeichen");
    await expect(erklaere(p!, "x".repeat(501))).rejects.toThrow("höchstens 500 Zeichen");
    await expect(erklaere({ ...p!, befund: "Versiegelter Datensatz fehlt" })).rejects.toThrow("Diesen Befund gibt es so nicht mehr.");
    // Zwischen Anzeige und Vermerk noch einmal geändert
    await vorbei((tx) => tx`update cash_entries set amount = 556 where id = ${id}`);
    await expect(erklaere(p!)).rejects.toThrow("Diesen Befund gibt es so nicht mehr.");
    await vorbei((tx) => tx`update cash_entries set amount = 555 where id = ${id}`);
    await expect(runReadOnly(() => erklaere(p!))).rejects.toThrow("Lesezugriff");
    expect((await befunde(id)).neu).toEqual([p]);

    await Promise.all([erklaere(p!), erklaere(p!)]);
    await erklaere(p!);
    const [{ n }] = (await sql`select count(*)::int as n from integrity_explanations where row_id = ${id}`) as unknown as [{ n: number }];
    expect(n).toBe(1);
    await expect(sql`update integrity_explanations set reason = 'Anders' where row_id = ${id}`).rejects.toThrow();
    await expect(sql`delete from integrity_explanations where row_id = ${id}`).rejects.toThrow();
  });

  it("verdrängt mit vielen erklärten Befunden keinen neuen", async () => {
    const je = 101;
    const [{ start }] = (await sql`select coalesce(max(number), 0)::int as start from cash_entries`) as unknown as [{ start: number }];
    const ids = (
      await sql<{ id: string }[]>`insert into cash_entries (number, date, amount, kind, text)
        select ${start} + i, '2026-03-01', 100, 'einlage', 'Einlage ' || i from generate_series(1, ${je + 1}) i returning id`
    ).map((r) => r.id);
    nr = start + je + 1;
    const [neu, ...alte] = [ids.at(-1)!, ...ids.slice(0, je)];
    await vorbei((tx) => tx`update cash_entries set amount = 700 where id = any(${alte}::uuid[])`);
    await sql.begin(async (tx) => {
      await tx`select set_config('haben.actor', 'max', true)`;
      await tx`insert into integrity_explanations (kind, table_name, row_id, finding, state_hash, reason, created_by)
        select p.art, p.tabelle, p.zeile, p.befund, haben_befund_stand(p.art, p.tabelle, p.zeile, p.seq, p.befund), 'Testdaten', 'max'
          from haben_integrity_problems(500) p where p.zeile = any(${alte}::text[])`;
    });
    await vorbei((tx) => tx`update cash_entries set amount = 700 where id = ${neu}`);

    const report = await integrity.checkIntegrity();
    expect(report.erklaert.filter((p) => alte.includes(p.zeile!))).toHaveLength(je);
    expect(report.problems.filter((p) => p.zeile === neu)).toHaveLength(1);
    expect(report.truncated).toBe(false);

    // Mehr neue, als die Liste zeigt: Dann sagt der Bericht „oder mehr“
    await sql`insert into cash_entries (number, date, amount, kind, text)
      select ${nr} + i, '2026-03-02', 100, 'einlage', 'Weitere ' || i from generate_series(1, 150) i`;
    nr += 150;
    await vorbei((tx) => tx`update cash_entries set amount = 700 where date = '2026-03-02'`);
    expect((await integrity.checkIntegrity()).truncated).toBe(true);
  }, 60_000);
});

describe.skipIf(!testDatabaseUrl)("Erklärte Befunde in der Mail mit dem Prüfwert (Postgres, #2267)", { timeout: 60_000 }, () => {
  let sql: postgres.Sql;
  const sent: { subject: string; text: string; html: string }[] = [];
  const DAY = 24 * 60 * 60 * 1000;
  /** Vormittags in Berlin, so viele Tage ab heute */
  const at = (days: number) => {
    const date = new Date(Date.now() + days * DAY);
    date.setUTCHours(9, 0, 0, 0);
    return date;
  };

  beforeAll(async () => {
    sql = await setupTestDb();
    const mail = await import("../mail/mail.ts");
    mail.setMailTransportForTests(() => {
      const transport = nodemailer.createTransport({ jsonTransport: true });
      return {
        sendMail: async (message: (typeof sent)[number]) => {
          sent.push(message);
          return transport.sendMail(message);
        },
      } as unknown as ReturnType<typeof nodemailer.createTransport>;
    });
    await mail.saveMailSettings("test", {
      host: "smtp.example.com",
      port: 465,
      secure: true,
      username: "max",
      password: "geheim",
      fromAddress: "haben@example.com",
      reminderTo: "max@example.com",
      remindersEnabled: false,
      reminderDays: [],
    });
    await sql`insert into "user" (id, name, email) values ('max', 'Max <Muster>', 'max@example.com')`;
  }, 30_000);

  afterAll(async () => {
    await sql?.end();
  });

  it("nennt erklärte Befunde getrennt und schlägt nur bei neuen Alarm", async () => {
    const { runDuePruefwertMail } = await import("./pruefwert-mail.ts");
    const { checkIntegrity } = await import("./integrity.ts");
    const { explainFinding } = await import("./befund-erklaerung.ts");
    const ids = (
      await sql<{ id: string }[]>`insert into cash_entries (number, date, amount, kind, text)
        values (1, '2026-03-01', 100, 'einlage', 'Eins'), (2, '2026-03-01', 100, 'einlage', 'Zwei') returning id`
    ).map((r) => r.id);
    const aendern = (id: string) =>
      sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`;
        await tx`update cash_entries set amount = 200 where id = ${id}`;
      });
    await aendern(ids[0]!);
    expect(await runDuePruefwertMail(at(1))).toMatchObject({ problems: 1 });
    expect(sent[0]!.subject).toMatch(/^Haben: Änderungsprotokoll mit Befunden/);
    expect(sent[0]!.text).not.toContain("rklärt");

    const [p] = (await checkIntegrity()).problems;
    await explainFinding("max", { ...erklaerbar(p!)!, begruendung: "Betrag nach Beleg berichtigt" });
    expect(await runDuePruefwertMail(at(9))).toMatchObject({ problems: 0 });
    expect(sent[1]!.subject).toMatch(/^Haben: Prüfwert des Änderungsprotokolls/);
    expect(sent[1]!.text).toContain("Prüfung von Kette, Siegeln und Sperren: kein neuer Befund");
    expect(sent[1]!.text).not.toContain("unverändert (");
    expect(sent[1]!.text).toContain("1 erklärter Befund. 1 Vermerk seit der letzten Mail:");
    expect(sent[1]!.text).toContain(`Kassenbuch ${ids[0]}: Tabellen weichen vom Dokument ab`);
    expect(sent[1]!.text).toMatch(/erklärt am \d{2}\.\d{2}\.\d{4} von Max <Muster>: „Betrag nach Beleg berichtigt“/);
    expect(sent[1]!.html).toContain("Max &lt;Muster&gt;");

    // Ein erklärter Befund allein ist kein Anlass für eine weitere Mail
    expect(await runDuePruefwertMail(at(17))).toBeNull();

    await aendern(ids[1]!);
    expect(await runDuePruefwertMail(at(19))).toMatchObject({ problems: 1 });
    expect(sent[2]!.subject).toMatch(/^Haben: Änderungsprotokoll mit Befunden/);
    expect(sent[2]!.text).toContain("1 neuer Befund. Die Datenbank wurde außerhalb von Haben verändert.");
    expect(sent[2]!.text).toContain("1 erklärter Befund:");

    // Vermerke seit der letzten Mail stehen immer einzeln da, sonst ginge ein untergeschobener zwischen älteren unter
    const weitere = (
      await sql<{ id: string }[]>`insert into cash_entries (number, date, amount, kind, text)
        select 2 + i, '2026-03-01', 100, 'einlage', 'Weitere ' || i from generate_series(1, 4) i returning id`
    ).map((r) => r.id);
    for (const id of weitere) await aendern(id);
    for (const p of (await checkIntegrity()).problems) await explainFinding("max", { ...erklaerbar(p)!, begruendung: "Geklärt" });
    expect(await runDuePruefwertMail(at(27))).toMatchObject({ problems: 0 });
    expect(sent[3]!.text).toContain("6 erklärte Befunde. 5 Vermerke seit der letzten Mail:");
    for (const id of [ids[1]!, ...weitere]) expect(sent[3]!.text).toContain(id);
    expect(sent[3]!.text).not.toContain(ids[0]!);
    expect(sent[3]!.text).toContain("Einzelheiten unter");

    await sql`insert into bank_accounts (name, iban) values ('Neu', 'DE00ERKLAERT')`;
    expect(await runDuePruefwertMail(at(35))).toMatchObject({ problems: 0 });
    expect(sent[4]!.text).toMatch(/6 erklärte Befunde: .* …\./);
    expect(sent[4]!.text.match(/erklärt am/g)).toHaveLength(3);
  });

  it("nennt einen Vermerk auch, wenn kein Befund zu ihm passt oder die Prüfung abbricht", async () => {
    const { runDuePruefwertMail } = await import("./pruefwert-mail.ts");
    const vermerke = async (begruendung: string) => {
      const [k] = await sql`select id from cash_entries where number = 1`;
      await sql.begin(async (tx) => {
        await tx`select set_config('haben.actor', 'max', true)`;
        await tx`insert into integrity_explanations (kind, table_name, row_id, finding, state_hash, reason, created_by)
          values ('abgleich', 'cash_entries', ${k!.id}, 'Auf Vorrat', ${"0".repeat(64)}, ${begruendung}, 'max')`;
      });
    };
    await vermerke("Nie gesehen");
    expect(await runDuePruefwertMail(at(43))).toMatchObject({ problems: 0 });
    expect(sent.at(-1)!.text).toMatch(/6 erklärte Befunde\. 1 Vermerk seit der letzten Mail: Kassenbuch .*Auf Vorrat .*„Nie gesehen“/);

    await vermerke("Beim Abbruch");
    await sql`alter table integrity_explanations rename to weg`;
    try {
      expect(await runDuePruefwertMail(at(51))).not.toBeNull();
    } finally {
      await sql`alter table weg rename to integrity_explanations`;
    }
    expect(sent.at(-1)!.text).toContain("Prüfung von Kette und Siegeln abgebrochen");
    expect(sent.at(-1)!.text).toMatch(/1 Vermerk seit der letzten Mail: .*„Beim Abbruch“/);
  });
});
