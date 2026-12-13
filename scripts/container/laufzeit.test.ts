import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";
import { describe, expect, it } from "vitest";
import { buendeln, SKRIPTE } from "./laufzeit.ts";

const lesen = (pfad: string) => readFileSync(new URL(`../../${pfad}`, import.meta.url), "utf8");
/** Pfad im Image (/app/…) oder relativ zu einem Arbeitsverzeichnis darin → Pfad im Repository */
const imRepo = (pfad: string, arbeitsverzeichnis = "/app") => posix.relative("/app", posix.resolve(arbeitsverzeichnis, pfad));

describe("Skripte im Laufzeit-Image (laufzeit.ts)", () => {
  it("enthält jedes Skript, das der Entrypoint startet", () => {
    // Der Entrypoint wechselt zuerst nach /app/apps/web
    const pfade = [...lesen("deploy/entrypoint.sh").matchAll(/\bbun (\S+\.ts)\b/g)].map(([, p]) => imRepo(p!, "/app/apps/web"));
    expect(pfade.length).toBeGreaterThan(0);
    expect(SKRIPTE).toEqual(expect.arrayContaining(pfade));
  });

  it("enthält den ERiC-Worker und den Render-Worker aus den Pfaden im Containerfile", () => {
    const containerfile = lesen("Containerfile");
    const env = (name: string) => containerfile.match(new RegExp(`${name}=(\\S+)`))?.[1];
    const worker = env("ERIC_WORKER_PATH");
    const dokumente = env("HABEN_EINVOICE_DIR");
    expect(worker && dokumente).toBeTruthy();
    // Den Render-Worker sucht render-client.ts unter HABEN_EINVOICE_DIR/src
    expect(lesen("packages/dokumente/src/render-client.ts")).toContain('join(PACKAGE_DIR, "src", "render-worker.ts")');
    expect(SKRIPTE).toEqual(expect.arrayContaining([imRepo(worker ?? ""), imRepo(`${dokumente}/src/render-worker.ts`)]));
  });

  it("enthält den Prozess der Belegvorschau aus dem Pfad im Containerfile", () => {
    const pfad = lesen("Containerfile").match(/PDF_WORKER_PATH=(\S+)/)?.[1];
    expect(pfad).toBeTruthy();
    expect(SKRIPTE).toContain(imRepo(pfad ?? ""));
    // Was dort gebündelt wird, ist der Einstieg des Bausteins, nichts aus der App
    expect(
      lesen(imRepo(pfad ?? ""))
        .replace(/\/\*[\s\S]*?\*\//, "")
        .trim(),
    ).toBe('import "@speicherstadt/pdf/worker";');
  });

  it("enthält jedes Skript, das die Doku im Container starten lässt", () => {
    const docs = readdirSync(new URL("../../docs/", import.meta.url)).filter((datei) => datei.endsWith(".md"));
    // docker compose exec app bun …, docker compose run … --entrypoint bun app …
    const befehl = /(?:exec app bun|--entrypoint bun app) (\S+\.ts)\b/g;
    const pfade = docs.flatMap((datei) => [...lesen(`docs/${datei}`).matchAll(befehl)].map(([, p]) => imRepo(p!)));
    expect(pfade.length).toBeGreaterThan(0);
    expect(SKRIPTE).toEqual(expect.arrayContaining(pfade));
  });
});

/** Was die Laufzeit-Stufe des Containerfile mit ENV setzt; ein Wert aus einem Build-Argument steht unaufgelöst darin */
function umgebungDesImages(): Record<string, string> {
  const stufen = lesen("Containerfile").split(/^FROM .*$/m);
  // Eine Anweisung über mehrere Zeilen zu einer Zeile machen
  const zeilen = (stufen.at(-1) ?? "").replace(/\\\n/g, " ").split("\n");
  const anweisungen = zeilen.filter((zeile) => zeile.startsWith("ENV "));
  const paare = anweisungen.flatMap((zeile) => [...zeile.matchAll(/(\w+)=(\S+)/g)].map(([, name = "", wert = ""]): [string, string] => [name, wert]));
  return Object.fromEntries(paare);
}

describe("Umgebung des Laufzeit-Images (Containerfile)", () => {
  it("Angriff: Buns Zwischenspeicher für übersetzten Code ist abgeschaltet, nicht an einen anderen Ort verlegt", () => {
    // Mit einem Pfad als Wert legte Bun den Code dort ab; nur „0“ oder ein leerer Wert schalten ab (Bun-Doku,
    // „Environment variables“). Eine spätere ENV-Zeile mit einem Build-Argument fiele hier ebenfalls auf
    expect(umgebungDesImages().BUN_RUNTIME_TRANSPILER_CACHE_PATH).toBe("0");
  });

  it("Angriff: Bun legt unter XDG_CACHE_HOME keinen übersetzten Code ab, den es beim nächsten Start von dort laden würde", () => {
    const umgebung = umgebungDesImages();
    // Im Image liegt der Ordner im Temp-Verzeichnis, weil sonst nichts beschreibbar ist; dort schreibt jeder, der es einhängt
    expect(umgebung.XDG_CACHE_HOME).toMatch(/^\/tmp\//);
    const ordner = mkdtempSync(join(tmpdir(), "laufzeit-cache-"));
    try {
      const cache = join(ordner, "cache");
      // Bun speichert nur Dateien über 4 KB zwischen (Bun-Doku, „Environment variables“)
      const skript = join(ordner, "skript.js");
      writeFileSync(skript, `const fuellung = ${JSON.stringify("x".repeat(8192))};\nconsole.log(fuellung.length);\n`);
      const lauf = Bun.spawnSync([process.execPath, skript], { cwd: "/", env: { ...umgebung, PATH: process.env.PATH ?? "", XDG_CACHE_HOME: cache } });
      expect(lauf.stdout.toString().trim()).toBe("8192");
      expect(existsSync(cache) ? readdirSync(cache) : []).toEqual([]);
    } finally {
      rmSync(ordner, { recursive: true, force: true });
    }
  });
});

describe("Bündeln (laufzeit.ts)", () => {
  it("lässt mupdf außen: Es lädt sein WebAssembly aus dem eigenen Ordner", async () => {
    const ordner = mkdtempSync(join(tmpdir(), "laufzeit-"));
    try {
      const quelle = join(ordner, "skript.ts");
      writeFileSync(quelle, 'const mupdf = await import("mupdf");\nconsole.log(typeof mupdf.Document);\n');
      // Bündelte Bun das Paket ein, müsste es sich von hier aus auflösen lassen
      await buendeln(quelle, join(ordner, "aus", "skript.ts"));
      expect(readFileSync(join(ordner, "aus", "skript.ts"), "utf8")).toContain('import("mupdf")');
    } finally {
      rmSync(ordner, { recursive: true, force: true });
    }
  });

  it("wertet NODE_ENV zur Laufzeit aus, nicht mit dem Wert der Build-Stufe", async () => {
    // Die Build-Stufe des Containerfile setzt kein NODE_ENV; das Image setzt NODE_ENV=production. Ohne Vorgabe schriebe
    // Bun den Wert beim Bündeln fest, etwa die HTTP-Ausnahme für OIDC (env.ts) in umstellung/cli.ts und import-cli.ts
    const ordner = mkdtempSync(join(tmpdir(), "laufzeit-"));
    try {
      const quelle = join(ordner, "skript.ts");
      writeFileSync(quelle, 'console.log(process.env.NODE_ENV !== "production" ? "entwicklung" : "betrieb");\n');
      await buendeln(quelle, join(ordner, "aus", "skript.ts"));
      const lauf = Bun.spawnSync([process.execPath, join(ordner, "aus", "skript.ts")], { env: { ...process.env, NODE_ENV: "production" } });
      expect(lauf.stdout.toString().trim()).toBe("betrieb");
    } finally {
      rmSync(ordner, { recursive: true, force: true });
    }
  });
});
