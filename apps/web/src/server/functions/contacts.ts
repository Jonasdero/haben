import { PERSONENKONTO_BEREICH } from "@haben/core";
import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { contactHistory } from "../modules/archiv/index.ts";
import { contactTopUps } from "../modules/bank/index.ts";
import {
  contactCount,
  contactSchema,
  contactUsage,
  createContact,
  deleteContact,
  findContactsByUstId,
  getContact,
  lieferanschriftenSchema,
  listContacts,
  naechstePersonenkonten,
  personenkontoInhaber,
  setContactArchived,
  setLieferanschriften,
  updateContact,
} from "../modules/stammdaten/index.ts";
import { listTags, tagsOfContacts } from "../modules/tags/index.ts";
import { authMiddleware } from "../middleware.ts";
import { today } from "../today.ts";
import { detailId, yearSchema } from "./schemas.ts";

const personenkontoRolle = z.enum(["debitor", "kreditor"]);

export const getContacts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      archived: z.boolean().default(false),
      query: z.string().trim().max(100).optional(),
      role: z.enum(["kunde", "lieferant"]).optional(),
      /** Nur Kontakte mit mindestens einem dieser Tags (#2377) */
      tags: z.array(z.uuid()).max(50).default([]),
    }),
  )
  .handler(async ({ data }) => {
    const [contacts, gesamt, tags] = await Promise.all([listContacts(data.archived, data.role, data.query, data.tags, true), contactCount(), listTags()]);
    const byContact = await tagsOfContacts(contacts.map((contact) => contact.id));
    return { contacts: contacts.map((contact) => ({ ...contact, tags: byContact.get(contact.id) ?? [] })), gesamt, tags };
  });

/** Hinweis beim Eintippen einer USt-IdNr.: gibt es sie schon bei einem Kontakt, gleich welcher Rolle? */
export const findContactsByUstIdFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ ustId: z.string().max(40), excludeId: z.uuid().optional(), isCustomer: z.boolean().optional(), isSupplier: z.boolean().optional() }))
  .handler(({ data }) => findContactsByUstId(data.ustId, data.excludeId, { isCustomer: data.isCustomer, isSupplier: data.isSupplier }));

export const getContactDetail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const result = await getContact(data);
    if (!result) throw notFound();
    const [tags, allTags, usage] = await Promise.all([tagsOfContacts([data]), listTags(), contactUsage(data)]);
    return { ...result, deletable: usage.length === 0, tags: tags.get(data) ?? [], allTags };
  });

/** Rechnungen und Belege des Kontakts mit Summen je Jahr, aus Haben und dem Altbestand (#587), dazu sein Restguthaben (#4124); nur lesend */
export const getContactHistory = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((input: { id: string; year?: number }) => ({ id: detailId(input.id), year: yearSchema.optional().parse(input.year) }))
  .handler(async ({ data }) => {
    const [history, topUps] = await Promise.all([contactHistory(data.id, today(), data.year), contactTopUps(data.id)]);
    return { ...history, topUps };
  });

export const saveContact = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid().nullable(),
      contact: contactSchema,
      /** „Nummer vergeben“ (#1439): Rollen, für die Haben beim Speichern die nächste freie Nummer nimmt */
      personenkonten: z.array(personenkontoRolle).max(2).default([]),
    }),
  )
  .handler(async ({ data: { id, contact, personenkonten }, context }) => {
    const actor = context.user.id;
    const saved = id ? await updateContact(actor, id, contact, undefined, personenkonten) : await createContact(actor, contact, undefined, personenkonten);
    return { id: saved.id };
  });

/** Nächste freie DATEV-Personenkonten als Vorschlag im Kontaktformular (#1439); vergeben wird erst beim Speichern */
export const getNaechstePersonenkonten = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(
    z
      .object({
        kundennummer: z.optional(z.string().max(40)),
        lieferantennummer: z.optional(z.string().max(40)),
        kundennummerVergeben: z.optional(z.boolean()),
      })
      .prefault({}),
  )
  .handler(({ data }) => naechstePersonenkonten(data));

/** Kontakt, der eine doppelte Nummer schon hat, für den Link an der Meldung (#1439); null = keiner, etwa bei einer freigehaltenen */
export const getPersonenkontoInhaber = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ rolle: personenkontoRolle, nummer: z.number().int().min(PERSONENKONTO_BEREICH.debitor.von).max(PERSONENKONTO_BEREICH.kreditor.bis) }))
  .handler(({ data }) => personenkontoInhaber(data.rolle, data.nummer));

export const archiveContact = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), archived: z.boolean() }))
  .handler(async ({ data, context }) => {
    await setContactArchived(context.user.id, data.id, data.archived);
    return { ok: true };
  });

/** Nur, solange nichts auf den Kontakt verweist (#3830) */
export const deleteContactFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => {
    await deleteContact(context.user.id, data.id);
    return { ok: true };
  });

/** Gespeicherte Lieferanschriften des Kontakts (#913): die ganze Liste, wie die Karte sie nach jeder Änderung schickt */
export const saveLieferanschriften = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), lieferanschriften: lieferanschriftenSchema }))
  .handler(async ({ data, context }) => {
    await setLieferanschriften(context.user.id, data.id, data.lieferanschriften);
    return { ok: true };
  });
