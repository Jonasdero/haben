import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { lesend } from "../../../server/lese-route.ts";
import { hospitalityVoucherFile } from "../../../server/modules/belege/index.ts";

/** Bewirtungsbeleg als PDF: Angaben zur Bewirtung und Rechnung zusammen (#4055) */
export const Route = createFileRoute("/api/bewirtungsbeleg/$id")({
  server: {
    handlers: {
      GET: lesend<"id">(async ({ params }) => {
        const id = z.uuid().safeParse(params.id);
        const file = id.success && (await hospitalityVoucherFile(id.data));
        if (!file) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(file.pdf, { mimeType: "application/pdf", filename: file.filename }, true);
      }),
    },
  },
});
