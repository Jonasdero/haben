import { invoiceRecurrenceDueDate, invoiceRecurrenceSchedule, mitFestemSatz } from "@haben/core";
import { z } from "zod";
import {
  createRecurring,
  deleteRecurring,
  listRecurring,
  patchPausedRecurring,
  RecurringConflict,
  recurringInputSchema,
  recurringPatchSchema,
  type RecurringInvoice,
} from "../rechnungen/index.ts";
import { getContact, loadCompany } from "../stammdaten/index.ts";
import { fail, noContent, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import { kundenSteuer } from "./kontakt-steuer.ts";
import type { ApiRoute } from "./routes.ts";
import { invoiceSchema, isoDate, page, pageQuery, requestSchemas, responseSchemas, timestamp } from "./schemas.ts";

const recurringCreateSchema = recurringInputSchema
  // Gegliederte Nummern (#2259) setzt nur die Oberfläche
  .omit({ active: true, mode: true, sendByMail: true, groupedNumbering: true })
  .extend({
    lines: recurringPatchSchema.shape.lines.unwrap(),
    format: recurringInputSchema.shape.format.optional(),
    paymentTermDays: recurringInputSchema.shape.paymentTermDays.optional(),
    note: recurringInputSchema.shape.note.default(""),
    taxTreatment: recurringInputSchema.shape.taxTreatment
      .optional()
      .describe(
        "Umsatzsteuer der Vorlage; ohne Angabe die des Kunden (taxTreatment am Kontakt, dann mit festem Satz für alle Positionen), sonst aus den Firmendaten",
      ),
    exemptionReason: recurringInputSchema.shape.exemptionReason.default(""),
    endDate: recurringInputSchema.shape.endDate.default(null),
    servicePeriod: recurringInputSchema.shape.servicePeriod.default("laufend"),
  })
  .strict()
  .register(requestSchemas, { id: "RecurringInvoiceCreate" });

const recurringCreatedSchema = z.object({ id: z.uuid(), active: z.literal(false), url: z.url() }).register(responseSchemas, { id: "RecurringInvoiceCreated" });
recurringPatchSchema.register(requestSchemas, { id: "RecurringInvoicePatch" });
const recurringUpdatedSchema = recurringCreatedSchema.clone().register(responseSchemas, { id: "RecurringInvoiceUpdated" });
const NOT_FOUND = "Vorlage nicht gefunden.";

// ── Lesen (#2431) ─────────────────────────────────────────────────────────────

const RECURRING_STATUS = ["aktiv", "pausiert", "beendet"] as const;
type RecurringStatus = (typeof RECURRING_STATUS)[number];

const recurringLineSchema = invoiceSchema.shape.lines.element.omit({ position: true, net: true });

const recurringInvoiceSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    status: z
      .enum(RECURRING_STATUS)
      .describe("aktiv = erzeugt Rechnungen; pausiert = in Haben angehalten oder noch nicht aktiviert; beendet = Enddatum erreicht"),
    contactId: z.uuid(),
    customer: z.string().describe("Name des Kunden"),
    recurrence: recurringInputSchema.shape.recurrence,
    nextDate: isoDate.describe("Nächster Termin; bei beendeten Vorlagen der Termin nach dem Enddatum, am Kalenderende der letzte Termin"),
    endDate: isoDate.nullable(),
    lastRunAt: timestamp.nullable().describe("Letzte Ausführung; null = noch nie"),
    lastError: z.string().nullable().describe("Fehler der letzten Ausführung; null = keiner"),
    servicePeriod: recurringInputSchema.shape.servicePeriod,
    mode: recurringInputSchema.shape.mode.describe("entwurf = Rechnung als Entwurf anlegen; festschreiben = gleich festschreiben"),
    format: recurringInputSchema.shape.format,
    paymentTermDays: z.number().int(),
    paymentMethod: recurringInputSchema.shape.paymentMethod.removeDefault(),
    intro: z.string(),
    note: z.string(),
    taxTreatment: invoiceSchema.shape.taxTreatment,
    exemptionReason: z.string(),
    priceMode: invoiceSchema.shape.priceMode,
    lines: z.array(recurringLineSchema),
    createdAt: timestamp,
    updatedAt: timestamp,
    url: z.url().describe("Seite der Vorlage in Haben, dort wird sie aktiviert und pausiert"),
  })
  .register(responseSchemas, { id: "RecurringInvoice" });
const recurringListSchema = page(recurringInvoiceSchema).register(responseSchemas, { id: "RecurringInvoiceList" });

const recurringQuerySchema = z.object({ contactId: z.uuid().optional(), status: z.enum(RECURRING_STATUS).optional(), ...pageQuery }).strict();

