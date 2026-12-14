import type { Abfrage } from "@speicherstadt/gobd-kern/sperren";

/**
 * Tabellen, die in ein Siegel eingehen (#1580): jede, die eine Dokumentfunktion aus seal_formats liest (#2780), also die
 * versiegelten Tabellen und ihre Kindtabellen. Die Dokumentfunktionen sind mit BEGIN ATOMIC angelegt, der Katalog kennt
 * deshalb ihre Tabellen (pg_depend). Nur für den Generator auf einer frisch migrierten Datenbank: Die Prüfung einer
 * Instanz nimmt die Tabellen aus dem ausgelieferten Sollbestand, sonst bestimmte eine veränderte Funktion den Umfang.
 */
export async function sealedTables(abfrage: Abfrage): Promise<string[]> {
  const rows = await abfrage<{ table: string }>(`
    select distinct pg_catalog.format('%I.%I', 'public', c.relname) collate pg_catalog."C" as "table"
    from public.seal_formats f
    join pg_catalog.pg_depend d on d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
      and d.objid = pg_catalog.to_regprocedure(pg_catalog.format('public.%I(uuid)', f.builder))
      and d.refclassid = 'pg_catalog.pg_class'::pg_catalog.regclass
    join pg_catalog.pg_class c on c.oid = d.refobjid and c.relkind in ('r', 'p')
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    order by 1`);
  return rows.map((row) => row.table);
}
