import { expect, test } from "@playwright/test";
import type { ChildProcess } from "node:child_process";
import type { Socket } from "node:net";
import { lockQueryDroppingProxy, viaProxy } from "../src/server/test-app-lock.ts";
import { appDatabaseUrlFuer, BEENDEN_PORT } from "./durchlaeufe.ts";
import { beendet, type EigenerServer, freierPort, starteEigenenServer, warteAufServer } from "./eigener-server.ts";

/*
 * Der gebaute Server muss sich auf SIGTERM selbst beenden. podman stop und docker stop warten zehn Sekunden
 * und schicken dann SIGKILL; ein Neustart (Update, systemctl restart) dauert sonst jedes Mal so lange und
 * bricht laufende Arbeit hart ab. Nitro schließt bei SIGTERM nur den HTTP-Server, offene Verbindungen zu
 * PostgreSQL halten den Prozess danach am Leben. Läuft nur gegen den gebauten Server (E2E_SERVER_COMMAND).
 */

const command = process.env.E2E_SERVER_COMMAND;
const port = BEENDEN_PORT;
/** Unter der Frist von podman stop (10 s); Nitro wartet bis zu 5 s auf laufende Anfragen */
const MAX_EXIT_MS = 8_000;

test.skip(!command, "nur gegen den gebauten Server (E2E_SERVER_COMMAND)");
test.setTimeout(60_000);

function exited(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (beendet(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

let server: EigenerServer;

test.beforeAll(async () => {
  server = starteEigenenServer(command!, { port, datenbank: appDatabaseUrlFuer(undefined, "beenden") });
  await warteAufServer(server, `http://localhost:${port}/login`);
});

test.afterAll(() => {
  server?.prozess.kill("SIGKILL");
});

test("beendet sich auf SIGTERM, auch mit offenen Verbindungen zur Datenbank", async () => {
  // Die Anmeldeseite fragt die Datenbank ab (gibt es schon ein Konto?), danach liegen Verbindungen im Pool
  const response = await fetch(`http://localhost:${port}/login`, { redirect: "manual" });
  expect(response.status).toBeLessThan(500);

  await expect.poll(server.stdout).toContain("Sperrtrigger: 0 Befunde, 0 Hinweise");
  expect(
    server
      .stdout()
      .split("\n")
      .filter((line) => line.includes("Sperrtrigger:")),
  ).toHaveLength(1);

  server.prozess.kill("SIGTERM");
  expect(await exited(server.prozess, MAX_EXIT_MS), server.ausgabe()).toBe(true);
});

// Anfragen warten beim Start auf die Sperre der laufenden App. srvx wartet beim Herunterfahren bis zu 5 Sekunden auf
// laufende Anfragen; wartende sollen es nicht aufhalten, sondern gleich 503 bekommen (#3433).
test("beendet sich auf SIGTERM ohne Verzögerung, auch wenn Anfragen noch auf die Sperre warten (#3433)", async () => {
  const datenbank = appDatabaseUrlFuer(undefined, "beenden-wartend");
  const sockets: Socket[] = [];
  const sperre = { abgefragt: false };
  // Verschluckt die Abfrage der Sperre: Der Server wartet beim Start auf sie, bis er beendet wird
  const proxy = await lockQueryDroppingProxy(new URL(datenbank), sockets, () => (sperre.abgefragt = true));
  const wartendPort = await freierPort();
  const wartend = starteEigenenServer(command!, { port: wartendPort, datenbank: viaProxy(datenbank, proxy) });
  try {
    await expect.poll(wartend.ausgabe, { timeout: 30_000 }).toContain("Listening on");
    await expect.poll(() => sperre.abgefragt, { message: wartend.ausgabe() }).toBe(true);
    const antwort = fetch(`http://localhost:${wartendPort}/api/health`).then(
      (response) => response.status,
      () => "getrennt",
    );
    await new Promise((weiter) => setTimeout(weiter, 300));
    wartend.prozess.kill("SIGTERM");
    expect(await antwort).toBe(503);
    // Ohne die Abkürzung wartete srvx 5 Sekunden auf die Anfrage
    expect(await exited(wartend.prozess, 4_000), wartend.ausgabe()).toBe(true);
  } finally {
    wartend.prozess.kill("SIGKILL");
    for (const socket of sockets) socket.destroy();
    await new Promise((r) => proxy.close(r));
  }
});
