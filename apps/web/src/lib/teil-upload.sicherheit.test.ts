import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/*
 * Sicherheitsprüfungen zu #3462: Die Middleware läuft vor der Rollenprüfung der Funktion. Was sie mit dem Formular tut,
 * darf ein Konto mit Lesezugriff nicht teuer machen: Der Server beantwortet alle Anfragen in einem Thread.
 */

let dir = "";
vi.mock("../server/env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir }) }));
const sessionUser = vi.hoisted(() => vi.fn());
vi.mock("../server/rollen.ts", () => ({ sessionUser }));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeaders: () => new Headers() }));

const { teilUploadMiddleware } = await import("./teil-upload.ts");
// Die Middleware lädt die Ablage erst beim Aufruf; vorab geladen, misst der Test nur ihre Arbeit am Formular
const ablage = await import("../server/teil-upload.ts");
type Server = (args: { data: unknown; next: () => Promise<unknown> }) => Promise<unknown>;
const server = teilUploadMiddleware.options.server as unknown as Server;
const verweisName = (wert: FormDataEntryValue | null) => wert instanceof File && wert.name.startsWith("haben-teil-upload-");
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/** Ein Formular mit einem Verweis auf `id` im Feld `files` und dahinter `felder` Felder mit verschiedenen Namen */
async function formMitVielenFeldern(id: string, felder: number): Promise<FormData> {
  const teile = [`--b\r\nContent-Disposition: form-data; name="files"; filename="haben-teil-upload-${id}"\r\n\r\n\r\n`];
  for (let i = 0; i < felder; i++) teile.push(`--b\r\nContent-Disposition: form-data; name="${i}"\r\n\r\n\r\n`);
  teile.push("--b--\r\n");
  const anfrage = new Request("https://haben.example.de/_serverFn/x", {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=b" },
    body: teile.join(""),
  });
  return anfrage.formData();
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-sicherheit-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("Angriff: ein Konto mit Lesezugriff hält den Server mit vielen Feldern und einem Verweis nicht auf", async () => {
  sessionUser.mockResolvedValue({ id: "steuerberatung", role: "steuerberatung" });
  // Ein Verweis, damit die Middleware das Formular ansieht, dahinter 100 000 Felder mit verschiedenen Namen: 5 MB mit
  // kurzer Grenze. Der mitgelieferte Caddy lässt für angemeldete Konten 50 MB durch, knapp 900 000 solche Felder.
  const form = await formMitVielenFeldern(randomUUID(), 100_000);
  const next = vi.fn();

  const start = performance.now();
  await server({ data: form, next });
  const dauer = Math.round(performance.now() - start);

  // Uploads legt nur der Inhaber an (/api/hochladen); für andere bleibt das Formular, die Funktion prüft die Rolle
  expect(next).toHaveBeenCalledOnce();
  expect(verweisName(form.get("files"))).toBe(true);
  expect(dauer).toBeLessThan(1000);
}, 120_000);

it("Angriff: ein herabgestuftes Konto setzt seinen alten Upload nicht mehr ein und hält den Server nicht auf", async () => {
  // Als Inhaber fertig hochgeladen (/api/hochladen), danach nur noch Lesezugriff, etwa über die Gruppe beim SSO-Anbieter
  const bytes = randomBytes(16);
  const id = await ablage.uploadBeginnen("konto", { name: "a.pdf", type: "application/pdf", size: 16, sha256: sha(bytes) });
  await ablage.teilAnhaengen("konto", id, { offset: 0, bytes, sha256: sha(bytes) });
  sessionUser.mockResolvedValue({ id: "konto", role: "steuerberatung" });
  const form = await formMitVielenFeldern(id, 50_000);
  const next = vi.fn();

  const start = performance.now();
  await server({ data: form, next });
  const dauer = Math.round(performance.now() - start);

  expect(next).toHaveBeenCalledOnce();
  expect(verweisName(form.get("files"))).toBe(true);
  expect(dauer).toBeLessThan(1000);
}, 300_000);
