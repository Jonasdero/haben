import postgres from "postgres";

/*
 * Verbindung für die Tests: bigint kommt als Zahl zurück, so wie die App die Cent-Spalten über Drizzle liest
 * (`bigint(…, { mode: "number" })`, bis 2^53, #2587). Der Treiber gäbe sonst Text zurück, und jede Prüfung auf einen
 * gespeicherten Betrag vergliche Text mit Zahl. Die App liest Cent auch in rohem SQL; dort liefert ihre Verbindung weiter
 * Text, deshalb wandelt jede dieser Stellen selbst mit `Number(…)` beziehungsweise `mapWith(Number)`.
 */
export function testClient(url: string, options: { max?: number; onnotice?: (notice: postgres.Notice) => void } = {}): postgres.Sql {
  return postgres(url, {
    onnotice: () => {},
    ...options,
    types: { bigint: { to: 20, from: [20], serialize: (value: number | string) => String(value), parse: (value: string) => Number(value) } },
  });
}

/**
 * Fügt Zeilen aus JSON (wie `jsonb_agg(to_jsonb(t))`) in eine Tabelle von `public` ein. Erzeugte Spalten (`GENERATED
 * ALWAYS AS … STORED`, etwa `seal_contents.sha256`) lässt sie aus, Postgres rechnet sie neu; mit `select *` lehnte es die
 * Zeile ab. https://www.postgresql.org/docs/18/ddl-generated-columns.html
 */
export async function zeilenAusJsonEinfuegen(sql: postgres.Sql | postgres.TransactionSql, tabelle: string, zeilenJson: string): Promise<void> {
  const [{ spalten } = { spalten: null }] = await sql<{ spalten: string | null }[]>`
    select string_agg(quote_ident(attname), ', ' order by attnum) as spalten from pg_attribute
     where attrelid = format('public.%I', ${tabelle}::text)::regclass and attnum > 0 and not attisdropped and attgenerated = ''`;
  if (!spalten) throw new Error(`Tabelle public.${tabelle} ohne Spalten`);
  const ziel = `public."${tabelle.replace(/"/g, '""')}"`;
  await sql.unsafe(`insert into ${ziel} (${spalten}) select ${spalten} from jsonb_populate_recordset(null::${ziel}, ($1::text)::jsonb)`, [zeilenJson]);
}
