import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type postgres from "postgres";
import { testClient, zeilenAusJsonEinfuegen } from "./test-db-client.ts";

const VORLAGE_DATEI = "vorlage.json";

export interface VorlageStand {
  fingerprint: string;
  tables: string[];
  /** Eltern-Tabelle -> Kind-Tabellen mit Fremdschlüssel auf sie (für schnelles CASCADE per DELETE in leeren) */
  fkChildren: Record<string, string[]>;
  seeds: { table: string; rowsJson: string }[];
  sequences: { name: string; value: string; isCalled: boolean; startValue: string; ownedTable: string | null }[];
}

/** Deterministischer SHA-256 über Schema, Defaults, Constraints, Trigger, Funktionen, Policies, Indizes, Rollen, Schemata, DB-Parameter und Migrationen */
export async function schemaFingerprint(sql: postgres.Sql): Promise<string> {
  const [row] = await sql<{ snap: unknown }[]>`
    select jsonb_build_object(
      'classes', coalesce((select jsonb_agg(jsonb_build_array(relname, relkind, relrowsecurity, relforcerowsecurity, coalesce(relacl::text, '')) order by relname)
        from pg_class where relnamespace = 'public'::regnamespace), '[]'::jsonb),
      'cols', coalesce((select jsonb_agg(jsonb_build_array(c.relname, a.attname, a.atttypid::regtype::text, a.attnotnull, a.attnum, coalesce(pg_get_expr(ad.adbin, ad.adrelid), '')) order by c.relname, a.attnum)
        from pg_attribute a join pg_class c on c.oid = a.attrelid
        left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attnum > 0 and not a.attisdropped), '[]'::jsonb),
      'constraints', coalesce((select jsonb_agg(jsonb_build_array(c.relname, con.conname, pg_get_constraintdef(con.oid)) order by c.relname, con.conname)
        from pg_constraint con join pg_class c on c.oid = con.conrelid
        where con.connamespace = 'public'::regnamespace), '[]'::jsonb),
      'triggers', coalesce((select jsonb_agg(jsonb_build_array(c.relname, t.tgname, t.tgenabled, pg_get_triggerdef(t.oid)) order by c.relname, t.tgname)
        from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where c.relnamespace = 'public'::regnamespace and not t.tgisinternal), '[]'::jsonb),
      'procs', coalesce((select jsonb_agg(jsonb_build_array(p.proname, pg_get_function_identity_arguments(p.oid), case when p.prokind = 'a' then p.prosrc else pg_get_functiondef(p.oid) end) order by p.proname, pg_get_function_identity_arguments(p.oid))
        from pg_proc p where p.pronamespace = 'public'::regnamespace), '[]'::jsonb),
      'policies', coalesce((select jsonb_agg(jsonb_build_array(tablename, policyname, cmd, roles, qual, with_check) order by tablename, policyname)
        from pg_policies where schemaname = 'public'), '[]'::jsonb),
      'indexes', coalesce((select jsonb_agg(jsonb_build_array(tablename, indexname, indexdef) order by tablename, indexname)
        from pg_indexes where schemaname = 'public'), '[]'::jsonb),
      'roles', coalesce((select jsonb_agg(jsonb_build_array(rolname, rolsuper, rolcreatedb, rolcreaterole, rolcanlogin) order by rolname)
        from pg_roles where rolname like 'haben%'), '[]'::jsonb),
      'schemas', coalesce((select jsonb_agg(nspname order by nspname)
        from pg_namespace where nspname not like 'pg_%' and nspname <> 'information_schema'), '[]'::jsonb),
      'dbacl', coalesce((select datacl::text from pg_database where datname = current_database()), ''),
      'dbsettings', coalesce((select jsonb_agg(jsonb_build_array(setrole::regrole::text, setconfig) order by setrole)
        from pg_db_role_setting where setdatabase = (select oid from pg_database where datname = current_database())), '[]'::jsonb),
      'migrations', coalesce((select jsonb_agg(jsonb_build_array(id, hash) order by id)
        from drizzle.__drizzle_migrations), '[]'::jsonb)
    ) as snap`;
  return createHash("sha256").update(JSON.stringify(row!.snap)).digest("hex");
}

/** Liest Tabellen, FK-Abhängigkeiten, Schema-Fingerabdruck, Startzeilen und alle Sequenzen aus der migrierten Vorlage */
export async function captureVorlage(url: string, root: string): Promise<void> {
  const sql = testClient(url);
  try {
    const fingerprint = await schemaFingerprint(sql);
    const tableRows = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public' order by tablename`;
    const tables = tableRows.map((r) => r.tablename);
    const fkRows = await sql<{ parent: string; child: string }[]>`
      select distinct p.relname as parent, c.relname as child
      from pg_constraint con
      join pg_class p on p.oid = con.confrelid
      join pg_class c on c.oid = con.conrelid
      where con.contype = 'f' and p.relnamespace = 'public'::regnamespace and c.relnamespace = 'public'::regnamespace
      order by parent, child`;
    const fkChildren: Record<string, string[]> = {};
    for (const { parent, child } of fkRows) {
      if (!fkChildren[parent]) fkChildren[parent] = [];
      fkChildren[parent]!.push(child);
    }
    const seeds: { table: string; rowsJson: string }[] = [];
    for (const table of tables) {
      const [res] = await sql.unsafe<{ rows_json: string | null }[]>(`select jsonb_agg(to_jsonb(t))::text as rows_json from public."${table}" t`);
      if (res?.rows_json) seeds.push({ table, rowsJson: res.rows_json });
    }
    const seqRows = await sql<{ sequencename: string; value: string; is_called: boolean; start_value: string; owned_table: string | null }[]>`
      select s.sequencename,
        coalesce(s.last_value, s.start_value)::text as value,
        (s.last_value is not null) as is_called,
        s.start_value::text as start_value,
        t.relname as owned_table
      from pg_sequences s
      join pg_class sc on sc.relname = s.sequencename and sc.relnamespace = 'public'::regnamespace
      left join pg_depend d on d.objid = sc.oid and d.deptype in ('a', 'i') and d.classid = 'pg_class'::regclass and d.refclassid = 'pg_class'::regclass
      left join pg_class t on t.oid = d.refobjid and t.relnamespace = 'public'::regnamespace
      where s.schemaname = 'public'
      order by s.sequencename`;
    const sequences = seqRows.map((r) => ({
      name: r.sequencename,
      value: r.value,
      isCalled: r.is_called,
      startValue: r.start_value,
      ownedTable: r.owned_table,
    }));
    const stand: VorlageStand = { fingerprint, tables, fkChildren, seeds, sequences };
    writeFileSync(join(root, VORLAGE_DATEI), JSON.stringify(stand));
  } finally {
    await sql.end();
  }
}

