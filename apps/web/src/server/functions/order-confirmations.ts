import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { notFound } from "@tanstack/react-router";
import {
  confirmationDeliveryState,
  confirmationQuotePreview,
  confirmationToInvoice,
  quoteBilledProblem,
  createOrderConfirmation,
  deliveryStatusByConfirmation,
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
    const states = await deliveryStatusByConfirmation(list.data.map((row) => row.id));
    return { ...list, data: list.data.map((row) => ({ ...row, delivery: states.get(row.id)! })), alle: alle ?? list.total };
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
      // Ohne Angebot gilt das Standardprofil (#245), wie beim Festschreiben
      standardTexte("auftragsbestaetigung", null),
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

/** Eine Bestätigung mit ihren Lieferscheinen (#2479) und Rechnungen (#2828) */
export const getOrderConfirmationDetail = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => {
    const [confirmation, deliveryNotes, state] = await Promise.all([
      getOrderConfirmation(data),
      listDeliveryNotes({ confirmationId: data }),
      confirmationDeliveryState(data),
    ]);
    if (!confirmation || !state) throw notFound();
    // Wird das Angebot schon am Angebot oder über eine andere Bestätigung abgerechnet, steht der Grund statt des Knopfs (#2828)
    const blocked = await quoteBilledProblem(confirmation.quoteId, undefined, confirmation.id);
    return { confirmation, deliveryNotes, lines: state.lines, invoices: state.invoices, blocked };
  });

/** Rechnungsentwurf zur Bestätigung (#2828): alles noch nicht Berechnete oder nur das Gelieferte */
export const invoiceFromConfirmation = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), scope: z.enum(["offen", "geliefert"]) }))
  .handler(async ({ data, context }) => {
    const invoice = await confirmationToInvoice(context.user.id, data.id, today(), { scope: data.scope });
    return { id: invoice.id };
  });
