import { formatRateMonth, istTabellenkurs, kursdatumBeleg, kursUeberfaellig, parseExchangeRate, rateMonth, TABELLENKURS_QUELLEN } from "@haben/core";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";
import { lockCash } from "../bank/index.ts";
import { loadCompany, resolveExchangeRate } from "../stammdaten/index.ts";
import { positionenZumKurs } from "./beleg-eingabe.ts";
import { euroAmounts } from "./belegbetraege.ts";
import { totalsOf } from "./belegbuchung.ts";
import { bookDocumentIn } from "./beleg-buchen.ts";
import type { Document } from "./documents.ts";
import { loadPositionen, schreibePositionen, sperreEigeneKonten } from "./positionen.ts";

/*
 * Umsatzsteuer-Umrechnungskurs eines Belegs in Fremdwährung (aus documents.ts): der Monat nach kursdatumBeleg, also nach
 * der Leistung, wenn sie am oder vor dem Belegdatum lag (#2093), sonst nach dem Belegdatum; beim innergemeinschaftlichen
 * Erwerb nach dem Monat, in dem die Erwerbsteuer entsteht (#2139).
 */

/** Was am Beleg den Monat des Kurses bestimmt */
type KursAngabe = Pick<Document, "documentDate"> & Partial<Pick<Document, "serviceFrom" | "serviceTo" | "reverseCharge">>;

/** Datum, nach dessen Monat der Beleg umgerechnet wird; null ohne Belegdatum */
export function belegKursdatum(doc: KursAngabe): string | null {
  if (!doc.documentDate) return null;
  return kursdatumBeleg({ belegdatum: doc.documentDate, leistungVon: doc.serviceFrom, leistungBis: doc.serviceTo, reverseCharge: doc.reverseCharge });
}

/** Monat (JJJJ-MM) des Kurses am Beleg; null ohne Belegdatum */
export function belegKursMonat(doc: KursAngabe): string | null {
  const datum = belegKursdatum(doc);
  return datum ? rateMonth(datum) : null;
}

/** Kurs eines Fremdwährungsbelegs für den Monat aus belegKursdatum (siehe resolveExchangeRate) */
export function resolveRate(
  q: Db | Tx,
  input: KursAngabe & { currency: string; exchangeRate: string | null; exchangeRateDate: string | null },
  previous: Pick<Document, "exchangeRate" | "exchangeRateSource"> | null,
  tageskurs: boolean,
) {
  return resolveExchangeRate(q, { ...input, date: belegKursdatum(input) }, previous, tageskurs);
}

/** Was am Beleg den Kurs trägt */
type KursStand = KursAngabe & Pick<Document, "currency" | "exchangeRate" | "exchangeRateSource" | "exchangeRateDate">;

/**
 * Monat des Kurses (JJJJ-MM) und ob der Kurs am Beleg passt. Ein übernommener USt-Kurs eines anderen Monats stammt aus der
 * Zeit vor #2093 (Belegmonat statt Leistungsmonat) und zählt wie ein fehlender, bis applyPublishedRates den richtigen übernimmt.
 */
function kursStand(doc: KursStand): { month: string; passt: boolean; alterMonat: string | null } | null {
  const datum = belegKursdatum(doc);
  if (!datum) return null;
  const month = rateMonth(datum);
  const alterMonat = istTabellenkurs(doc.exchangeRateSource) && doc.exchangeRateDate !== null ? rateMonth(doc.exchangeRateDate) : null;
  return { month, passt: Boolean(doc.exchangeRate) && (alterMonat === null || alterMonat === month), alterMonat };
}

/**
 * Monat (JJJJ-MM), dessen USt-Umrechnungskurs der Beleg braucht, solange er fehlt: Gebucht wartet der Beleg darauf (Status
 * „wartend“), gleich wie lange der Monat zurückliegt. Haben setzt keinen Ersatzkurs. null in Euro, mit passendem Kurs und bei
 * gestattetem Tageskurs: Dort gilt der Monatskurs nicht, der Beleg braucht seinen eigenen Kurs (§ 16 Abs. 6 Satz 3 UStG).
 */
