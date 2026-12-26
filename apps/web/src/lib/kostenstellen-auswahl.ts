import { bwaZeitraum, kalenderjahr, KOSTENSTELLEN_DATUM, type KostenstellenDatum, type WirtschaftsjahrEinstellung } from "@haben/core";
import { z } from "zod/mini";
import { ERSTES_JAHR, LETZTES_JAHR } from "./jahre.ts";

/*
 * Auswahl der Kostenstellenauswertung (#3669) in der Adresse, für die Seite und den Export als CSV und PDF
 * (/api/auswertungen/kostenstellen/csv und /pdf) gleich. `zeitraum` fehlt beim Jahr oder Monat, „alle“ gilt ohne Grenzen, „frei“ mit von
 * und bis. `kost1` und `kost2`: fehlt heißt alle, leer heißt ohne Kostenstelle.
 */

const datum = z.iso.date().check(z.refine((d) => kalenderjahr(d) >= ERSTES_JAHR && kalenderjahr(d) <= LETZTES_JAHR));
export const kennung = z.string().check(z.maxLength(36));

export const kostenstellenSucheFelder = {
  jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
  monat: z.optional(z.int().check(z.minimum(1), z.maximum(12))),
  zeitraum: z.optional(z.enum(["alle", "frei"])),
  von: z.optional(datum),
  bis: z.optional(datum),
  kost1: z.optional(kennung),
  kost2: z.optional(kennung),
  modus: z.optional(z.enum(Object.keys(KOSTENSTELLEN_DATUM) as KostenstellenDatum[])),
};

export const kostenstellenSuche = z.object({ ...kostenstellenSucheFelder, jahr: z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR)) });

export type KostenstellenSuche = z.infer<typeof kostenstellenSuche>;

/** Erster und letzter Tag der Auswahl; leer für „alle“. Ein unvollständiger freier Zeitraum gilt wie das Jahr. */
export function kostenstellenZeitraum(
  { jahr, monat, zeitraum, von, bis }: KostenstellenSuche,
  einstellung: WirtschaftsjahrEinstellung,
): { von?: string; bis?: string } {
  if (zeitraum === "alle") return {};
  if (zeitraum === "frei" && von && bis && von <= bis) return { von, bis };
  return monat ? bwaZeitraum("monat", jahr, monat, einstellung) : bwaZeitraum("jahr", jahr, undefined, einstellung);
}

export function kostenstellenExportAdresse(format: "csv" | "pdf", suche: KostenstellenSuche): string {
  const params = new URLSearchParams();
  for (const [name, wert] of Object.entries(suche)) if (wert !== undefined) params.set(name, String(wert));
  return `/api/auswertungen/kostenstellen/${format}?${params}`;
}

/** Die Auswahl aus der Abfrage einer Adresse von `kostenstellenExportAdresse`; null, wenn sie nicht passt */
export function kostenstellenSucheAusAbfrage(abfrage: URLSearchParams): KostenstellenSuche | null {
  const roh: Record<string, unknown> = Object.fromEntries(abfrage);
  for (const key of ["jahr", "monat"]) if (typeof roh[key] === "string" && /^\d+$/.test(roh[key])) roh[key] = Number(roh[key]);
  const s = kostenstellenSuche.safeParse(roh);
  return s.success ? s.data : null;
}
