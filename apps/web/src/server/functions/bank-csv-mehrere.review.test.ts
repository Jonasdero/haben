import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * TDD-Review zu #3462 (Gegenprobe): Kontoauszüge lesen mehrere Dateien eines Feldes über formDateien. Liest die Funktion
 * wieder mit getAll und einem Filter auf File, findet sie bei mehreren Dateien aus Uploads in Teilen keine; kein Test
 * bemerkte das (keiner lädt mehrere Kontoauszüge zugleich hoch, auch kein E2E). Die Server Function läuft mit ersetzter
 * HTTP-Laufzeit, das Formular kommt wie von der Middleware (verweiseAufloesen).
 */

const importStatementFile = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      validator: (pruefen: unknown) => ({
        handler: (h: (args: { data: unknown; context: unknown }) => unknown) => async (args: { data: unknown; context: unknown }) => {
          const data =
            typeof pruefen === "function"
              ? (pruefen as (wert: unknown) => unknown)(args.data)
              : (pruefen as { parse: (wert: unknown) => unknown }).parse(args.data);
          return h({ ...args, data });
        },
      }),
    }),
  }),
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("../modules/bank/index.ts", async () => {
  const { z } = await import("zod");
  return {
    BankError: class extends Error {},
    KontoWaehlenError: class extends Error {},
    UnbekannteCsvError: class extends Error {},
    csvZuordnungSchema: z.object({}).loose(),
    importCsvZuordnung: vi.fn(),
    importStatementFile,
  };
});
let dir = "";
const SCHLUESSEL = randomBytes(32).toString("base64");
vi.mock("../env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: SCHLUESSEL }) }));

const { importStatements } = await import("./bank-csv.ts");
const ablage = await import("../teil-upload.ts");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function hochgeladen(inhalt: string, name: string): Promise<File> {
  const bytes = new TextEncoder().encode(inhalt);
  const id = await ablage.uploadBeginnen("inhaber", { name, type: "text/csv", size: bytes.byteLength, sha256: sha(bytes) });
  await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
  return new File([], `haben-teil-upload-${id}`);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bank-csv-mehrere-"));
  importStatementFile.mockReset().mockImplementation(async () => ({ imported: 1 }));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Kontoauszüge: mehrere Dateien aus Uploads in Teilen (#3452)", () => {
  it("übernimmt jede Datei des Feldes in ihrer Reihenfolge", async () => {
    const form = new FormData();
    form.append("files", await hochgeladen("Auszug Januar", "januar.csv"));
    form.append("files", await hochgeladen("Auszug Februar", "februar.csv"));
    await ablage.verweiseAufloesen("inhaber", form);

    const ergebnis = await (importStatements as unknown as (args: { data: unknown; context: unknown }) => Promise<unknown>)({
      data: form,
      context: { user: { id: "inhaber" } },
    });

    expect(ergebnis).toEqual([
      { filename: "januar.csv", imported: 1 },
      { filename: "februar.csv", imported: 1 },
    ]);
    const gelesen = importStatementFile.mock.calls.map((aufruf) => {
      const datei = aufruf[1] as { bytes: Uint8Array; filename: string };
      return [datei.filename, new TextDecoder().decode(datei.bytes)];
    });
    expect(gelesen).toEqual([
      ["januar.csv", "Auszug Januar"],
      ["februar.csv", "Auszug Februar"],
    ]);
  });
});
