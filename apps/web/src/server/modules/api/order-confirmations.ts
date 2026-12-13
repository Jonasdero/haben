import { inCents, inMillis } from "@haben/core";
import { z } from "zod";
import { fileResponse } from "../../file-response.ts";
import {
  confirmationDeliveryState,
  confirmationFromQuoteSchema,
  createOrderConfirmation,
  directConfirmationSchema,
  externalReferenceSchema,
  getOrderConfirmation,
  listOrderConfirmations,
  loadOrderConfirmationPdf,
  orderConfirmationInputSchema,
} from "../rechnungen/index.ts";
import { notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import type { ApiRoute } from "./routes.ts";
import { CENTS, isoDate, page, pageQuery, requestSchemas, responseSchemas, timestamp } from "./schemas.ts";

const path = "/auftragsbestaetigungen";
const scopes = { read: "auftragsbestaetigungen:lesen", create: "auftragsbestaetigungen:anlegen" } as const;
const tag = "Auftragsbestätigungen" as const;
const { externalSource, externalId } = externalReferenceSchema.shape;
const inputSchema = z
  .union([directConfirmationSchema.extend(externalReferenceSchema.shape), confirmationFromQuoteSchema.extend(externalReferenceSchema.shape)])
  .register(requestSchemas, { id: "OrderConfirmationCreate" });

const confirmationSchema = z
  .object({
    id: z.uuid(),
    number: z.string().describe("Eigene Bestätigungsnummer"),
    issueDate: isoDate,
    contactId: z.uuid().nullable(),
    quoteId: z.uuid().nullable().describe("Angenommenes Angebot, wenn die Positionen daraus übernommen wurden"),
    externalSource: z.string().nullable(),
    externalId: z.string().nullable(),
    customer: z.string().describe("Name des Kunden beim Festschreiben"),
    currency: z.string().length(3).describe("Währung der Beträge, etwa CHF; Vorgabe EUR"),
    net: inCents(z.number().int()).describe(CENTS),
    gross: inCents(z.number().int()).describe(CENTS),
    createdAt: timestamp,
    pdfUrl: z.url().describe("Gespeichertes PDF, Abruf mit API-Token"),
    url: z.url().describe("Seite der Bestätigung in Haben"),
  })
  .register(responseSchemas, { id: "OrderConfirmation" });
page(confirmationSchema).register(responseSchemas, { id: "OrderConfirmationList" });

/** Einzelabruf mit Lieferstand und Bezügen (#2433); die Felder der Liste bleiben, wie sie sind */
const confirmationDetailSchema = confirmationSchema
  .extend({
    intro: z.string().describe("Einleitung"),
    note: z.string().describe("Schlusstext"),
    buyerOrderReference: z.string().describe("Bestellnummer des Kunden (BT-13); leer = keine"),
    serviceFrom: isoDate.nullable().describe("Beginn des Leistungszeitraums"),
    serviceTo: isoDate.nullable().describe("Ende des Leistungszeitraums"),
    lines: z
      .array(
        z.object({
          position: z.number().int().describe("Nummer der Position; Lieferscheine beziehen sich darauf"),
          description: z.string(),
          itemNumber: z.string().describe("Artikelnummer (BT-155); leer = keine"),
          unit: z.string(),
          net: inCents(z.number().int()).describe(`Zeilennetto nach Positionsrabatt; ${CENTS}`),
          confirmed: inMillis(z.number().int()).describe("Bestätigte Menge in Tausendsteln"),
          delivered: inMillis(z.number().int()).describe("Auf festgeschriebenen Lieferscheinen geliefert"),
          inDrafts: inMillis(z.number().int()).describe("In Lieferschein-Entwürfen, zählt noch nicht als geliefert"),
          open: inMillis(z.number().int()).describe("Noch offen: bestätigt minus geliefert, nie unter 0"),
        }),
      )
      .describe("Lieferstand je Position"),
    references: z.object({
      quote: z.object({ id: z.uuid(), number: z.string().nullable() }).nullable(),
      invoices: z
        .array(
          z.object({
            id: z.uuid(),
            number: z.string().nullable().describe("Rechnungsnummer, erst ab dem Festschreiben"),
            status: z.enum(["draft", "final"]),
            kind: z.enum(["rechnung", "storno", "korrektur"]),
            variant: z.enum(["abschlag", "schluss"]).nullable().describe("abschlag = Abschlagsrechnung, schluss = Schlussrechnung"),
          }),
        )
        .describe("Rechnungen zum Angebot, auch Abschläge und Entwürfe, ohne stornierte"),
      deliveryNotes: z.array(z.object({ id: z.uuid(), number: z.string().nullable(), status: z.enum(["draft", "final"]) })),
    }),
  })
  .register(responseSchemas, { id: "OrderConfirmationDetail" });

const querySchema = z
  .strictObject({
    externalSource: externalSource.optional().describe("Quellsystem; nur zusammen mit externalId"),
    externalId: externalId.optional().describe("Bestellnummer; nur zusammen mit externalSource"),
    ...pageQuery,
  })
  .refine((query) => (query.externalSource === undefined) === (query.externalId === undefined), {
    path: ["externalId"],
    message: "externalSource und externalId müssen gemeinsam angegeben werden.",
  });

type Confirmation = NonNullable<Awaited<ReturnType<typeof getOrderConfirmation>>>;
function responseBody(row: Confirmation, baseUrl: string) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    pdfUrl: `${baseUrl}/api/v1${path}/${row.id}/pdf`,
    url: `${baseUrl}${path}/${row.id}`,
  } satisfies z.output<typeof confirmationSchema>;
}

