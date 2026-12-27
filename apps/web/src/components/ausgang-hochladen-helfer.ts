import type { Hochgeladen } from "../server/modules/belege/index.ts";
import type { StatusLook } from "./Status.tsx";

/* Was die Liste nach dem Hochladen mehrerer Ausgangsrechnungen (#4170) zu jeder Datei sagt */

const wartet = (e: Hochgeladen) => e.stand === "neu" || e.stand === "wieder" || e.stand === "wartet";

/** Nummern, die in der Auswahl mehr als eine verschiedene Datei trägt */
export function doppelteNummern(liste: readonly Hochgeladen[]): Set<string> {
  const dateien = new Map<string, Set<string | null>>();
  for (const e of liste) if (e.nummer && wartet(e)) dateien.set(e.nummer, (dateien.get(e.nummer) ?? new Set()).add(e.sha256));
  return new Set([...dateien].filter(([, hashes]) => hashes.size > 1).map(([nummer]) => nummer));
}

/** Wie viele verschiedene Dateien der Auswahl jetzt unter „Zu übernehmen“ warten */
export const anzahlWartend = (liste: readonly Hochgeladen[]) => new Set(liste.filter(wartet).map((e) => e.sha256)).size;

export function ergebnisText(liste: readonly Hochgeladen[], gesamt: number): string {
  const anzahl = anzahlWartend(liste);
  return `${anzahl} von ${gesamt} Dateien ${anzahl === 1 ? "wartet" : "warten"} unter „Zu übernehmen“. Gebucht ist noch nichts.`;
}

export function hinweisOf(e: Hochgeladen, doppelt: ReadonlySet<string>): StatusLook & { detail: string | null } {
  const vergeben = e.nummerVergeben ? "Nummer gibt es schon" : null;
  const dieselbe = (detail: string) => ({ text: "Dieselbe Datei", tone: "warn" as const, detail });
  if (e.stand === "abgelehnt") return { text: "Abgelehnt", tone: "danger", detail: e.grund };
  if (e.stand === "vorhanden") return dieselbe(`liegt schon als Rechnung ${e.rechnung ?? "ohne Nummer"} in Haben`);
  if (e.stand === "uebernommen") return dieselbe("schon übernommen");
  if (e.stand === "wartet") return dieselbe(["wartet schon", vergeben].filter(Boolean).join(", "));
  const verworfen = e.stand === "wieder" ? "war verworfen" : null;
  if (vergeben) return { text: vergeben, tone: "warn", detail: verworfen };
  if (e.nummer && doppelt.has(e.nummer)) return { text: "Nummer doppelt", tone: "warn", detail: "mehrfach in dieser Auswahl" };
  return { text: "Wartet", tone: "neutral", detail: verworfen };
}
