import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ladeKonfiguration, type PortalConfig } from "./env.ts";
import { firmenliste } from "./firmenliste.ts";
import { portal } from "./server.ts";
import { auswahlAus, listenAbdruck, SITZUNG_COOKIE, signieren } from "./sitzung.ts";

/*
 * Firmenliste aus einer Datei (#1284): eine Firma je Zeile mit den Regeln von PORTAL_FIRMEN, Änderungen ohne Neustart,
 * und eine fehlerhafte Datei lässt die letzte gültige Liste stehen.
 */

const PNG = new Uint8Array(readFileSync(new URL("../../web/public/icon-192.png", import.meta.url)));
const NORD = "Studio Nord|https://nord.example.de|haben-nord-inhaber";
const SUED = "Werkstatt Süd|https://sued.example.de|haben-sued-inhaber|#1D4ED8|sued.png";

const ordner = { pfad: "" };
const datei = () => join(ordner.pfad, "firmen.txt");
const schreibe = (text: string) => writeFileSync(datei(), text);

beforeEach(() => {
  ordner.pfad = mkdtempSync(join(tmpdir(), "haben-firmenliste-"));
});
afterEach(() => rmSync(ordner.pfad, { recursive: true, force: true }));

const umgebung = () => ({
  PORTAL_URL: "http://localhost:3116",
  PORTAL_SECRET: "portal-test-secret-mindestens-32-zeichen",
  PORTAL_FIRMEN_FILE: datei(),
  PORTAL_LOGOS: ordner.pfad,
  OIDC_ISSUER: "https://auth.example.de",
  OIDC_CLIENT_ID: "haben",
  OIDC_CLIENT_SECRET: "secret",
});
const lade = (mehr: Record<string, string> = {}) => ladeKonfiguration({ ...umgebung(), ...mehr });

function konfiguration(): PortalConfig {
  const geladen = lade();
  if ("fehler" in geladen) throw new Error(geladen.fehler.join("; "));
  return geladen.config;
}

/** Das Firmenportal nach dem Start mit `text` in der Datei, dazu alles, was es seitdem ins Log schrieb */
async function starten(text: string) {
  schreibe(text);
  const config = konfiguration();
  const log: string[] = [];
  const liste = await firmenliste(config, (zeile) => log.push(zeile));
  return { config, liste, log, namen: () => liste.stand().firmen.map((f) => f.name) };
}

/** Das Cookie wie nach der Anmeldung mit allen Gruppen der Liste */
function sitzungsCookie(config: PortalConfig, firmen: PortalConfig["firmen"]): string {
  const sitzung = { sub: "i", anzeige: "i@example.de", auswahl: auswahlAus(firmen.map(() => true)), liste: listenAbdruck(firmen) };
  return `${SITZUNG_COOKIE}=${signieren(config.secret, { typ: "sitzung", sitzung }, Date.now() + 60_000)}`;
}

/** Ein Port, der gerade frei ist: main.ts nennt bei PORT=0 nicht, welchen es bekam */
const freierPort = () =>
  new Promise<number>((fertig) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => fertig(port));
    });
  });

describe("PORTAL_FIRMEN_FILE beim Start", () => {
  it("liest mehr als 50 Firmen, eine je Zeile", () => {
    schreibe(Array.from({ length: 120 }, (_, i) => `Firma ${i}|https://f${i}.example.de|g${i}`).join("\n"));
    expect(konfiguration().firmen).toHaveLength(120);
  });

  it("nimmt Leerzeilen, Zeilenenden von Windows samt BOM und das ; aus PORTAL_FIRMEN an", () => {
    schreibe(`\uFEFF${NORD}\r\n\r\n${SUED};\r\nAtelier West|https://west.example.de|haben-west-inhaber;Hof Ost|https://ost.example.de|haben-ost-inhaber\r\n`);
    expect(konfiguration().firmen.map((f) => [f.name, f.gruppe, f.logo])).toEqual([
      ["Studio Nord", "haben-nord-inhaber", null],
      ["Werkstatt Süd", "haben-sued-inhaber", "sued.png"],
      ["Atelier West", "haben-west-inhaber", null],
      ["Hof Ost", "haben-ost-inhaber", null],
    ]);
  });

  it.each([
    ["einem Fehler in einer Zeile", `${NORD}\nWerkstatt Süd|https://sued.example.de`, "Name|Adresse|Gruppe"],
    ["einer doppelten Gruppe", `${NORD}\nWerkstatt Süd|https://sued.example.de|haben-nord-inhaber`, "steht mehrfach"],
    ["Anführungszeichen aus der .env", `'${NORD}'\n`, "ohne Anführungszeichen"],
    ["Anführungszeichen und Zeilenenden von Windows", `"${NORD}\r\n${SUED}"\r\n`, "ohne Anführungszeichen"],
    ["einer leeren Datei", "\n", "enthält keine Firma"],
  ])("startet nicht mit %s und nennt Variable und Datei", (_fall, text, fehler) => {
    schreibe(text);
    expect(lade()).toEqual({ fehler: [expect.stringMatching(/^PORTAL_FIRMEN_FILE: .*firmen\.txt: /)] });
    expect((lade() as { fehler: string[] }).fehler[0]).toContain(fehler);
  });

  it("startet nicht ohne die Datei, neben PORTAL_FIRMEN und mit Logos ohne Verzeichnis", () => {
    expect(lade()).toEqual({ fehler: [`PORTAL_FIRMEN_FILE: ${datei()}: nicht lesbar (ENOENT)`] });
    schreibe(SUED);
    expect(lade({ PORTAL_FIRMEN: NORD })).toEqual({ fehler: ["PORTAL_FIRMEN und PORTAL_FIRMEN_FILE sind beide gesetzt; nur eines davon angeben."] });
    expect(lade({ PORTAL_LOGOS: "" })).toEqual({ fehler: [expect.stringContaining("PORTAL_LOGOS")] });
  });
});

