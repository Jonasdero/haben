import { formatQuantity, inMillis } from "@haben/core";
import { z } from "zod";
import { fileResponse } from "../../file-response.ts";
import {
  createDeliveryNoteDraft,
  deleteDeliveryNoteDraft,
  DeliveryNoteError,
  DeliveryNoteLockedError,
  deliveryNoteDraftSchema,
  deliveryNoteFile,
  draftSchema,
  externalReferenceSchema,
  getDeliveryNote,
  getDeliveryNotes,
  getOrderConfirmation,
  listDeliveryNoteIds,
  updateDeliveryNoteDraft,
} from "../rechnungen/index.ts";
import { fail, noContent, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import type { ApiRoute } from "./routes.ts";
import { deliveryAddressOf, deliveryAddressOut, isoDate, page, pageQuery, requestSchemas, responseSchemas } from "./schemas.ts";

/*
 * Lieferscheine über die REST-API (#2433): lesen, Entwürfe zu einer festgeschriebenen Auftragsbestätigung anlegen, ändern
 * und löschen. Festgeschrieben wird in Haben. Eine Übermenge sperrt nichts (#1572), die Antwort nennt sie unter warnings.
 */

const path = "/lieferscheine";
const tag = "Lieferscheine" as const;
const scopes = { read: "lieferscheine:lesen", write: "lieferscheine:entwuerfe" } as const;
const NOT_FOUND = "Lieferschein nicht gefunden.";
const LOCKED = "Der Lieferschein ist festgeschrieben und lässt sich nicht mehr ändern oder löschen.";
const { externalSource, externalId } = externalReferenceSchema.shape;

const lineIn = deliveryNoteDraftSchema.shape.lines.element;
const deliveryAddressIn = draftSchema.shape.deliveryAddress
  .removeDefault()
  .optional()
  .describe("Lieferanschrift wie bei Rechnungsentwürfen (name, adresszusatz, strasse, plz, ort, land); null = die des Kunden");
const draftFields = {
  lines: z
    .array(lineIn)
    .max(500)
    .describe("Positionen dieser Lieferung; nicht genannte stehen nicht darauf (Menge 0). Beim Anlegen ohne lines jede Position mit ihrer offenen Menge"),
  deliveryDate: deliveryNoteDraftSchema.shape.deliveryDate.describe(
    "Lieferdatum; fehlt beim Anlegen = Ende des Leistungszeitraums der Bestätigung, sonst heute",
  ),
  issueDate: deliveryNoteDraftSchema.shape.issueDate.describe("Datum des Lieferscheins; fehlt beim Anlegen = heute"),
  note: deliveryNoteDraftSchema.shape.note.describe("Hinweis auf dem Lieferschein; fehlt beim Anlegen = der Standard-Textbaustein"),
};

const createSchema = z
  .strictObject({
    orderConfirmationId: z.uuid().describe("Festgeschriebene Auftragsbestätigung"),
    lines: draftFields.lines.optional(),
    deliveryDate: draftFields.deliveryDate.optional(),
    issueDate: draftFields.issueDate.optional(),
    note: draftFields.note.optional(),
    deliveryAddress: deliveryAddressIn.describe("fehlt = die der Auftragsbestätigung, null = die des Kunden"),
    externalSource: externalSource.optional().describe("Quellsystem; nur zusammen mit externalId"),
    externalId: externalId
      .optional()
      .describe("Vorgang im Quellsystem, etwa das Paket; mit externalSource eindeutig, ein zweiter Aufruf liefert den vorhandenen Lieferschein"),
  })
  .refine((d) => (d.externalSource === undefined) === (d.externalId === undefined), {
    message: "externalSource und externalId nur zusammen angeben",
    path: ["externalId"],
  })
  .register(requestSchemas, { id: "DeliveryNoteCreate" });

const patchSchema = z
  .strictObject({
    lines: draftFields.lines.optional().describe("Ersetzt alle Positionen; nicht genannte stehen nicht darauf"),
    deliveryDate: draftFields.deliveryDate.optional(),
    issueDate: draftFields.issueDate.optional(),
    note: draftFields.note.optional(),
    deliveryAddress: deliveryAddressIn,
  })
  .register(requestSchemas, { id: "DeliveryNotePatch" });

const warningSchema = z
  .object({
    position: z.number().int(),
    quantity: inMillis(z.number().int()).describe("Menge dieses Lieferscheins in Tausendsteln"),
    remainder: inMillis(z.number().int()).describe("Noch offene Menge der Position in Tausendsteln, ohne Entwürfe"),
    message: z.string(),
  })
  .describe("Mehr als offen: ein Hinweis, keine Sperre");

const deliveryNoteSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(["draft", "final"]).describe("draft = Entwurf, änderbar; final = festgeschrieben, unveränderlich"),
    number: z.string().nullable().describe("Lieferscheinnummer, erst ab dem Festschreiben"),
    orderConfirmationId: z.uuid().nullable().describe("null beim freien Lieferschein ohne Auftragsbestätigung"),
    orderConfirmationNumber: z.string().nullable(),
    customer: z.string(),
    issueDate: isoDate,
    deliveryDate: isoDate,
    note: z.string(),
    deliveryAddress: deliveryAddressOut,
    externalSource: z.string().nullable(),
    externalId: z.string().nullable(),
    lines: z.array(
      z.object({
        position: z.number().int().describe("Nummer der Position in der Auftragsbestätigung"),
        description: z.string(),
        unit: z.string(),
        quantity: inMillis(z.number().int()).describe("Menge dieser Lieferung in Tausendsteln; 0 = steht nicht darauf"),
        detail: z.string().describe("Angehängter Text, etwa Seriennummern, beim Lieferschein ohne Auftragsbestätigung die ganze Beschreibung; leer = keiner"),
      }),
    ),
    warnings: z.array(warningSchema).describe("Nur im Entwurf: Positionen mit mehr als der offenen Menge"),
    pdfUrl: z.url().describe("PDF; im Entwurf mit „ENTWURF“ frisch gesetzt, festgeschrieben das gespeicherte"),
    url: z.url().describe("Seite des Lieferscheins in Haben"),
  })
  .register(responseSchemas, { id: "DeliveryNote" });
