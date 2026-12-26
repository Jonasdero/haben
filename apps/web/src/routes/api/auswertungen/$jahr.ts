import { euerToCsv } from "@haben/core";
import { companyFilename, namePart } from "@haben/dokumente";
import { createFileRoute } from "@tanstack/react-router";
import { lesend } from "../../../server/lese-route.ts";
import { csvResponse } from "../../../server/file-response.ts";
import { yearSchema } from "../../../server/functions/schemas.ts";
import { euerEinesBetriebs, euerForYear } from "../../../server/modules/auswertungen/index.ts";
import { loadCompany } from "../../../server/modules/stammdaten/index.ts";

/** „EÜR-2026-Erika-Muster-IT.csv“, bei einem einzelnen Betrieb mit dessen Namen davor (#2535) */
async function euerDateiname(year: number, betrieb = ""): Promise<string> {
  const zusatz = namePart(betrieb);
  return companyFilename(`EÜR-${year}${zusatz && `-${zusatz}`}`, (await loadCompany()).name, "csv");
}

/** EÜR eines Jahres als CSV; mit `?betrieb=` (id oder Name) die EÜR dieses Betriebs, bei eingeschalteten Betrieben (#484) */
export const Route = createFileRoute("/api/auswertungen/$jahr")({
  server: {
    handlers: {
      GET: lesend<"jahr">(async ({ request, params }) => {
        const year = yearSchema.safeParse(Number(params.jahr));
        if (!year.success) return new Response("Nicht gefunden", { status: 404 });
        const angabe = new URL(request.url).searchParams.get("betrieb");
        if (angabe === null) return csvResponse(euerToCsv(await euerForYear(year.data)), await euerDateiname(year.data));
        const je = await euerEinesBetriebs(year.data, angabe);
        if ("fehler" in je) return new Response(je.fehler, { status: 404 });
        return csvResponse(euerToCsv(je.euer.euer), await euerDateiname(year.data, je.betrieb.name));
      }),
    },
  },
});
