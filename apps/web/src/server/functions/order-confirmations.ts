import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { notFound } from "@tanstack/react-router";
import {
  confirmationQuotePreview,
  createOrderConfirmation,
  getOrderConfirmation,
  listDeliveryNotes,
  listOrderConfirmations,
  orderConfirmationCount,
  orderConfirmationInputSchema,
} from "../modules/rechnungen/index.ts";
import { editorArticles, listContactChoices, listTextBlocks, listUnits, loadCompany, standardTexte } from "../modules/stammdaten/index.ts";
import { today } from "../today.ts";
import { detailId } from "./schemas.ts";

const PAGE_SIZE = 50;

export const getOrderConfirmations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.object({ search: z.string().trim().max(100).optional(), page: z.int().min(1).max(10_000_000).optional() }))
  .handler(async ({ data }) => {
    const [list, alle] = await Promise.all([
      listOrderConfirmations({ search: data.search, limit: PAGE_SIZE, offset: ((data.page ?? 1) - 1) * PAGE_SIZE }),
      data.search ? orderConfirmationCount() : null,
    ]);
    return { ...list, alle: alle ?? list.total };
  });

export const getNewOrderConfirmation = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid().nullable())
  .handler(async ({ data }) => {
    const base = { issueDate: today() };
    if (data) return { ...base, quote: await confirmationQuotePreview(data), direct: null };
    const [contacts, units, { kleinunternehmer }, texts, textBlocks, articles] = await Promise.all([
      listContactChoices("kunde"),
      listUnits(),
      loadCompany(),
      standardTexte("auftragsbestaetigung"),
      listTextBlocks(),
      editorArticles(),
    ]);
    return {
      ...base,
      quote: null,
      direct: { contacts, articles, units: units.filter((u) => !u.archivedAt).map((u) => u.label), kleinunternehmer, texts, textBlocks },
    };
  });

export const finalizeOrderConfirmation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ requestId: z.uuid(), input: orderConfirmationInputSchema, selection: z.array(z.int().min(1).max(200)).max(200).optional() }))
  .handler(async ({ data, context }) => {
    const { confirmation } = await createOrderConfirmation(context.user.id, data.input, today(), { id: data.requestId, selection: data.selection });
    return { id: confirmation.id, number: confirmation.number };
  });

/** Eine Bestätigung mit ihren Lieferscheinen (#2479) */
export const getOrderConfirmationDetail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const confirmation = await getOrderConfirmation(data);
    if (!confirmation) throw notFound();
    return { confirmation, deliveryNotes: await listDeliveryNotes({ confirmationId: data }) };
  });
