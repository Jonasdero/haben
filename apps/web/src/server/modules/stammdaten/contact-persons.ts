import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Tx } from "../../db/index.ts";
import { UserError } from "../../errors.ts";

/**
 * Ansprechpartner am Kontakt (#424). Eine Person ist änderbar; beim Festschreiben steht ihr Stand als `ansprechpartner` im
 * Käufer des Belegs. Löschbar ist sie nur, solange kein Angebot und keine Rechnung sie nennt, auch kein Entwurf und keine
 * Vorlage einer wiederkehrenden Rechnung (#3832, #3465, Fremdschlüssel). Sonst wird sie deaktiviert; Entwurf und Vorlage
 * behalten die gewählte Person trotzdem, neu wählbar sind nur aktive. Höchstens eine aktive Person je Kontakt ist der
 * Standard für neue Belege und Vorlagen (#3880).
 */

export class ContactPersonError extends UserError {}

export const contactPersonInputSchema = z.object({
  name: z.string().trim().min(1, "Name fehlt").max(100),
  email: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v), "E-Mail-Adresse ungültig")
    .default(""),
  telefon: z.string().trim().max(50).default(""),
  /** Funktion der Person; steht nur in Haben, nicht im PDF und nicht in der E-Rechnung */
  funktion: z.string().trim().max(100).default(""),
  /** Abteilung (#3958); im PDF eine eigene Zeile zwischen Firma und Name, nicht in der E-Rechnung */
  abteilung: z.string().trim().max(100).default(""),
  /** Freitext für {anrede} in Rechnung und Angebot (#3129), etwa „Sehr geehrte Frau Muster“; nie aus dem Namen abgeleitet, leer = „Guten Tag“ */
  anrede: z.string().trim().max(100).default(""),
  /** Standard für neue Belege (#3880); löst den bisherigen des Kontakts ab */
  isDefault: z.boolean().default(false),
});

export type ContactPersonInput = z.input<typeof contactPersonInputSchema>;

export interface ContactPerson {
  id: string;
  contactId: string;
  name: string;
  email: string;
  telefon: string;
  funktion: string;
  abteilung: string;
  anrede: string;
  isDefault: boolean;
  deactivatedAt: Date | null;
}

const columns = {
  id: schema.contactPersons.id,
  contactId: schema.contactPersons.contactId,
  name: schema.contactPersons.name,
  email: schema.contactPersons.email,
  telefon: schema.contactPersons.telefon,
  funktion: schema.contactPersons.funktion,
  abteilung: schema.contactPersons.abteilung,
  anrede: schema.contactPersons.anrede,
  isDefault: schema.contactPersons.isDefault,
  deactivatedAt: schema.contactPersons.deactivatedAt,
};

/** Alle Personen eines Kontakts, die aktiven zuerst, dann nach Name */
export async function listContactPersons(contactId: string): Promise<ContactPerson[]> {
  return db
    .select(columns)
    .from(schema.contactPersons)
    .where(eq(schema.contactPersons.contactId, contactId))
    .orderBy(sql`${schema.contactPersons.deactivatedAt} is not null`, asc(schema.contactPersons.name), asc(schema.contactPersons.createdAt));
}

/** Alle Personen aller Kontakte samt Telefon, E-Mail und Funktion, für das Adressbuch per CardDAV (#3554) */
export async function listAllContactPersons(): Promise<ContactPerson[]> {
  return db.select(columns).from(schema.contactPersons).orderBy(asc(schema.contactPersons.name), asc(schema.contactPersons.createdAt));
}

export async function createContactPerson(actor: string, contactId: string, input: ContactPersonInput): Promise<string> {
  return withActor(actor, (tx) => insertContactPerson(tx, actor, contactId, input));
}

/** Reiht gleichzeitige Wahlen des Standards am selben Kontakt hintereinander (#3880), sonst scheiterte die zweite am eindeutigen Index */
async function kontaktFuerStandardSperren(tx: Tx, contactId: string): Promise<void> {
  const { contacts } = schema;
  await tx.select({ id: contacts.id }).from(contacts).where(eq(contacts.id, contactId)).for("no key update");
}

/** Nimmt der Person, die bisher Standard des Kontakts ist, das Kennzeichen ab, außer sie ist selbst die neue (#3880) */
async function bisherigenStandardLoesen(tx: Tx, contactId: string, neu?: string): Promise<void> {
  const { contactPersons } = schema;
  await tx
    .update(contactPersons)
    .set({ isDefault: false })
    .where(and(eq(contactPersons.contactId, contactId), contactPersons.isDefault, neu ? ne(contactPersons.id, neu) : undefined));
}