page(deliveryNoteSchema).register(responseSchemas, { id: "DeliveryNoteList" });

const querySchema = z
  .strictObject({
    orderConfirmationId: z.uuid().optional().describe("Nur Lieferscheine zu dieser Auftragsbestätigung"),
    status: z.enum(["draft", "final"]).optional(),
    externalSource: externalSource.optional().describe("Quellsystem; nur zusammen mit externalId"),
    externalId: externalId.optional().describe("Vorgang; nur zusammen mit externalSource"),
    ...pageQuery,
  })
  .refine((q) => (q.externalSource === undefined) === (q.externalId === undefined), {
    path: ["externalId"],
    message: "externalSource und externalId müssen gemeinsam angegeben werden.",
  });

type Note = NonNullable<Awaited<ReturnType<typeof getDeliveryNote>>>;

function body(note: Note, baseUrl: string): z.output<typeof deliveryNoteSchema> {
  // Mehr als offen gibt es nur im Entwurf zur Bestätigung; der freie (#390) und der festgeschriebene haben keine
  const warnings = note.overDeliveries;
  const unitOf = new Map(note.lines.map((line) => [line.position, line.unit]));
  return {
    id: note.id,
    status: note.status,
    number: note.number,
    orderConfirmationId: note.confirmation?.id ?? null,
    orderConfirmationNumber: note.confirmation?.number ?? null,
    customer: note.customer,
    issueDate: note.issueDate,
    deliveryDate: note.deliveryDate,
    note: note.note,
    deliveryAddress: deliveryAddressOf(note),
    externalSource: note.externalSource,
    externalId: note.externalId,
    lines: note.lines.map((line) => ({
      position: line.position,
      description: line.description,
      unit: line.unit,
      quantity: line.quantity,
      // Zur Bestätigung nur der Zusatz des Lieferscheins, frei (#390) die ganze Beschreibung der Position
      detail: note.confirmation ? line.addedDetail : line.detail,
    })),
    warnings: warnings.map((w) => ({
      ...w,
      message: `Position ${w.position}: mehr als offen (offen ${formatQuantity(w.remainder)} ${unitOf.get(w.position)}); festschreiben geht trotzdem.`,
    })),
    pdfUrl: `${baseUrl}/api/v1${path}/${note.id}/pdf`,
    url: `${baseUrl}${path}/${note.id}`,
  };
}

