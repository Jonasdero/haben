import { inCents } from "@haben/core";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { deliverSoon } from "../modules/ablage/index.ts";
import { kleinunternehmerStand } from "../modules/auswertungen/index.ts";
import { EuSchwelleError, finalizeInvoice, NullsatzError, UmsatzgrenzeError } from "../modules/rechnungen/index.ts";
import { draftVersionSchema } from "./schemas.ts";

const bestaetigungSchema = z.object({
  umsatzgrenze: z
    .object({ umsatz: inCents(z.int()), rechnung: inCents(z.int()), grenze: inCents(z.int()), vorjahresumsatz: inCents(z.int()).optional() })
    .optional(),
  nullsatz: z.boolean().optional(),
  euSchwelle: z.object({ vorjahr: inCents(z.int()), laufend: inCents(z.int()), rechnung: inCents(z.int()) }).optional(),
});

/** Festschreiben aus dem Editor; statt eines Fehlers kommt die Rückfrage zurück, die der Editor stellt */
export const finalizeInvoiceDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.uuid(),
      /** Stand, den der Editor gespeichert oder geladen hat (draft-version.ts) */
      version: draftVersionSchema,
      bestaetigt: bestaetigungSchema.optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    try {
      const invoice = await finalizeInvoice(context.user.id, data.id, kleinunternehmerStand, data.bestaetigt, data.version);
      deliverSoon();
      return { status: "final" as const, id: invoice.id };
    } catch (error) {
      if (error instanceof NullsatzError) return { status: "nullsatz" as const, id: data.id, netto: error.netto };
      if (error instanceof EuSchwelleError) {
        const { jahr, vorjahr, laufend, rechnung } = error;
        return { status: "euSchwelle" as const, id: data.id, jahr, vorjahr, laufend, rechnung };
      }
      if (!(error instanceof UmsatzgrenzeError)) throw error;
      return {
        status: "umsatzgrenze" as const,
        id: data.id,
        umsatz: error.umsatz,
        rechnung: error.rechnung,
        grenze: error.grenze,
        vorjahresumsatz: error.vorjahresumsatz,
      };
    }
  });
