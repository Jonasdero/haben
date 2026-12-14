import { invoiceFilename } from "@haben/dokumente";
import { createFileRoute } from "@tanstack/react-router";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { lesend } from "../../../server/lese-route.ts";
import { db, schema } from "../../../server/db/index.ts";
import { fileResponse } from "../../../server/file-response.ts";
import { generatedPdf } from "../../../server/erzeugtes-pdf.ts";

/** PDF bzw. XML einer festgeschriebenen Rechnung: /api/rechnung/<id>/pdf oder /xml */
export const Route = createFileRoute("/api/rechnung/$id/$datei")({
  server: {
    handlers: {
      GET: lesend<"id" | "datei">(async ({ request, params }) => {
        const id = z.uuid().safeParse(params.id);
        if (!id.success || (params.datei !== "pdf" && params.datei !== "xml")) {
          return new Response("Nicht gefunden", { status: 404 });
        }
        const [row] = await db
          .select({
            number: schema.invoices.number,
            kind: schema.invoices.kind,
            variant: schema.invoices.variant,
            language: schema.invoices.language,
            pdf: schema.invoices.pdf,
            sha256: schema.invoices.pdfSha256,
            xml: schema.invoices.xml,
            format: schema.invoices.format,
          })
          .from(schema.invoices)
          .where(eq(schema.invoices.id, id.data));
        if (!row?.number) return new Response("Nicht gefunden", { status: 404 });

        const download = new URL(request.url).searchParams.has("download");
        const filename = invoiceFilename({ ...row, number: row.number }, params.datei);
        const pdf = params.datei === "pdf" ? await generatedPdf(row.pdf, row.sha256) : null;
        if (pdf) return fileResponse(pdf, { mimeType: "application/pdf", filename }, download);
        if (params.datei === "xml" && row.xml) return fileResponse(new TextEncoder().encode(row.xml), { mimeType: "application/xml", filename }, download);
        return new Response("Nicht gefunden", { status: 404 });
      }),
    },
  },
});
