import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { fileResponse } from "../../../server/file-response.ts";
import { cashCountFile } from "../../../server/modules/bank/index.ts";
import { requireUser } from "../../../server/rollen.ts";
import { today } from "../../../server/today.ts";

/** Zählprotokoll der Kasse als PDF (#3364) */
export const Route = createFileRoute("/api/zaehlprotokoll/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await requireUser(request, "inhaber");
        if (user instanceof Response) return user;
        const id = z.uuid().safeParse(params.id);
        const file = id.success && (await cashCountFile(id.data, today()));
        if (!file) return new Response("Nicht gefunden", { status: 404 });
        return fileResponse(file.pdf, { mimeType: "application/pdf", filename: file.filename }, true);
      },
    },
  },
});
