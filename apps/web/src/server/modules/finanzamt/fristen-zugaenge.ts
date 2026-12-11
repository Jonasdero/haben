import { and, isNotNull, lte } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import type { Frist } from "./fristen.ts";

/** Frist der Anbieterfreigabe, nicht des kurzlebigen Access-Tokens: erscheint auch in der vorhandenen Erinnerungsmail. */
export async function zugangsFristen(bis: string): Promise<Frist[]> {
  const rows = await db
    .select({ id: schema.pspConnections.id, name: schema.pspConnections.name, bis: schema.pspConnections.zugangGueltigBis })
    .from(schema.pspConnections)
    .where(and(isNotNull(schema.pspConnections.zugangGueltigBis), lte(schema.pspConnections.zugangGueltigBis, new Date(bis + "T23:59:59Z"))));
  return rows.map((row) => ({
    id: `zugang-${row.id}-${row.bis!.toISOString().slice(0, 10)}`,
    art: "zugang",
    datum: row.bis!.toISOString().slice(0, 10),
    titel: `Freigabe für ${row.name} erneuern`,
    detail: "Nach Ablauf kann Haben keine Umsätze mehr abrufen. Unter Einstellungen › Bank erneut beim Anbieter anmelden.",
    status: "offen",
    link: "/einstellungen?bereich=bank",
  }));
}