describe("Änderung ohne Neustart", () => {
  it("übernimmt neue Firmen samt Logo und meldet es einmal", async () => {
    const { liste, log, namen } = await starten(NORD);
    await liste.pruefen();
    expect(log).toEqual([]);
    writeFileSync(join(ordner.pfad, "sued.png"), PNG);
    schreibe(`${NORD}\n${SUED}`);
    await liste.pruefen();
    await liste.pruefen();
    expect(namen()).toEqual(["Studio Nord", "Werkstatt Süd"]);
    expect(liste.stand().logos.get("sued.png")).toMatchObject({ typ: "image/png" });
    expect(log).toEqual([`Firmenportal: ${datei()} neu gelesen: 2 Firmen, 1 Logos`]);
  });

  it.each([
    ["mit Fehler", () => schreibe(`${NORD}\nWerkstatt Süd|sued.example.de|g`), "keine gültige Adresse"],
    ["leer", () => schreibe(""), "enthält keine Firma"],
    ["gelöscht", () => rmSync(datei()), "nicht lesbar (ENOENT)"],
  ])("behält bei einer Datei %s die letzte gültige Liste und meldet den Fehler einmal", async (_fall, stoeren, fehler) => {
    const { liste, log, namen } = await starten(`${NORD}\nAtelier West|https://west.example.de|haben-west-inhaber`);
    stoeren();
    await liste.pruefen();
    await liste.pruefen();
    expect(namen()).toEqual(["Studio Nord", "Atelier West"]);
    expect(log).toEqual([expect.stringContaining(fehler)]);
    expect(log[0]).toContain("Es gilt weiter die letzte gültige Liste (2 Firmen).");
    // Danach gilt die berichtigte Datei wieder
    rmSync(datei(), { force: true });
    schreibe(NORD);
    await liste.pruefen();
    expect(namen()).toEqual(["Studio Nord"]);
    expect(log).toHaveLength(2);
  });

  it("liest die Datei im gestarteten Firmenportal von selbst neu und zeigt die neue Firma samt Logo (main.ts)", { timeout: 30_000 }, async () => {
    schreibe(NORD);
    const log = { text: "" };
    const port = await freierPort();
    const prozess = spawn(process.execPath, [join(import.meta.dirname, "main.ts")], { env: { ...process.env, ...umgebung(), PORT: String(port) } });
    for (const strom of [prozess.stdout, prozess.stderr]) strom.on("data", (teil) => Object.assign(log, { text: log.text + teil }));
    try {
      await vi.waitFor(() => expect(log.text).toContain("Firmenportal: 1 Firmen"), { timeout: 15_000 });
      writeFileSync(join(ordner.pfad, "sued.png"), PNG);
      schreibe(`${NORD}\n${SUED}`);
      await vi.waitFor(() => expect(log.text).toContain("neu gelesen: 2 Firmen, 1 Logos"), { timeout: 12_000, interval: 200 });
      const config = konfiguration();
      const seite = await fetch(`http://127.0.0.1:${port}/`, { headers: { cookie: sitzungsCookie(config, config.firmen) }, redirect: "manual" });
      expect(seite.status).toBe(200);
      const html = await seite.text();
      expect(html).toContain("Werkstatt Süd");
      expect(html).toContain('src="/zeichen/');
    } finally {
      prozess.kill();
    }
  });

  it("bleibt mit PORTAL_FIRMEN bei der Liste vom Start", async () => {
    const geladen = lade({ PORTAL_FIRMEN_FILE: "", PORTAL_FIRMEN: NORD });
    const liste = await firmenliste((geladen as { config: PortalConfig }).config, () => {});
    await liste.pruefen();
    expect(liste.stand().firmen.map((f) => f.name)).toEqual(["Studio Nord"]);
  });

  it("gilt im laufenden Firmenportal: Die alte Sitzung meldet neu an, die nächste zeigt die neue Firma", async () => {
    const { config, liste } = await starten(NORD);
    const handler = portal(config, Date.now, liste.stand);
    const seite = async (firmen: PortalConfig["firmen"]) =>
      handler(new Request("http://localhost:3116/", { headers: { cookie: sitzungsCookie(config, firmen) } }));
    const vorher = [...liste.stand().firmen];
    expect(await (await seite(vorher)).text()).toContain("Studio Nord");
    schreibe(`${NORD}\nAtelier West|https://west.example.de|haben-west-inhaber`);
    await liste.pruefen();
    expect((await seite(vorher)).headers.get("location")).toBe("/anmelden");
    expect(await (await seite([...liste.stand().firmen])).text()).toContain("Atelier West");
  });
});
