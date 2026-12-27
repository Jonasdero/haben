import { compactIban, jeSchluessel } from "@haben/core";
import { inArray, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { loadTopUps, type TopUp } from "./guthaben-verrechnung.ts";
import { lieferant } from "./verrechnung-abfragen.ts";

/*
 * Restguthaben am Kontakt (#4124): die Aufladungen (#1356) eines Anbieters mit den Rechnungen, die sie verbraucht haben (#1908).
 * Nur gelesen aus vorhandenen Buchungen. Der Rest kommt aus loadTopUps wie in der Auswahl am Beleg, damit beide Stellen
 * dieselbe Zahl nennen.
 */

/** Rechnung, die einen Teil der Aufladung verbraucht hat; `amount` ohne Vorzeichen */
interface TopUpUse {
  id: string;
  documentId: string;
  /** Rechnungsnummer, ohne sie der Dateiname */
  number: string;
  date: string;
  amount: number;
}

export type ContactTopUp = Pick<TopUp, "id" | "transactionId" | "date" | "counterparty" | "purpose" | "amount" | "rest"> & { settlements: TopUpUse[] };

/** Verrechnungen mit einer Aufladung, die nicht aufgehoben sind, neueste zuerst */
async function loadUses(q: Db | Tx) {
  const rows = await q.execute<Omit<TopUpUse, "amount"> & { amount: string; topUpId: string; contactId: string | null }>(sql`
    select s.id, s.counter_allocation_id as "topUpId", s.document_id as "documentId", d.supplier_contact_id as "contactId",
           coalesce(nullif(d.invoice_number, ''), d.filename) as number, s.date::text as date, -s.amount as amount
      from document_settlements s join documents d on d.id = s.document_id
     where s.counter_allocation_id is not null and s.reverses_id is null
       and not exists (select 1 from document_settlements r where r.reverses_id = s.id)
     order by s.date desc, s.created_at desc`);
  return [...rows].map((r) => ({ ...r, amount: Number(r.amount) }));
}

/**
 * Sucht den Kontakt einer Aufladung, die noch keine Rechnung eines Kontakts verbraucht: Am Umsatz stehen nur IBAN und Name von
 * der Bank. Tragen mehrere Kontakte dieselbe Angabe, zählt der einzige aktive Lieferant darunter, sonst keiner.
 */
async function kontaktSuche(topUps: readonly TopUp[], q: Db | Tx) {
  const { contacts: c, bankTransactions: t } = schema;
  const kontakte = await q.select({ id: c.id, name: c.name, iban: c.iban, isSupplier: c.isSupplier, archivedAt: c.archivedAt }).from(c);
  const umsaetze = topUps.map((a) => a.transactionId);
  const ibans = new Map((await q.select({ id: t.id, iban: t.counterpartyIban }).from(t).where(inArray(t.id, umsaetze))).map((r) => [r.id, r.iban]));
  const jeIban = jeSchluessel(kontakte, (k) => compactIban(k.iban));
  const jeName = jeSchluessel(kontakte, (k) => lieferant(k.name));
  const einziger = (angabe: string, je: typeof jeIban) => {
    const treffer = angabe ? (je.get(angabe) ?? []) : [];
    const passend = treffer.length > 1 ? treffer.filter((k) => k.isSupplier && !k.archivedAt) : treffer;
    return passend.length === 1 ? passend[0]!.id : null;
  };
  return (topUp: TopUp): string | null =>
    einziger(compactIban(ibans.get(topUp.transactionId) ?? ""), jeIban) ?? einziger(lieferant(topUp.counterparty), jeName);
}

/**
 * Aufladungen beim Kontakt mit ihrem Rest, neueste zuerst. Zuerst entscheidet die Rechnung, die sie verbraucht: Bei einer Zahlung
 * über einen Zahlungsdienst nennt die Bank diesen statt des Anbieters. Aufgehobenes fehlt.
 */
export async function contactTopUps(contactId: string, q: Db | Tx = db): Promise<ContactTopUp[]> {
  const topUps = await loadTopUps(q);
  if (topUps.length === 0) return [];
  const uses = await loadUses(q);
  const kontaktVon = await kontaktSuche(topUps, q);
  return topUps
    .map((topUp) => ({ topUp, verbraucht: uses.filter((s) => s.topUpId === topUp.id) }))
    .filter(({ topUp, verbraucht }) => {
      const ausRechnungen = verbraucht.flatMap((s) => s.contactId ?? []);
      return ausRechnungen.length > 0 ? ausRechnungen.includes(contactId) : kontaktVon(topUp) === contactId;
    })
    .map(({ topUp: { id, transactionId, date, counterparty, purpose, amount, rest }, verbraucht }) => ({
      id,
      transactionId,
      date,
      counterparty,
      purpose,
      amount,
      rest,
      settlements: verbraucht.map((s) => ({ id: s.id, documentId: s.documentId, number: s.number, date: s.date, amount: s.amount })),
    }))
    .reverse();
}
