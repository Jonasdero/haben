import { setTimeout as warten } from "node:timers/promises";
import { ladeKonfiguration } from "./env.ts";
import { firmenliste } from "./firmenliste.ts";
import { portal } from "./server.ts";

/* Startet das Firmenportal (#504) mit Bun; ohne gültige Konfiguration startet es nicht und nennt die Variablen. */

const ergebnis = ladeKonfiguration(process.env);
if ("fehler" in ergebnis) {
  console.error(`Firmenportal: Konfiguration ungültig\n${ergebnis.fehler.map((zeile) => `  ${zeile}`).join("\n")}`);
  process.exit(1);
}
const port = Number(process.env.PORT ?? 3000);
type Server = { requestIP: (request: Request) => { address: string } | null };
type Serve = (options: { port: number; fetch: (request: Request, server: Server) => Promise<Response> }) => unknown;
const runtime = globalThis as unknown as { Bun: { serve: Serve } };
const liste = await firmenliste(ergebnis.config, (text) => console.error(text));
const handler = portal(ergebnis.config, Date.now, liste.stand);
// Die Adresse der Verbindung zählt für die Begrenzung der Anmeldewege nur ohne X-Forwarded-For (grenze.ts)
runtime.Bun.serve({ port, fetch: (request, server) => handler(request, server.requestIP(request)?.address) });
console.log(`Firmenportal: ${ergebnis.config.firmen.length} Firmen, ${liste.stand().logos.size} Logos, ${ergebnis.config.url} (Port ${port})`);
/** So oft liest das Firmenportal PORTAL_FIRMEN_FILE; geänderte Logos gelten erst mit der nächsten Änderung der Liste */
const LESEN_ALLE_MS = 5_000;
// Nacheinander statt mit setInterval: Hängt das Laufwerk, stauen sich keine Läufe
while (ergebnis.config.firmenDatei) {
  await warten(LESEN_ALLE_MS);
  await liste.pruefen();
}
