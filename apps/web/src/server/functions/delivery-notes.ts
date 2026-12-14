import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  cancelDeliveryNote,
  correctDeliveryNote,
  createDeliveryNoteDraft,
  createFreeDeliveryNoteDraft,
  deleteDeliveryNoteDraft,
  deliveryNoteCount,
  deliveryNoteDraftSchema,
  finalizeDeliveryNote,
  freeDeliveryNoteDraftSchema,
  getDeliveryNote,
  getOrderConfirmation,
  listAllDeliveryNotes,
  updateDeliveryNoteDraft,
  updateFreeDeliveryNoteDraft,
} from "../modules/rechnungen/index.ts";
import { activeUnitLabels, articleOptions, getContact, listArticles, listContactChoices, listContacts, listUnits } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

/** Lieferscheine zur Auftragsbestätigung (#2479) und frei ohne sie (#390) */

const PAGE_SIZE = 50;

/** Alle Lieferscheine unter Verkauf (#2927), wie die Liste der Auftragsbestätigungen */
export const getDeliveryNoteList = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ search: z.string().trim().max(100).optional(), page: z.int().min(1).max(10_000_000).optional() }))
  .handler(async ({ data }) => {
    const [list, alle] = await Promise.all([
      listAllDeliveryNotes({ search: data.search, limit: PAGE_SIZE, offset: ((data.page ?? 1) - 1) * PAGE_SIZE }),
      data.search ? deliveryNoteCount() : null,
    ]);
    return { ...list, alle: alle ?? list.total };
  });

export const getDeliveryNoteDetail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const note = await getDeliveryNote(data);
    if (!note) throw notFound();
    // Im Entwurf stehen die gespeicherten Lieferanschriften des Kunden zur Wahl (#913)
    const contactId = note.status !== "draft" ? null : note.confirmation ? (await getOrderConfirmation(note.confirmation.id))?.contactId : note.contactId;
    const contact = contactId ? await getContact(contactId) : null;
    return {
      ...note,
      lieferanschriften: contact?.contact.lieferanschriften ?? [],
      frei: note.status === "draft" && !note.confirmation ? await freiAuswahl() : null,
    };
  });

/**
 * Was der Entwurf eines freien Lieferscheins (#390) zur Wahl braucht: Kunden mit Land und gespeicherten Lieferanschriften
 * (beim Wählen gilt deren Vorgabe, #913), Einheiten und Artikel
 */
async function freiAuswahl() {
  const [choices, kunden, units, articles] = await Promise.all([listContactChoices("kunde"), listContacts(false, "kunde"), listUnits(), listArticles()]);
  const byId = new Map(kunden.map((k) => [k.id, k]));
  const contacts = choices.map((c) => ({ ...c, land: byId.get(c.id)?.land ?? "DE", lieferanschriften: byId.get(c.id)?.lieferanschriften ?? [] }));
  return { contacts, units: activeUnitLabels(units), articles: articleOptions(articles) };
}

/** Neuer freier Lieferschein ohne Auftragsbestätigung (#390) */
export const newFreeDeliveryNote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(({ context }) => createFreeDeliveryNoteDraft(context.user.id, today()));

export const saveFreeDeliveryNote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), draft: freeDeliveryNoteDraftSchema }))
  .handler(async ({ data, context }) => {
    await updateFreeDeliveryNoteDraft(context.user.id, data.id, data.draft);
    return { ok: true };
  });

export const newDeliveryNote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => createDeliveryNoteDraft(context.user.id, data, today()));

export const saveDeliveryNote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), draft: deliveryNoteDraftSchema }))
  .handler(async ({ data, context }) => {
    await updateDeliveryNoteDraft(context.user.id, data.id, data.draft);
    return { ok: true };
  });

export const removeDeliveryNote = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await deleteDeliveryNoteDraft(context.user.id, data);
    return { ok: true };
  });

export const finalizeDeliveryNoteDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => finalizeDeliveryNote(context.user.id, data));

/** Storno eines festgeschriebenen Lieferscheins (#2711) */
export const cancelDeliveryNoteFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => cancelDeliveryNote(context.user.id, data, today()));

/** Korrektur eines festgeschriebenen Lieferscheins (#2711): öffnet den Entwurf, der ihn ersetzt */
export const correctDeliveryNoteFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => correctDeliveryNote(context.user.id, data, today()));