/** Beendet heißt: der Lauf hat die Vorlage abgeschaltet, weil der nächste Termin hinter dem Enddatum liegt (runDueRecurring) */
function recurringStatus(recurring: RecurringInvoice): RecurringStatus {
  if (recurring.active) return "aktiv";
  const { endDate, nextDate, lastRunAt, recurrence, servicePeriod, anchorDay } = recurring;
  if (endDate === null) return "pausiert";
  if (nextDate > endDate) return "beendet";
  // Am Kalenderende bleibt der letzte Termin stehen, da sich kein Folgetermin darstellen lässt.
  const atCalendarEnd =
    lastRunAt !== null &&
    invoiceRecurrenceSchedule(nextDate, recurrence, servicePeriod, anchorDay)?.nextDate === null &&
    invoiceRecurrenceDueDate(nextDate, recurring.paymentTermDays, null) !== null;
  return atCalendarEnd ? "beendet" : "pausiert";
}

function recurringOut(recurring: RecurringInvoice, customer: string, baseUrl: string): z.output<typeof recurringInvoiceSchema> {
  return {
    id: recurring.id,
    name: recurring.name,
    status: recurringStatus(recurring),
    contactId: recurring.contactId,
    customer,
    recurrence: recurring.recurrence,
    nextDate: recurring.nextDate,
    endDate: recurring.endDate,
    lastRunAt: recurring.lastRunAt?.toISOString() ?? null,
    lastError: recurring.lastError,
    servicePeriod: recurring.servicePeriod,
    mode: recurring.mode,
    format: recurring.format,
    paymentTermDays: recurring.paymentTermDays,
    paymentMethod: recurring.paymentMethod,
    intro: recurring.intro,
    note: recurring.note,
    taxTreatment: recurring.taxTreatment,
    exemptionReason: recurring.exemptionReason,
    priceMode: recurring.priceMode,
    // Ältere Vorlagen kennen die später eingeführten Felder nicht
    lines: recurring.lines.map((line) => ({
      description: line.description,
      detail: line.detail ?? "",
      itemNumber: line.itemNumber ?? "",
      quantity: line.quantity,
      unit: line.unit,
      unitPrice: line.unitPrice,
      taxRate: line.taxRate,
      arbeitskosten: line.arbeitskosten ?? false,
      heading: line.heading ?? "",
      subtotalAfter: line.subtotalAfter ?? false,
      hidePrice: line.hidePrice ?? false,
    })),
    createdAt: recurring.createdAt.toISOString(),
    updatedAt: recurring.updatedAt.toISOString(),
    url: `${baseUrl}/rechnungen/wiederkehrend/${recurring.id}`,
  };
}

async function listRecurringInvoicesHandler(request: ApiRequest): Promise<ApiResult> {
  const query = validate(recurringQuerySchema, request.query);
  if ("failure" in query) return query.failure;
  const { status, limit, offset } = query.data;
  // Zod nimmt die UUID auch in Großbuchstaben an, Postgres liefert sie klein
  const contactId = query.data.contactId?.toLowerCase();
  const rows = (await listRecurring())
    .map(({ recurring, contactName }) => recurringOut(recurring, contactName, request.baseUrl))
    .filter((row) => (!status || row.status === status) && (!contactId || row.contactId === contactId));
  return ok({ data: rows.slice(offset, offset + limit), total: rows.length, limit, offset } satisfies z.output<typeof recurringListSchema>);
}

async function getRecurringInvoiceHandler(request: ApiRequest): Promise<ApiResult> {
  const [row] = await listRecurring(request.params.id!);
  return row ? ok(recurringOut(row.recurring, row.contactName, request.baseUrl)) : notFound(NOT_FOUND);
}

function pausedTemplateLink(baseUrl: string, id: string) {
  return { id, active: false as const, url: `${baseUrl}/rechnungen/wiederkehrend/${id}` };
}

async function createRecurringInvoiceHandler(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(recurringCreateSchema, request.body);
  if ("failure" in parsed) return parsed.failure;

  const { data } = parsed;
  const company = await loadCompany();
  const contact = data.contactId ? (await getContact(data.contactId))?.contact : undefined;
  // Umsatzsteuer des Kunden (#2512): Eigene Angaben zu Vorschrift und Hinweis gehen vor
  const steuer = await kundenSteuer(contact, request.body);
  const { id } = await createRecurring(request.actor, {
    ...data,
    ...(steuer && {
      taxDetails: data.taxDetails ?? steuer.taxDetails,
      exemptionReason: data.exemptionReason || steuer.exemptionReason,
      lines: mitFestemSatz(data.lines, steuer.taxTreatment),
    }),
    format: data.format ?? company.defaultFormat,
    taxTreatment: data.taxTreatment ?? steuer?.taxTreatment ?? (company.kleinunternehmer ? "kleinunternehmer" : "regulaer"),
    paymentTermDays: data.paymentTermDays ?? company.paymentTermDays,
    active: false,
    mode: "entwurf",
    sendByMail: false,
  });
  const result = pausedTemplateLink(request.baseUrl, id) satisfies z.output<typeof recurringCreatedSchema>;
  return ok(result, 201, { Location: result.url });
}

