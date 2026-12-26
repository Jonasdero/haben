import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { listImportedQuotes } from "../modules/archiv/index.ts";
import { assistantName } from "../modules/mcp/index.ts";
import { editorContext, kontaktFuerRolle } from "../modules/stammdaten/index.ts";
import {
  abschlagFromPlan,
  listDeliveryNotes,
  mailsForQuote,
  orderConfirmationsForQuote,
  quoteIdsByText,
  quotePlanOverview,
  quotesSentByMail,
  confirmationInvoiceOfQuote,
  quoteWithVersion,
} from "../modules/rechnungen/index.ts";
import { authMiddleware, verkaufMiddleware } from "../middleware.ts";
import {
  copyQuote,
  createQuoteDraft,
  deleteQuoteDraft,
  expiringQuotes,
  finalizeQuote,
  listQuotes,
  newQuoteDefaults,
  quoteDraftSchema,
  quoteIssues,
  quoteReminderProblemOf,
  quoteStatus,
  quoteToInvoice,
  setQuoteDecision,
  updateQuoteDraft,
} from "../modules/rechnungen/index.ts";
import { today } from "../today.ts";
import { detailId, draftVersionSchema, textSucheSchema } from "./schemas.ts";

export const getQuotes = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .handler(async ({ context }) => {
    // Importierte Angebote liegen im Archiv, das „vertrieb“ nicht öffnet (#607)
    const [quotes, mailed, imported] = await Promise.all([
      listQuotes(today()),
      quotesSentByMail(),
      context.user.role === "vertrieb" ? [] : listImportedQuotes(),
    ]);
    return [
      ...quotes.map((quote) => ({ ...quote, imported: false as const, mailed: mailed.has(quote.id) })),
      ...imported.map((quote) => ({ ...quote, imported: true as const })),
    ];
  });

/** Für „Zu erledigen“ in der Übersicht: offene Angebote vor dem Ablauf (#4052) */
export const getExpiringQuotes = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() => expiringQuotes(today()));

/** Angebote, die über Positionen oder Texte zur Suche der Liste passen (#2075) */
export const getQuoteTextHits = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(textSucheSchema)
  .handler(({ data }) => quoteIdsByText(data.suche));

export const getNewQuote = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .handler(async ({ context }) => ({ draft: await newQuoteDefaults(today()), kontext: await editorContext("angebot", "draft", context.user.role) }));

export const getQuoteDetail = createServerFn({ method: "GET" })
  .middleware([verkaufMiddleware])
  .validator(detailId)
  .handler(async ({ data, context }) => {
    const vertrieb = context.user.role === "vertrieb";
    const { found: result, attachments, version } = await quoteWithVersion(data);
    if (!result) throw notFound();
    const { pdf, ...quote } = result.quote;
    const draft = quote.status === "draft";
    return {
      ...result,
      contact: result.contact && kontaktFuerRolle(result.contact, context.user.role),
      version,
      quote: { ...quote, hasPdf: pdf !== null || quote.pdfSha256 !== null },
      listStatus: quoteStatus(quote, today()),
      issues: draft ? await quoteIssues(data) : [],
      assistant: await assistantName(quote),
      mails: draft ? [] : await mailsForQuote(data),
      canRemind: (await quoteReminderProblemOf(data, today())) === null,
      plan: draft ? null : await quotePlanOverview(data, today(), { ohneZahlungsstand: vertrieb }),
      orderConfirmations: draft || vertrieb ? [] : await orderConfirmationsForQuote(data),
      deliveryNotes: draft || vertrieb ? [] : await listDeliveryNotes({ quoteId: data }),
      // Rechnungen zu einer Auftragsbestätigung des Angebots: dann rechnet das Angebot nicht mehr selbst ab (#2828)
      confirmationInvoice: draft || vertrieb ? null : await confirmationInvoiceOfQuote(data),
      attachments: attachments.map(({ id, filename, size }) => ({ id, filename, size })),
      kontext: await editorContext("angebot", quote.status, context.user.role),
    };
  });

export const saveQuoteDraft = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  // basis: nur beim Speichern direkt vor dem Festschreiben (draft-version.ts)
  .validator(z.object({ id: z.uuid().nullable(), draft: quoteDraftSchema, basis: draftVersionSchema.optional() }))
  .handler(async ({ data, context }) => {
    const saved = data.id ? await updateQuoteDraft(context.user.id, data.id, data.draft, data.basis) : await createQuoteDraft(context.user.id, data.draft);
    return { id: saved.id, version: saved.version };
  });

export const removeQuoteDraft = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    await deleteQuoteDraft(context.user.id, data);
    return { ok: true };
  });

/** Festschreiben des Stands, den der Editor gespeichert oder geladen hat (draft-version.ts) */
export const finalizeQuoteDraft = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(z.object({ id: z.uuid(), version: draftVersionSchema }))
  .handler(async ({ data, context }) => {
    const quote = await finalizeQuote(context.user.id, data.id, data.version);
    return { id: quote.id, number: quote.number };
  });

/** Gewählte optionale und alternative Positionen (Positionsnummern); null = Auswahl unverändert */
const choicesSchema = z.array(z.number().int().min(1).max(200)).max(200).nullable().default(null);

export const decideQuote = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(z.object({ id: z.uuid(), decision: z.enum(["angenommen", "abgelehnt"]).nullable(), choices: choicesSchema }))
  .handler(async ({ data, context }) => {
    await setQuoteDecision(context.user.id, data.id, data.decision, data.choices);
    return { ok: true };
  });

/** Rechnung, Abschlag oder Schlussrechnung aus dem Angebot; mit planRow die Abschlagsrechnung zu dieser Zeile des Zahlungsplans */
export const invoiceFromQuote = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(
    z.object({
      id: z.uuid(),
      variant: z.enum(["abschlag", "schluss"]).nullable().default(null),
      choices: choicesSchema,
      planRow: z.number().int().min(0).max(50).nullable().default(null),
    }),
  )
  .handler(async ({ data, context }) => {
    const invoice =
      data.planRow !== null
        ? await abschlagFromPlan(context.user.id, data.id, today(), data.planRow, data.choices)
        : await quoteToInvoice(context.user.id, data.id, today(), data.variant, { choices: data.choices });
    return { id: invoice.id };
  });

export const copyQuoteFn = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    const quote = await copyQuote(context.user.id, data, today());
    return { id: quote.id };
  });

/** Nächste Revision eines festgeschriebenen Angebots als Entwurf (#1570) */
export const reviseQuoteFn = createServerFn({ method: "POST" })
  .middleware([verkaufMiddleware])
  .validator(z.uuid())
  .handler(async ({ data, context }) => {
    const quote = await copyQuote(context.user.id, data, today(), true);
    return { id: quote.id };
  });
