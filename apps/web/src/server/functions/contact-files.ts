import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { MAX_DOCUMENT_SIZE } from "../grenzen.ts";
import { authMiddleware } from "../middleware.ts";
import { addContactFile, contactFileInputSchema, deleteContactFile, listContactFiles, updateContactFile } from "../modules/stammdaten/index.ts";
import { detailId } from "./schemas.ts";

/** Unterlagen am Kontakt (#4066), nur für den Inhaber; die Datei selbst liefert /api/unterlage/$id */
// Lädt neben getContactDetail auf der Kontaktseite: Eine kaputte Adresse muss auch hier „nicht gefunden“ sein (wie getMandates)
export const getContactFiles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(detailId)
  .handler(async ({ data }) => ({ files: await listContactFiles(data) }));

export const uploadContactFile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const contactId = z.uuid().safeParse(data.get("contactId"));
    if (!contactId.success) throw new UserError("Kontakt fehlt.");
    const file = data.get("file");
    if (!(file instanceof File)) throw new UserError("Keine Datei ausgewählt.");
    if (file.size > MAX_DOCUMENT_SIZE) throw new UserError(`${file.name}: größer als 20 MB.`);
    return { contactId: contactId.data, file, input: contactFileInputSchema.parse({ label: data.get("label"), date: data.get("date") }) };
  })
  .handler(async ({ data: { contactId, file, input }, context }) => {
    await addContactFile(context.user.id, contactId, input, { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name });
    return { ok: true };
  });

export const saveContactFile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid(), input: contactFileInputSchema }))
  .handler(async ({ data, context }) => ({ found: await updateContactFile(context.user.id, data.id, data.input) }));

export const deleteContactFileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.uuid() }))
  .handler(async ({ data, context }) => ({ found: await deleteContactFile(context.user.id, data.id) }));
