import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { kostenstellenSucheAusAbfrage } from "../../../lib/kostenstellen-auswahl.ts";
import { lesend } from "../../../server/lese-route.ts";
import { csvResponse, fileResponse } from "../../../server/file-response.ts";
import { kostenstellenDatei } from "../../../server/modules/auswertungen/index.ts";
import { today } from "../../../server/today.ts";

/**
 * Kostenstellenauswertung als Datei (#3669): /api/auswertungen/kostenstellen/csv oder /pdf (A4 quer) mit derselben Abfrage
 * wie die Seite (lib/kostenstellen-auswahl.ts). Auch für die Steuerberatung.
 */
export const Route = createFileRoute("/api/auswertungen/kostenstellen/$format")({
  server: {
    handlers: {
      GET: lesend<"format">(async ({ request, params }) => {
        const format = z.enum(["csv", "pdf"]).safeParse(params.format);
        const suche = kostenstellenSucheAusAbfrage(new URL(request.url).searchParams);
        if (!format.success || !suche) return new Response("Nicht gefunden", { status: 404 });
        const datei = await kostenstellenDatei(suche, format.data, today());
        if (datei.format === "csv") return csvResponse(datei.csv, datei.filename);
        return fileResponse(datei.pdf, { mimeType: "application/pdf", filename: datei.filename }, true);
      }),
    },
  },
});
