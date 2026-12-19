import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSsoFetch, merkeSsoKonto, vergissSsoKonto } from "../lib/sso-erneuerung.ts";
import { SSO_VORAB_HEADER, SSO_VORAB_VALUE } from "../lib/sso-vorab.ts";
import { grosseDateienAuslagern, TEIL_GROESSE, verweisId } from "../lib/teil-upload-transfer.ts";

let dir = "";
vi.mock("./env.ts", () => ({ env: () => ({ DOCUMENTS_DIR: dir }) }));
const requireUser = vi.hoisted(() => vi.fn());
vi.mock("./rollen.ts", () => ({ requireUser }));
const ssoSitzungAbgelaufen = vi.hoisted(() => vi.fn());
vi.mock("./sso-policy.ts", () => ({ ssoSitzungAbgelaufen }));
/** Läuft, bevor die Ablage einen Teil schreibt: So kann ein Test das Schreiben anhalten, statt auf das Timing zu setzen */
const vorDemSchreiben = vi.hoisted(() => ({ warten: async () => {} }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...fs,
    appendFile: async (...args: Parameters<typeof fs.appendFile>) => {
      await vorDemSchreiben.warten();
      return fs.appendFile(...args);
    },
  };
});

const ablage = await import("./teil-upload.ts");
const { Route } = await import("../routes/api/hochladen.ts");
type Handler = (args: { request: Request }) => Promise<Response>;
const handlers = (Route.options.server as unknown as { handlers: { POST: Handler; PUT: Handler } }).handlers;
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const MB = 1024 * 1024;

/** Bytes, bei denen jeder Teil anders aussieht: Ein vertauschter oder doppelter Teil fiele im Ergebnis auf */
function muster(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 7 + (i >> 20)) & 0xff;
  return bytes;
}

/** Das Formular, wie der Server es aus der Anfrage liest (Multipart hin und zurück) */
const gesendet = (form: FormData) => new Request("https://haben.example.de/_serverFn/x", { method: "POST", body: form }).formData();

/** Leitet die Anfragen des Browsers an die Ablage weiter, wie es /api/hochladen tut, und merkt sich ihre Größe */
function serverImTest(userId: string) {
  const anfragen: number[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = init.body as string | ArrayBuffer;
    anfragen.push(typeof body === "string" ? body.length : body.byteLength);
    try {
      if (init.method === "POST") return Response.json({ id: await ablage.uploadBeginnen(userId, JSON.parse(body as string)) });
      const params = new URL(url, "https://haben.example.de").searchParams;
      const sha256 = (init.headers as Record<string, string>)["x-teil-sha256"] ?? null;
      await ablage.teilAnhaengen(userId, params.get("id"), { offset: Number(params.get("offset")), bytes: new Uint8Array(body as ArrayBuffer), sha256 });
      return new Response(null, { status: 204 });
    } catch (error) {
      return new Response((error as Error).message, { status: 400 });
    }
  });
  return anfragen;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "teil-upload-"));
  requireUser.mockReset().mockResolvedValue({ id: "inhaber" });
  ssoSitzungAbgelaufen.mockReset().mockReturnValue(false);
  vorDemSchreiben.warten = async () => {};
});
afterEach(() => {
  vi.unstubAllGlobals();
  vergissSsoKonto();
  rmSync(dir, { recursive: true, force: true });
});

