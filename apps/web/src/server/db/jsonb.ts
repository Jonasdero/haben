import { BASE_RATE_LIMITS, MAX_DUNNING_FEE, inBasisPoints, inCents } from "@haben/core";
import { customType } from "drizzle-orm/pg-core";
import { z } from "zod";

/** postgres.js dekodiert jsonb bereits. Drizzle prüft so auch einzelne Spalten in select und returning. */
export function geprueftesJsonb<T>(name: string, schema: z.ZodType<T>) {
  return customType<{ data: T; driverData: unknown }>({
    dataType: () => "jsonb",
    fromDriver: (wert) => schema.parse(wert),
    toDriver: (wert) => JSON.stringify(wert),
  })(name);
}

export const mahnwesenEingabe = z.object({
  baseRate: inBasisPoints(z.number().int().min(BASE_RATE_LIMITS.min).max(BASE_RATE_LIMITS.max)).nullable(),
  fees: z.object({
    "1": inCents(z.number().int().min(0).max(MAX_DUNNING_FEE)),
    "2": inCents(z.number().int().min(0).max(MAX_DUNNING_FEE)),
    "3": inCents(z.number().int().min(0).max(MAX_DUNNING_FEE)),
  }),
  deadlineDays: z.number().int().min(1).max(60),
  /** Basiszinssatz zum 1. Januar und 1. Juli bei der Bundesbank abrufen (opt-in); fehlt = unverändert */
  autoBaseRate: z.boolean().optional(),
});

export const gespeichertesMahnwesen = mahnwesenEingabe.extend({
  baseRateSince: z
    .string()
    .regex(/^\d{4}-(01|07)$/)
    .nullish(),
});

/** Alte Verpflegungsbuchungen enthalten die gestellten Mahlzeiten. Auch beim Storno bleiben alle Angaben erhalten. */
export const pauschalenDetails = z
  .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.number())]))
  .and(z.object({ fruehstueck: z.boolean(), mittag: z.boolean(), abend: z.boolean() }).partial());
