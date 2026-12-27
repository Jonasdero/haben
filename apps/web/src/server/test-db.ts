import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type postgres from "postgres";
import { testClient } from "./test-db-client.ts";
import { captureVorlage, parseFastLeeren, readVorlageStand, tryFastReset } from "./test-db-vorlage.ts";
import { databaseName, setTestEnv, testDatabaseUrl, withDatabase, workerDocumentsPath } from "./test-umgebung.ts";

export { testDatabaseUrl };

/*
 * Integrationstests laufen nur mit TEST_DATABASE_URL. Die Datenbank dort dient nur als Einstieg: Daneben legen die
 * Tests <name>_vorlage (einmal je Lauf migriert, `setup` als globalSetup) und je Vitest-Worker <name>_<Nummer> an,
 * damit die Testdateien parallel laufen. Alle werden dabei gelöscht und neu angelegt.
 *
 * Zwischen Testdateien auf demselben Worker leert `setupTestDb` die Worker-Datenbank per DELETE, stellt die Startzeilen
 * der Migrationen und alle Sequenzen wieder her, statt 700+ Mal DROP/CREATE DATABASE samt globalem Checkpoint
 * auszulösen. Weicht der Schema-Fingerabdruck (Tabellen, Spalten, Defaults, Constraints, Trigger, Funktionen, Policies,
 * Indizes, Rollen, Schemata samt Rechten, DB-Parameter, Migrationen) von der Vorlage ab oder fordert ein Test `{ freshDb: true }` an,
 * wird die Datenbank frisch geklont.
 */
const baseUrl = process.env.TEST_DATABASE_URL;

export interface SetupTestDbOptions {
  /** Datenbank trotz passendem Schema-Fingerabdruck frisch aus der Vorlage klonen */
  freshDb?: boolean;
  /** Echte Typst-PDFs statt Platzhalter-PDF rendern (für Tests, die PDF-Inhalt, Schriften oder Bilder prüfen) */
  echtePdf?: boolean;
}

/** Name der migrierten Vorlage, aus der jede Testdatei ihre Datenbank klont */
function templateName(url: string): string {
  return `${databaseName(url)}_vorlage`;
}

/*
 * Temp-Ordner der Tests: `setup` legt je Lauf $TMPDIR/haben-test-<PID>-… an und setzt TMPDIR, TMP und TEMP darauf. Worker und ihre
 * Kindprozesse erben das, jedes `tmpdir()` zeigt also in den Ordner des Laufs, den `setup` am Ende löscht. Bricht ein
 * Lauf ab, ohne aufzuräumen, löscht der nächste Lauf dessen Ordner, sobald der Prozess nicht mehr lebt.
 */
const RUN_PREFIX = "haben-test-";

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Löscht Ordner abgebrochener Läufe, deren Prozess nicht mehr läuft; Ordner laufender Läufe bleiben */
export function removeAbandonedRunDirs(base = tmpdir()): void {
  for (const name of readdirSync(base)) {
    const pid = Number(new RegExp(`^${RUN_PREFIX}(\\d+)-`).exec(name)?.[1]);
    if (pid && pid !== process.pid && !processAlive(pid)) rmSync(join(base, name), { recursive: true, force: true });
  }
}

/** Legt den Temp-Ordner eines Laufs unter `base` an, nach dem Aufräumen abgebrochener Läufe; `remove` löscht ihn samt Inhalt */
export function createRunDir(base = tmpdir()): { root: string; remove: () => void } {
  removeAbandonedRunDirs(base);
  const root = mkdtempSync(join(base, `${RUN_PREFIX}${process.pid}-`));
  return { root, remove: () => rmSync(root, { recursive: true, force: true }) };
}

/** TMPDIR, TMP und TEMP zeigen auf `dir` (Windows liest TEMP und TMP); die Rückgabe stellt die alten Werte wieder her */
export function redirectTempDirs(dir: string): () => void {
  const names = ["TMPDIR", "TMP", "TEMP"] as const;
  const before = names.map((name) => process.env[name]);
  for (const name of names) process.env[name] = dir;
  return () =>
    names.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name];
      else process.env[name] = before[i];
    });
}

/**
 * Belegordner des Workers: je Worker einer, beim nächsten Aufruf geleert. Ein Ordner je Testdatei sammelte sich sonst
 * bis zum Ende des Laufs an.
 */
export function workerDocumentsDir(): string {
  const dir = workerDocumentsPath();
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Wendet alle Migrationen auf die Datenbank hinter `url` an */
export async function migrateTestDb(url: string): Promise<void> {
  const sql = testClient(url);
  try {
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(drizzle(sql), { migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)) });
  } finally {
    await sql.end();
  }
}

/** Legt `database` neu an, als Kopie von `template` (ohne Vorlage leer); bestehende Verbindungen dorthin werden getrennt */
async function recreateDatabase(url: string, database: string, template?: string): Promise<void> {
  const admin = testClient(url);
  try {
    await admin`drop database if exists ${admin(database)} with (force)`;
    // Ab PostgreSQL 15 (Strategie WAL_LOG) kopiert das eine kleine Vorlage in rund 0,1 s; Migrationen bräuchten 0,6 s
    if (template) await admin`create database ${admin(database)} template ${admin(template)}`;
    else await admin`create database ${admin(database)}`;
  } finally {
    await admin.end();
  }
}

