import { inCents } from "@haben/core";
import { z } from "zod";
import { gebuchteIstKosten } from "../auswertungen/index.ts";
import { kennungAngabe } from "../kostenstellen/index.ts";
import { ok, validate, type ApiRequest } from "./http.ts";
import type { ApiRoute } from "./routes.ts";
import { CENTS, isoDate, pageQuery, responseSchemas } from "./schemas.ts";

const buchungstag = isoDate.refine((value) => !value.startsWith("0000"), "Das Jahr muss mindestens 0001 sein.");
const cursor = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}_[0-9a-f-]{36}$/i)
  .refine((value) => buchungstag.safeParse(value.slice(0, 10)).success && z.uuid().safeParse(value.slice(11)).success)
  .describe("nextCursor aus der vorherigen Seite mit denselben Filtern");

const querySchema = z
  .object({
    from: buchungstag.optional().describe("Erster Buchungstag, einschließlich"),
    to: buchungstag.optional().describe("Letzter Buchungstag, einschließlich"),
    kost1: kennungAngabe("Gebuchte KOST1-Kennung; leer: ohne KOST1; weglassen: alle"),
    kost2: kennungAngabe("Gebuchte KOST2-Kennung; leer: ohne KOST2; weglassen: alle"),
    limit: pageQuery.limit,
    after: cursor.optional(),
  })
  .strict()
  .refine(({ from, to }) => !from || !to || from <= to, { path: ["to"], message: "Bis darf nicht vor Von liegen." });

const zeile = z.object({
  id: z.uuid().describe("Stabile ID der gebuchten Aufwandszeile"),
  entryId: z.uuid().describe("ID der Buchung"),
  bookingDate: buchungstag.describe("Wirktag im Journal (Buchungstag)"),
  costCenters: z.object({ kost1: z.string().nullable(), kost2: z.string().nullable() }).describe("Gebuchte Kennungen; null ohne Zuordnung"),
  amount: inCents(z.number().int()).describe(`Gebuchter Aufwand als Soll minus Haben. ${CENTS}`),
  currency: z.literal("EUR").describe("Währung des Journals, auch bei Belegen in Fremdwährung"),
  documentId: z.uuid().nullable().describe("Zugehöriger Eingangsbeleg, sofern vorhanden"),
  reversesEntryId: z.uuid().nullable().describe("Bei Gegenbuchung ID der ursprünglichen Buchung"),
  replacesDocumentId: z.uuid().nullable().describe("Bei erneuter Buchung ID des ersetzten Eingangsbelegs"),
});

export const istKostenSchema = z
  .object({
    data: z.array(zeile),
    nextCursor: cursor.nullable().describe("Cursor der nächsten Seite; null auf der letzten Seite"),
  })
  .register(responseSchemas, { id: "ActualCostList" });

async function listIstKosten(request: ApiRequest) {
  const query = validate(querySchema, request.query);
  if ("failure" in query) return query.failure;
  const { from, to, kost1, kost2, limit, after } = query.data;
  const danach = after ? { datum: after.slice(0, 10), id: after.slice(11) } : undefined;
  const buchungen = await gebuchteIstKosten({ von: from, bis: to, kost1, kost2 }, limit + 1, danach);
  const data = buchungen.slice(0, limit).map(({ kost1, kost2, ...buchung }) => ({
    ...buchung,
    costCenters: { kost1, kost2 },
    currency: "EUR" as const,
  }));
  const letzte = data.at(-1);
  return ok({
    data,
    nextCursor: letzte && buchungen.length > limit ? `${letzte.bookingDate}_${letzte.id}` : null,
  } satisfies z.input<typeof istKostenSchema>);
}

export const IST_KOSTEN_ROUTE: ApiRoute = {
  method: "GET",
  path: "/ist-kosten",
  scope: "ist-kosten:lesen",
  tag: "Ist-Kosten",
  summary: "Gebuchte Aufwandszeilen je Kostenstelle",
  description:
    "Gebuchter Aufwand der Kostenstellenauswertung nach Buchungstag. Gegenbuchungen erscheinen mit ihrem eigenen Buchungstag. " +
    "Sortiert aufsteigend nach Buchungstag und Zeilen-ID. Nachbuchungen erfasst ein neuer Abruf des Zeitraums.",
  query: querySchema,
  responses: { 200: { schema: "ActualCostList", description: "Eine Seite gebuchter Aufwandszeilen" } },
  handler: listIstKosten,
};
