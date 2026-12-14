import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { BrowserContext } from "@playwright/test";
import type postgres from "postgres";
import { testClient, zeilenAusJsonEinfuegen } from "../src/server/test-db-client.ts";
import { currentDay, SESSION } from "./daten.ts";
import { appDatabaseUrlFuer, type Durchlauf, databaseUrlFuer } from "./durchlaeufe.ts";

/**
 * Abzug einer Einrichtung (#1742): die Datenbank als Vorlage daneben (CREATE DATABASE … TEMPLATE), dazu die Belegdateien
 * und die Sitzung. Ohne Durchlauf der Stand nach app.spec.ts: „mit-daten“ beginnt mit dem Einspielen statt mit der
 * Einrichtung im Browser; mit E2E_ABZUG=1 aus einem früheren Lauf, ohne „ablauf“ (playwright.config.ts). Mit Durchlauf
 * der Stand nach dessen Einrichtung, den jeder seiner Abschnitte (ABZUG_AUS in e2e/durchlaeufe.ts) in die eigene
 * Datenbank einspielt. Eine Vorlagendatenbank braucht kein pg_dump in der Version des Servers, Sichern und Einspielen
 * dauern Sekunden.
 * https://www.postgresql.org/docs/18/manage-ag-templatedbs.html
 */

const WURZEL = fileURLToPath(new URL("../.e2e-abzug/", import.meta.url));
const ordner = (durchlauf?: Durchlauf) => `${WURZEL}${durchlauf ?? "ablauf"}/`;
// Muss zu DOCUMENTS_DIR der Server in playwright.config.ts passen
const belege = (durchlauf?: Durchlauf) => `${process.env.E2E_DOCUMENTS_DIR ?? "test-results/e2e-belege"}${durchlauf ? `-${durchlauf}` : ""}`;

/** Was den Stand bestimmt: Migrationen, die Einrichtung und der Tag, von dem aus die Daten datiert sind */
export function fingerabdruck(durchlauf?: Durchlauf): string {
  const hash = createHash("sha256");
  const drizzle = fileURLToPath(new URL("../drizzle/", import.meta.url));
  for (const datei of readdirSync(drizzle)
    .filter((name) => name.endsWith(".sql"))
    .sort())
    hash.update(readFileSync(drizzle + datei));
  for (const datei of [`${durchlauf ?? "app"}.spec.ts`, "einrichtung.ts", "daten.ts", "abzug.ts"]) hash.update(readFileSync(new URL(datei, import.meta.url)));
  hash.update(currentDay());
  return hash.digest("hex");
}

/** Die Datenbank des Durchlaufs; Name endet wie verlangt auf „e2e“ */
function datenbank(durchlauf?: Durchlauf) {
  const url = new URL(databaseUrlFuer(durchlauf));
  const name = url.pathname.slice(1);
  if (!/e2e$/i.test(name)) throw new Error(`Die E2E-Datenbank muss auf „e2e“ enden, nicht „${name}“.`);
  return { url, name };
}

/** Die Vorlage liegt neben der Datenbank: haben_e2e → haben_abzug_e2e, haben_belege_steuern_e2e → haben_belege_steuern_abzug_e2e */
const vorlageFuer = (durchlauf?: Durchlauf) => datenbank(durchlauf).name.replace(/e2e$/i, "abzug_e2e");

const bezeichner = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** `quelle` als `kopie` anlegen. Der laufende Server baut getrennte Verbindungen neu auf, deshalb mehrere Versuche */
async function kopieren(admin: postgres.Sql, quelle: string, kopie: string) {
  await admin.unsafe(`drop database if exists ${bezeichner(kopie)} with (force)`);
  for (let versuch = 1; ; versuch++) {
    await admin`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${quelle} and pid <> pg_backend_pid()`;
    try {
      await admin.unsafe(`create database ${bezeichner(kopie)} template ${bezeichner(quelle)}`);
      return;
    } catch (error) {
      // 55006 object_in_use: eine Verbindung zur Quelle kam zwischen Trennen und Kopieren wieder, oder ein anderer
      // Abschnitt kopiert gerade dieselbe Vorlage
      if ((error as { code?: string }).code !== "55006" || versuch === 50) throw error;
      await new Promise((weiter) => setTimeout(weiter, 100));
    }
  }
}