async function updateRecurringInvoiceHandler(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(recurringPatchSchema, request.body);
  if ("failure" in parsed) return parsed.failure;
  try {
    const updated = await patchPausedRecurring(request.actor, request.params.id!, parsed.data);
    if (!updated) return notFound(NOT_FOUND);
    return ok(pausedTemplateLink(request.baseUrl, updated.id) satisfies z.output<typeof recurringUpdatedSchema>);
  } catch (error) {
    if (error instanceof RecurringConflict) return fail("conflict", error.message);
    throw error;
  }
}

async function deleteRecurringInvoiceHandler(request: ApiRequest): Promise<ApiResult> {
  try {
    return (await deleteRecurring(request.actor, request.params.id!)) ? noContent() : notFound(NOT_FOUND);
  } catch (error) {
    if (error instanceof RecurringConflict) return fail("conflict", error.message);
    throw error;
  }
}

export const RECURRING_INVOICE_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/rechnungen/wiederkehrend",
    scope: "rechnungen:lesen",
    tag: "Rechnungen",
    summary: "Vorlagen für wiederkehrende Rechnungen auflisten",
    description:
      "Aktive zuerst, dann nach dem nächsten Termin, bei gleichem Termin nach dem Namen der Vorlage. Welche Rechnungen aus einer Vorlage entstanden, zeigt GET /rechnungen?recurringId=…",
    query: recurringQuerySchema,
    responses: { 200: { schema: "RecurringInvoiceList", description: "Eine Seite Vorlagen" } },
    handler: listRecurringInvoicesHandler,
  },
  {
    method: "GET",
    path: "/rechnungen/wiederkehrend/{id}",
    scope: "rechnungen:lesen",
    tag: "Rechnungen",
    summary: "Vorlage für wiederkehrende Rechnungen lesen",
    responses: { 200: { schema: "RecurringInvoice", description: "Die Vorlage mit Positionen und Terminen" } },
    handler: getRecurringInvoiceHandler,
  },
  {
    method: "POST",
    path: "/rechnungen/wiederkehrend",
    scope: "rechnungen:vorlagen-anlegen",
    tag: "Rechnungen",
    summary: "Vorlage für wiederkehrende Rechnungen anlegen",
    description: "Legt eine pausierte Vorlage im Entwurfsmodus an. Prüfung und Aktivierung erfolgen in Haben.",
    requestBody: "RecurringInvoiceCreate",
    responses: { 201: { schema: "RecurringInvoiceCreated", description: "Vorlage angelegt; Location führt zur Vorlage in Haben" } },
    errors: { 422: "Folgetermin, Leistungszeitraum oder Fälligkeit passen nicht in den Kalender, oder das Enddatum liegt vor dem nächsten Termin" },
    handler: createRecurringInvoiceHandler,
  },
  {
    method: "PATCH",
    path: "/rechnungen/wiederkehrend/{id}",
    scope: "rechnungen:vorlagen-bearbeiten",
    tag: "Rechnungen",
    summary: "Pausierte Vorlage für wiederkehrende Rechnungen ändern",
    description:
      "Ändert die angegebenen Felder. lines ersetzt alle Positionen einer Vorlage ohne Kostenstellenzuordnung. Je nach Steuerbehandlung leitet Haben Preisart und Befreiungshinweis ab. Aktivierung, Ablaufmodus und E-Mail-Versand bleiben unverändert.",
    requestBody: "RecurringInvoicePatch",
    responses: { 200: { schema: "RecurringInvoiceUpdated", description: "Vorlage geändert; url führt zur Vorlage in Haben" } },
    errors: {
      409: "Die Vorlage ist aktiv",
      422: "Das Enddatum liegt vor dem nächsten Termin, ein Datum liegt außerhalb des Kalenders oder Positionen mit Kostenstellen würden ersetzt",
    },
    handler: updateRecurringInvoiceHandler,
  },
  {
    method: "DELETE",
    path: "/rechnungen/wiederkehrend/{id}",
    scope: "rechnungen:vorlagen-bearbeiten",
    tag: "Rechnungen",
    summary: "Vorlage für wiederkehrende Rechnungen löschen",
    description: "Löscht die Vorlage, wenn keine daraus erzeugte Rechnung und kein daraus erzeugter Entwurf vorhanden ist.",
    responses: { 204: { schema: null, description: "Gelöscht" } },
    errors: { 409: "Eine aus der Vorlage erzeugte Rechnung oder ein Entwurf ist vorhanden" },
    handler: deleteRecurringInvoiceHandler,
  },
];
