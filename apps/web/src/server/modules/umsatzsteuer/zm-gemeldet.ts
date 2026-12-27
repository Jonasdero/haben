import type { VatPeriod } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";

/**
 * Meldezeiträume, für die eine Zusammenfassende Meldung beim BZSt ist: echt übermittelt oder als außerhalb von Haben abgegeben
 * vermerkt (zm-vermerk.ts), ältester zuerst
 */
export async function gemeldeteZmZeitraeume(q: Db | Tx): Promise<VatPeriod[]> {
  const s = schema.zmSubmissions;
  const f = schema.zmFilings;
  return q
    .select({ year: s.year, month: s.month })
    .from(s)
    .where(and(eq(s.kind, "send"), eq(s.ok, true)))
    .union(q.select({ year: f.year, month: f.month }).from(f))
    .orderBy(s.year, s.month);
}
