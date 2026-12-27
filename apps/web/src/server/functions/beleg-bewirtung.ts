import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import { confirmHospitality, hospitalityConfirmSchema } from "../modules/belege/index.ts";

/** „Angaben bestätigen“ zur Bewirtung (#4055), vor und nach dem Buchen: hält Person und Zeitpunkt fest */
export const confirmHospitalityFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), angaben: hospitalityConfirmSchema }))
  .handler(async ({ data, context }) => {
    await confirmHospitality(context.user.id, data.id, data.angaben);
    return { ok: true };
  });
