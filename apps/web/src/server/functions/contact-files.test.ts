import type postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { leeren, setupTestDb, testDatabaseUrl } from "../test-db.ts";

/* Die Server Functions der Unterlagen mit ersetzter HTTP-Laufzeit gegen Postgres: was das Formular schickt und wer im Audit-Log steht (#4066) */
vi.mock("@tanstack/react-start", () => {
  type Validator = z.ZodType | ((data: unknown) => unknown);
  const pruefen = (validator: Validator, data: unknown) => (typeof validator === "function" ? validator(data) : validator.parse(data));
  const handler = (validator?: Validator) => (h: (args: object) => unknown) => async (args: { data?: unknown }) =>
    h({ ...args, data: validator ? pruefen(validator, args.data) : undefined });
  return { createServerFn: () => ({ middleware: () => ({ validator: (validator: Validator) => ({ handler: handler(validator) }), handler: handler() }) }) };
});
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));

const aufrufen = <T>(fn: unknown, wer: string, data: unknown) => (fn as (args: object) => Promise<T>)({ data, context: { user: { id: wer } } });

describe.skipIf(!testDatabaseUrl)("Unterlagen über die Server Functions (Postgres, #4066)", () => {
  let sql: postgres.Sql;
  let fns: typeof import("./contact-files.ts");
  let kontakt: string;

  beforeAll(async () => {
    sql = await setupTestDb();
    fns = await import("./contact-files.ts");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
  });

  beforeEach(async () => {
    await leeren(sql)`truncate contact_files, contact_versions, contacts, audit_log cascade`;
    kontakt = (await sql<{ id: string }[]>`insert into contacts (name) values ('Nordwerk Software GmbH') returning id`)[0]!.id;
  });

  const formular = (felder: Record<string, string | File>) => {
    const form = new FormData();
    for (const [name, wert] of Object.entries(felder)) form.set(name, wert);
    return form;
  };
  const datei = () => new File(["%PDF-1.7\nvertrag\n%%EOF"], "vertrag.pdf", { type: "application/pdf" });

  it("schreibt Hochladen, Ändern und Löschen unter dem Namen, der gerade angemeldet ist", async () => {
    await aufrufen(fns.uploadContactFile, "laedt-hoch", formular({ contactId: kontakt, file: datei(), label: "Vertrag", date: "2026-03-01" }));
    const { files } = await aufrufen<{ files: { id: string }[] }>(fns.getContactFiles, "liest", kontakt);
    expect(files).toMatchObject([{ label: "Vertrag", date: "2026-03-01", filename: "vertrag.pdf" }]);
    const id = files[0]!.id;
    expect((await sql`select created_by from contact_files`)[0]!.created_by).toBe("laedt-hoch");

    const aendern = { id, input: { label: "AVV", date: "2026-03-01" } };
    expect(await aufrufen(fns.saveContactFile, "aendert", aendern)).toEqual({ found: true });
    expect(await aufrufen(fns.deleteContactFileFn, "loescht", { id })).toEqual({ found: true });
    expect(await aufrufen(fns.saveContactFile, "aendert", aendern)).toEqual({ found: false });
    expect(await aufrufen(fns.deleteContactFileFn, "loescht", { id })).toEqual({ found: false });

    const log = await sql`select action, actor from audit_log where table_name = 'contact_files' order by seq`;
    expect(log.map((zeile) => [zeile.action, zeile.actor])).toEqual([
      ["INSERT", "laedt-hoch"],
      ["UPDATE", "aendert"],
      ["DELETE", "loescht"],
    ]);
  });

  it("nennt beim Hochladen, was fehlt", async () => {
    const alles = { contactId: kontakt, file: datei(), label: "Vertrag", date: "2026-03-01" };
    const hochladen = (felder: Record<string, string | File>) => aufrufen(fns.uploadContactFile, "laedt-hoch", formular(felder));
    await expect(hochladen({ ...alles, contactId: "x" })).rejects.toThrow("Kontakt fehlt.");
    await expect(hochladen({ ...alles, file: "vertrag.pdf" })).rejects.toThrow("Keine Datei ausgewählt.");
    await expect(hochladen({ ...alles, label: " " })).rejects.toThrow("Bezeichnung fehlt");
    await expect(aufrufen(fns.uploadContactFile, "laedt-hoch", {})).rejects.toThrow("FormData erwartet");
    expect(await sql`select id from contact_files`).toHaveLength(0);
  });
});
