import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * TDD-Review zu #3462: Akzeptanzkriterium aus #3452, Punkt 3: „Ein Formular mit zwei verschlüsselten Uploads in Teilen
 * hält beim Einsetzen höchstens eine entschlüsselte Datei zugleich im Speicher.“ Hier liegen die Uploads in zwei
 * Feldern, wie bei der WISO-Prüfung (Buchungen, Summen und Salden). Die Feldnamen wählt der Browser; die Middleware läuft
 * vor jeder Server Function und vor deren Grenzen.
 *
 * Ob eine Datei nach dem Einsetzen schon entschlüsselt im Speicher liegt, zeigt dasselbe Vorgehen wie im Test des PR:
 * Lässt sie sich noch lesen, nachdem ihr Upload von der Platte entfernt ist, war sie es.
 */

let dir = "";
const SCHLUESSEL = randomBytes(32).toString("base64");
vi.mock("./env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: SCHLUESSEL }) }));

const ablage = await import("./teil-upload.ts");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function hochladen(bytes: Uint8Array, name: string): Promise<string> {
  const id = await ablage.uploadBeginnen("inhaber", { name, type: "text/csv", size: bytes.byteLength, sha256: sha(bytes) });
  await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
  return id;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-felder-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("Zwei verschlüsselte Uploads in verschiedenen Feldern (#3452)", () => {
  it("hält nach dem Einsetzen höchstens eine der beiden Dateien entschlüsselt", async () => {
    const felder = { bookings: await hochladen(randomBytes(4000), "buchungen.csv"), trialBalance: await hochladen(randomBytes(3000), "susa.csv") };
    const form = new FormData();
    for (const [feld, id] of Object.entries(felder)) form.append(feld, new File([], `haben-teil-upload-${id}`));
    await ablage.verweiseAufloesen("inhaber", form);

    for (const id of Object.values(felder)) rmSync(join(dir, "teil-uploads", id), { recursive: true });
    const lesbar = await Promise.all(
      Object.keys(felder).map(async (feld) => {
        const datei = ablage.formDateien(form, feld)[0];
        if (!datei) return null;
        return datei.arrayBuffer().then(
          () => feld,
          () => null,
        );
      }),
    );
    expect(lesbar.filter(Boolean).length, `ohne Upload noch lesbar: ${lesbar.filter(Boolean).join(", ")}`).toBeLessThanOrEqual(1);
  });
});
