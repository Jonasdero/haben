import type postgres from "postgres";

type Reader = postgres.Sql | postgres.TransactionSql;
/**
 * Schreiben nur ihre Trigger, deren Funktionen mit den Rechten des Eigentümers laufen (drizzle/0455_audit_nur_trigger.sql).
 * Mit Schreibrecht hängte die App erfundene Einträge als gültige Glieder an die Kette. Formate, Dokumente und Inhalte der
 * Siegel (0480) schreiben Migration und haben_seal; mit Schreibrecht legte die App ein Format mit eigener Dokumentfunktion an.
 */
export const AUDIT_TABLES = ["audit_log", "audit_chain", "seals", "seal_formats", "seal_documents", "seal_contents"];
const REPLICA_PROBLEM = "Der Replikationsmodus dieser App-Sitzung ist replica; die normalen Sperr- und Audit-Trigger sind ausgeschaltet.";

export interface DatabaseAccessInfo {
  role: string;
  loginRole: string;
  restricted: boolean;
  problems: string[];
}

interface Identity {
  role: string;
  loginRole: string;
  database: string;
  replicationMode: string;
}

/** Eine echte Anmeldung statt SET ROLE: RESET ROLE darf keinen Eigentümerzugang eröffnen. */
async function identity(sql: Reader): Promise<Identity> {
  const [row] = await sql<Identity[]>`select current_user as role, session_user as "loginRole", current_database() as database,
    current_setting('session_replication_role') as "replicationMode"`;
  return row!;
}

/**
 * SET bestimmt mögliche Sitzungsrollen; die Rechtefunktionen berücksichtigen dort INHERIT und PUBLIC.
 * Rollenattribute gelten nur für die Sitzungsrolle, Eigentum und Dateirollen auch über INHERIT.
 * https://www.postgresql.org/docs/18/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE
 * https://www.postgresql.org/docs/18/role-membership.html
 * ADMIN-Optionen einer geerbten Rolle erlauben weitere Grants, auch wenn SET derzeit fehlt.
 * pg_has_role(... WITH ADMIN OPTION) folgt dagegen auch inaktiven MEMBER-Pfaden:
 * https://www.postgresql.org/docs/18/sql-grant.html#SQL-GRANT-ROLES
 * https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/utils/adt/acl.c
 * https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-SESSION-REPLICATION-ROLE
 * Direkte EXECUTE-Grants auf Dateifunktionen brauchen keine Mitgliedschaft in den Dateirollen:
 * https://www.postgresql.org/docs/18/lo-funcs.html
 * https://www.postgresql.org/docs/18/functions-admin.html#FUNCTIONS-ADMIN-GENFILE
 * Eigentümer kommen aus dem Katalog statt aus einer Liste von Objekttypen oder Schema-Präfixen:
 * https://www.postgresql.org/docs/18/catalog-pg-shdepend.html
 */
