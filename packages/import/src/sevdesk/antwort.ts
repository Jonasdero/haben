import type { z } from "zod";
import { SevdeskApiError } from "./error.ts";

/* Antworten der sevDesk-API lesen (client.ts, anfragen.ts): Inhaltstyp und JSON gegen ein Schema, mit Fehlertext je Feld */

export interface RawResponse {
  status: number;
  headers: Headers;
  bytes: Uint8Array;
}

export function contentType(headers: Headers): string {
  return (headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
}

export function parseJson<S extends z.ZodType>(res: RawResponse, path: string, schema: S): z.infer<S> {
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(res.bytes));
  } catch (cause) {
    throw new SevdeskApiError(`Antwort von GET ${path} ist kein gültiges JSON`, res.status, path, { cause });
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const issues = parsed.error.issues;
    const shown = issues
      .slice(0, 3)
      .map((i) => `Feld „${i.path.length ? i.path.map(String).join(".") : "(Wurzel)"}“: ${i.message}`)
      .join("; ");
    const more = issues.length > 3 ? ` (und ${issues.length - 3} weitere)` : "";
    throw new SevdeskApiError(`Unerwartete Antwort von GET ${path}: ${shown}${more}`, res.status, path);
  }
  return parsed.data;
}