async function create(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(inputSchema, request.body);
  if ("failure" in parsed) return parsed.failure;
  const { externalSource, externalId, ...input } = parsed.data;
  const { confirmation, created } = await createOrderConfirmation(request.actor, orderConfirmationInputSchema.parse(input), request.today, {
    reference: { externalSource, externalId },
  });
  return ok(responseBody(confirmation, request.baseUrl), created ? 201 : 200, { Location: `/api/v1${path}/${confirmation.id}` });
}

async function list(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(querySchema, request.query);
  if ("failure" in parsed) return parsed.failure;
  const { externalSource, externalId, ...query } = parsed.data;
  const result = await listOrderConfirmations({ ...query, ...(externalSource && externalId ? { reference: { externalSource, externalId } } : {}) });
  return ok({ ...result, data: result.data.map((row) => responseBody(row, request.baseUrl)) });
}

async function get(request: ApiRequest): Promise<ApiResult> {
  const [row, state] = await Promise.all([getOrderConfirmation(request.params.id!), confirmationDeliveryState(request.params.id!)]);
  if (!row || !state) return notFound("Auftragsbestätigung nicht gefunden.");
  const { texts, lines, ...references } = state;
  return ok({ ...responseBody(row, request.baseUrl), ...texts, lines, references } satisfies z.output<typeof confirmationDetailSchema>);
}

async function download(request: ApiRequest): Promise<ApiResult> {
  const row = await loadOrderConfirmationPdf(request.params.id!);
  return row ? fileResponse(row.pdf, { mimeType: "application/pdf", filename: row.filename }, true) : notFound("Auftragsbestätigung nicht gefunden.");
}

export const ORDER_CONFIRMATION_ROUTES: ApiRoute[] = [
  {
    method: "POST",
    path,
    tag,
    scope: scopes.create,
    summary: "Auftragsbestätigung festschreiben",
    description:
      "Mit contactId und lines einen Auftrag direkt bestätigen oder mit quoteId die bestätigte Auswahl eines angenommenen Angebots übernehmen. Das Belegdatum ist ohne Angabe heute. Dieselbe externe Referenz liefert die vorhandene Bestätigung unverändert zurück.",
    requestBody: "OrderConfirmationCreate",
    responses: {
      201: { schema: "OrderConfirmation", description: "Festgeschrieben, Location zeigt auf die Bestätigung" },
      200: { schema: "OrderConfirmation", description: "Vorhandene Bestätigung zu dieser Referenz" },
    },
    handler: create,
  },
  {
    method: "GET",
    path,
    tag,
    scope: scopes.read,
    summary: "Auftragsbestätigungen auflisten",
    description: "Mit externalSource und externalId die Bestätigung zu einer Bestellung finden.",
    query: querySchema,
    responses: { 200: { schema: "OrderConfirmationList", description: "Eine Seite Auftragsbestätigungen" } },
    handler: list,
  },
  {
    method: "GET",
    path: `${path}/{id}`,
    tag,
    scope: scopes.read,
    summary: "Auftragsbestätigung lesen",
    description:
      "Mit dem Lieferstand je Position: nur festgeschriebene Lieferscheine zählen als geliefert, stornierte und ersetzte nicht; Entwürfe stehen getrennt, ein Korrekturentwurf nicht zusätzlich.",
    responses: { 200: { schema: "OrderConfirmationDetail", description: "Die Auftragsbestätigung" } },
    handler: get,
  },
  {
    method: "GET",
    path: `${path}/{id}/pdf`,
    tag,
    scope: scopes.read,
    summary: "Gespeichertes PDF herunterladen",
    responses: { 200: { schema: null, mediaType: "application/pdf", description: "PDF-Datei" } },
    handler: download,
  },
];
