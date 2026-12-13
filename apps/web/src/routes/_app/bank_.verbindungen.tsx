import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "zod/mini";

/** Die Verbindungen stehen seit #2910 unter Einstellungen › Bank; alte Links, Lesezeichen und Mails führen dorthin weiter */
export const Route = createFileRoute("/_app/bank_/verbindungen")({
  validateSearch: z.object({
    abruf: z.optional(z.enum(["ok", "fehler"])),
    meldung: z.optional(z.string().check(z.maxLength(500))),
    wahl: z.optional(z.uuid()),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/einstellungen", search: { bereich: "bank", ...search }, replace: true });
  },
});
