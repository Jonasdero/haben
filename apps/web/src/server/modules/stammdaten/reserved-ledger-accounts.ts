import { PERSONENKONTO_LABEL, type PersonenkontoRolle } from "@haben/core";
import type { PlannedRow } from "@haben/import";
import { and, eq } from "drizzle-orm";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { lockContacts } from "./contact-sperre.ts";

/*
 * Freigehaltene Personenkonten (Refs #2315): Debitoren und Kreditoren gelöschter Kontakte aus einem Umzug. Kein Kontakt in
 * Haben trägt sie, bei der Steuerberatung stehen darunter aber noch Buchungen des alten Partners. Haben vergibt sie deshalb
 * nie, weder automatisch noch von Hand noch aus einem Import; die Tabelle wächst nur. Ebenso jeder Sammelkreditor des
 * DATEV-Exports (#1439), auch ein früherer: Unter ihm führt die Kanzlei Belege ohne Lieferanten.
 */

type Numbers = { debitorNr?: number | null; kreditorNr?: number | null };

export type ReservedLedgerAccount = { role: PersonenkontoRolle; number: number; source: string; partnerName: string | null };

/** Herkunft eines freigehaltenen Sammelkreditors (#1439); alle anderen sind gelöschte Kontakte aus einem Umzug */
export const SAMMELKREDITOR_SOURCE = "sammelkreditor";

const SOURCE_LABEL: Record<string, string> = { sevdesk: "sevDesk" };

const partner = (r: ReservedLedgerAccount) => (r.partnerName ? `dem gelöschten Kontakt „${r.partnerName}“` : "einem gelöschten Kontakt");
const source = (r: ReservedLedgerAccount) => SOURCE_LABEL[r.source] ?? r.source;

/** Für eine Fehlermeldung, etwa „Kreditor 70003 ist freigehalten: In sevDesk gehörte sie dem gelöschten Kontakt „…“.“ */
export const reservedProblem = (r: ReservedLedgerAccount) =>
  `${PERSONENKONTO_LABEL[r.role]} ${r.number} ist freigehalten: ${
    r.source === SAMMELKREDITOR_SOURCE ? "Sie ist oder war der Sammelkreditor des DATEV-Exports" : `In ${source(r)} gehörte sie ${partner(r)}`
  }.`;

/** Für „Die Nummer gehört in Haben zu …“ */
export const reservedOwner = (r: ReservedLedgerAccount) =>
  r.source === SAMMELKREDITOR_SOURCE ? "dem Sammelkreditor des DATEV-Exports (freigehalten)" : `${partner(r)} aus ${source(r)} (freigehalten)`;

/**
 * Sperre der Firmenzeile wie bei der Vergabe (personenkonten-vergabe.ts) und im Umzug: Wer eine Nummer prüft und setzt,
 * hält sie bis zum Ende der Transaktion. Überall dieselbe Reihenfolge, sonst warten zwei Vorgänge im Kreis (#4049):
 * 1. die vorhandenen Kontakte, die eine Nummer bekommen sollen (`contactIds`), nach ihrer id; updateContact hält seinen schon
 * 2. die Firmenzeile
 * 3. das erste Schreiben, mit dem der Audit-Trigger die Kette sperrt
 */
export async function lockLedgerAccounts(tx: Tx, contactIds: readonly string[] = []): Promise<void> {
  const { company } = schema;
  await lockContacts(tx, contactIds);
  await tx.select({ id: company.id }).from(company).where(eq(company.id, 1)).for("update");
}

export async function reservedLedgerAccount(q: Db | Tx, role: PersonenkontoRolle, number: number): Promise<ReservedLedgerAccount | null> {
  const t = schema.reservedLedgerAccounts;
  const [row] = await q
    .select({ role: t.role, number: t.number, source: t.source, partnerName: t.partnerName })
    .from(t)
    .where(and(eq(t.role, role), eq(t.number, number)));
  return row ?? null;
}

/** Wirft mit `fail`, wenn eine der Nummern freigehalten ist */
export async function assertNotReserved(q: Db | Tx, numbers: Numbers, fail: (message: string, rolle: PersonenkontoRolle) => Error): Promise<void> {
  for (const rolle of ["debitor", "kreditor"] as const) {
    const nr = numbers[`${rolle}Nr`];
    if (nr == null) continue;
    const reserved = await reservedLedgerAccount(q, rolle, nr);
    if (reserved) throw fail(reservedProblem(reserved), rolle);
  }
}

