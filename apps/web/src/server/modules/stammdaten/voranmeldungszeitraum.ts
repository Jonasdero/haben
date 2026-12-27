import type { VatFrequencySetting } from "@haben/core";
import { db, schema, type Db, type Tx } from "../../db/index.ts";

/** Eingestellte Voranmeldungszeiträume je Jahr (§ 18 Abs. 2 UStG); geändert werden sie im Modul umsatzsteuer (zeitraum.ts) */
export async function loadFrequencies(q: Db | Tx = db): Promise<VatFrequencySetting[]> {
  const f = schema.vatFrequencies;
  const rows = await q
    .select({ year: f.year, fromMonth: f.fromMonth, frequency: f.frequency, zmJaehrlich: f.zmJaehrlich })
    .from(f)
    .orderBy(f.year, f.fromMonth);
  // Nur gesetzt, wo gewählt
  return rows.map(({ zmJaehrlich, ...setting }) => (zmJaehrlich ? { ...setting, zmJaehrlich } : setting));
}