async function accessFor(sql: Reader, who: Identity): Promise<DatabaseAccessInfo> {
  const [rights] = await sql<
    {
      admin: boolean;
      owner: boolean;
      createObjects: boolean;
      temporary: boolean;
      replication: boolean;
      files: boolean;
      triggers: boolean;
      auditWrite: boolean;
      definerTriggers: boolean;
    }[]
  >`with reachable as (
      select r.* from pg_roles r join pg_roles login on login.rolname = ${who.loginRole}
      where pg_has_role(login.oid, r.oid, 'SET')
    ), schemas as (
      select oid from pg_namespace
    ), owners as (
      select datdba as oid from pg_database where datname = current_database()
      union select refobjid from pg_shdepend where refclassid = 'pg_authid'::regclass and deptype = 'o'
        and dbid = (select oid from pg_database where datname = current_database())
    ) select
      exists(select 1 from reachable where rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)
        or exists(select 1 from reachable r cross join pg_auth_members m
          where m.admin_option and pg_has_role(r.oid, m.member, 'USAGE')) as admin,
      exists(select 1 from reachable r cross join owners o where pg_has_role(r.oid, o.oid, 'USAGE')) as owner,
      exists(select 1 from reachable r where has_database_privilege(r.oid, current_database(), 'CREATE'))
        or exists(select 1 from reachable r cross join schemas s where has_schema_privilege(r.oid, s.oid, 'CREATE')) as "createObjects",
      exists(select 1 from reachable r where has_database_privilege(r.oid, current_database(), 'TEMP')) as temporary,
      exists(select 1 from reachable r where has_parameter_privilege(r.oid, 'session_replication_role', 'SET,ALTER SYSTEM')) as replication,
      exists(select 1 from reachable r cross join pg_roles f
        where f.rolname in ('pg_read_server_files', 'pg_write_server_files', 'pg_execute_server_program')
          and pg_has_role(r.oid, f.oid, 'USAGE'))
        or exists(select 1 from reachable r cross join pg_proc p
          where p.pronamespace = 'pg_catalog'::regnamespace
            and p.proname in ('lo_import', 'lo_export', 'pg_read_file', 'pg_read_binary_file')
            and has_function_privilege(r.oid, p.oid, 'EXECUTE')) as files,
      exists(select 1 from reachable r cross join pg_class c where c.relnamespace = 'public'::regnamespace
        and c.relkind in ('r', 'p', 'v', 'f') and has_table_privilege(r.oid, c.oid, 'TRIGGER')) as triggers,
      exists(select 1 from reachable r cross join pg_class c where c.relnamespace = 'public'::regnamespace
        and c.relname = any(${AUDIT_TABLES}::text[])
        and (has_table_privilege(r.oid, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
          or has_any_column_privilege(r.oid, c.oid, 'INSERT, UPDATE'))) as "auditWrite",
      exists(select 1 from reachable r cross join pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.prorettype = 'trigger'::regtype and p.prosecdef and has_function_privilege(r.oid, p.oid, 'EXECUTE')) as "definerTriggers"`;
  const problems: string[] = [];
  if (who.role !== who.loginRole) problems.push("Die Sitzung verwendet einen Rollenwechsel statt einer eigenen App-Anmeldung.");
  if (who.replicationMode === "replica") problems.push(REPLICA_PROBLEM);
  if (rights!.admin) {
    problems.push("Die Anmeldung oder eine erreichbare Rolle hat administrative Datenbankrechte.");
  } else if (rights!.owner) {
    problems.push("Die Anmeldung hat Eigentümerrechte an der Datenbank oder an Anwendungsobjekten.");
  } else {
    if (rights!.createObjects) problems.push("Die Anmeldung kann Datenbankobjekte anlegen.");
    if (rights!.temporary) problems.push("Die Anmeldung kann temporäre Tabellen anlegen und damit Namen in Prüffunktionen überdecken.");
    if (rights!.replication) problems.push("Die Anmeldung kann den Replikationsmodus und damit die Ausführung von Triggern ändern.");
    if (rights!.files) problems.push("Die Anmeldung hat Zugriff auf Serverdateien oder externe Programme.");
    if (rights!.triggers) problems.push("Die Anmeldung kann Trigger anlegen.");
    if (rights!.auditWrite) problems.push("Die Anmeldung kann Audit-Log, Kopf der Kette oder Siegel direkt schreiben.");
    if (rights!.definerTriggers) problems.push("Die Anmeldung kann Triggerfunktionen mit den Rechten des Eigentümers an eigene Tabellen hängen.");
  }
  return { role: who.role, loginRole: who.loginRole, restricted: problems.length === 0, problems };
}

/** Nur tatsächlich wirksame Rechte, keine Verbindungsadresse oder Migrationskonfiguration zurückgeben. */
export async function readDatabaseAccess(sql: Reader): Promise<DatabaseAccessInfo> {
  return accessFor(sql, await identity(sql));
}