export function kursAusstehend(doc: KursStand, tageskurs: boolean): string | null {
  if (doc.currency === "EUR" || tageskurs) return null;
  const stand = kursStand(doc);
  return stand && !stand.passt ? stand.month : null;
}

/** Hinweis vor dem Buchen zum Kurs eines Belegs in Fremdwährung; null = in Ordnung */
export function kursHinweis(doc: Document, todayDate: string, tageskurs = false): string | null {
  const stand = kursStand(doc);
  if (!stand) return doc.exchangeRate ? null : `Umrechnungskurs für ${doc.currency} fehlt`;
  const { month, passt, alterMonat } = stand;
  if (passt) return null;
  const monat = `${doc.currency} ${formatRateMonth(month)}`;
  const fehlt = tageskurs
    ? `Kein Kurs für ${monat}; mit gestattetem Tageskurs trag den Kurs des Tages von Hand ein`
    : kursUeberfaellig(month, todayDate)
      ? `Kurs für ${monat} fehlt weiterhin; buchst du jetzt, wartet der Beleg darauf. Ruf die BMF-Kurse ab oder lade die BMF-Datei hoch (Einstellungen › Fremdwährung)`
      : `Kurs für ${monat} fehlt in Haben; buchst du jetzt, versucht Haben die Buchung, sobald der Kurs da ist`;
  return doc.exchangeRate && alterMonat ? `${fehlt} (Monat der Leistung; der Kurs am Beleg ist der für ${formatRateMonth(alterMonat)})` : fehlt;
}

/**
 * Ungebuchte Belege in Fremdwährung ohne Kurs oder mit übernommenem USt-Kurs: den Kurs ihres Monats aus der Tabelle
 * übernehmen und in Euro umrechnen, wenn er fehlt oder sich unterscheidet. Ein wartender Beleg wird nur mit einem
 * BMF-Kurs in derselben Transaktion gebucht, wie er freigegeben wurde. Stündlich und nach jeder
 * Änderung der Kurse; gibt die Zahl der umgerechneten Belege zurück.
 */
export async function applyPublishedRates(actor: string): Promise<number> {
  const open = await db
    .select()
    .from(schema.documents)
    .where(
      and(
        sql`${schema.documents.currency} <> 'EUR'`,
        // Ohne Kurs oder mit übernommenem USt-Kurs: Ändert sich der Kurs in der Tabelle (der amtliche ersetzt einen vorab
        // von Hand eingetragenen) oder der Monat, folgen ungebuchte Belege; ein eigener Kurs am Beleg bleibt
        or(isNull(schema.documents.exchangeRate), inArray(schema.documents.exchangeRateSource, [...TABELLENKURS_QUELLEN])),
        sql`${schema.documents.lockedAt} is null`,
        sql`${schema.documents.documentDate} is not null`,
      ),
    );
  let count = 0;
  for (const candidate of open) {
    const applied = await withActor(actor, async (tx) => {
      const [doc] = await tx.select().from(schema.documents).where(eq(schema.documents.id, candidate.id)).for("update");
      if (!doc || doc.lockedAt || doc.currency === "EUR" || (doc.exchangeRate && !istTabellenkurs(doc.exchangeRateSource))) return false;
      const rate = await resolveRate(tx, { ...doc, exchangeRate: null, exchangeRateDate: null }, null, false);
      // Gleicher Kurs eines anderen Monats (alter Stand vor #2093): nur der Monat am Beleg ändert sich
      const gleich =
        doc.exchangeRate &&
        parseExchangeRate(doc.exchangeRate) === rate.exchangeRate &&
        doc.exchangeRateDate === rate.exchangeRateDate &&
        doc.exchangeRateSource === rate.exchangeRateSource;
      if (!rate.exchangeRate || gleich) return false;
      const rows = await tx.select().from(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, doc.id));
      let amounts;
      try {
        amounts = euroAmounts({ currency: doc.currency, exchangeRate: rate.exchangeRate, reverseCharge: doc.reverseCharge, amounts: rows });
      } catch {
        // Umgerechnet zu groß: bleibt ohne Kurs, der Beleg zeigt es beim Speichern
        return false;
      }
      // Die Positionen folgen dem neuen Euro-Netto je Satz (#1975); ihre Konten vor dem ersten Eintrag ins Audit-Log sperren
      // Ein wartender Beleg wird gleich gebucht: Bar bezahlt die Kasse vor dem ersten Schreiben sperren (siehe lockCash)
      if (doc.status === "wartend" && rate.exchangeRateSource === "ust" && doc.payment === "kasse") await lockCash(tx);
      const positionen = positionenZumKurs(await loadPositionen(doc.id, tx), amounts);
      await sperreEigeneKonten(tx, positionen);
      await tx.delete(schema.documentAmounts).where(eq(schema.documentAmounts.documentId, doc.id));
      if (amounts.length > 0) await tx.insert(schema.documentAmounts).values(amounts.map((a) => ({ documentId: doc.id, ...a })));
      await schreibePositionen(tx, doc.id, positionen);
      await tx
        .update(schema.documents)
        .set({ ...rate, ...totalsOf(amounts, doc.reverseCharge), updatedAt: new Date() })
        .where(eq(schema.documents.id, doc.id));
      if (doc.status === "wartend" && rate.exchangeRateSource === "ust") await wartendBuchen(tx, doc);
      return true;
    });
    if (applied) count++;
  }
  return count;
}

