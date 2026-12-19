import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * TDD-Review zu #3448 (Gegenprobe): Uploads in Teilen mit STORAGE_ENCRYPTION_KEY. Abgelaufen ist ein Upload nach dem
 * letzten Teil gerechnet (teil-upload-ablage.ts, `zuletzt: "teile"`); teil-upload-verschluesselt.test.ts setzt dafür alle
 * Zeiten eines Uploads zurück und unterscheidet den letzten Teil nicht vom Anlegen.
 */

let dir = "";
const SCHLUESSEL = randomBytes(32).toString("base64");
vi.mock("./env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: SCHLUESSEL }) }));

const ablage = await import("./teil-upload.ts");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function anhaengen(id: string, bytes: Uint8Array, offset: number) {
  await ablage.teilAnhaengen("inhaber", id, { offset, bytes, sha256: sha(bytes) });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-enc-review-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Uploads in Teilen, verschlüsselt: Frist nach dem letzten Teil", () => {
  it("behält einen Upload, der vor der Frist begann, aber eben einen Teil bekam", async () => {
    const bytes = randomBytes(10);
    const id = await ablage.uploadBeginnen("inhaber", { name: "a.pdf", type: "application/pdf", size: 10, sha256: sha(bytes) });
    await anhaengen(id, bytes.subarray(0, 4), 0);
    // Angelegt und erster Teil vor mehr als einem Tag
    const vorher = new Date(Date.now() - ablage.TEIL_UPLOAD_FRIST - 60_000);
    for (const pfad of ["teile/0", "teile", "meta.json", ""]) utimesSync(join(dir, "teil-uploads", id, pfad), vorher, vorher);
    // Eben kam der nächste Teil
    await anhaengen(id, bytes.subarray(4, 8), 4);

    expect(await ablage.abgelaufeneUploadsEntfernen()).toBe(0);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([id]);
  });
});

/*
 * TDD-Review zu #3448 (Gegenprobe): Ein Teil liegt erst als teile/<offset>.tmp und wird dann umbenannt. Bricht der Server
 * dazwischen ab, bleibt die .tmp liegen; sie zählt nicht (teile() in teil-upload-ablage.ts), und der Teil kommt erneut.
 * Kein Test legt eine solche Datei an.
 */
describe("Uploads in Teilen, verschlüsselt: halb geschriebener Teil", () => {
  it("setzt den Upload fort und ein, wenn vom Abbruch eine teile/<offset>.tmp liegt", async () => {
    const bytes = randomBytes(10);
    const id = await ablage.uploadBeginnen("inhaber", { name: "a.pdf", type: "application/pdf", size: 10, sha256: sha(bytes) });
    await anhaengen(id, bytes.subarray(0, 4), 0);
    // Abbruch zwischen Schreiben und Umbenennen des zweiten Teils
    writeFileSync(join(dir, "teil-uploads", id, "teile", "4.tmp"), "halb");

    await anhaengen(id, bytes.subarray(4), 4);
    const form = new FormData();
    form.append("files", new File([], `haben-teil-upload-${id}`));
    await ablage.verweiseAufloesen("inhaber", form);
    expect(Buffer.from(await (form.get("files") as File).arrayBuffer()).equals(bytes)).toBe(true);
  });
});
