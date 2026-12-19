import { laufendesJahr } from "../../../lib/jahre.ts";
import { createFileRoute, redirect } from "@tanstack/react-router";

/** Ohne Jahr: das Vorjahr, dessen Abschluss jetzt ansteht */
export const Route = createFileRoute("/_app/abschluss/")({
  beforeLoad: ({ context }) => {
    throw redirect({ to: "/abschluss/$jahr", params: { jahr: String(laufendesJahr(context.wirtschaftsjahrBeginn) - 1) } });
  },
});
