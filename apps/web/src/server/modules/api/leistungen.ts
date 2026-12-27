import {
  createServiceEntry,
  deleteServiceEntry,
  getServiceEntry,
  listServiceEntries,
  upsertExternalServiceEntry,
  type ServiceEntry,
} from "../leistungen/index.ts";
import { noContent, notFound, ok, validate, type ApiRequest, type ApiResult } from "./http.ts";
import { clockToMinute, minuteToClock, serviceEntryCreateSchema, serviceEntryQuerySchema } from "./leistungen-schemas.ts";
import type { ApiRoute } from "./routes.ts";

/* Leistungseinträge über die REST-API (#417): auflisten, lesen, anlegen (mit Quelle und Kennung idempotent), löschen. */

/** Die Uhrzeiten heißen in der API startTime und endTime und stehen als HH:MM */
const toApi = ({ startMinute, endMinute, articleName: _name, discount: _discount, ...entry }: ServiceEntry) => ({
  ...entry,
  startTime: minuteToClock(startMinute),
  endTime: minuteToClock(endMinute),
});

export async function listServiceEntriesHandler(request: ApiRequest): Promise<ApiResult> {
  const query = validate(serviceEntryQuerySchema, request.query);
  if ("failure" in query) return query.failure;
  const { limit, offset, ...filter } = query.data;
  const all = await listServiceEntries(filter);
  return ok({ data: all.slice(offset, offset + limit).map(toApi), total: all.length, limit, offset });
}

export async function getServiceEntryHandler(request: ApiRequest): Promise<ApiResult> {
  const entry = await getServiceEntry(request.params.id!);
  return entry ? ok(toApi(entry)) : notFound("Eintrag nicht gefunden.");
}

export async function createServiceEntryHandler(request: ApiRequest): Promise<ApiResult> {
  const input = validate(serviceEntryCreateSchema, request.body);
  if ("failure" in input) return input.failure;
  const { source, externalId, startTime, endTime, ...fields } = input.data;
  const rest = { ...fields, startMinute: clockToMinute(startTime), endMinute: clockToMinute(endTime) };
  const { id, created } =
    source !== undefined && externalId !== undefined
      ? await upsertExternalServiceEntry(request.actor, { ...rest, source, externalId })
      : { id: await createServiceEntry(request.actor, rest), created: true };
  const entry = await getServiceEntry(id);
  return ok(entry && toApi(entry), created ? 201 : 200, created ? { Location: `/api/v1/leistungen/${id}` } : {});
}

export async function deleteServiceEntryHandler(request: ApiRequest): Promise<ApiResult> {
  const id = request.params.id!;
  if (!(await getServiceEntry(id))) return notFound("Eintrag nicht gefunden.");
  await deleteServiceEntry(request.actor, id);
  return noContent();
}

export const SERVICE_ENTRY_ROUTES: ApiRoute[] = [
  {
    method: "GET",
    path: "/leistungen",
    scope: "leistungen:lesen",
    tag: "Leistungen",
    summary: "Leistungseinträge auflisten",
    description: "Die neuesten Arbeitstage zuerst; mit contactId, from und to eingrenzen.",
    query: serviceEntryQuerySchema,
    responses: { 200: { schema: "ServiceEntryList", description: "Eine Seite Einträge" } },
    handler: listServiceEntriesHandler,
  },
  {
    method: "POST",
    path: "/leistungen",
    scope: "leistungen:schreiben",
    tag: "Leistungen",
    summary: "Leistungseintrag anlegen",
    description:
      "Legt einen Zeiteintrag für einen Kunden an. Der Stundensatz kommt vom Kunden, wenn der Aufruf keinen mitbringt, und bleibt als Kopie am Eintrag. " +
      "Mit articleId (Artikel in Stunden, siehe GET /artikel) kommt der Satz aus dem Artikel; beim Abrechnen entsteht je Artikel eine Position. " +
      "Mit source und externalId (z. B. kimai und die Nummer der Zeile) idempotent: Gibt es die Kennung schon, wird der Eintrag aktualisiert und mit 200 zurückgegeben, statt zu verdoppeln.",
    requestBody: "ServiceEntryCreate",
    responses: {
      201: { schema: "ServiceEntry", description: "Angelegt; Location zeigt auf den Eintrag" },
      200: { schema: "ServiceEntry", description: "Diese Kennung gab es schon; der Eintrag ist aktualisiert" },
    },
    errors: {
      422: "Kontakt fehlt, ist kein Kunde oder archiviert; Artikel fehlt, ist archiviert, rechnet nicht in Stunden oder articleId kommt zusammen mit hourlyRateCents",
    },
    handler: createServiceEntryHandler,
  },
  {
    method: "GET",
    path: "/leistungen/{id}",
    scope: "leistungen:lesen",
    tag: "Leistungen",
    summary: "Leistungseintrag lesen",
    responses: { 200: { schema: "ServiceEntry", description: "Der Eintrag" } },
    handler: getServiceEntryHandler,
  },
  {
    method: "DELETE",
    path: "/leistungen/{id}",
    scope: "leistungen:schreiben",
    tag: "Leistungen",
    summary: "Leistungseintrag löschen",
    responses: { 204: { schema: null, description: "Gelöscht" } },
    handler: deleteServiceEntryHandler,
  },
];
