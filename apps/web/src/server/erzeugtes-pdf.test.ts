import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

describe("PDF eines erzeugten Dokuments: Spalte, sonst Dokumentenspeicher (#2835)", () => {
  let pdf: typeof import("./erzeugtes-pdf.ts");
  let storage: typeof import("./storage.ts");

  beforeAll(async () => {
    // Ohne Datenbank: Die Umgebung braucht nur gültige Werte, gelesen wird allein DOCUMENTS_DIR
    Object.assign(process.env, {
      DATABASE_URL: "postgres://localhost/unbenutzt",
      BETTER_AUTH_SECRET: "x".repeat(32),
      BETTER_AUTH_URL: "http://localhost:3000",
      HABEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      DOCUMENTS_DIR: mkdtempSync(join(tmpdir(), "haben-erzeugtes-pdf-")),
    });
    pdf = await import("./erzeugtes-pdf.ts");
    storage = await import("./storage.ts");
  });

  it("liest Zeilen aus der Zeit vor der Ablage aus der Spalte, auch wenn zum SHA-256 keine Datei liegt", async () => {
    const bytes = Buffer.from("%PDF-1.7 Bestand");
    expect(await pdf.generatedPdf(bytes, storage.sha256Of(bytes))).toEqual(bytes);
    expect(await pdf.generatedPdf(bytes, null)).toEqual(bytes);
  });

  it("liest neue Zeilen aus dem Speicher und lehnt eine veränderte oder fehlende Datei ab", async () => {
    const bytes = Buffer.from("%PDF-1.7 neu");
    const sha256 = await storage.storeFile(bytes);
    expect(await pdf.generatedPdf(null, sha256)).toEqual(bytes);
    await expect(pdf.generatedPdf(null, storage.sha256Of(Buffer.from("fehlt")))).rejects.toThrow(/ENOENT/);
  });

  it("liefert null für einen Entwurf ohne PDF", async () => {
    expect(await pdf.generatedPdf(null, null)).toBeNull();
  });
});
