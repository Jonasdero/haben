import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * TDD-Review zu #3462, Runde 3: Die Middleware löst Verweise nur noch für den Inhaber auf (a46e3afa0). Die Tests in
 * teil-upload.sicherheit.test.ts prüfen nur die andere Seite: Ein Konto mit Lesezugriff kommt unverändert durch. Bis
 * Runde 2 wäre der Angriffstest dort auch rot geworden, wenn die Middleware gar nichts mehr auflöst; seit er das
 * Durchlassen erwartet, prüft kein Vitest-Test mehr, dass sie es für den Inhaber tut. Hier der Inhaber durch die
 * Middleware: Was sieht die Funktion, und ist der Upload danach weg?
 */

let dir = "";
vi.mock("../server/env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir }) }));
const sessionUser = vi.hoisted(() => vi.fn());
vi.mock("../server/rollen.ts", () => ({ sessionUser }));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeaders: () => new Headers() }));

const { teilUploadMiddleware } = await import("./teil-upload.ts");
const ablage = await import("../server/teil-upload.ts");
type Server = (args: { data: unknown; next: () => Promise<unknown> }) => Promise<unknown>;
const server = teilUploadMiddleware.options.server as unknown as Server;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function hochladen(bytes: Uint8Array, name: string): Promise<string> {
  const id = await ablage.uploadBeginnen("inhaber-1", { name, type: "text/csv", size: bytes.byteLength, sha256: sha(bytes) });
  await ablage.teilAnhaengen("inhaber-1", id, { offset: 0, bytes, sha256: sha(bytes) });
  return id;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-inhaber-"));
  sessionUser.mockReset().mockResolvedValue({ id: "inhaber-1", role: "inhaber" });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Middleware der Uploads in Teilen für den Inhaber (#3462)", () => {
  it("setzt einen Verweis als Datei ein, bevor die Funktion läuft, und entfernt den Upload danach", async () => {
    const bytes = randomBytes(700);
    const form = new FormData();
    form.append("file", new File([], `haben-teil-upload-${await hochladen(bytes, "kontoauszug.csv")}`));
    form.append("year", "2026");
    const gesehen: unknown[] = [];

    await server({
      data: form,
      next: async () => {
        const datei = form.get("file");
        gesehen.push(datei instanceof File ? [datei.name, Buffer.from(await datei.arrayBuffer()).equals(bytes)] : datei, form.get("year"));
        return "ergebnis";
      },
    });

    expect(gesehen).toEqual([["kontoauszug.csv", true], "2026"]);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([]);
  });

  it("gibt der Funktion mehrere Verweise über formDateien, in ihrer Reihenfolge", async () => {
    const a = randomBytes(300);
    const b = randomBytes(500);
    const form = new FormData();
    form.append("files", new File([], `haben-teil-upload-${await hochladen(a, "a.csv")}`));
    form.append("files", new File([], `haben-teil-upload-${await hochladen(b, "b.csv")}`));
    const gesehen: [string, number][] = [];

    await server({
      data: form,
      next: async () => {
        for (const datei of ablage.formDateien(form, "files")) gesehen.push([datei.name, (await datei.arrayBuffer()).byteLength]);
      },
    });

    expect(gesehen).toEqual([
      ["a.csv", 300],
      ["b.csv", 500],
    ]);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([]);
  });
});