/** createContactPerson in der Transaktion des Aufrufers */
export async function insertContactPerson(tx: Tx, actor: string, contactId: string, input: ContactPersonInput): Promise<string> {
  const data = contactPersonInputSchema.parse(input);
  // Wartet auf ein laufendes Löschen des Kontakts (#3830) und sieht danach, dass es ihn nicht mehr gibt. Für den Standard gleich
  // so stark wie in kontaktFuerStandardSperren: Erst danach verstärkt, verklemmte es sich mit einem DATEV-Export (#4049)
  const staerke = data.isDefault ? "no key update" : "key share";
  const [contact] = await tx.select({ id: schema.contacts.id }).from(schema.contacts).where(eq(schema.contacts.id, contactId)).for(staerke);
  if (!contact) throw new ContactPersonError("Kontakt nicht gefunden.");
  if (data.isDefault) await bisherigenStandardLoesen(tx, contactId);
  const [created] = await tx
    .insert(schema.contactPersons)
    .values({ ...data, contactId, createdBy: actor })
    .returning({ id: schema.contactPersons.id });
  return created!.id;
}

export async function updateContactPerson(actor: string, id: string, input: ContactPersonInput): Promise<void> {
  const data = contactPersonInputSchema.parse(input);
  const { contactPersons } = schema;
  await withActor(actor, async (tx) => {
    // Feste Sperrfolge: Kontakt, Person, dann das erste Schreiben. Es hält das Änderungsprotokoll bis zum Ende; wer danach noch
    // auf die Person wartete, verklemmte sich mit einer gleichzeitigen Änderung an ihr. `no key update` lässt Belege durch, die
    // sie gerade wählen (`for key share` in contactPersonProblem): quoteToInvoice schreibt schon, bevor es die Person prüft
    if (data.isDefault) {
      const [person] = await tx.select({ contactId: contactPersons.contactId }).from(contactPersons).where(eq(contactPersons.id, id));
      if (person) await kontaktFuerStandardSperren(tx, person.contactId);
    }
    const [person] = await tx
      .select({ contactId: contactPersons.contactId, name: contactPersons.name, deactivatedAt: contactPersons.deactivatedAt })
      .from(contactPersons)
      .where(eq(contactPersons.id, id))
      .for("no key update");
    if (!person) throw new ContactPersonError("Ansprechpartner nicht gefunden.");
    if (data.isDefault && person.deactivatedAt) throw new ContactPersonError(`${person.name} ist deaktiviert und kann nicht der Standard sein.`);
    if (data.isDefault) await bisherigenStandardLoesen(tx, person.contactId, id);
    await tx.update(contactPersons).set(data).where(eq(contactPersons.id, id));
  });
}

/** Welche dieser Personen ein Angebot, eine Rechnung (auch als Entwurf) oder die Vorlage einer wiederkehrenden Rechnung nennt; sie lassen sich nicht löschen */
export async function contactPersonsInUse(ids: string[], executor: Pick<Tx, "selectDistinct"> = db): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { invoices, quotes, recurringInvoices: vorlagen } = schema;
  const rechnungen = await executor.selectDistinct({ id: invoices.contactPersonId }).from(invoices).where(inArray(invoices.contactPersonId, ids));
  const angebote = await executor.selectDistinct({ id: quotes.contactPersonId }).from(quotes).where(inArray(quotes.contactPersonId, ids));
  const wiederkehrend = await executor.selectDistinct({ id: vorlagen.contactPersonId }).from(vorlagen).where(inArray(vorlagen.contactPersonId, ids));
  return new Set([...rechnungen, ...angebote, ...wiederkehrend].flatMap(({ id }) => id ?? []));
}

/**
 * Löscht eine Person, die auf keinem Beleg und in keiner Vorlage steht (#3832, #3465). `for update` wartet auf einen
 * Entwurf, der sie gerade wählt; die Abfrage danach sieht ihn. Ihr letzter Stand bleibt im Audit-Log.
 */