const verwaltung = (url: URL) => testClient(Object.assign(new URL(url), { pathname: "/postgres" }).toString(), { max: 1, onnotice: () => {} });

interface AbzugDaten {
  tabellen: { tabelle: string; zeilenJson: string }[];
  sequenzen: { name: string; wert: string; aufgerufen: boolean }[];
}

/** Exportiert alle nicht-leeren Tabellen und Sequenzen einer Vorlagendatenbank als JSON (unabhängig von der pg_dump-Version) */
export async function abzugDatenExportieren(dbUrl: string, zielDatei: string): Promise<void> {
  const sql = testClient(dbUrl, { max: 1, onnotice: () => {} });
  try {
    const tableRows = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public' order by tablename`;
    const tabellen: { tabelle: string; zeilenJson: string }[] = [];
    for (const { tablename } of tableRows) {
      const [res] = await sql.unsafe<{ rows_json: string | null }[]>(`select jsonb_agg(to_jsonb(t))::text as rows_json from public."${tablename}" t`);
      if (res?.rows_json) tabellen.push({ tabelle: tablename, zeilenJson: res.rows_json });
    }
    const seqRows = await sql<{ sequencename: string; wert: string; aufgerufen: boolean }[]>`
      select sequencename, coalesce(last_value, start_value)::text as wert, (last_value is not null) as aufgerufen
      from pg_sequences where schemaname = 'public' order by sequencename`;
    const daten: AbzugDaten = {
      tabellen,
      sequenzen: seqRows.map((r) => ({ name: r.sequencename, wert: r.wert, aufgerufen: r.aufgerufen })),
    };
    writeFileSync(zielDatei, JSON.stringify(daten));
  } finally {
    await sql.end();
  }
}

/** Stellt eine Vorlagendatenbank aus einer exportierten JSON-Datei wieder her (Schema über db:migrate, Daten per replica-Transaktion) */
export async function abzugDatenImportieren(vorlageUrl: string, quellDatei: string): Promise<void> {
  const daten = JSON.parse(readFileSync(quellDatei, "utf8")) as AbzugDaten;
  const sql = testClient(vorlageUrl, { max: 1, onnotice: () => {} });
  try {
    const tableRows = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public' order by tablename`;
    const tableList = tableRows.map((r) => `'${r.tablename.replace(/'/g, "''")}'`).join(",");
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      if (tableList) {
        await tx.unsafe(`DO $$
          DECLARE tbl text; hat boolean;
          BEGIN
            FOREACH tbl IN ARRAY ARRAY[${tableList}] LOOP
              EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', tbl) INTO hat;
              IF hat THEN EXECUTE format('DELETE FROM public.%I', tbl); END IF;
            END LOOP;
          END $$`);
      }
      for (const { tabelle, zeilenJson } of daten.tabellen) {
        await zeilenAusJsonEinfuegen(tx, tabelle, zeilenJson);
      }
      if (daten.sequenzen.length > 0) {
        const names = daten.sequenzen.map((s) => `public."${s.name}"`);
        const values = daten.sequenzen.map((s) => s.wert);
        const called = daten.sequenzen.map((s) => s.aufgerufen);
        await tx`select setval(n::regclass, v, c) from unnest(${names}::text[], ${values}::bigint[], ${called}::boolean[]) as t(n, v, c)`;
      }
    });
  } finally {
    await sql.end();
  }
}

/**
 * Datenbank, Belege und Sitzung sichern: ohne Durchlauf nach app.spec.ts (Sitzung aus SESSION), mit Durchlauf nach dessen
 * Einrichtung (Sitzung aus `context`). Mit E2E_ABZUG_EXPORT=1 zusätzlich als JSON-Datei für andere CI-Runner.
 */