/**
 * Bucht einen wartenden Beleg mit dem eben übernommenen Kurs, mit dem Gesellschafter, den der Nutzer beim Buchen gewählt
 * hat, und unter dem Nutzer, der ihn freigegeben hat: Die Buchung trägt ihn als Akteur statt `system:kurse` (GoBD,
 * Zurechnung an der Buchung). Gilt inzwischen ein gestatteter Tageskurs, oder lehnt das Buchen jetzt ab (etwa ein
 * inzwischen gemeldeter Zeitraum oder eine leere Kasse), geht der Beleg zurück auf „neu“: Der Nutzer sieht den Grund am
 * Beleg und bucht selbst. Der Kurs bleibt übernommen.
 */
async function wartendBuchen(tx: Tx, doc: Document): Promise<void> {
  const zurueck = { status: "neu" as const, gbrPartnerNumber: null, wartendVon: null };
  if ((await loadCompany(tx)).tageskurs) {
    await tx
      .update(schema.documents)
      .set({ ...zurueck, wartendFehler: "Der gestattete Tageskurs gilt inzwischen. Bitte den Tageskurs prüfen und den Beleg erneut buchen." })
      .where(eq(schema.documents.id, doc.id));
    return;
  }
  try {
    await tx.transaction(async (sp) => {
      if (doc.wartendVon) await sp.execute(sql`select set_config('haben.actor', ${doc.wartendVon}, true)`);
      await bookDocumentIn(sp, doc.id, { gbrPartnerNumber: doc.gbrPartnerNumber ?? undefined });
    });
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    await tx
      .update(schema.documents)
      .set({ ...zurueck, wartendFehler: error.message })
      .where(eq(schema.documents.id, doc.id));
  }
}

/**
 * Worauf wartende Belege warten: je Währung und Monat die Zahl der Belege, und ob der Kurs überfällig ist
 * (kursUeberfaellig; nur Anzeige). Ohne Tageskurs; dort wartet kein Beleg.
 */
export async function wartendeKurse(todayDate: string): Promise<{ currency: string; month: string; belege: number; ueberfaellig: boolean }[]> {
  const docs = await db.select().from(schema.documents).where(eq(schema.documents.status, "wartend"));
  const je = new Map<string, { currency: string; month: string; belege: number; ueberfaellig: boolean }>();
  for (const doc of docs) {
    const month = belegKursMonat(doc);
    if (!month) continue;
    const key = `${doc.currency}/${month}`;
    const eintrag = je.get(key) ?? { currency: doc.currency, month, belege: 0, ueberfaellig: kursUeberfaellig(month, todayDate) };
    eintrag.belege++;
    je.set(key, eintrag);
  }
  return [...je.values()].sort((x, y) => x.month.localeCompare(y.month) || x.currency.localeCompare(y.currency));
}