describe("Uploads in Teilen (#1301)", () => {
  it.each(["vor dem Upload", "beim letzten Teil"])("erneuert SSO %s und überträgt die Datei vollständig", async (ablauf) => {
    serverImTest("inhaber");
    const senden = fetch;
    let angemeldet = ablauf !== "vor dem Upload";
    let abgelaufen = !angemeldet;
    merkeSsoKonto({ id: "inhaber", role: "inhaber", ssoExpiresAt: Date.now() + (angemeldet ? 60_000 : -1) });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (!abgelaufen && url.includes(`offset=${TEIL_GROESSE}`)) {
        angemeldet = false;
        abgelaufen = true;
      }
      return angemeldet ? senden(url, init) : new Response("Nicht angemeldet", { status: 401, headers: { [SSO_VORAB_HEADER]: SSO_VORAB_VALUE } });
    });
    const mitSso = createSsoFetch(fetch, async () => {
      angemeldet = true;
      merkeSsoKonto({ id: "inhaber", role: "inhaber", ssoExpiresAt: Date.now() + 60_000 });
      return { ok: true };
    });
    const bytes = muster(TEIL_GROESSE + 3);
    const form = new FormData();
    form.append("files", new File([bytes], "gross.zip"));
    await grosseDateienAuslagern(form, mitSso);
    await ablage.verweiseAufloesen("inhaber", form);
    expect(sha(new Uint8Array(await (form.get("files") as File).arrayBuffer()))).toBe(sha(bytes));
  });

  it("schickt keine Anfrage über der Teilgröße und setzt die Dateien unverändert und in ihrer Reihenfolge wieder ein", async () => {
    const anfragen = serverImTest("inhaber");
    const gross = muster(100 * MB + 3);
    const klein = muster(1000);
    const form = new FormData();
    form.append("files", new File([klein], "a.csv", { type: "text/csv" }));
    form.append("kind", "sonstiges");
    form.append("files", new File([gross], "archiv.zip", { type: "application/zip" }));
    form.append("files", new File([muster(TEIL_GROESSE - 500)], "b.pdf"));

    await grosseDateienAuslagern(form);
    const amServer = await gesendet(form);
    // Im Formular bleibt höchstens TEIL_GROESSE an Dateien, der Rest ging in Teilen
    const imFormular = [...form.values()].reduce((summe, wert) => summe + (wert instanceof File && verweisId(wert) === null ? wert.size : 0), 0);
    expect(imFormular).toBeLessThanOrEqual(TEIL_GROESSE);
    expect(Math.max(...anfragen)).toBeLessThanOrEqual(TEIL_GROESSE);
    expect(anfragen.length).toBeGreaterThan(4);

    const ids = await ablage.verweiseAufloesen("inhaber", amServer);
    expect(ids).toHaveLength(3);
    // Mehrere Dateien in einem Feld setzt der Server nicht ein; die Funktion liest sie über formDateien
    expect(amServer.getAll("files").some((wert) => wert instanceof File)).toBe(false);
    const dateien = ablage.formDateien(amServer, "files");
    expect(dateien.map((f) => [f.name, f.type, f.size])).toEqual([
      ["a.csv", "text/csv", 1000],
      ["archiv.zip", "application/zip", gross.byteLength],
      ["b.pdf", "", TEIL_GROESSE - 500],
    ]);
    expect(amServer.get("kind")).toBe("sonstiges");
    expect(sha(new Uint8Array(await dateien[1]!.arrayBuffer()))).toBe(sha(gross));

    await ablage.uploadsEntfernen(ids);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([]);
  });

  it("lässt ein Formular unter der Teilgröße, wie es ist", async () => {
    const anfragen = serverImTest("inhaber");
    const form = new FormData();
    form.append("files", new File([muster(1000)], "a.pdf", { type: "application/pdf" }));
    await grosseDateienAuslagern(form);
    expect((form.getAll("files") as File[]).map((f) => [f.name, f.type, f.size])).toEqual([["a.pdf", "application/pdf", 1000]]);
    expect(anfragen).toEqual([]);
  });

  it("sendet auch mehrere kleine und leere Dateien einzeln, ohne die gemeinsame Verarbeitung zu ändern", async () => {
    const anfragen = serverImTest("inhaber");
    const form = new FormData();
    form.append("files", new File(["abc"], "klein.csv"));
    form.append("files", new File([], "leer.csv"));
    await grosseDateienAuslagern(form);
    expect((form.getAll("files") as File[]).every((file) => verweisId(file) !== null)).toBe(true);
    expect(anfragen.filter((size) => size === 3)).toHaveLength(1);
    const amServer = await gesendet(form);
    const ids = await ablage.verweiseAufloesen("inhaber", amServer);
    const dateien = ablage.formDateien(amServer, "files");
    expect(dateien.map((file) => [file.name, file.size])).toEqual([
      ["klein.csv", 3],
      ["leer.csv", 0],
    ]);
    expect(Buffer.from(await dateien[0]!.arrayBuffer()).toString()).toBe("abc");
    await ablage.uploadsEntfernen(ids);
  });

  it("stellt bei mehreren Dateien im Formular jede zurück, auch eine einzelne je Feld", async () => {
    serverImTest("inhaber");
    const form = new FormData();
    form.append("bookings", new File(["z"], "buchungen.csv"));
    form.append("files", new File(["a"], "a.csv"));
    form.append("files", new File(["b"], "b.csv"));
    await grosseDateienAuslagern(form);
    const amServer = await gesendet(form);
    await ablage.verweiseAufloesen("inhaber", amServer);
    expect(amServer.get("bookings") instanceof File).toBe(false);
    const [buchungen] = ablage.formDateien(amServer, "bookings");
    expect(buchungen && [buchungen.name, Buffer.from(await buchungen.arrayBuffer()).toString()]).toEqual(["buchungen.csv", "z"]);
    expect(ablage.formDateien(amServer, "files").map((datei) => datei.name)).toEqual(["a.csv", "b.csv"]);
  });

  it("setzt eine einzelne Datei im Formular als File ein", async () => {
    const bytes = muster(10);
    const id = await ablage.uploadBeginnen("inhaber", { name: "gross.zip", type: "application/zip", size: 10, sha256: sha(bytes) });
    await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
    const form = new FormData();
    form.append("file", new File([], `haben-teil-upload-${id}`));
    form.append("year", "2026");
    await ablage.verweiseAufloesen("inhaber", form);
    const datei = form.get("file");
    expect(datei instanceof File && [datei.name, datei.type, Buffer.from(await datei.arrayBuffer()).equals(bytes)]).toEqual([
      "gross.zip",
      "application/zip",
      true,
    ]);
    expect(form.get("year")).toBe("2026");
  });

  it("schreibt neben einem Verweis nur dessen Feld neu, nicht jedes andere", async () => {
    const bytes = muster(10);
    const id = await ablage.uploadBeginnen("inhaber", { name: "a.csv", type: "text/csv", size: 10, sha256: sha(bytes) });
    await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
    const form = new FormData();
    form.append("file", new File([], `haben-teil-upload-${id}`));
    for (let i = 0; i < 100_000; i++) form.append(String(i), "");

    const start = performance.now();
    await ablage.verweiseAufloesen("inhaber", form);
    const dauer = Math.round(performance.now() - start);

    expect(form.get("file") instanceof File && form.get("file")).toMatchObject({ name: "a.csv", size: 10 });
    expect([form.get("0"), form.get("99999")]).toEqual(["", ""]);
    expect(dauer).toBeLessThan(1000);
  }, 120_000);

  it("Angriff: Text im Formular, der wie ein zurückgestellter Upload aussieht, liest keinen", async () => {
    const bytes = muster(10);
    const id = await ablage.uploadBeginnen("inhaber", { name: "x.zip", type: "", size: 10, sha256: sha(bytes) });
    await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
    const form = new FormData();
    form.append("files", `haben-zurueckgestellt-${id}`);
    form.append("files", `haben-zurueckgestellt-${id}`);
    await ablage.verweiseAufloesen("anderes-konto", form);
    expect(ablage.formDateien(form, "files")).toEqual([]);
  });

  it("gibt eine vollständig, aber verändert zusammengesetzte Datei nicht zur Verarbeitung frei", async () => {
    const id = await ablage.uploadBeginnen("inhaber", { name: "x.zip", type: "", size: 10, sha256: sha(muster(10)) });
    const bytes = muster(10);
    await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes, sha256: sha(bytes) });
    // Gleiche Größe, anderer Inhalt nach dem Schreiben: Die Teilprüfung allein würde das nicht bemerken
    bytes[4] = 255;
    writeFileSync(join(dir, "teil-uploads", id, "daten"), bytes);
    const form = new FormData();
    form.append("files", new File([], `haben-teil-upload-${id}`));
    await expect(ablage.verweiseAufloesen("inhaber", await gesendet(form))).rejects.toThrow("Prüfsumme der Datei");
  });

  it("lehnt einen Teil ab, der nicht anschließt, verändert ankam oder die angekündigte Größe überschreitet", async () => {
    const id = await ablage.uploadBeginnen("inhaber", { name: "x.zip", type: "", size: 10, sha256: sha(muster(10)) });
    const teil = muster(6);
    await expect(ablage.teilAnhaengen("inhaber", id, { offset: 1, bytes: teil, sha256: sha(teil) })).rejects.toThrow("schließt nicht an");
    await expect(ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes: teil, sha256: sha(muster(5)) })).rejects.toThrow("Prüfsumme");
    await ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes: teil, sha256: sha(teil) });
    // Derselbe Teil noch einmal, etwa nach einem Netzfehler erneut gesendet
    await expect(ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes: teil, sha256: sha(teil) })).rejects.toThrow("Byte 6");
    await expect(ablage.teilAnhaengen("inhaber", id, { offset: 6, bytes: teil, sha256: sha(teil) })).rejects.toThrow("angekündigten Größe");
  });

  it("nimmt von zwei gleichzeitig gesendeten Teilen an derselben Stelle nur einen an", async () => {
    const id = await ablage.uploadBeginnen("inhaber", { name: "x.zip", type: "", size: 12, sha256: sha(muster(12)) });
    const teil = muster(6);
    const senden = () => ablage.teilAnhaengen("inhaber", id, { offset: 0, bytes: teil, sha256: sha(teil) });
    // Der zweite Teil kommt, während der erste geschrieben wird, und der erste schreibt erst, wenn der zweite durch ist.
    // So trifft der zweite sicher auf die Sperre, egal wie lange das Lesen des Uploads dauert (#2945). Fehlt sie oder
    // endet sie vor dem Schreiben, schreiben beide.
    const zweiter: Promise<void>[] = [];
    vorDemSchreiben.warten = async () => {
      vorDemSchreiben.warten = async () => {};
      zweiter.push(senden());
      await Promise.allSettled(zweiter);
    };
    const ergebnisse = [...(await Promise.allSettled([senden()])), ...(await Promise.allSettled(zweiter))];
    expect(ergebnisse.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((ergebnisse.find((e) => e.status === "rejected") as PromiseRejectedResult).reason)).toContain("kommt gerade schon ein Teil an");
    expect(statSync(join(dir, "teil-uploads", id, "daten")).size).toBe(6);
  });

  it("setzt keinen halben und keinen fremden Upload ein", async () => {
    const id = await ablage.uploadBeginnen("inhaber", { name: "x.zip", type: "", size: 10, sha256: sha(muster(10)) });
    const verweis = () => {
      const form = new FormData();
      form.append("files", new File([], `haben-teil-upload-${id}`));
      return gesendet(form);
    };
    await expect(ablage.verweiseAufloesen("inhaber", await verweis())).rejects.toThrow("nicht vollständig");
    await expect(ablage.verweiseAufloesen("anderes-konto", await verweis())).rejects.toThrow("nicht gefunden");
    await expect(ablage.teilAnhaengen("anderes-konto", id, { offset: 0, bytes: muster(1), sha256: sha(muster(1)) })).rejects.toThrow("nicht gefunden");
  });

  it("räumt abgebrochene Uploads nach der Frist weg, laufende nicht", async () => {
    const alt = await ablage.uploadBeginnen("inhaber", { name: "alt.zip", type: "", size: 10, sha256: sha(muster(10)) });
    const neu = await ablage.uploadBeginnen("inhaber", { name: "neu.zip", type: "", size: 10, sha256: sha(muster(10)) });
    const jetzt = Date.now();
    const vorher = new Date(jetzt - ablage.TEIL_UPLOAD_FRIST - 1000);
    utimesSync(join(dir, "teil-uploads", alt, "daten"), vorher, vorher);
    utimesSync(join(dir, "teil-uploads", alt), vorher, vorher);

    expect(await ablage.abgelaufeneUploadsEntfernen(jetzt)).toBe(1);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([neu]);
    // Später ist auch der zweite abgelaufen; DOCUMENTS_DIR enthält danach nichts mehr davon
    expect(await ablage.abgelaufeneUploadsEntfernen(jetzt + ablage.TEIL_UPLOAD_FRIST + 1000)).toBe(1);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([]);
  });

  it("räumt auch einen abgelaufenen Ordner ohne Daten weg und die übrigen trotzdem", async () => {
    const alt = await ablage.uploadBeginnen("inhaber", { name: "alt.zip", type: "", size: 10, sha256: sha(muster(10)) });
    // Absturz zwischen Anlegen des Ordners und der Datei: nur der Ordner bleibt
    const halb = join(dir, "teil-uploads", "11111111-1111-4111-8111-111111111111");
    mkdirSync(halb);
    const vorher = new Date(Date.now() - ablage.TEIL_UPLOAD_FRIST - 1000);
    utimesSync(join(dir, "teil-uploads", alt, "daten"), vorher, vorher);
    utimesSync(halb, vorher, vorher);

    expect(await ablage.abgelaufeneUploadsEntfernen()).toBe(2);
    expect(readdirSync(join(dir, "teil-uploads"))).toEqual([]);
  });

  it("liest ohne Inhaber-Zugriff keinen Body und legt keine Uploads an", async () => {
    for (const status of [401, 403]) {
      requireUser.mockResolvedValue(new Response(null, { status }));
      for (const method of ["POST", "PUT"] as const) {
        const request = new Request("https://haben.example.de/api/hochladen?offset=0", { method, body: "nicht einlesen" });
        const antwort = await handlers[method]({ request });
        expect(antwort.status).toBe(status);
        expect(antwort.headers.has(SSO_VORAB_HEADER)).toBe(false);
        expect(request.bodyUsed).toBe(false);
      }
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it("kennzeichnet eine abgelaufene SSO-Sitzung vor dem Einlesen von Ankündigung und Teil", async () => {
    ssoSitzungAbgelaufen.mockReturnValue(true);
    requireUser.mockImplementation(async () => new Response("Nicht angemeldet", { status: 401 }));
    for (const method of ["POST", "PUT"] as const) {
      const request = new Request("https://haben.example.de/api/hochladen?offset=0", { method, body: "nicht einlesen" });
      const antwort = await handlers[method]({ request });
      expect(antwort.status).toBe(401);
      expect(antwort.headers.get(SSO_VORAB_HEADER)).toBe(SSO_VORAB_VALUE);
      expect(request.bodyUsed).toBe(false);
    }
  });

  it("begrenzt auch Anfragen ohne Content-Length und lehnt einen fehlenden Offset ab", async () => {
    const beginn = new Request("https://haben.example.de/api/hochladen", { method: "POST", body: new Uint8Array(4097) });
    beginn.headers.delete("content-length");
    expect((await handlers.POST({ request: beginn })).status).toBe(413);
    const teil = new Request("https://haben.example.de/api/hochladen?offset=0", { method: "PUT", body: new Uint8Array(TEIL_GROESSE + 1) });
    teil.headers.delete("content-length");
    expect((await handlers.PUT({ request: teil })).status).toBe(413);
    const ohneOffset = new Request("https://haben.example.de/api/hochladen", { method: "PUT", body: "x" });
    expect((await handlers.PUT({ request: ohneOffset })).status).toBe(400);
    expect(ohneOffset.bodyUsed).toBe(false);
  });
});
