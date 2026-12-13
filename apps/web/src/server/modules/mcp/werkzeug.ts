import { z } from "zod";
import { env } from "../../env.ts";
import type { TokenScope } from "./tokens.ts";

/*
 * Bausteine der Werkzeuge (tools.ts und die Dateien daneben): Form eines Werkzeugs, Beträge in Euro, Links in Haben und das
 * Jahr als Eingabe.
 *
 * Kein Werkzeug gibt Zertifikat, PIN, API-Schlüssel, Zugangsdaten oder Steuer-ID aus.
 */

export interface McpTool<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  scope: TokenScope;
  input: Shape;
  run: (args: z.infer<z.ZodObject<Shape>>, context: ToolContext) => Promise<unknown>;
}

export interface ToolContext {
  /** Heutiges Datum in Deutschland, JJJJ-MM-TT */
  today: string;
}

export const euro = (cents: number) => Math.round(cents) / 100;
export const link = (path: string) => `${env().BETTER_AUTH_URL.replace(/\/$/, "")}${path}`;

export const yearSchema = z.number().int().min(2000).max(2100);

export function tool<Shape extends z.ZodRawShape>(definition: McpTool<Shape>): McpTool {
  return definition as unknown as McpTool;
}