/**
 * Für Anlegen und Ändern eines Kontakts, auch von Hand: Eine neue Nummer darf nicht freigehalten sein. Die Sperre der
 * Firmenzeile reiht das wie bei der Vergabe (personenkonten-vergabe.ts) hinter einen Umzug, der gerade freihält.
 */
export async function assertLedgerAccountsFree(
  tx: Tx,
  values: { debitorNr?: number | null; kreditorNr?: number | null },
  before: { debitorNr: number | null; kreditorNr: number | null } | null,
  fail: (message: string, rolle: PersonenkontoRolle) => Error,
): Promise<void> {
  const added = (rolle: PersonenkontoRolle) => {
    const nr = values[`${rolle}Nr`] ?? null;
    return nr !== null && nr !== before?.[`${rolle}Nr`] ? nr : null;
  };
  const numbers = { debitorNr: added("debitor"), kreditorNr: added("kreditor") };
  if (numbers.debitorNr === null && numbers.kreditorNr === null) return;
  await lockLedgerAccounts(tx);
  await assertNotReserved(tx, numbers, fail);
}

async function reservedProblems(q: Db | Tx): Promise<(value: Numbers | null) => string[]> {
  const t = schema.reservedLedgerAccounts;
  const all = await q.select({ role: t.role, number: t.number, source: t.source, partnerName: t.partnerName }).from(t);
  const byKey = new Map(all.map((r) => [`${r.role}:${r.number}`, r]));
  return (value) =>
    (["debitor", "kreditor"] as const).flatMap((rolle) => {
      const nr = value?.[`${rolle}Nr`];
      const reserved = nr == null ? undefined : byKey.get(`${rolle}:${nr}`);
      return reserved ? [reservedProblem(reserved)] : [];
    });
}

/**
 * Zeilen der DATEV-Stammdaten mit freigehaltener Nummer bekommen einen Fehler, bevor der Plan Kontakte zuordnet, damit
 * die Vorschau sie zeigt, statt dass erst das Übernehmen scheitert.
 */
export async function markReserved<R extends { value: Numbers | null; errors: readonly string[] }>(q: Db | Tx, rows: readonly R[]): Promise<R[]> {
  const problems = await reservedProblems(q);
  return rows.map((row) => {
    const found = problems(row.value);
    return found.length === 0 ? row : { ...row, value: null, errors: [...row.errors, ...found] };
  });
}

/**
 * Im CSV-Import nach der Suche nach Dubletten: Eine neue Zeile mit freigehaltener Nummer wird ein Fehler, eine Dublette lässt
 * sich damit auch nicht trotzdem anlegen
 */
export async function markReservedPlan<T extends Numbers>(q: Db | Tx, rows: readonly PlannedRow<T>[]): Promise<PlannedRow<T>[]> {
  const problems = await reservedProblems(q);
  return rows.map((row) => {
    const found = problems(row.status === "dublette" ? (row.createAnyway ?? null) : row.value);
    if (found.length === 0) return row;
    const { line, title } = row;
    if (row.status === "dublette") return { line, title, status: "dublette", value: null, message: [row.message, ...found].join("; ") };
    return { line, title, status: "fehler", value: null, message: found.join("; ") };
  });
}

/**
 * Nummern gelöschter Kontakte freihalten; schon freigehaltene bleiben, wie sie sind. Gibt die neu freigehaltenen zurück.
 * Der Aufrufer prüft vorher, dass kein Kontakt sie trägt, und hält die Sperre der Firmenzeile wie bei der Vergabe.
 */
export async function reserveLedgerAccounts(tx: Tx, entries: readonly ReservedLedgerAccount[]): Promise<number> {
  if (entries.length === 0) return 0;
  const inserted = await tx
    .insert(schema.reservedLedgerAccounts)
    .values(entries.map((e) => ({ ...e })))
    .onConflictDoNothing({ target: [schema.reservedLedgerAccounts.role, schema.reservedLedgerAccounts.number] })
    .returning({ id: schema.reservedLedgerAccounts.id });
  return inserted.length;
}