/** Beide echten Anmeldungen vor dem ersten Migrations-DDL unter der bereits gehaltenen Sitzungssperre prüfen. */
export async function checkApplicationConnection(owner: postgres.Sql, application: postgres.Sql, migrationLock: number): Promise<Identity> {
  const migration = await identity(owner);
  const app = await identity(application);
  if (app.role !== app.loginRole || app.loginRole === migration.loginRole) {
    throw new Error("App und Migration müssen unterschiedliche echte Datenbankanmeldungen verwenden.");
  }
  // Login-Defaults wirken auch ohne SET-Recht: https://www.postgresql.org/docs/18/sql-alterrole.html
  if (app.replicationMode === "replica") throw new Error(REPLICA_PROBLEM);
  const [backend] = await owner<{ pid: number }[]>`select pg_backend_pid() as pid`;
  // Dieselbe Datenbank muss die bereits gehaltene Migrationssperre sehen, auch über einen anderen Verbindungsweg.
  // pg_locks ist ohne Eigentümer-/Superuserrechte lesbar: https://www.postgresql.org/docs/18/view-pg-locks.html
  const [proof] = await application<{ same: boolean }[]>`select exists(select 1 from pg_locks
    where locktype = 'advisory' and pid = ${backend!.pid} and granted and objsubid = 1
      and classid = (${migrationLock}::bigint >> 32)::oid and objid = (${migrationLock}::bigint & 4294967295)::oid
      and database = (select oid from pg_database where datname = current_database())) as same`;
  if (app.database !== migration.database || !proof!.same) throw new Error("App und Migration müssen dieselbe Datenbank verwenden.");
  return app;
}

/**
 * Nach jeder Migration unter deren Sitzungssperre; Rollen und Kennwörter verwaltet der Betreiber.
 * TEMP/CREATE aus PUBLIC würden unqualifizierte Namen in Funktionen ohne festen Suchpfad überdecken (etwa der Prüfung)
 * und eigene Tabellen für Trigger erlauben, auch ohne Eigentümerrechte:
 * https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-SEARCH-PATH
 * https://www.postgresql.org/docs/18/sql-grant.html
 */
export async function grantApplicationAccess(owner: postgres.Sql, app: Identity): Promise<void> {
  await owner.begin(async (tx) => {
    await tx`revoke create on schema public from public`;
    await tx`revoke temporary on database ${tx(app.database)} from public`;
    await tx`grant connect on database ${tx(app.database)} to ${tx(app.loginRole)}`;
    await tx`grant usage on schema public to ${tx(app.loginRole)}`;
    await tx`grant select, insert, update, delete on all tables in schema public to ${tx(app.loginRole)}`;
    const [revoke] = await tx<{ statement: string }[]>`select format('revoke insert, update, delete, truncate on %s from %I',
      string_agg(format('public.%I', t), ', '), ${app.loginRole}::text) as statement from unnest(${AUDIT_TABLES}::text[]) t`;
    await tx.unsafe(revoke!.statement);
    await tx`grant usage on all sequences in schema public to ${tx(app.loginRole)}`;
    // Für den Healthcheck reicht der Zeitstempel, ohne Zugriff auf die übrigen Spalten oder Schreibrechte.
    await tx`grant usage on schema drizzle to ${tx(app.loginRole)}`;
    await tx`grant select (created_at) on drizzle.__drizzle_migrations to ${tx(app.loginRole)}`;
    // Ein externer, nicht privilegierter Eigentümer darf nur seine Funktionen freigeben, nicht z.B. pgcrypto ändern.
    // Triggerfunktionen feuern ohne EXECUTE; geprüft wird es nur bei CREATE TRIGGER (CreateTriggerFiringOn, nicht in
    // ExecCallTriggerFunc). Mit dem Recht hinge die App sie an eigene Tabellen, und haben_audit oder haben_seal liefen
    // für sie mit den Rechten des Eigentümers (0455). Auch von PUBLIC, das es beim Anlegen jeder Funktion bekommt:
    // https://www.postgresql.org/docs/18/sql-createtrigger.html
    // https://github.com/postgres/postgres/blob/REL_18_STABLE/src/backend/commands/trigger.c
    // https://www.postgresql.org/docs/18/ddl-priv.html
    const statements = await tx<{ statement: string }[]>`select case when p.prorettype = 'trigger'::regtype
        then format('revoke execute on function %s from public, %I', p.oid::regprocedure, ${app.loginRole}::text)
        else format('grant execute on function %s to %I', p.oid::regprocedure, ${app.loginRole}::text) end as statement
      from pg_proc p where p.pronamespace = 'public'::regnamespace and pg_has_role(current_user, p.proowner, 'USAGE')`;
    for (const statement of statements) await tx.unsafe(statement.statement);
    const access = await accessFor(tx, app);
    if (!access.restricted) throw new Error(`Die App-Anmeldung ist nicht eingeschränkt: ${access.problems.join(" ")}`);
  });
}
