import { type FastbillClient, mapFbContactPerson, mapFbCustomer, mapFbCustomerDetails, mapFbCustomerTags } from "@haben/import";
import { and, eq, isNull, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import type { LexofficeImportProgress } from "../../db/schema.ts";
import { contactPersonInputSchema, insertContactPerson, lockLedgerAccounts, personenkontoBelegtVon } from "../stammdaten/index.ts";
import type { Save } from "./umzug-lauf.ts";
import { importLegacyContactTags } from "./umzug-tags.ts";

/*
 * Kunden aus FastBill beim Abruf (fastbill.ts): neu anlegen, über den Namen verknüpfen oder die Rolle ergänzen. Telefon,
 * Leitweg-ID und DATEV-Debitor (#1939) füllen nur leere Felder, damit Werte aus Haben bleiben. Was nicht passt, nennt
 * der Abruf in der Liste der fehlgeschlagenen Belege, solange das Feld in Haben leer ist; ist es dort gefüllt, gibt es
 * nichts mehr zu tun, und die Liste kann leer werden. Der Kunde kommt in jedem Fall. Danach die Tags (#2377) und die
 * Ansprechpartner.
 */

type Details = ReturnType<typeof mapFbCustomerDetails>;

/** 1. Kunden; FastBill führt keine Lieferanten als Kontakte */
export async function importFastbillCustomers(actor: string, client: FastbillClient, progress: LexofficeImportProgress, save: Save) {
  const tags = new Map<string, string[] | null>();
  for await (const raw of client.customers()) {
    const contact = mapFbCustomer(raw);
    tags.set(contact.fastbillId, mapFbCustomerTags(raw));
    const details = mapFbCustomerDetails(raw);
    let problems: string[] = [];
    await withActor(actor, async (tx) => {
      const vorher = await vorhandenerKunde(tx, contact);
      // Ein Debitor wird unter der Sperre der Vergabe geprüft und gesetzt, vor dem ersten Schreiben (lockLedgerAccounts)
      if (details.debitorNr !== null) await lockLedgerAccounts(tx, vorher ? [vorher.id] : []);
      // Noch einmal suchen: Während des Wartens kann ihn jemand von Hand angelegt haben
      const vorhanden = vorher ?? (await vorhandenerKunde(tx, contact));
      if (vorhanden?.fastbillId) {
        await tx
          .update(schema.contacts)
          .set({ isCustomer: true })
          .where(and(eq(schema.contacts.id, vorhanden.id), eq(schema.contacts.isCustomer, false)));
        problems = await fillEmpty(tx, vorhanden.id, details);
        return;
      }
      if (vorhanden) {
        await tx.update(schema.contacts).set({ fastbillId: contact.fastbillId, isCustomer: true }).where(eq(schema.contacts.id, vorhanden.id));
        problems = await fillEmpty(tx, vorhanden.id, details);
        progress.contactsLinked += 1;
        return;
      }
      const { fastbillId, kundennummer, name, strasse, plz, ort, land, email, ustId } = contact;
      const [created] = await tx
        .insert(schema.contacts)
        .values({ fastbillId, isCustomer: true, isSupplier: false, kundennummer, name, strasse, plz, ort, land, email, ustId })
        .returning({ id: schema.contacts.id });
      problems = await fillEmpty(tx, created!.id, details);
      progress.contacts += 1;
    });
    if (problems.length > 0)
      progress.failed.push({
        lexofficeId: `fastbill/customer/${contact.fastbillId}`,
        number: contact.kundennummer ?? "",
        message: `Kunde übernommen, ohne: ${problems.join("; ")}`,
      });
    await save();
  }
  await importFastbillTags(actor, tags, progress);
  await importFastbillContactPersons(actor, client, save);
}

/** Kunde aus einem früheren Abruf, sonst ein Kontakt gleichen Namens ohne Herkunft aus FastBill */
async function vorhandenerKunde(tx: Tx, contact: { fastbillId: string; name: string }) {
  const c = schema.contacts;
  const spalten = { id: c.id, fastbillId: c.fastbillId };
  const [known] = await tx.select(spalten).from(c).where(eq(c.fastbillId, contact.fastbillId));
  if (known) return known;
  const [sameName] = await tx
    .select(spalten)
    .from(c)
    .where(and(isNull(c.fastbillId), sql`lower(${c.name}) = lower(${contact.name})`))
    .limit(1);
  return sameName;
}

/** Tags aller Kunden in einem Schritt; `null` steht für Tags in einer Form, die Haben nicht kennt */
async function importFastbillTags(actor: string, tags: ReadonlyMap<string, string[] | null>, progress: LexofficeImportProgress) {
  const known = new Map([...tags].flatMap(([id, names]) => (names?.length ? [[id, names] as const] : [])));
  await importLegacyContactTags(actor, "fastbill", async () => known, progress);
  const unknown = [...tags.values()].filter((names) => names === null).length;
  if (unknown > 0)
    progress.failed.push({
      lexofficeId: "fastbill/tags/form",
      number: "Tags der Kunden",
      message: `bei ${unknown} ${unknown === 1 ? "Kunde" : "Kunden"} nicht übernommen. FastBill liefert sie in einer Form, die Haben nicht kennt.`,
    });
}

/**
 * Telefon, Leitweg-ID und Debitor nur in leere Felder. Gibt zurück, was danach noch fehlt und warum: ein ungültiger Wert
 * aus FastBill oder ein Debitor, der schon an einem anderen Kontakt hängt; ein in Haben gefülltes Feld meldet nichts.
 */
async function fillEmpty(tx: Tx, contactId: string, details: Details): Promise<string[]> {
  const c = schema.contacts;
  if (details.telefon)
    await tx
      .update(c)
      .set({ telefon: details.telefon })
      .where(and(eq(c.id, contactId), eq(c.telefon, "")));
  if (details.leitwegId)
    await tx
      .update(c)
      .set({ leitwegId: details.leitwegId })
      .where(and(eq(c.id, contactId), eq(c.leitwegId, "")));
  const problems = { ...details.problems };
  const [current] = await tx.select({ debitorNr: c.debitorNr }).from(c).where(eq(c.id, contactId));
  if (details.debitorNr !== null && current?.debitorNr === null) {
    // Wie bei der Vergabe: auch eine Nummer, die ein anderer Kontakt früher trug, exportierte oder die freigehalten ist
    const taken = await personenkontoBelegtVon(tx, "debitor", details.debitorNr, contactId);
    if (taken) problems.debitorNr = `DATEV-Debitor ${details.debitorNr} gehört in Haben schon zu ${taken}`;
    else await tx.update(c).set({ debitorNr: details.debitorNr }).where(eq(c.id, contactId));
  }
  const [after] = await tx.select({ telefon: c.telefon, leitwegId: c.leitwegId, debitorNr: c.debitorNr }).from(c).where(eq(c.id, contactId));
  const empty = { telefon: !after?.telefon, leitwegId: !after?.leitwegId, debitorNr: after?.debitorNr == null };
  return (Object.keys(problems) as (keyof typeof problems)[]).filter((field) => empty[field]).map((field) => problems[field]!);
}

/**
 * Ansprechpartner am Kunden (#1939). Eine Person, die es am Kontakt mit gleichem Namen schon gibt, kommt nicht doppelt;
 * ohne bekannten Kunden bleibt sie weg. Eine E-Mail, die das Formular ablehnen würde, bleibt leer.
 */
async function importFastbillContactPersons(actor: string, client: FastbillClient, save: Save) {
  for await (const raw of client.contacts()) {
    const person = mapFbContactPerson(raw);
    if (!person) continue;
    await withActor(actor, async (tx) => {
      const [contact] = await tx.select({ id: schema.contacts.id }).from(schema.contacts).where(eq(schema.contacts.fastbillId, person.customerId));
      if (!contact) return;
      const p = schema.contactPersons;
      const [same] = await tx
        .select({ id: p.id })
        .from(p)
        .where(and(eq(p.contactId, contact.id), sql`lower(${p.name}) = lower(${person.name})`))
        .limit(1);
      if (same) return;
      const { customerId: _, ...fields } = person;
      // Lehnt das Formular die E-Mail ab, kommt die Person ohne sie; scheitert auch das, bleibt sie weg
      const input = contactPersonInputSchema.safeParse(fields).success ? fields : { ...fields, email: "" };
      if (!contactPersonInputSchema.safeParse(input).success) return;
      await insertContactPerson(tx, actor, contact.id, input);
    });
    await save();
  }
}
