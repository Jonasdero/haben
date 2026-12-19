import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionUser = vi.hoisted(() => vi.fn());
const uploadDocument = vi.hoisted(() => vi.fn());

vi.mock("./rollen.ts", () => ({ sessionUser, darf: () => true }));
vi.mock("./modules/belege/index.ts", () => ({ DocumentError: class extends Error {}, MAX_DOCUMENT_SIZE: 1024, uploadDocument }));
let dir = "";
const SCHLUESSEL = randomBytes(32).toString("base64");
vi.mock("./env.ts", () => ({ env: () => ({ BETTER_AUTH_URL: "https://haben.example.de", DOCUMENTS_DIR: dir, STORAGE_ENCRYPTION_KEY: SCHLUESSEL }) }));

const { Route } = await import("../routes/api/belege/teilen.ts");
const ablage = await import("./teil-upload.ts");

type Handlers = { POST: (context: { request: Request }) => Promise<Response> };

/** Hinter dem Proxy sieht die App http://app:3000, der Browser https://haben.example.de */
function teilen(dateien: File[] = []) {
  const body = new FormData();
  for (const datei of dateien) body.append("files", datei);
  const request = new Request("http://app:3000/api/belege/teilen", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body });
  return (Route.options.server as unknown as { handlers: Handlers }).handlers.POST({ request });
}

describe("Weiterleitung nach dem Teilen hinter einem Reverse Proxy", () => {
  beforeEach(() => {
    sessionUser.mockReset();
    uploadDocument.mockReset();
  });

  it("schickt ohne Sitzung zur Anmeldung, ohne die interne Adresse der App zu nennen", async () => {
    sessionUser.mockResolvedValue(null);
    const response = await teilen();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("öffnet nach einer einzelnen Datei den Beleg", async () => {
    sessionUser.mockResolvedValue({ id: "inhaber", role: "inhaber" });
    uploadDocument.mockResolvedValue({ id: "beleg-1" });
    const response = await teilen([new File(["x"], "beleg.pdf", { type: "application/pdf" })]);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/belege/beleg-1");
  });

  it("öffnet nach mehreren Dateien die Liste", async () => {
    sessionUser.mockResolvedValue({ id: "inhaber", role: "inhaber" });
    uploadDocument.mockResolvedValue({ id: "beleg-1" });
    const response = await teilen([new File(["x"], "a.pdf"), new File(["y"], "b.pdf")]);
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/belege");
  });
});

describe("Mehrere geteilte Dateien über Uploads in Teilen (#3452)", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "teilen-"));
    sessionUser.mockReset().mockResolvedValue({ id: "inhaber", role: "inhaber" });
    uploadDocument.mockReset();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Ein fertiger Upload, wie ihn der Service Worker vor dem Teilen anlegt; im Formular steht nur sein Verweis */
  async function hochgeladen(inhalt: string, name: string): Promise<{ id: string; verweis: File }> {
    const bytes = new TextEncoder().encode(inhalt);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const id = await ablage.uploadBeginnen("inhaber", { name, type: "application/pdf", size: bytes.byteLength, sha256 });
    await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256 });
    return { id, verweis: new File([], `haben-teil-upload-${id}`) };
  }

  it("legt jede Datei als Beleg an und liest die nächste erst danach", async () => {
    const erste = await hochgeladen("erste", "a.pdf");
    const zweite = await hochgeladen("zweite", "b.pdf");
    const gelesen: string[] = [];
    uploadDocument.mockImplementation(async (_user: string, datei: { bytes: Uint8Array; filename: string }) => {
      gelesen.push(`${datei.filename}: ${new TextDecoder().decode(datei.bytes)}`);
      return { id: `beleg-${gelesen.length}` };
    });

    const response = await teilen([erste.verweis, zweite.verweis]);
    expect(response.headers.get("location")).toBe("/belege");
    expect(gelesen).toEqual(["a.pdf: erste", "b.pdf: zweite"]);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([]);

    // Fehlt die zweite, während die erste ein Beleg wird, scheitert das Teilen: Entschlüsselt gehalten war sie nicht
    const dritte = await hochgeladen("dritte", "c.pdf");
    const vierte = await hochgeladen("vierte", "d.pdf");
    uploadDocument.mockClear().mockImplementation(async () => {
      rmSync(join(dir, "teil-uploads", vierte.id), { recursive: true });
      return { id: "beleg-3" };
    });
    await expect(teilen([dritte.verweis, vierte.verweis])).rejects.toThrow();
    expect(uploadDocument).toHaveBeenCalledTimes(1);
  });
});