async function respondWith(id: string, request: ApiRequest, status = 200, headers: Record<string, string> = {}): Promise<ApiResult> {
  const note = await getDeliveryNote(id);
  return note ? ok(body(note, request.baseUrl), status, headers) : notFound(NOT_FOUND);
}

const created = (id: string, request: ApiRequest, status: 200 | 201) => respondWith(id, request, status, { Location: `/api/v1${path}/${id}` });

/** Fachliche Ablehnung mit dem Feld im Body, sonst weiter an den Router */
function rejected(error: unknown): ApiResult | null {
  // Auch wenn er erst zwischen Prüfung und Sperre festgeschrieben wurde
  if (error instanceof DeliveryNoteLockedError) return fail("conflict", LOCKED);
  if (!(error instanceof DeliveryNoteError)) return null;
  return fail("unprocessable", error.message, error.felder.length ? { issues: error.felder.map((p) => ({ path: p, message: error.message })) } : {});
}

async function create(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(createSchema, request.body);
  if ("failure" in parsed) return parsed.failure;
  const { orderConfirmationId, externalSource, externalId, ...input } = parsed.data;
  const reference = externalSource !== undefined && externalId !== undefined ? { externalSource, externalId } : undefined;
  if (!(await getOrderConfirmation(orderConfirmationId))) {
    return fail("unprocessable", "Auftragsbestätigung nicht gefunden.", {
      issues: [{ path: "orderConfirmationId", message: "Auftragsbestätigung nicht gefunden." }],
    });
  }
  try {
    const draft = await createDeliveryNoteDraft(request.actor, orderConfirmationId, request.today, input, reference);
    return created(draft.id, request, draft.created ? 201 : 200);
  } catch (error) {
    // Gleichzeitig mit derselben Referenz reiht die Sperre in createDeliveryNoteDraft beide hintereinander
    const result = rejected(error);
    if (result) return result;
    throw error;
  }
}

async function update(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(patchSchema, request.body);
  if ("failure" in parsed) return parsed.failure;
  const current = await getDeliveryNote(request.params.id!);
  if (!current) return notFound(NOT_FOUND);
  if (current.status !== "draft") return fail("conflict", LOCKED);
  const { lines, ...fields } = parsed.data;
  try {
    await updateDeliveryNoteDraft(request.actor, current.id, {
      issueDate: fields.issueDate ?? current.issueDate,
      deliveryDate: fields.deliveryDate ?? current.deliveryDate,
      note: fields.note ?? current.note,
      ...(fields.deliveryAddress === undefined ? {} : { deliveryAddress: fields.deliveryAddress }),
      lines:
        lines ??
        current.lines
          .filter((line) => line.quantity > 0 || line.addedDetail)
          .map((line) => ({ position: line.position, quantity: line.quantity, ...(line.addedDetail ? { detail: line.addedDetail } : {}) })),
    });
  } catch (error) {
    const result = rejected(error);
    if (result) return result;
    throw error;
  }
  return respondWith(current.id, request);
}

async function remove(request: ApiRequest): Promise<ApiResult> {
  const current = await getDeliveryNote(request.params.id!);
  if (!current) return notFound(NOT_FOUND);
  if (current.status !== "draft") return fail("conflict", LOCKED);
  try {
    await deleteDeliveryNoteDraft(request.actor, current.id);
  } catch (error) {
    const result = rejected(error);
    if (result) return result;
    throw error;
  }
  return noContent();
}

