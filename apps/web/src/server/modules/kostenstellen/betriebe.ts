import { betriebeAktiv, ersterBetriebName, isEinzelunternehmen, type Einkunftsart } from "@haben/core";
import { asc, desc, eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { loadCompany } from "../stammdaten/index.ts";

/*
 * Betriebe eines Einzelunternehmers (#484), Stufe 1: Name und Einkunftsart. Alle Betriebe stehen in `betriebe`; der erste
 * entsteht beim ersten Einschalten aus den Firmendaten und ist der Fallback für Buchungszeilen ohne KOST1. Der Betrieb einer
 * KOST1-Kostenstelle ist ab dem Anlegen fest (Trigger haben_cost_centers_fest).
 */

export class BetriebError extends UserError {}

export interface Betrieb {
  id: string;
  name: string;
  einkunftsart: Einkunftsart | null;
  /** Betrieb für Buchungszeilen ohne KOST1; höchstens einer */
  isFallback: boolean;
  /** Vorsteuerabzug des Betriebs (§ 15 Abs. 2 und 4 UStG): null wie die Firmendaten, true ohne, false mit Abzug */
  ohneVorsteuerabzug: boolean | null;
}

const t = schema.betriebe;
const columns = { id: t.id, name: t.name, einkunftsart: t.einkunftsart, isFallback: t.isFallback, ohneVorsteuerabzug: t.ohneVorsteuerabzug };

/** Fallback zuerst, dann in der Reihenfolge der Anlage; stabil, damit ein umbenannter Betrieb nicht in der Liste wandert */
export function listBetriebe(q: Db | Tx = db): Promise<Betrieb[]> {
  return q.select(columns).from(t).orderBy(desc(t.isFallback), asc(t.createdAt), asc(t.id));
}

function betriebName(value: string): string {
  const name = value.trim();
  // Zeichen zählen wie length() in der Prüfung betriebe_name, nicht UTF-16-Einheiten
  if (!name || [...name].length > 80) throw new BetriebError("Der Name braucht 1 bis 80 Zeichen.", { felder: ["name"] });
  return name;
}

/**
 * Betriebe ein- oder ausschalten. Nur Einzelunternehmen und e.K. (BFH, Urteil vom 28.01.2026, X R 8/23, III.2.a, Rz. 19). Das erste Einschalten legt den Fallback-Betrieb
 * aus Tätigkeit und Einkunftsart der Firmendaten an; später legt es nichts mehr an. Ausschalten blendet nur aus: Betriebe und
 * Zuordnungen der Kostenstellen bleiben, damit gebuchte Zeilen in ihrem Betrieb bleiben.
 */
export async function setBetriebe(actor: string, mehrereBetriebe: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    const company = await loadCompany(tx);
    if (mehrereBetriebe && !isEinzelunternehmen(company.rechtsform))
      throw new UserError("Mehrere Betriebe gibt es nur für ein Einzelunternehmen oder einen e.K.");
    if (mehrereBetriebe) {
      await tx.execute(sql`lock table ${t} in share row exclusive mode`);
      const [vorhanden] = await tx.select({ id: t.id }).from(t).limit(1);
      if (!vorhanden) {
        await tx.insert(t).values({ name: ersterBetriebName(company.taetigkeit), einkunftsart: company.einkunftsart, isFallback: true, createdBy: actor });
      }
    }
    await tx.update(schema.company).set({ mehrereBetriebe, updatedAt: new Date() }).where(eq(schema.company.id, 1));
  });
}

async function pruefeAktiv(tx: Tx): Promise<void> {
  if (!betriebeAktiv(await loadCompany(tx))) throw new BetriebError("Mehrere Betriebe sind für diese Firma nicht eingeschaltet.");
}

function nameBelegt(error: unknown): boolean {
  return typeof error === "object" && error !== null && JSON.stringify(error).includes("betriebe_name_key");
}

export async function createBetrieb(
  actor: string,
  { name: requestedName, einkunftsart, ohneVorsteuerabzug = null }: { name: string; einkunftsart: Einkunftsart; ohneVorsteuerabzug?: boolean | null },
): Promise<string> {
  const name = betriebName(requestedName);
  return withActor(actor, async (tx) => {
    await pruefeAktiv(tx);
    const [vorhanden] = await tx.select({ id: t.id }).from(t).where(sql`lower(btrim(${t.name})) = lower(${name})`);
    if (vorhanden) throw new BetriebError(`Einen Betrieb „${name}“ gibt es schon.`, { felder: ["name"] });
    const [created] = await tx.insert(t).values({ name, einkunftsart, ohneVorsteuerabzug, createdBy: actor }).returning({ id: t.id });
    return created!.id;
  }).catch((error: unknown) => {
    // Zwei gleichzeitige Anlagen desselben Namens: der Index entscheidet
    if (nameBelegt(error)) throw new BetriebError(`Einen Betrieb „${name}“ gibt es schon.`, { felder: ["name"] });
    throw error;
  });
}

/**
 * Name, Einkunftsart und Vorsteuerabzug ändern (ohne Angabe bleibt der Abzug); das Audit-Log hält die Änderung fest. Der
 * Abzug gilt für Belege, die danach gebucht werden: Gebuchte Positionen halten ihren Anteil fest (document_splits).
 */
export async function updateBetrieb(
  actor: string,
  id: string,
  { name: requestedName, einkunftsart, ohneVorsteuerabzug }: { name: string; einkunftsart: Einkunftsart; ohneVorsteuerabzug?: boolean | null },
): Promise<void> {
  const name = betriebName(requestedName);
  await withActor(actor, async (tx) => {
    await pruefeAktiv(tx);
    const [current] = await tx.select(columns).from(t).where(eq(t.id, id)).for("update");
    if (!current) throw new BetriebError("Betrieb nicht gefunden.");
    const abzug = ohneVorsteuerabzug === undefined ? current.ohneVorsteuerabzug : ohneVorsteuerabzug;
    if (current.name === name && current.einkunftsart === einkunftsart && current.ohneVorsteuerabzug === abzug) return;
    const [doppelt] = await tx.select({ id: t.id }).from(t).where(sql`lower(btrim(${t.name})) = lower(${name}) and ${t.id} <> ${id}`);
    if (doppelt) throw new BetriebError(`Einen Betrieb „${name}“ gibt es schon.`, { felder: ["name"] });
    await tx.update(t).set({ name, einkunftsart, ohneVorsteuerabzug: abzug, updatedAt: sql`now()` }).where(eq(t.id, id));
  }).catch((error: unknown) => {
    // Zwei gleichzeitige Änderungen auf denselben Namen: der Index entscheidet
    if (nameBelegt(error)) throw new BetriebError(`Einen Betrieb „${name}“ gibt es schon.`, { felder: ["name"] });
    throw error;
  });
}
