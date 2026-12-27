import { compactIban, isValidIban, LAENDER, landName, normalizeTelefon, telefonProblem } from "@haben/core";
import type { PapierkramRecord } from "@haben/import";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { schema } from "../../db/index.ts";
import type { LexofficeImportProgress } from "../../db/schema.ts";
import { UserError } from "../../errors.ts";
import { contactPersonInputSchema, insertContactPerson } from "../stammdaten/index.ts";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const phone = (value: string) => (telefonProblem(value) === null ? normalizeTelefon(value) : "");
const email = (value: string) => (z.email().safeParse(value).success ? value : "");
const countries = new Map(
  LAENDER.flatMap((code) => [
    [code.toLowerCase(), code],
    [landName(code).toLowerCase(), code],
  ]),
);

export function papierkramContactId(domain: string, id: number | string): string {
  return `${domain}/${id}`;
}

function contactValues(raw: PapierkramRecord, key: string) {
  const name = text(raw.name);
  if (!name) throw new UserError(`Papierkram-Kontakt ${raw.id} hat keinen Namen.`);
  const prefix = [raw.postal_street, raw.postal_zip, raw.postal_city].some(text) ? "postal" : "physical";
  const country = text(raw[`${prefix}_country`]) || text(raw.postal_country);
  const land = countries.get(country.toLowerCase()) ?? (/^[a-z]{2}$/i.test(country) ? country.toUpperCase() : "");
  if (country && !land) throw new UserError(`Das Land am Papierkram-Kontakt ${raw.id} kann nicht zugeordnet werden.`);
  const kundennummer = text(raw.customer_no) || null;
  const lieferantennummer = text(raw.supplier_no) || null;
  const isSupplier = raw.contact_type === "supplier" || lieferantennummer !== null;
  const iban = compactIban(text(raw.bank_iban));
  const ustId = text(raw.ust_idnr).replace(/\s/g, "").toUpperCase();
  return {
    papierkramId: key,
    name,
    kundennummer,
    lieferantennummer,
    isSupplier,
    isCustomer: raw.contact_type === "customer" || kundennummer !== null || !isSupplier,
    strasse: text(raw[`${prefix}_street`]),
    plz: text(raw[`${prefix}_zip`]),
    ort: text(raw[`${prefix}_city`]),
    land: land || "DE",
    email: email(text(raw.email)),
    telefon: phone(text(raw.phone)),
    iban: isValidIban(iban) ? iban : "",
    ustId: /^[A-Z]{2}[0-9A-Z+*.]{2,12}$/.test(ustId) ? ustId : "",
    archivedAt: raw.record_state === "archived" ? new Date() : null,
  };
}

export async function savePapierkramContact(actor: string, domain: string, raw: PapierkramRecord, progress: LexofficeImportProgress): Promise<string> {
  const key = papierkramContactId(domain, raw.id);
  const result = await withActor(actor, async (tx) => {
    const [existing] = await tx.select({ id: schema.contacts.id }).from(schema.contacts).where(eq(schema.contacts.papierkramId, key));
    if (existing) return { id: existing.id, inserted: false };

    const [created] = await tx.insert(schema.contacts).values(contactValues(raw, key)).returning({ id: schema.contacts.id });
    return { id: created!.id, inserted: true };
  });
  if (result.inserted) progress.contacts += 1;
  return result.id;
}

/** Wie bei MOCO bleiben bereits erfasste Ansprechpartner bei einem erneuten Abruf erhalten. */
export async function savePapierkramPerson(actor: string, contactId: string, raw: PapierkramRecord): Promise<void> {
  const fields = contactPersonInputSchema.safeParse({
    name: [text(raw.first_name), text(raw.last_name)].filter(Boolean).join(" "),
    email: email(text(raw.email)),
    telefon: phone(text(raw.phone) || text(raw.mobile)),
    funktion: text(raw.position),
    abteilung: text(raw.department),
  });
  if (!fields.success) throw new UserError(`Papierkram-Ansprechpartner ${raw.id} enthält ungültige Stammdaten.`);

  await withActor(actor, async (tx) => {
    const p = schema.contactPersons;
    const [existing] = await tx
      .select({ id: p.id })
      .from(p)
      .where(and(eq(p.contactId, contactId), sql`lower(${p.name}) = lower(${fields.data.name})`, sql`lower(${p.email}) = lower(${fields.data.email})`))
      .limit(1);
    if (!existing) await insertContactPerson(tx, actor, contactId, fields.data);
  });
}