/** Setzt die Umgebung und bringt die Datenbank des Workers auf den Stand der Vorlage. */
export async function setupTestDb(options: SetupTestDbOptions = {}): Promise<postgres.Sql> {
  setTestEnv();
  workerDocumentsDir();
  process.env.HABEN_TEST_STUB_PDF = options.echtePdf ? "" : "1";
  const vorlage = options.freshDb ? null : readVorlageStand();
  let sql = vorlage ? await tryFastReset(testDatabaseUrl!, vorlage) : null;
  if (!sql) {
    await recreateDatabase(baseUrl!, databaseName(testDatabaseUrl!), templateName(baseUrl!));
    sql = testClient(testDatabaseUrl!);
  }
  // Drizzle stellt den Client beim Einbinden um (Datum und Zeit als Text, JSON unverändert schreiben);
  // die Tests sind darauf geschrieben, wie für den Client der App
  const { drizzle } = await import("drizzle-orm/postgres-js");
  drizzle(sql);
  return sql;
}

/**
 * Leert Tabellen zwischen zwei Testfällen: `await leeren(sql)\`truncate … cascade\``. Auf festgeschriebenen und nur
 * anhängbaren Tabellen lehnen Trigger TRUNCATE/DELETE ab (0201). Die Tests schalten dafür nur in dieser einen Transaktion
 * die Trigger ab (`session_replication_role = replica`). Für bekannte Tabellen der Vorlage nutzt leeren DELETE statt
 * TRUNCATE, weil TRUNCATE je Tabelle und Index neue Dateien anlegt (~130 ms vs. ~3 ms).
 *
 * Wird `audit_chain` geleert, legt leeren den Kopf der Kette neu an. Wird `audit_log` geleert, trägt `auditNachtragen`
 * verbliebene Zeilen nur anhängbarer Tabellen wieder ein.
 */
export function leeren(sql: postgres.Sql) {
  return async (strings: TemplateStringsArray, ...values: never[]): Promise<void> => {
    if (!/^\s*truncate\s/i.test(strings[0] ?? "")) throw new Error("leeren ist nur für TRUNCATE gedacht");
    const raw = strings.join("");
    const vorlage = values.length === 0 ? readVorlageStand() : null;
    const fast = vorlage ? parseFastLeeren(raw, vorlage) : null;
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      if (fast) {
        await tx.unsafe(fast.tables.map((t) => `delete from public."${t}";`).join(" "));
        if (fast.restartIdentity && vorlage) {
          const tableSet = new Set(fast.tables);
          for (const seq of vorlage.sequences) {
            if (seq.ownedTable && tableSet.has(seq.ownedTable)) await tx`select setval(${`public."${seq.name}"`}, ${seq.startValue}::bigint, false)`;
          }
        }
      } else {
        await tx(strings, ...values);
      }
      const hasChain = fast ? fast.tables.includes("audit_chain") : /\baudit_chain\b/.test(raw);
      const hasLog = fast ? fast.tables.includes("audit_log") : /\baudit_log\b/.test(raw);
      if (hasChain) await tx`insert into audit_chain (id, seq, hash) values (1, 0, haben_audit_genesis())`;
      if (hasLog) {
        await tx`set local session_replication_role = origin`;
        await auditNachtragen(tx);
      }
    });
  };
}

/**
 * Stellt einen Zustand her, den die Trigger sonst verhindern, etwa eine Instanz ohne aktiven Inhaber wie im SSO-Modus
 * (#3937). Nur diese eine Transaktion läuft ohne Trigger, auch ohne Audit-Log.
 */
export async function ohneTrigger(sql: postgres.Sql, work: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<void> {
  await sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await work(tx);
  });
}

/** Schaltet die Sperren abgelöster Spalten; ihre Trigger erkennt man an der gemeinsamen Funktion */
const spaltensperren = (tx: postgres.TransactionSql, zustand: "enable" | "disable") =>
  tx.unsafe(`do $$ declare t record; begin
    for t in select tgrelid::regclass as tabelle, tgname from pg_trigger where tgfoid = to_regproc('public.haben_reject_retired_column') loop
      execute format('alter table %s ${zustand} trigger %I', t.tabelle, t.tgname);
    end loop;
  end $$`);

/**
 * Schreibt Altbestand in abgelöste Spalten, etwa Kategorie und Privatanteil am Beleg aus der Zeit vor den Positionen
 * (#1975). Anders als bei `ohneTrigger` ruhen nur die Sperren dieser Spalten, und nur in dieser einen Transaktion;
 * Festschreibung, Audit-Log und Siegel gelten weiter.
 */
