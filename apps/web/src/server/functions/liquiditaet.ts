import { ALLE_KUNDEN, ALLE_PLANPOSTEN, HORIZONT_KEYS, inCents, MINDESTBESTAND_MAX, SZENARIO_TAGE_MAX } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  deletePlanposten,
  liquiditaetsRueckblick,
  liquiditaetsvorschau,
  mindestbestandWarnung,
  planpostenSchema,
  planpostenVersionSchema,
  savePlanposten,
  steuerRuecklageBericht,
} from "../modules/liquiditaet/index.ts";
import { ruecklageSatzSchema, setLiquiditaetLohn, setLiquiditaetZahlungsverhalten, setMindestbestand, setRuecklageSatz } from "../modules/stammdaten/index.ts";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { today } from "../today.ts";

/**
 * Liquiditätsvorschau für die Seite „Auswertungen › Liquidität“ (#1381); `ueberfaellige: false` lässt überfällige Forderungen
 * weg, `skonto: true` nimmt Verbindlichkeiten zum Skonto-Termin (#2538), `szenario` rechnet daneben „Kunde zahlt N Tage später“ (#2539),
 * `ohnePlanposten` daneben ohne einen oder alle Planposten (#2760)
 */
export const getLiquiditaet = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(
    z.object({
      horizont: z.enum(HORIZONT_KEYS),
      ueberfaellige: z.boolean(),
      skonto: z.boolean(),
      szenario: z.object({ kunde: z.union([z.literal(ALLE_KUNDEN), z.uuid()]), tage: z.number().int().min(1).max(SZENARIO_TAGE_MAX) }).optional(),
      ohnePlanposten: z.union([z.literal(ALLE_PLANPOSTEN), z.uuid()]).optional(),
    }),
  )
  .handler(({ data: { horizont, ...optionen } }) => liquiditaetsvorschau(today(), horizont, optionen));

/** Rückblick (#2539): eine Momentaufnahme gegen den tatsächlichen Verlauf; ohne `aufnahme` eine von vor vier Wochen. Liest nur */
export const getLiquiditaetsRueckblick = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(z.object({ aufnahme: z.iso.date().optional(), raster: z.enum(["woche", "monat"]) }))
  .handler(({ data }) => liquiditaetsRueckblick(today(), data));

/**
 * Für „Zu erledigen“ in der Übersicht: erster Tag der nächsten 13 Wochen unter dem Mindestbestand, sonst null. Ein Fehler
 * der Vorschau steht im Log und lässt die Übersicht stehen; die Liquiditätsvorschau selbst zeigt ihn.
 */
export const getMindestbestandWarnung = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(() =>
    mindestbestandWarnung(today()).catch((error: unknown) => {
      console.error("Mindestbestand: Vorschau nicht berechnet", error);
      return null;
    }),
  );

/** Mindestbestand in Cent; null = keine Warnung */
export const saveMindestbestand = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ mindestbestand: inCents(z.number().int().min(0).max(MINDESTBESTAND_MAX)).nullable() }))
  .handler(({ data, context }) => setMindestbestand(context.user.email, data.mindestbestand));

/** Lohn in der Liquiditätsvorschau: null = automatisch, true bzw. false ausdrücklich */
export const saveLiquiditaetLohn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ lohn: z.boolean().nullable() }))
  .handler(({ data, context }) => setLiquiditaetLohn(context.user.email, data.lohn));

/** Zahlungsverhalten einrechnen: Forderungen zu dem Tag, an dem der Kunde erfahrungsgemäß zahlt (#2759) */
export const saveLiquiditaetZahlungsverhalten = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ zahlungsverhalten: z.boolean() }))
  .handler(({ data, context }) => setLiquiditaetZahlungsverhalten(context.user.email, data.zahlungsverhalten));

/** Planposten (#2760) anlegen (`bestehend: null`) oder ändern; nur der Inhaber */
export const savePlanpostenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(planpostenSchema)
  .handler(async ({ data, context }) => ({ id: await savePlanposten(context.user.id, data) }));

export const deletePlanpostenFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(planpostenVersionSchema)
  .handler(({ data, context }) => deletePlanposten(context.user.id, data));

/** Steuer-Rücklage (#1629); null außerhalb des Einzelunternehmens. Die Steuerberatung sieht sie lesend */
export const getSteuerRuecklage = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .handler(() => steuerRuecklageBericht(today()));

/** Prozentsatz vom Gewinn für die Steuer-Rücklage in Basispunkten; null = keiner */
export const saveRuecklageSatz = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ satz: ruecklageSatzSchema.nullable() }))
  .handler(({ data, context }) => setRuecklageSatz(context.user.email, data.satz));
