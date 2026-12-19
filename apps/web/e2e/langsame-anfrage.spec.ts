import { expect, test } from "@playwright/test";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { appDatabaseUrlFuer, LANGSAME_ANFRAGE_PORT } from "./durchlaeufe.ts";
import { type EigenerServer, starteEigenenServer, warteAufServer } from "./eigener-server.ts";

/*
 * Der gebaute Server darf eine Anfrage nicht abbrechen, nur weil die Antwort länger als zehn Sekunden braucht
 * (ERiC-Übermittlung, Belegerkennung, eine langsame Datenbank). Bun.serve trennt die Verbindung nach
 * `idleTimeout` (Standard 10 s), wenn niemand ihn setzt. Läuft nur gegen den gebauten Server
 * (E2E_SERVER_COMMAND, wie in der CI): Dafür startet der Test ihn ein zweites Mal, mit einer Datenbank-
 * Verbindung, die jede Antwort von PostgreSQL auf eine Abfrage um zwölf Sekunden verzögert.
 */

const command = process.env.E2E_SERVER_COMMAND;
const databaseUrl = new URL(appDatabaseUrlFuer(undefined, "langsame-anfrage") || "postgres://localhost/haben_e2e");
const port = LANGSAME_ANFRAGE_PORT;
const DELAY_MS = 12_000;

test.skip(!command, "nur gegen den gebauten Server (E2E_SERVER_COMMAND)");
test.setTimeout(90_000);

/** Erstes Byte der Nachrichten Query und Parse im Protokoll von PostgreSQL (einfache und erweiterte Abfrage) */
const QUERY_MESSAGES = new Set(["Q".charCodeAt(0), "P".charCodeAt(0)]);

/**
 * TCP-Weiterleitung zu PostgreSQL; solange `slow()` true ist, kommt die Antwort auf eine Abfrage erst nach
 * DELAY_MS an. Die Anmeldung bleibt schnell: Mit Passwort (SCRAM, wie in der CI) braucht sie mehrere
 * Rundwege, und verzögert liefe schon der Verbindungsaufbau in den Timeout des Treibers.
 */
function delayingProxy(slow: () => boolean): Promise<Server> {
  const server = createServer((client) => {
    const db = createConnection({ host: databaseUrl.hostname, port: Number(databaseUrl.port || 5432) });
    sockets.push(client, db);
    // Bis wann Daten von der Datenbank zurückgehalten werden; spätere Teile warten mindestens so lange, die Reihenfolge bleibt
    let holdUntil = 0;
    // Ohne setEncoding kommen die Daten als Buffer, nie als Text
    client.on("data", (chunk: Buffer) => {
      if (slow() && QUERY_MESSAGES.has(chunk[0]!)) holdUntil = Date.now() + DELAY_MS;
      db.write(chunk);
    });
    db.on("data", (chunk) => {
      const wait = holdUntil - Date.now();
      if (wait > 0) setTimeout(() => client.write(chunk), wait);
      else client.write(chunk);
    });
    client.on("error", () => db.destroy());
    db.on("error", () => client.destroy());
    client.on("close", () => db.end());
    db.on("close", () => client.end());
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const sockets: Socket[] = [];
let proxy: Server;
let server: EigenerServer;
let slow = false;

test.beforeAll(async () => {
  proxy = await delayingProxy(() => slow);
  const address = proxy.address();
  if (!address || typeof address === "string") throw new Error("Proxy ohne Port");
  const viaProxy = new URL(databaseUrl);
  viaProxy.hostname = "127.0.0.1";
  viaProxy.port = String(address.port);
  server = starteEigenenServer(command!, { port, datenbank: viaProxy.toString() });
  await warteAufServer(server, `http://localhost:${port}/api/auth/get-session`);
});

test.afterAll(async () => {
  server?.prozess.kill();
  for (const socket of sockets) socket.destroy();
  await new Promise((r) => proxy?.close(r));
});

test("eine Antwort, die länger als zehn Sekunden braucht, kommt trotzdem an", async () => {
  slow = true;
  const start = Date.now();
  const response = await fetch(`http://localhost:${port}/login`, { redirect: "manual" });
  slow = false;
  expect(Date.now() - start).toBeGreaterThanOrEqual(DELAY_MS);
  expect(response.status).toBeLessThan(500);
});
