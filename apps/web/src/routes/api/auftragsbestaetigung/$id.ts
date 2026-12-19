import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { loadOrderConfirmationPdf } from "../../../server/modules/rechnungen/index.ts";
import { requireUser } from "../../../server/rollen.ts";

export const Route = createFileRoute("/api/auftragsbestaetigung/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const row = id.success ? await loadOrderConfirmationPdf(id.data) : null;
        if (!row) return new Response("Nicht gefunden", { status: 404 });
        const download = new URL(request.url).searchParams.has("download");
        return fileResponse(row.pdf, { mimeType: "application/pdf", filename: row.filename }, download);
      },
    },
  },
});
