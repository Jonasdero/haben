import { documentOpen, suggestMatches, type MatchTransaction, type OpenItem, type Suggestion } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";

/*
 * Vorschläge aus Dauerbelegen für den Bankabgleich, nur lesend. Die Belege legt belege/dauerbelege-lauf.ts an und bucht
 * sie auf Klick (bookAndAllocateDauerbeleg); gelesen wird hier, weil bank unter belege steht.
 */

/** Ungebuchte Belege aus Dauerbelegen, die über das Geschäftskonto bezahlt werden: Kandidaten für den Bankabgleich */
export async function pendingDauerbelegItems() {
  const rows = await db
    .select({
      id: schema.documents.id,
      invoiceNumber: schema.documents.invoiceNumber,
      documentDate: schema.documents.documentDate,
      dueDate: schema.documents.dueDate,
      gross: schema.documents.gross,
      supplierName: schema.documents.supplierName,
      reverseCharge: schema.documents.reverseCharge,
      currency: schema.documents.currency,
      vorlage: {
        id: schema.recurringDocuments.id,
        name: schema.recurringDocuments.name,
        status: schema.recurringDocuments.status,
        amounts: schema.recurringDocuments.amounts,
      },
      contactIban: schema.contacts.iban,
    })
    .from(schema.documents)
    .innerJoin(schema.recurringDocuments, eq(schema.recurringDocuments.id, schema.documents.recurringDocumentId))
    .leftJoin(schema.contacts, eq(schema.contacts.id, schema.documents.supplierContactId))
    .where(and(eq(schema.documents.status, "neu"), eq(schema.documents.payment, "bank")));
  return rows
    .filter((r) => r.gross !== 0 && r.documentDate)
    .map((r) => ({
      item: {
        type: "document" as const,
        id: r.id,
        number: r.invoiceNumber,
        date: r.documentDate!,
        dueDate: r.dueDate,
        open: documentOpen(r.gross, 0),
        partyName: r.supplierName,
        partyIbans: r.contactIban ? [r.contactIban] : [],
      } satisfies OpenItem,
      selfAssessed: r.reverseCharge !== null,
      currency: r.currency,
      vorlage: r.vorlage,
    }));
}

/**
 * Vorschläge aus ungebuchten Dauerbelegen für einen Umsatz: nur Treffer mit genau passendem Betrag, damit ein Klick nicht
 * einen falschen Beleg bucht. Verglichen wird mit dem Umsatz, nicht mit dem Betrag des Vorschlags: Der ist bei einer höheren
 * Abbuchung auf den Beleg begrenzt. Andere Beträge meldet dauerbeleg-preis.ts (#4053). selfAssessed: Der Beleg wurde auf
 * § 13b oder innergemeinschaftlichen Erwerb umgestellt; gebucht wird er dann nur auf der Belegseite, deren Rückfrage bei
 * § 13b EU und Erwerb die USt-IdNr. beim BZSt prüft (#1595).
 */
export async function dauerbelegSuggestions(tx: MatchTransaction): Promise<(Suggestion & { selfAssessed: boolean })[]> {
  const pending = await pendingDauerbelegItems();
  const items = pending.map((p) => p.item);
  const selfAssessed = new Set(pending.filter((p) => p.selfAssessed).map((p) => p.item.id));
  return suggestMatches(tx, items)
    .filter((s) => s.item.open === tx.amount)
    .map((s) => ({ ...s, selfAssessed: selfAssessed.has(s.item.id) }));
}
