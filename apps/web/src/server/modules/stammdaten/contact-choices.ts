import { isNotNull, sql } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { listContacts, type ContactRole } from "./contacts.ts";

/** Ein Kontakt zur Auswahl in einem Formular (ContactCombobox): mit der Nummer der Rolle, Kunden- oder Lieferantennummer */
export interface ContactChoice {
  id: string;
  name: string;
  ort: string;
  nummer: string | null;
  ustId: string;
  language?: "de" | "en" | undefined;
  isCustomer: boolean;
  isSupplier: boolean;
  /** Zuletzt in der Rolle verwendet (ISO-Zeitpunkt), für „Zuletzt verwendet“ in der Auswahl; null = nie */
  lastUsed: string | null;
}

/** Ein Zeitpunkt als ISO-Text in UTC, gleich lang und so als Text vergleichbar */
const isoUtc = (column: unknown) => sql<string>`to_char(max(${column}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * Wann jeder Kontakt zuletzt in der Rolle verwendet wurde, für „Zuletzt verwendet“ in der Kontaktauswahl: als Kunde das
 * Anlegen der neuesten Rechnung oder des neuesten Angebots, als Lieferant die letzte Änderung eines Belegs, denn den
 * Lieferanten setzt meist erst die Prüfung nach dem Hochladen. Liest die Tabellen von rechnungen und belege; lesen darf
 * jedes Modul (docs/architektur.md, Module im Server).
 */
export async function contactsLastUsed(role: ContactRole): Promise<Map<string, string>> {
  const queries =
    role === "kunde"
      ? [
          db
            .select({ id: schema.invoices.contactId, lastUsed: isoUtc(schema.invoices.createdAt) })
            .from(schema.invoices)
            .where(isNotNull(schema.invoices.contactId))
            .groupBy(schema.invoices.contactId),
          db
            .select({ id: schema.quotes.contactId, lastUsed: isoUtc(schema.quotes.createdAt) })
            .from(schema.quotes)
            .where(isNotNull(schema.quotes.contactId))
            .groupBy(schema.quotes.contactId),
        ]
      : [
          db
            .select({ id: schema.documents.supplierContactId, lastUsed: isoUtc(schema.documents.updatedAt) })
            .from(schema.documents)
            .where(isNotNull(schema.documents.supplierContactId))
            .groupBy(schema.documents.supplierContactId),
        ];
  const lastUsed = new Map<string, string>();
  for (const { id, lastUsed: when } of (await Promise.all(queries)).flat()) {
    if (id && when > (lastUsed.get(id) ?? "")) lastUsed.set(id, when);
  }
  return lastUsed;
}

/**
 * Kontakte (ohne archivierte) zur Auswahl in einem Formular. Bei Lieferanten nur die Lieferanten, wie bisher: Das Formular
 * braucht keine anderen, und der Beleg geht auch an die Steuerberatung. Bei Kunden alle, denn ein gewählter Kontakt, der kein
 * Kunde mehr ist, soll im Feld sichtbar bleiben; die Combobox filtert nach der Rolle. role bestimmt auch, welche Nummer
 * als Nummer gilt.
 */
export async function listContactChoices(role: ContactRole): Promise<ContactChoice[]> {
  const [contacts, lastUsed] = await Promise.all([listContacts(false, role === "lieferant" ? "lieferant" : undefined), contactsLastUsed(role)]);
  return contacts.map((c) => ({
    id: c.id,
    name: c.name,
    ort: c.ort,
    nummer: role === "lieferant" ? c.lieferantennummer : c.kundennummer,
    ustId: c.ustId,
    language: c.language,
    isCustomer: c.isCustomer,
    isSupplier: c.isSupplier,
    lastUsed: lastUsed.get(c.id) ?? null,
  }));
}
