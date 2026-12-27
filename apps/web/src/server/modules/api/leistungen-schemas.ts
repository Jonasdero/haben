import { formatDuration, inCents, parseClockTime } from "@haben/core";
import { z } from "zod";
import { isRealDate, serviceEntrySchema, timeProblem } from "../leistungen/index.ts";
import { isoDate, page, pageQuery, requestSchemas, responseSchemas } from "./schemas.ts";

/* Schemas der REST-API für Leistungseinträge (#417). Die Eingabe baut auf serviceEntrySchema des Moduls auf, damit die API wie die Oberfläche prüft. */

const fields = serviceEntrySchema.shape;

const clockTime = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, "Uhrzeit hat die Form HH:MM");

/** "09:30" → 570; fehlt bleibt fehlt, null bleibt null (die Form hat clockTime schon geprüft) */
export const clockToMinute = (time: string | null | undefined) => (typeof time === "string" ? parseClockTime(time) : time);

/** 570 → "09:30" */
export const minuteToClock = (minute: number | null) => (minute === null ? null : formatDuration(minute).padStart(5, "0"));

export const serviceEntryCreateSchema = z
  .object({
    contactId: fields.contactId.describe("Kunde, dem die Leistung gehört"),
    workedOn: fields.workedOn.describe("Arbeitstag, JJJJ-MM-TT"),
    minutes: fields.minutes.describe("Dauer in ganzen Minuten, 1 bis 1440; mit startTime und endTime weglassen oder genau deren Differenz"),
    startTime: clockTime
      .nullable()
      .optional()
      .describe("Beginn am Arbeitstag, HH:MM, nur zusammen mit endTime; null: ohne Uhrzeit; fehlt: bei gleicher Dauer unverändert, sonst ohne"),
    endTime: clockTime.nullable().optional().describe("Ende am selben Tag, HH:MM, nach startTime"),
    description: fields.description.optional().describe("Tätigkeit; steht später auf der Rechnung"),
    hourlyRateCents: fields.hourlyRateCents.describe("Stundensatz in Cent; fehlt: der Satz des Kunden zum Zeitpunkt des Anlegens"),
    articleId: fields.articleId.describe(
      "Artikel in Stunden (Code HUR); dann kommt der Satz aus dem Artikel, hourlyRateCents entfällt. null: ohne Artikel; fehlt: unverändert",
    ),
    nonBillable: fields.nonBillable.describe(
      "true: erfasst, kommt aber nie in einen Rechnungsentwurf; fehlt: nein (bei einem vorhandenen Eintrag unverändert)",
    ),
    billableMinutes: fields.billableMinutes.describe(
      "Abrechenbare Dauer in Minuten, wenn sie von der erfassten abweicht; null: die erfasste; fehlt: unverändert",
    ),
    project: fields.project.describe("Projekt als freier Text; keine Projektverwaltung"),
    source: z.string().trim().min(1).max(40).optional().describe("Quelle der Zeile, z. B. kimai; nur zusammen mit externalId"),
    externalId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe("Kennung der Zeile in der Quelle; derselbe Aufruf noch einmal ändert den Eintrag, statt ihn zu verdoppeln"),
  })
  .strict()
  .refine((v) => (v.source === undefined) === (v.externalId === undefined), { message: "Quelle und Kennung gehören zusammen", path: ["externalId"] })
  .superRefine((v, context) => {
    const problem = timeProblem({ minutes: v.minutes, startMinute: clockToMinute(v.startTime), endMinute: clockToMinute(v.endTime) });
    if (problem) {
      const path = problem.field === "minutes" ? "minutes" : `${problem.field}Time`;
      context.addIssue({ code: "custom", path: [path], message: problem.message });
    }
  })
  .register(requestSchemas, { id: "ServiceEntryCreate" });

export const serviceEntrySchemaOut = z
  .object({
    id: z.uuid(),
    contactId: z.uuid(),
    workedOn: isoDate,
    minutes: z.number().int(),
    startTime: z.string().nullable().describe("Beginn am Arbeitstag, HH:MM; null: ohne Uhrzeit"),
    endTime: z.string().nullable().describe("Ende am Arbeitstag, HH:MM; null: ohne Uhrzeit"),
    description: z.string(),
    hourlyRateCents: inCents(z.number().int()).nullable().describe("Stundensatz in Cent, null: keiner bekannt (Abrechnen verlangt dann einen)"),
    articleId: z
      .uuid()
      .nullable()
      .describe(
        "Artikel des Eintrags; dann ist hourlyRateCents sein Nettopreis (ohne Umsatzsteuer der Preis am Artikel), auf einer Rechnung der beim Abrechnen",
      ),
    nonBillable: z.boolean(),
    billableMinutes: z.number().int().nullable().describe("Abrechenbare Dauer in Minuten; null: die erfasste"),
    project: z.string(),
    source: z.string().nullable(),
    externalId: z.string().nullable(),
    invoiceId: z
      .uuid()
      .nullable()
      .describe("Rechnung, auf der der Eintrag steht (Entwurf oder festgeschrieben); null: offen, auch nach dem Storno der Rechnung"),
    invoiceNumber: z.string().nullable().describe("Nummer dieser Rechnung; null bei einem Entwurf"),
    invoiceStatus: z.enum(["draft", "final"]).nullable().describe("Stand dieser Rechnung: draft = Entwurf, final = festgeschrieben"),
  })
  .register(responseSchemas, { id: "ServiceEntry" });

export const serviceEntryListSchema = page(serviceEntrySchemaOut).register(responseSchemas, { id: "ServiceEntryList" });

export const serviceEntryQuerySchema = z.object({
  contactId: z.uuid().optional().describe("Nur Einträge dieses Kunden"),
  articleId: z.uuid().optional().describe("Nur Einträge mit diesem Artikel"),
  from: isoDate.refine(isRealDate, "Datum ungültig").optional().describe("Arbeitstag ab einschließlich"),
  to: isoDate.refine(isRealDate, "Datum ungültig").optional().describe("Arbeitstag bis einschließlich"),
  status: z
    .enum(["offen", "abgerechnet", "nicht-abrechenbar"])
    .optional()
    .describe("offen: abrechenbar und auf keiner Rechnung; abgerechnet: auf einer Rechnung (Entwurf oder festgeschrieben)"),
  ...pageQuery,
});