export async function altbestandSchreiben(sql: postgres.Sql, work: (tx: postgres.TransactionSql) => Promise<unknown>): Promise<void> {
  await sql.begin(async (tx) => {
    await spaltensperren(tx, "disable");
    await work(tx);
    await spaltensperren(tx, "enable");
  });
}

/**
 * Dokument des Siegels einer Zeile (#2780): die Spalten der Zeile, Kindzeilen als Liste unter ihrer Tabelle; Binärdaten als
 * SHA-256. null, wenn die Zeile kein Siegel hat.
 */
// biome-ignore lint/suspicious/noExplicitAny: Aufbau je Art verschieden, die Tests greifen gezielt auf Felder zu
export async function siegelDokument(sql: postgres.Sql | postgres.TransactionSql, tabelle: string, zeile: string): Promise<Record<string, any> | null> {
  const [row] = await sql<{ dokument: Record<string, unknown> }[]>`select d.body::jsonb as dokument
    from seals s join seal_documents d on d.seal_id = s.id where s.table_name = ${tabelle} and s.row_id = ${zeile}`;
  return row?.dokument ?? null;
}

/**
 * Trägt jede Zeile der nur anhängbaren Tabellen ohne Eintrag ins Audit-Log ein (wie der Nachtrag in 0339), nach einem
 * geleerten `audit_log`. Der Stichtag der Hashes (`audit_hash_since`, 0356) beginnt dann wieder bei 0, mit eigenem
 * Eintrag, sonst meldete die Prüfung ihn als nicht belegt.
 */
export async function auditNachtragen(tx: postgres.TransactionSql): Promise<void> {
  const [stichtag] = await tx<{ neu: boolean }[]>`select to_regclass('audit_hash_since') is not null
    and not exists (select 1 from audit_log where table_name = 'audit_hash_since') as neu`;
  if (stichtag?.neu) {
    await tx`set local session_replication_role = replica`;
    await tx`delete from audit_hash_since`;
    await tx`set local session_replication_role = origin`;
    await tx`insert into audit_hash_since (id, seq) values (1, 0)`;
  }
  // Wie haben_audit: ab 0356 mit den Hashes von PDF und XML, sonst meldete die Prüfung die Zeile
  const [hashFunktion] = await tx<{ da: boolean }[]>`select to_regprocedure('haben_audit_omitted_sha256(anyelement)') is not null as da`;
  const hashes = hashFunktion?.da ? " || haben_audit_omitted_sha256(t)" : "";
  await tx.unsafe(`DO $$
    DECLARE tbl text; hat boolean;
    BEGIN
      FOREACH tbl IN ARRAY haben_audited_append_only_tables() LOOP
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %1$I)', tbl) INTO hat;
        IF hat THEN
          EXECUTE format($q$
            INSERT INTO audit_log (actor, table_name, row_id, action, old_value, new_value)
            SELECT 'test:leeren', %1$L, coalesce(x.j ->> 'id', (x.j ->> 'year') || coalesce(':' || (x.j ->> 'contact_id'), '')),
                   'INSERT', NULL, x.j
              FROM (SELECT (to_jsonb(t) - haben_audit_omitted_columns())${hashes} AS j FROM %1$I t) x
             WHERE NOT EXISTS (SELECT 1 FROM audit_log a WHERE a.table_name = %1$L)
          $q$, tbl);
        END IF;
      END LOOP;
    END $$`);
  // Formate der Siegel (#2780) legt die Migration an; die Prüfung vergleicht sie mit ihrem Eintrag im Audit-Log
  const [formate] = await tx<{ da: boolean }[]>`select to_regclass('seal_formats') is not null as da`;
  if (formate?.da) {
    await tx`insert into audit_log (actor, table_name, row_id, action, old_value, new_value)
      select 'test:leeren', 'seal_formats', null, 'INSERT', null, to_jsonb(f) - haben_audit_omitted_columns()
        from seal_formats f
       where not exists (select 1 from audit_log a where a.table_name = 'seal_formats')
       order by f.table_name, f.format`;
  }
}

/**
 * globalSetup von Vitest: legt den Temp-Ordner des Laufs an und lenkt TMPDIR, TMP und TEMP dorthin (die Worker erben das),
 * dann migriert es mit TEST_DATABASE_URL einmal je Lauf die Vorlage und speichert ihren Zustand für schnelles Leeren.
 * Die zurückgegebene Funktion löscht den Temp-Ordner am Ende des Laufs.
 */
export async function setup(): Promise<() => void> {
  const { root, remove } = createRunDir();
  const restore = redirectTempDirs(root);
  // Vitest ruft im Watch-Modus nach einer Änderung der Konfiguration erst teardown, dann wieder setup im selben Prozess
  const teardown = () => {
    restore();
    remove();
  };
  if (!baseUrl) return teardown;
  try {
    const template = templateName(baseUrl);
    await recreateDatabase(baseUrl, template);
    const vorlageUrl = withDatabase(baseUrl, template);
    await migrateTestDb(vorlageUrl);
    await captureVorlage(vorlageUrl, root);
  } catch (error) {
    teardown();
    throw error;
  }
  return teardown;
}
