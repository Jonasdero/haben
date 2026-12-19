import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Die WISO-Prüfung bekommt zwei Dateien in zwei Feldern. Kommen sie als Uploads in Teilen, stellt die Middleware beide
 * zurück (#3452); die Funktion liest sie über formDateien. Die Server Function läuft mit ersetzter HTTP-Laufzeit, das
 * Formular kommt wie von der Middleware (verweiseAufloesen).
 */

const compareWisoGoBd = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      validator: (pruefen: (wert: unknown) => unknown) => ({
        handler: (h: (args: { data: unknown }) => unknown) => async (args: { data: unknown }) => h({ data: pruefen(args.data) }),
      }),
    }),
  }),
}));
vi.mock("../middleware.ts", () => ({ authMiddleware: {} }));
vi.mock("@haben/import", async (importOriginal) => ({ ...(await importOriginal<typeof import("@haben/import")>()), compareWisoGoBd }));
let dir = "";
const SCHLUESSEL = randomBytes(32).toString("base64");
vi.mock("../env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: SCHLUESSEL }) }));

const { checkWisoGoBd } = await import("./wiso-gobd.ts");
const ablage = await import("../teil-upload.ts");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const pruefen = checkWisoGoBd as unknown as (args: { data: unknown }) => Promise<unknown>;

async function hochgeladen(inhalt: string, name: string): Promise<File> {
  const bytes = new TextEncoder().encode(inhalt);
  const id = await ablage.uploadBeginnen("inhaber", { name, type: "text/csv", size: bytes.byteLength, sha256: sha(bytes) });
  await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
  return new File([], `haben-teil-upload-${id}`);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "wiso-gobd-"));
  compareWisoGoBd.mockReset().mockReturnValue({ differences: [] });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("WISO-GoBD-Abgleich mit Uploads in Teilen (#3452)", () => {
  it("gleicht beide zurückgestellten Dateien ab", async () => {
    const form = new FormData();
    form.append("bookings", await hochgeladen("Buchungsliste", "buchungen.csv"));
    form.append("trialBalance", await hochgeladen("Summen und Salden", "susa.csv"));
    await ablage.verweiseAufloesen("inhaber", form);

    expect(await pruefen({ data: form })).toEqual({ differences: [] });
    const [buchungen, susa] = compareWisoGoBd.mock.calls[0] as [Uint8Array, Uint8Array];
    expect([new TextDecoder().decode(buchungen), new TextDecoder().decode(susa)]).toEqual(["Buchungsliste", "Summen und Salden"]);
  });

  it("verlangt beide Dateien", async () => {
    const form = new FormData();
    form.append("bookings", new File(["Buchungsliste"], "buchungen.csv"));
    await expect(pruefen({ data: form })).rejects.toThrow("Bitte die GoBD-SuSa auswählen.");
  });
});