async function list(request: ApiRequest): Promise<ApiResult> {
  const parsed = validate(querySchema, request.query);
  if ("failure" in parsed) return parsed.failure;
  const { orderConfirmationId, status, externalSource, externalId, limit, offset } = parsed.data;
  const result = await listDeliveryNoteIds({
    confirmationId: orderConfirmationId,
    status,
    ...(externalSource && externalId ? { reference: { externalSource, externalId } } : {}),
    limit,
    offset,
  });
  // Eine Seite mit festen Abfragen, nicht je Lieferschein einzeln
  const notes = await getDeliveryNotes(result.ids);
  return ok({ data: notes.map((n) => body(n, request.baseUrl)), total: result.total, limit, offset });
}

async function get(request: ApiRequest): Promise<ApiResult> {
  return respondWith(request.params.id!, request);
}

async function download(request: ApiRequest): Promise<ApiResult> {
  if (!(await getDeliveryNote(request.params.id!))) return notFound(NOT_FOUND);
  const file = await deliveryNoteFile(request.params.id!);
  return fileResponse(file.pdf, { mimeType: "application/pdf", filename: file.filename }, true);
}

export const DELIVERY_NOTE_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path,
    tag,
    scope: scopes.read,
    summary: "Lieferscheine auflisten",
    description: "Entwürfe zuerst, dann festgeschriebene nach Nummer absteigend. Mit externalSource und externalId den Lieferschein zu einem Vorgang finden.",
    query: querySchema,
    responses: { 200: { schema: "DeliveryNoteList", description: "Eine Seite Lieferscheine" } },
    handler: list,
  },
  {
    method: "POST",
    path,
    tag,
    scope: scopes.write,
    summary: "Lieferscheinentwurf anlegen",
    description:
      "Entwurf zu einer festgeschriebenen Auftragsbestätigung; festgeschrieben wird in Haben. Als geliefert zählen nur festgeschriebene Lieferscheine, die weder storniert noch ersetzt sind. " +
      "Mehr als offen ist erlaubt: Die Antwort nennt es unter warnings. Dieselbe externe Referenz liefert den vorhandenen Lieferschein, auch festgeschrieben.",
    requestBody: "DeliveryNoteCreate",
    responses: {
      201: { schema: "DeliveryNote", description: "Entwurf angelegt; Location zeigt auf ihn" },
      200: { schema: "DeliveryNote", description: "Lieferschein zur externen Referenz vorhanden, unverändert" },
    },
    errors: {
      422: "Die Auftragsbestätigung gibt es nicht, oder eine Position gehört nicht zu ihr, steht doppelt oder ihr Text würde zu lang (issues nennt das Feld)",
    },
    handler: create,
  },
  {
    method: "GET",
    path: `${path}/{id}`,
    tag,
    scope: scopes.read,
    summary: "Lieferschein lesen",
    responses: { 200: { schema: "DeliveryNote", description: "Der Lieferschein" } },
    handler: get,
  },
  {
    method: "PATCH",
    path: `${path}/{id}`,
    tag,
    scope: scopes.write,
    summary: "Lieferscheinentwurf ändern",
    description: "Nur solange Entwurf. Nur die genannten Felder ändern sich; lines ersetzt alle Positionen.",
    requestBody: "DeliveryNotePatch",
    responses: { 200: { schema: "DeliveryNote", description: "Der geänderte Entwurf" } },
    errors: {
      409: "Der Lieferschein ist festgeschrieben",
      422: "Eine Position gehört nicht zur Auftragsbestätigung, steht doppelt oder ihr Text würde zu lang",
    },
    handler: update,
  },
  {
    method: "DELETE",
    path: `${path}/{id}`,
    tag,
    scope: scopes.write,
    summary: "Lieferscheinentwurf löschen",
    description: "Nur solange Entwurf; danach ist die externe Referenz wieder frei.",
    responses: { 204: { schema: null, description: "Gelöscht" } },
    errors: { 409: "Der Lieferschein ist festgeschrieben" },
    handler: remove,
  },
  {
    method: "GET",
    path: `${path}/{id}/pdf`,
    tag,
    scope: scopes.read,
    summary: "PDF herunterladen",
    description: "Festgeschrieben das gespeicherte PDF, im Entwurf frisch gesetzt mit „ENTWURF“.",
    responses: { 200: { schema: null, mediaType: "application/pdf", description: "PDF-Datei" } },
    handler: download,
  },
];
