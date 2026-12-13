import { ACCOUNTS, STEUER_KONTEN, type Kontenrahmen } from "@haben/core";
import { and, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";

/** Entnahmen und Einlagen laut Journal (Privatkonten), je Buchung in deren Kontenrahmen, damit ein Wechsel das Vorjahr nicht verfälscht */
export async function privateMovements(year: number) {
  const rows = await db
    .select({
      kontenrahmen: schema.journalEntries.kontenrahmen,
      account: schema.journalLines.account,
      saldo: sql<string>`coalesce(sum(${schema.journalLines.debit} - ${schema.journalLines.credit}), 0)`,
    })
    .from(schema.journalLines)
    .innerJoin(schema.journalEntries, eq(schema.journalEntries.id, schema.journalLines.entryId))
    .where(
      and(
        gte(schema.journalEntries.date, `${year}-01-01`),
        lt(schema.journalEntries.date, `${year + 1}-01-01`),
        or(
          ...(["SKR03", "SKR04"] as const).map((kr) =>
            and(
              eq(schema.journalEntries.kontenrahmen, kr),
              inArray(schema.journalLines.account, [
                ACCOUNTS[kr].privatentnahmen,
                ACCOUNTS[kr].spenden,
                STEUER_KONTEN[kr].privatsteuern,
                ACCOUNTS[kr].privateinlagen,
              ]),
            ),
          ),
        ),
      ),
    )
    .groupBy(schema.journalEntries.kontenrahmen, schema.journalLines.account);
  const saldo = (konto: (kr: Kontenrahmen) => string) => rows.filter((r) => r.account === konto(r.kontenrahmen)).reduce((sum, r) => sum + Number(r.saldo), 0);
  // Private Steuern vom Geschäftskonto (Privatsteuern, steuerzahlung.ts) sind Entnahmen, ihre Erstattungen mindern sie.
  // Übersteigen die Erstattungen die Zahlungen, ist der Rest eine Einlage: Die Anlage EÜR kennt keine negativen Entnahmen.
  const privatsteuern = saldo((kr) => STEUER_KONTEN[kr].privatsteuern);
  return {
    // Private Spenden (Zuwendungen, Spenden) sind Entnahmen wie jede andere
    entnahmen: saldo((kr) => ACCOUNTS[kr].privatentnahmen) + saldo((kr) => ACCOUNTS[kr].spenden) + Math.max(0, privatsteuern),
    einlagen: -saldo((kr) => ACCOUNTS[kr].privateinlagen) + Math.max(0, -privatsteuern) || 0,
  };
}