let vorlageCache: { path: string; stand: VorlageStand } | null = null;

export function readVorlageStand(): VorlageStand | null {
  const path = join(tmpdir(), VORLAGE_DATEI);
  if (vorlageCache?.path === path) return vorlageCache.stand;
  if (!existsSync(path)) return null;
  const stand = JSON.parse(readFileSync(path, "utf8")) as VorlageStand;
  vorlageCache = { path, stand };
  return stand;
}

/**
 * Leert die bestehende Worker-Datenbank (kleine nicht-leere Tabellen per DELETE ohne neue Relfilenodes, große Tabellen
 * ab 64 KiB per TRUNCATE gegen tote Tupel), stellt Startzeilen und alle Sequenzen in einem Rutsch wieder her.
 * Gibt `null` zurück, wenn die Datenbank noch nicht existiert oder ihr Schema verändert wurde (dann klont `setupTestDb`).
 */
export async function tryFastReset(workerUrl: string, vorlage: VorlageStand): Promise<postgres.Sql | null> {
  const sql = testClient(workerUrl);
  try {
    await sql`select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`;
    if ((await schemaFingerprint(sql)) !== vorlage.fingerprint) {
      await sql.end();
      return null;
    }
    const tableList = vorlage.tables.map((t) => `'${t.replace(/'/g, "''")}'`).join(",");
    const seqNames = vorlage.sequences.map((s) => `public."${s.name}"`);
    const seqValues = vorlage.sequences.map((s) => s.value);
    const seqCalled = vorlage.sequences.map((s) => s.isCalled);
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      if (tableList) {
        await tx.unsafe(`DO $$
          DECLARE tbl text; hat boolean; gross text[] := '{}';
          BEGIN
            FOREACH tbl IN ARRAY ARRAY[${tableList}] LOOP
              IF pg_relation_size(format('public.%I', tbl)) > 65536 THEN
                gross := array_append(gross, format('public.%I', tbl));
              ELSE
                EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I)', tbl) INTO hat;
                IF hat THEN EXECUTE format('DELETE FROM public.%I', tbl); END IF;
              END IF;
            END LOOP;
            IF array_length(gross, 1) > 0 THEN
              EXECUTE 'TRUNCATE TABLE ' || array_to_string(gross, ', ') || ' CASCADE';
            END IF;
          END $$`);
      }
      for (const { table, rowsJson } of vorlage.seeds) {
        await zeilenAusJsonEinfuegen(tx, table, rowsJson);
      }
      if (seqNames.length > 0) {
        await tx`select setval(n::regclass, v, c) from unnest(${seqNames}::text[], ${seqValues}::bigint[], ${seqCalled}::boolean[]) as t(n, v, c)`;
      }
    });
    return sql;
  } catch {
    await sql.end().catch(() => {});
    return null;
  }
}

/** Zerlegt `truncate [table] t1, t2 [restart|continue identity] [cascade|restrict]` in die vollständige Zielliste für DELETE */
export function parseFastLeeren(raw: string, vorlage: VorlageStand): { tables: string[]; restartIdentity: boolean } | null {
  const m = /^\s*truncate\s+(?:table\s+)?([\s\S]+?)(?:\s+(restart|continue)\s+identity)?(?:\s+(cascade|restrict))?\s*;?\s*$/i.exec(raw);
  if (!m) return null;
  const known = new Set(vorlage.tables);
  const cascade = m[3]?.toLowerCase() === "cascade";
  const restartIdentity = m[2]?.toLowerCase() === "restart";
  const seeds: string[] = [];
  for (const part of m[1]!.split(",")) {
    const cleaned = part.trim().replace(/^public\./i, "");
    const quoted = /^"([^"]+)"$/.exec(cleaned);
    const name = quoted ? quoted[1]! : cleaned;
    if (name.includes('"') || !known.has(name)) return null;
    seeds.push(name);
  }
  if (seeds.length === 0) return null;
  // Ohne CASCADE nur schnell löschen, wenn keine Kind-Tabelle per FK verweist (sonst muss Postgres RESTRICT prüfen)
  if (!cascade && seeds.some((t) => (vorlage.fkChildren[t]?.length ?? 0) > 0)) return null;
  const result = new Set(seeds);
  if (cascade) {
    const queue = [...seeds];
    while (queue.length > 0) {
      for (const child of vorlage.fkChildren[queue.pop()!] ?? []) {
        if (!result.has(child)) {
          result.add(child);
          queue.push(child);
        }
      }
    }
  }
  return { tables: [...result], restartIdentity };
}