export async function deleteContactPerson(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    const [person] = await tx.select({ name: schema.contactPersons.name }).from(schema.contactPersons).where(eq(schema.contactPersons.id, id)).for("update");
    if (!person) throw new ContactPersonError("Ansprechpartner nicht gefunden.");
    if ((await contactPersonsInUse([id], tx)).has(id))
      throw new ContactPersonError(
        `${person.name} steht auf einem Angebot, einer Rechnung oder in der Vorlage einer wiederkehrenden Rechnung und lässt sich nur deaktivieren.`,
      );
    await tx.delete(schema.contactPersons).where(eq(schema.contactPersons.id, id));
  });
}

/** Deaktivieren oder wieder aktivieren; beim Deaktivieren entfällt der Standard (#3880) und kommt mit dem Aktivieren nicht zurück */
export async function setContactPersonActive(actor: string, id: string, active: boolean): Promise<void> {
  await withActor(actor, async (tx) => {
    const [person] = await tx.select().from(schema.contactPersons).where(eq(schema.contactPersons.id, id)).for("update");
    if (!person) throw new ContactPersonError("Ansprechpartner nicht gefunden.");
    if (active === (person.deactivatedAt === null)) return;
    await tx
      .update(schema.contactPersons)
      .set(active ? { deactivatedAt: null } : { deactivatedAt: sql`now()`, isDefault: false })
      .where(eq(schema.contactPersons.id, id));
  });
}

/**
 * Warum eine Person an einem Entwurf oder einer Vorlage des Kontakts nicht gewählt werden darf; null, wenn es geht. Sie muss
 * zum Kontakt gehören und aktiv sein, außer der Entwurf hat sie schon (dann bleibt sie, auch wenn sie inzwischen deaktiviert ist).
 * `for key share` wartet auf ein laufendes Löschen (#3832); bis zum Ende der Transaktion bleibt die Person dann bestehen.
 */
export async function contactPersonProblem(
  executor: Pick<Tx, "select">,
  contactId: string | null,
  personId: string | null,
  current: string | null = null,
): Promise<string | null> {
  if (personId === null) return null;
  if (contactId === null) return "Ansprechpartner brauchen einen Kunden.";
  const [person] = await executor
    .select({ contactId: schema.contactPersons.contactId, deactivatedAt: schema.contactPersons.deactivatedAt })
    .from(schema.contactPersons)
    .where(eq(schema.contactPersons.id, personId))
    .for("key share");
  if (!person) return "Ansprechpartner nicht gefunden.";
  if (person.contactId !== contactId) return "Der Ansprechpartner gehört zu einem anderen Kunden.";
  if (person.deactivatedAt !== null && personId !== current) return "Der Ansprechpartner ist deaktiviert.";
  return null;
}

/** Stand der Person für den Käufer des Belegs (Snapshot beim Festschreiben); leere Angaben fehlen */
export async function ansprechpartnerSnapshot(
  executor: Pick<Tx, "select">,
  personId: string | null,
): Promise<{ name: string; email?: string; telefon?: string; funktion?: string; abteilung?: string; anrede?: string } | undefined> {
  if (personId === null) return undefined;
  const [person] = await executor.select(columns).from(schema.contactPersons).where(eq(schema.contactPersons.id, personId));
  if (!person) return undefined;
  return {
    name: person.name,
    ...(person.email ? { email: person.email } : {}),
    ...(person.telefon ? { telefon: person.telefon } : {}),
    ...(person.funktion ? { funktion: person.funktion } : {}),
    ...(person.abteilung ? { abteilung: person.abteilung } : {}),
    ...(person.anrede ? { anrede: person.anrede } : {}),
  };
}

/** Alle Personen aller Kontakte für die Auswahl im Editor von Rechnung, Angebot und Vorlage; die Oberfläche filtert nach Kunde und Zustand */
export async function contactPersonOptions(): Promise<
  { id: string; contactId: string; name: string; anrede: string; isDefault: boolean; deactivated: boolean }[]
> {
  const rows = await db
    .select({
      id: schema.contactPersons.id,
      contactId: schema.contactPersons.contactId,
      name: schema.contactPersons.name,
      anrede: schema.contactPersons.anrede,
      isDefault: schema.contactPersons.isDefault,
      deactivatedAt: schema.contactPersons.deactivatedAt,
    })
    .from(schema.contactPersons)
    .orderBy(asc(schema.contactPersons.name), asc(schema.contactPersons.createdAt));
  return rows.map(({ deactivatedAt, ...person }) => ({ ...person, deactivated: deactivatedAt !== null }));
}