export async function abzugSichern(durchlauf?: Durchlauf, context?: BrowserContext): Promise<void> {
  const { url, name } = datenbank(durchlauf);
  const vorlage = vorlageFuer(durchlauf);
  const admin = verwaltung(url);
  try {
    await kopieren(admin, name, vorlage);
  } finally {
    await admin.end();
  }
  const ziel = ordner(durchlauf);
  rmSync(ziel, { recursive: true, force: true });
  mkdirSync(ziel, { recursive: true });
  if (existsSync(belege(durchlauf))) cpSync(belege(durchlauf), `${ziel}belege`, { recursive: true });
  if (context) await context.storageState({ path: `${ziel}sitzung.json` });
  else cpSync(SESSION, `${ziel}sitzung.json`);
  writeFileSync(`${ziel}info.json`, JSON.stringify({ fingerabdruck: fingerabdruck(durchlauf) }));
  if (process.env.E2E_ABZUG_EXPORT === "1" && !durchlauf) {
    const vorlageUrl = Object.assign(new URL(url), { pathname: `/${vorlage}` }).toString();
    await abzugDatenExportieren(vorlageUrl, `${ziel}daten.json`);
  }
}

/** Warum es keinen passenden Abzug gibt, oder null */
export function abzugFehlt(durchlauf?: Durchlauf): string | null {
  const info = `${ordner(durchlauf)}info.json`;
  if (!existsSync(info)) return "Es gibt noch keinen Abzug.";
  const { fingerabdruck: gesichert } = JSON.parse(readFileSync(info, "utf8")) as { fingerabdruck: string };
  return gesichert === fingerabdruck(durchlauf) ? null : "Der Abzug passt nicht mehr zu Migrationen, Einrichtung oder Datum.";
}

/**
 * Den Abzug von `quelle` in die Datenbank von `ziel` einspielen und die Belege in dessen DOCUMENTS_DIR legen. Ohne Durchlauf
 * (vor „mit-daten“) liegt die Sitzung danach in SESSION; mit Durchlauf gibt die Funktion den Pfad der Sitzung für
 * browser.newContext({ storageState }) zurück. Ein Cookie für localhost gilt an jedem Port, die Sitzung steht in der Kopie.
 */
export async function abzugEinspielen(quelle?: Durchlauf, ziel: Durchlauf | undefined = quelle): Promise<string> {
  const grund = abzugFehlt(quelle);
  if (grund) throw new Error(`${grund} Einmal ohne E2E_ABZUG laufen lassen, etwa \`bun run e2e --project mit-daten\`.`);
  const { url, name } = datenbank(ziel);
  const vorlage = vorlageFuer(quelle);
  const von = ordner(quelle);
  const admin = verwaltung(url);
  try {
    const [vorhanden] = await admin`select 1 from pg_database where datname = ${vorlage}`;
    if (!vorhanden && existsSync(`${von}daten.json`)) {
      await admin.unsafe(`create database ${bezeichner(vorlage)}`);
      try {
        const vorlageUrl = Object.assign(new URL(url), { pathname: `/${vorlage}` }).toString();
        const mig = spawnSync("bun", ["run", "db:migrate"], {
          cwd: fileURLToPath(new URL("..", import.meta.url)),
          env: { ...process.env, DATABASE_URL: vorlageUrl, MIGRATION_DATABASE_URL: "" },
          encoding: "utf8",
        });
        if (mig.status !== 0) throw new Error(`Migration der Vorlage fehlgeschlagen:\n${mig.stdout}${mig.stderr}`);
        await abzugDatenImportieren(vorlageUrl, `${von}daten.json`);
      } catch (fehler) {
        await admin.unsafe(`drop database if exists ${bezeichner(vorlage)} with (force)`);
        throw fehler;
      }
    }
    await kopieren(admin, vorlage, name);
  } finally {
    await admin.end();
  }
  // Rechte auf die Datenbank selbst (CONNECT, TEMPORARY) übernimmt die Kopie nicht; die Migration setzt sie wie beim Start
  const migration = spawnSync("bun", ["run", "db:migrate"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, DATABASE_URL: appDatabaseUrlFuer(ziel), MIGRATION_DATABASE_URL: process.env.E2E_APP_DATABASE_URL ? databaseUrlFuer(ziel) : "" },
    encoding: "utf8",
  });
  if (migration.status !== 0) throw new Error(`Migration nach dem Einspielen fehlgeschlagen:\n${migration.stdout}${migration.stderr}`);
  rmSync(belege(ziel), { recursive: true, force: true });
  if (existsSync(`${von}belege`)) cpSync(`${von}belege`, belege(ziel), { recursive: true });
  if (quelle) return `${von}sitzung.json`;
  cpSync(`${von}sitzung.json`, SESSION);
  return SESSION;
}
