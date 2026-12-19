import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { UserError } from "../errors.ts";
import { formDateien } from "../teil-upload.ts";
import { authMiddleware } from "../middleware.ts";
import { BankError, csvZuordnungSchema, importCsvZuordnung, importStatementFile, KontoWaehlenError, UnbekannteCsvError } from "../modules/bank/index.ts";

/** Dateien und Zielkonto; eine ausdrückliche Ausnahme gilt nur für eine Datei am bestätigten Konto. */
function bankDateienForm(data: unknown) {
  if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
  const files = formDateien(data, "files");
  if (files.length === 0) throw new UserError("Keine Datei ausgewählt.");
  if (files.length > 50) throw new UserError("Höchstens 50 Dateien auf einmal.");
  if (files.some((f) => f.size > 20 * 1024 * 1024)) throw new UserError("Eine Datei ist größer als 20 MB.");
  const accountId = z
    .uuid()
    .nullable()
    .parse(data.get("accountId") || null);
  const trotzAbruf = data.get("trotzAbruf") === "ja";
  if (trotzAbruf && (!accountId || files.length !== 1)) {
    throw new UserError("Für eine Lücke im Abruf kannst du eine einzelne Datei für das ausgewählte Konto übernehmen.");
  }
  const zuordnungBestaetigung = z
    .string()
    .regex(/^(?:[0-9]|[1-3][0-9]):[a-f0-9]{64}$/)
    .optional()
    .parse(data.get("zuordnungBestaetigung") ?? undefined);
  return { files, accountId, trotzAbruf, zuordnungBestaetigung };
}

export const importStatements = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(bankDateienForm)
  .handler(async ({ data, context }) => {
    const results = [];
    for (const file of data.files) {
      try {
        const result = await importStatementFile(
          context.user.id,
          { bytes: new Uint8Array(await file.arrayBuffer()), filename: file.name },
          data.accountId,
          data.trotzAbruf ? "trotzdem" : "ueberspringen",
          data.zuordnungBestaetigung,
        );
        results.push({ filename: file.name, ...result });
      } catch (error) {
        if (!(error instanceof BankError)) throw error;
        // zuordnen: Spalten einer unbekannten Bank zuordnen; kontoWaehlen: die Datei nennt kein Konto, das Haben findet
        results.push({
          filename: file.name,
          error: error.message,
          zuordnen: error instanceof UnbekannteCsvError,
          kontoWaehlen: error instanceof KontoWaehlenError,
        });
      }
    }
    return results;
  });

/** Eine Datei und die Angaben zur Spaltenzuordnung (#1275) */
function csvZuordnungForm(data: unknown) {
  if (!(data instanceof FormData)) throw new UserError("FormData erwartet");
  const file = data.get("file");
  if (!(file instanceof File)) throw new UserError("Keine Datei ausgewählt.");
  if (file.size > 20 * 1024 * 1024) throw new UserError("Die Datei ist größer als 20 MB.");
  let options: unknown;
  try {
    options = JSON.parse(String(data.get("options") ?? ""));
  } catch {
    throw new UserError("Die Angaben zur Zuordnung fehlen.");
  }
  return { file, options: csvZuordnungSchema.parse(options) };
}

export const importBankCsv = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(csvZuordnungForm)
  .handler(async ({ data, context }) => {
    const result = await importCsvZuordnung(context.user.id, { bytes: new Uint8Array(await data.file.arrayBuffer()), filename: data.file.name }, data.options);
    return { filename: data.file.name, ...result };
  });
