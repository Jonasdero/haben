import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

/*
 * `bun run dev:daten`: füllt eine leere Datenbank aus DATABASE_URL mit Testdaten für Dev-Server und Screenshots
 * (testdaten/anlegen.ts). Migriert vorher wie `bun run db:migrate`; eine Datenbank mit Konto bleibt unberührt.
 */

/** Ob es schon ein Konto gibt; ohne Tabelle `user` ist die Datenbank leer oder nicht migriert. Vor der Migration geprüft */
async function hatKonto(url: string): Promise<boolean> {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [tabelle] = await sql<{ name: string | null }[]>`select to_regclass('public."user"')::text as name`;
    if (!tabelle?.name) return false;
    const [konten] = await sql<{ n: number }[]>`select count(*)::int as n from "user"`;
    return (konten?.n ?? 0) > 0;
  } finally {
    await sql.end();
  }
}

const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL fehlt, in apps/web/.env oder der Umgebung.");
  process.exit(1);
}
if (await hatKonto(url)) {
  console.error("Die Datenbank hat schon ein Konto. Testdaten nur in eine leere Datenbank, etwa nach createdb.");
  process.exit(1);
}

const web = fileURLToPath(new URL("../../../", import.meta.url));
const migration = spawnSync("bun", ["src/server/db/migrate.ts"], { cwd: web, stdio: "inherit" });
if (migration.status !== 0) process.exit(migration.status ?? 1);

// Erst nach der Migration laden: db/index.ts öffnet beim Import den Pool
const { closeDatabase } = await import("../db/index.ts");
const { testdatenAnlegen, TESTZUGANG } = await import("./anlegen.ts");

/** Legt an und meldet, was; 0 bei Erfolg, sonst 1 mit der Meldung */
async function ausfuehren(): Promise<number> {
  try {
    const start = performance.now();
    const angelegt = await testdatenAnlegen();
    console.log(`Testdaten angelegt in ${((performance.now() - start) / 1000).toFixed(1)} s:`);
    for (const [was, anzahl] of Object.entries(angelegt)) console.log(`  ${was}: ${anzahl}`);
    console.log(`Anmelden mit ${TESTZUGANG.email} und dem Passwort ${TESTZUGANG.password}`);
    return 0;
  } catch (fehler) {
    console.error(fehler instanceof Error ? fehler.message : fehler);
    return 1;
  } finally {
    await closeDatabase();
  }
}

process.exit(await ausfuehren());
