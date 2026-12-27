import { effectiveCustomerNumber, usesCustomerNumber } from "@haben/core";
import type { Buyer } from "@haben/dokumente";
import { and, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { land } from "../../../lib/land.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { ansprechpartnerSnapshot, type Company, type Contact, contactPersonProblem, getContact } from "../stammdaten/index.ts";
import { buyerFrom } from "./invoice-document.ts";

/*
 * Käufer eines Rechnungsbelegs, gemeinsam für Vorschau, Entwurf als PDF, Prüfung und Festschreiben (#4048): Storno und
 * Korrektur gehen an den festgeschriebenen Käufer des Originals samt Ansprechpartner und Anrede, sonst gilt der Kontakt
 * von heute.
 */

interface Kaeuferangaben {
  /** Rechnung, die der Beleg storniert oder korrigiert */
  original: { buyer: Buyer | null } | null | undefined;
  contact: Contact;
  contactPersonId: string | null;
}

/**
 * {KUNDENNR} im gemeinsamen Kreis nimmt die Kundennummer des Originals, solange sie taugt, sonst die heutige des Kontakts;
 * im Kundenkreis gehört die Nummer zum Kreis und trägt immer die heutige des Kontakts (#1426).
 */
export async function belegKaeufer(
  q: Db | Tx,
  { invoiceNumberFormat, invoiceCounterPerCustomer }: Pick<Company, "invoiceNumberFormat" | "invoiceCounterPerCustomer">,
  { original, contact, contactPersonId }: Kaeuferangaben,
): Promise<Buyer> {
  const buyer = original?.buyer ?? buyerFrom(contact, await ansprechpartnerSnapshot(q, contactPersonId));
  if (!usesCustomerNumber(invoiceNumberFormat)) return buyer;
  const kundennummer = invoiceCounterPerCustomer ? contact.kundennummer : effectiveCustomerNumber(original?.buyer, contact);
  return kundennummer && kundennummer !== buyer.kundennummer ? { ...buyer, kundennummer } : buyer;
}

/**
 * Käufer für die Vorschau aus dem Formular. Den Käufer des Originals gibt es nur über den gespeicherten Entwurf der
 * Korrektur, den auch „vertrieb“ (#607) öffnen darf, nie über die Kennung einer festgeschriebenen Rechnung.
 */
export async function vorschauKaeufer(
  company: Company,
  { contactId, contactPersonId, draftId }: { contactId: string | null; contactPersonId: string | null; draftId?: string | undefined },
  nurKunden: boolean,
): Promise<Buyer> {
  const contact = contactId ? (await getContact(contactId))?.contact : undefined;
  // „vertrieb“ (#607) sieht von den Kontakten nur Kunden
  if (!contact || (nurKunden && !contact.isCustomer)) return { name: "[Kunde wählen]", strasse: "", plz: "", ort: "", land: land.inland };
  // Ansprechpartner wie im späteren PDF: nur eine Person dieses Kunden, sonst keine Zeile
  const person = (await contactPersonProblem(db, contact.id, contactPersonId, contactPersonId)) === null ? contactPersonId : null;
  return belegKaeufer(db, company, { original: draftId ? await originalZumEntwurf(draftId) : null, contact, contactPersonId: person });
}

async function originalZumEntwurf(draftId: string): Promise<{ buyer: Buyer | null } | undefined> {
  const original = alias(schema.invoices, "original");
  const [row] = await db
    .select({ buyer: original.buyer })
    .from(schema.invoices)
    .innerJoin(original, eq(original.id, schema.invoices.correctsId))
    .where(and(eq(schema.invoices.id, draftId), eq(schema.invoices.status, "draft")));
  return row;
}
