import { createFileRoute } from "@tanstack/react-router";
import { rechnungenAuswahl } from "../../lib/rechnungsliste.ts";
import { zipResponse } from "../../server/file-response.ts";
import { lesend } from "../../server/lese-route.ts";
import { rechnungenZip } from "../../server/modules/archiv/index.ts";

/** Rechnungsliste mit ihrem Filter als ZIP (#4059): /api/rechnungen-zip?suche=…&status=…&von=…&bis=…&marke=…, auch für die Steuerberatung */
export const Route = createFileRoute("/api/rechnungen-zip")({
  server: {
    handlers: {
      GET: lesend(async ({ request }) => {
        const auswahl = rechnungenAuswahl.safeParse(Object.fromEntries(new URL(request.url).searchParams));
        if (!auswahl.success) return new Response("Filter nicht möglich", { status: 400 });
        const zip = await rechnungenZip(auswahl.data, new Date());
        return "fehler" in zip ? new Response(zip.fehler, { status: 400 }) : zipResponse(zip.strom, zip.filename);
      }),
    },
  },
});
