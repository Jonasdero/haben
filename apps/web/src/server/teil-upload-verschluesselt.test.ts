import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Uploads in Teilen mit STORAGE_ENCRYPTION_KEY (#3434): Auch ein unfertiger Upload liegt nicht im Klartext unter
 * DOCUMENTS_DIR, weder seine Bytes noch der Dateiname. Jeder Teil hat seinen Pfad als Zweck; vertauscht oder verändert
 * lässt er sich nicht öffnen. Ohne den Schlüssel prüft teil-upload.test.ts dasselbe Verhalten.
 */

let dir = "";
const SCHLUESSEL = randomBytes(32).toString("base64");
vi.mock("./env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: SCHLUESSEL }) }));

const ablage = await import("./teil-upload.ts");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const NAME = "Rechnung Erika Mustermann.pdf";

function alleDateien(): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((eintrag) => eintrag.isFile())
    .map((eintrag) => join(eintrag.parentPath, eintrag.name));
}

/** Legt einen Upload an und schickt die Bytes in Teilen der angegebenen Größen */
async function hochladen(bytes: Uint8Array, groessen: number[]): Promise<string> {
  const id = await ablage.uploadBeginnen("inhaber", { name: NAME, type: "application/pdf", size: bytes.byteLength, sha256: sha(bytes) });
  // let: Position im Upload, Teil für Teil
  let offset = 0;
  for (const groesse of groessen) {
    const teil = bytes.slice(offset, offset + groesse);
    await ablage.teilAnhaengen("inhaber", id, { offset, bytes: teil, sha256: sha(teil) });
    offset += groesse;
  }
  return id;
}

async function aufloesen(id: string): Promise<File> {
  const form = new FormData();
  form.append("files", new File([], `haben-teil-upload-${id}`));
  await ablage.verweiseAufloesen("inhaber", form);
  return form.get("files") as File;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-enc-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Uploads in Teilen, verschlüsselt", () => {
  it("legt weder Bytes noch Dateinamen im Klartext ab und setzt die Datei unverändert wieder ein", async () => {
    const bytes = randomBytes(3000);
    const id = await hochladen(bytes, [1000, 1000, 1000]);

    for (const datei of alleDateien()) {
      const inhalt = readFileSync(datei);
      expect(inhalt.includes(Buffer.from("Erika")), datei).toBe(false);
      for (const start of [0, 1000, 2000]) expect(inhalt.includes(bytes.subarray(start, start + 32)), datei).toBe(false);
    }

    const datei = await aufloesen(id);
    expect([datei.name, datei.type, datei.size]).toEqual([NAME, "application/pdf", 3000]);
    expect(Buffer.from(await datei.arrayBuffer()).equals(bytes)).toBe(true);
  });

  it("hält nach dem Einsetzen mehrerer Dateien keine entschlüsselt; ihr Lesen entschlüsselt jede erneut", async () => {
    const erste = randomBytes(3000);
    const zweite = randomBytes(2000);
    const ids = [await hochladen(erste, [1000, 2000]), await hochladen(zweite, [2000])];
    const form = new FormData();
    for (const id of ids) form.append("files", new File([], `haben-teil-upload-${id}`));
    await ablage.verweiseAufloesen("inhaber", form);

    expect(form.getAll("files").some((wert) => wert instanceof File)).toBe(false);
    const dateien = ablage.formDateien(form, "files");
    expect(dateien.map((datei) => [datei.name, datei.type, datei.size])).toEqual([
      [NAME, "application/pdf", 3000],
      [NAME, "application/pdf", 2000],
    ]);
    expect(Buffer.from(await dateien[0]!.arrayBuffer()).equals(erste)).toBe(true);
    // Die zweite liest erst ihr eigener Aufruf: Fehlt sie bis dahin, scheitert er
    rmSync(join(dir, "teil-uploads", ids[1]!), { recursive: true });
    await expect(dateien[1]!.arrayBuffer()).rejects.toThrow();
  });

  it("lehnt einen Teil ab, der nicht anschließt, auch nach einem gespeicherten Teil", async () => {
    const bytes = randomBytes(10);
    const id = await hochladen(bytes, [6]);
    const rest = bytes.subarray(6);
    await expect(ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes: rest, sha256: sha(rest) })).rejects.toThrow("Byte 6");
    await ablage.teilAnhaengen("inhaber", id, { offset: 6, bytes: rest, sha256: sha(rest) });
    expect(Buffer.from(await (await aufloesen(id)).arrayBuffer()).equals(bytes)).toBe(true);
  });

  it("Angriff: vertauschte Teile gleicher Größe lassen sich nicht einsetzen", async () => {
    const bytes = randomBytes(2000);
    const id = await hochladen(bytes, [1000, 1000]);
    const teile = join(dir, "teil-uploads", id, "teile");
    renameSync(join(teile, "0"), join(teile, "x"));
    renameSync(join(teile, "1000"), join(teile, "0"));
    renameSync(join(teile, "x"), join(teile, "1000"));
    await expect(aufloesen(id)).rejects.toThrow();
  });

  it("Angriff: ein veränderter Teil lässt sich nicht einsetzen", async () => {
    const bytes = randomBytes(2000);
    const id = await hochladen(bytes, [1000, 1000]);
    const pfad = join(dir, "teil-uploads", id, "teile", "1000");
    const inhalt = readFileSync(pfad);
    inhalt[inhalt.length - 1]! ^= 1;
    writeFileSync(pfad, inhalt);
    await expect(aufloesen(id)).rejects.toThrow();
  });

  it("setzt keinen halben Upload ein und keinen eines anderen Kontos", async () => {
    const id = await hochladen(randomBytes(10), [4]);
    await expect(aufloesen(id)).rejects.toThrow("nicht vollständig");
    const form = new FormData();
    form.append("files", new File([], `haben-teil-upload-${id}`));
    await expect(ablage.verweiseAufloesen("anderes-konto", form)).rejects.toThrow("nicht gefunden");
  });

  it("räumt abgebrochene Uploads nach der Frist weg, nach dem letzten Teil gerechnet", async () => {
    const alt = await hochladen(randomBytes(10), [4]);
    const neu = await hochladen(randomBytes(10), [4]);
    const vorher = new Date(Date.now() - ablage.TEIL_UPLOAD_FRIST - 1000);
    for (const pfad of ["teile/0", "teile", "meta.json", ""]) utimesSync(join(dir, "teil-uploads", alt, pfad), vorher, vorher);

    expect(await ablage.abgelaufeneUploadsEntfernen()).toBe(1);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([neu]);
  });
});
