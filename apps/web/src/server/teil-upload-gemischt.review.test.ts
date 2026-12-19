import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * TDD-Review zu #3462, Runde 3: `verweiseAufloesen` schreibt nur noch die Felder neu, in denen ein Verweis steht
 * (a46e3afa0), „in derselben Reihenfolge im Feld“. Bis Runde 2 deckten Felder wie `year` neben dem Verweis auch das
 * Zurückschreiben der Einträge ohne Verweis ab; seit diese Felder gar nicht mehr angefasst werden, trifft das nur noch
 * Text und Dateien unter demselben Namen wie ein Verweis. Der Browser schickt so ein Feld nicht (mehrere Dateien gehen
 * alle als Verweis), die Eingabe ist also gebaut.
 */

let dir = "";
vi.mock("./env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir }) }));

const ablage = await import("./teil-upload.ts");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function hochladen(bytes: Uint8Array, name: string): Promise<string> {
  const id = await ablage.uploadBeginnen("inhaber", { name, type: "text/csv", size: bytes.byteLength, sha256: sha(bytes) });
  await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
  return id;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-gemischt-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Feld mit Verweisen, Text und Datei unter einem Namen (#3462)", () => {
  it("behält Text und Datei neben den Verweisen an ihrer Stelle im Feld", async () => {
    const form = new FormData();
    form.append("files", "notiz");
    form.append("files", new File([], `haben-teil-upload-${await hochladen(randomBytes(30), "a.csv")}`));
    form.append("files", new File(["klein"], "klein.csv"));
    form.append("files", new File([], `haben-teil-upload-${await hochladen(randomBytes(50), "b.csv")}`));

    await ablage.verweiseAufloesen("inhaber", form);

    expect(form.getAll("files").map((wert) => (typeof wert === "string" ? (wert.startsWith("haben-") ? "Platzhalter" : wert) : wert.name))).toEqual([
      "notiz",
      "Platzhalter",
      "klein.csv",
      "Platzhalter",
    ]);
    expect(ablage.formDateien(form, "files").map((datei) => [datei.name, datei.size])).toEqual([
      ["a.csv", 30],
      ["klein.csv", 5],
      ["b.csv", 50],
    ]);
  });
});
