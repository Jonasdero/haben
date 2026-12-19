import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { DocumentError, duplicateDocument, MAX_DOCUMENT_SIZE, uploadDocument } from "../modules/belege/index.ts";
import { authMiddleware } from "../middleware.ts";
import { UserError } from "../errors.ts";
import { inBackground } from "./hintergrund.ts";
import { formDateien } from "../teil-upload.ts";

export const uploadDocuments = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const files = formDateien(data, "files");
    if (files.length === 0) throw new UserError("Keine Datei ausgewählt.");
    if (files.length > 50) throw new UserError("Höchstens 50 Dateien auf einmal.");
    return files;
  })
  .handler(async ({ data, context }) => {
    const results: { filename: string; id?: string; duplicate?: boolean; error?: string }[] = [];
    for (const file of data) {
      // Vor dem Einlesen prüfen, die anderen Dateien laufen trotzdem durch
      if (file.size > MAX_DOCUMENT_SIZE) {
        results.push({ filename: file.name, error: `${file.name}: größer als 20 MB.` });
        continue;
      }
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const result = await uploadDocument(context.user.id, { bytes, filename: file.name }, { background: inBackground });
        results.push({ filename: file.name, ...result });
      } catch (error) {
        if (!(error instanceof DocumentError)) throw error;
        results.push({ filename: file.name, error: error.message });
      }
    }
    return results;
  });

/** Beleg duplizieren (#1295): neue Datei mit den Feldern des Belegs `id`, ohne Auslesung */
export const duplicateDocumentFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
    const file = data.get("file");
    if (!(file instanceof File)) throw new UserError("Keine Datei ausgewählt.");
    return { id: z.uuid().parse(data.get("id")), file };
  })
  .handler(async ({ data, context }) => {
    // Vor dem Einlesen prüfen, wie beim Hochladen
    if (data.file.size > MAX_DOCUMENT_SIZE) throw new DocumentError(`${data.file.name}: größer als 20 MB.`);
    const bytes = new Uint8Array(await data.file.arrayBuffer());
    return duplicateDocument(context.user.id, data.id, { bytes, filename: data.file.name });
  });
