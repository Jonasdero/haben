import {
  ACCOUNTS,
  CASH_COINS,
  CASH_NOTES,
  cashPiecesTotal,
  type Cents,
  formatEuro,
  germanDay,
  kalenderjahrZeitraum,
  MAX_CASH_PIECES,
  type Zeitraum,
} from "@haben/core";
import { buildCashCountPdf, type CashCountReport, companyFilename } from "@haben/dokumente";
import { and, desc, eq, gte, lt, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { zugangName } from "../../zugang-name.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { CashError, cashBalance, nextNumber } from "./cash.ts";
import { kontenrahmenOfYear } from "./cash-book.ts";
import { lockCash } from "./cash-lock.ts";

/*
 * Kasse zählen (#3364): Scheine und Münzen mit dem Bestand laut Kassenbuch vergleichen und als Protokoll speichern. Eine
 * Zählung bucht nichts, auch keine Differenz.
 */

const c = schema.cashCounts;

const VALUES: readonly Cents[] = [...CASH_NOTES, ...CASH_COINS];

export const cashCountInputSchema = z.object({
  pieces: z
    .array(
      z.object({
        value: z.number().refine((value) => VALUES.includes(value), "Unbekannter Schein oder unbekannte Münze"),
        count: z.number().int().min(1).max(MAX_CASH_PIECES),
      }),
    )
    .refine((pieces) => new Set(pieces.map((p) => p.value)).size === pieces.length, "Ein Schein oder eine Münze steht doppelt da."),
  /** Bestand laut Kassenbuch, den die Seite beim Zählen gezeigt hat */
  expected: z.number().int(),
  note: z.string().trim().max(300).default(""),
});

export type CashCountInput = z.input<typeof cashCountInputSchema>;

/**
 * Zählung mit dem Bestand von jetzt speichern. Hat ihn seit dem Öffnen der Seite eine Buchung geändert, lehnt Haben ab:
 * Sonst stünde im unveränderbaren Protokoll eine Differenz, die niemand gesehen hat.
 */
export async function createCashCount(actor: string, input: CashCountInput): Promise<{ id: string }> {
  const { pieces, expected, note } = cashCountInputSchema.parse(input);
  return withActor(actor, async (tx) => {
    await lockCash(tx);
    const balance = await cashBalance(tx);
    if (balance !== expected) {
      throw new CashError(
        `Der Bestand laut Kassenbuch hat sich geändert und ist jetzt ${formatEuro(balance)}. Prüfe die Differenz und speichere die Zählung noch einmal.`,
      );
    }
    const lastCashNumber = (await nextNumber(tx)) - 1 || null;
    const [row] = await tx
      .insert(c)
      .values({ createdBy: actor, pieces, counted: cashPiecesTotal(pieces), expected: balance, lastCashNumber, note })
      .returning({ id: c.id });
    return row!;
  });
}

const selectCounts = (where?: SQL) =>
  db
    .select({
      id: c.id,
      countedAt: c.countedAt,
      countedBy: zugangName(c.createdBy),
      pieces: c.pieces,
      counted: c.counted,
      expected: c.expected,
      lastCashNumber: c.lastCashNumber,
      note: c.note,
    })
    .from(c)
    .leftJoin(schema.user, eq(schema.user.id, c.createdBy))
    .where(where)
    .orderBy(desc(c.countedAt), desc(c.id));

type CashCountRow = Awaited<ReturnType<typeof selectCounts>>[number];

/** Zählungen eines Zeitraums nach deutschem Kalendertag, die neueste zuerst */
export const cashCounts = ({ von, bis }: Zeitraum): Promise<CashCountRow[]> =>
  selectCounts(
    and(
      gte(c.countedAt, sql`${von}::date::timestamp at time zone 'Europe/Berlin'`),
      lt(c.countedAt, sql`(${bis}::date + 1)::timestamp at time zone 'Europe/Berlin'`),
    ),
  );

export const latestCashCount = async (): Promise<CashCountRow | null> => (await selectCounts().limit(1))[0] ?? null;

/** Angaben des Protokolls; das Kassenkonto steht im Kontenrahmen, in dem das Jahr der Zählung gebucht ist */
export async function cashCountReport(rows: readonly CashCountRow[], today: string): Promise<CashCountReport> {
  const company = await loadCompany();
  const counts: CashCountReport["counts"][number][] = [];
  for (const { id: _, countedBy, ...row } of rows) {
    const kontenrahmen = (await kontenrahmenOfYear(germanDay(row.countedAt), wirtschaftsjahrEinstellung(company))) ?? company.kontenrahmen;
    counts.push({ ...row, countedBy: countedBy ?? "", account: `${ACCOUNTS[kontenrahmen].kasse} (${kontenrahmen})` });
  }
  return { firma: company.name.trim(), stand: today, counts };
}

/** Zählprotokoll als PDF, bei jedem Abruf aus der gespeicherten Zählung erstellt */
export async function cashCountFile(id: string, today: string): Promise<{ pdf: Uint8Array; filename: string } | null> {
  const [row] = await selectCounts(eq(c.id, id));
  if (!row) return null;
  const report = await cashCountReport([row], today);
  return { pdf: buildCashCountPdf(report), filename: companyFilename(`Zaehlprotokoll-Kasse-${germanDay(row.countedAt)}`, report.firma, "pdf") };
}

/** Alle Zählprotokolle eines Kalenderjahres in der Reihenfolge der Zählung, für das Jahresarchiv (archiv/jahr.ts); null ohne Zählung */
export async function cashCountsPdf(year: number, today: string): Promise<(() => Uint8Array) | null> {
  const rows = (await cashCounts(kalenderjahrZeitraum(year))).reverse();
  if (rows.length === 0) return null;
  const report = await cashCountReport(rows, today);
  return () => buildCashCountPdf(report);
}
