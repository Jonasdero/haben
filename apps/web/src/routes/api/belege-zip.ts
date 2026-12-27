import { createFileRoute } from "@tanstack/react-router";
import { beleglisteSchema } from "../../lib/belegliste.ts";
import { zipResponse } from "../../server/file-response.ts";
import { lesend } from "../../server/lese-route.ts";
import { belegeZip } from "../../server/modules/archiv/index.ts";

/** Belegliste mit ihrer Auswahl als ZIP (#4059): /api/belege-zip?suche=…&status=…&von=…&bis=…&sort=…&dir=…, auch für die Steuerberatung */
export const Route = createFileRoute("/api/belege-zip")({
  server: {
    handlers: {
      GET: lesend(async ({ request }) => {
        const auswahl = beleglisteSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!auswahl.success) return new Response("Filter nicht möglich", { status: 400 });
        const zip = await belegeZip(auswahl.data, new Date());
        return "fehler" in zip ? new Response(zip.fehler, { status: 400 }) : zipResponse(zip.strom, zip.filename);
      }),
    },
  },
});
