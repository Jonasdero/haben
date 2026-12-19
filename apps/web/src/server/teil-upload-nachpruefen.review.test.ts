import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * TDD-Review zu #3462 (Gegenprobe): Eine Datei, die `verweiseAufloesen` zurückstellt, prüft ihr `arrayBuffer` beim Lesen
 * erneut auf Größe und SHA-256 (formDateien). Die Tests des PR entfernen den Upload nur ganz; dann scheitert das Lesen
 * auch ohne Prüfung. Hier ändert sich der Upload zwischen Einsetzen und Lesen so, dass er sich noch lesen lässt.
 */

let dir = "";
// let: je Test mit oder ohne STORAGE_ENCRYPTION_KEY; storageKey() liest die Umgebung bei jedem Aufruf
let schluessel: string | undefined;
vi.mock("./env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: schluessel }) }));

const ablage = await import("./teil-upload.ts");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Legt einen Upload an und schickt die Bytes in Teilen der angegebenen Größen */
async function hochladen(bytes: Uint8Array, groessen: number[]): Promise<string> {
  const id = await ablage.uploadBeginnen("inhaber", { name: "auszug.csv", type: "text/csv", size: bytes.byteLength, sha256: sha(bytes) });
  // let: Position im Upload, Teil für Teil
  let offset = 0;
  for (const groesse of groessen) {
    const teil = bytes.slice(offset, offset + groesse);
    await ablage.teilAnhaengen("inhaber", id, { offset, bytes: teil, sha256: sha(teil) });
    offset += groesse;
  }
  return id;
}

/** Zwei Uploads in einem Feld, eingesetzt wie von der Middleware; die Funktion liest sie über formDateien */
async function zweiInEinemFeld(erste: Uint8Array, zweite: Uint8Array, teileDerZweiten: number[]) {
  const ids = [await hochladen(erste, [erste.byteLength]), await hochladen(zweite, teileDerZweiten)];
  const form = new FormData();
  for (const id of ids) form.append("files", new File([], `haben-teil-upload-${id}`));
  await ablage.verweiseAufloesen("inhaber", form);
  return { ids, dateien: ablage.formDateien(form, "files") };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-nachpruefen-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Zurückgestellte Uploads prüft das Lesen noch einmal (#3452)", () => {
  it("ohne Schlüssel: gibt eine nach dem Einsetzen veränderte Datei gleicher Größe nicht frei", async () => {
    schluessel = undefined;
    const zweite = randomBytes(64);
    const { ids, dateien } = await zweiInEinemFeld(randomBytes(32), zweite, [64]);

    // Gleiche Größe, anderer Inhalt, nachdem die Middleware die Datei geprüft hat
    const veraendert = Buffer.from(zweite);
    veraendert[10] = veraendert[10]! ^ 0xff;
    writeFileSync(join(dir, "teil-uploads", ids[1]!, "daten"), veraendert);

    await expect(dateien[1]!.arrayBuffer()).rejects.toThrow("Prüfsumme der Datei passt nicht");
  });

  it("mit Schlüssel: gibt keine gekürzte Datei frei, wenn der letzte Teil nach dem Einsetzen fehlt", async () => {
    schluessel = randomBytes(32).toString("base64");
    const { ids, dateien } = await zweiInEinemFeld(randomBytes(32), randomBytes(3000), [1000, 1000, 1000]);

    // Jeder Teil ist für sich authentisiert; dass der letzte fehlt, fällt nur an der Größe auf
    rmSync(join(dir, "teil-uploads", ids[1]!, "teile", "2000"));

    await expect(dateien[1]!.arrayBuffer()).rejects.toThrow("nicht vollständig angekommen");
  });
});
