import type { Zeitraum } from "@haben/core";
import { z } from "zod/mini";
import { ERSTES_JAHR, laufendesJahr, LETZTES_JAHR, tageZuArt } from "./jahre.ts";

/*
 * Zeitraum des Kassenbuchs (#3363) in der Adresse, für die Seite und den Download (/api/kasse/<format>) gleich: Jahr und
 * Zeitraum (jahr, q1–q4, m1–m12). So zeigen Seite und Datei dieselben Zeilen. Jahr und Quartale zählen wie in der BWA ab dem
 * Beginn des Wirtschaftsjahres (#2880).
 */

export const kasseZeitraumFelder = {
  jahr: z.optional(z.int().check(z.minimum(ERSTES_JAHR), z.maximum(LETZTES_JAHR))),
  zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2]))$/))),
};

const suche = z.object(kasseZeitraumFelder);

export interface KasseWahl {
  jahr: number;
  art: string;
  zeitraum: Zeitraum;
}

/** Ohne Angabe das laufende Jahr; `beginnMonat` aus den Firmendaten */
export function kasseWahl(s: { jahr?: number | undefined; zeitraum?: string | undefined }, beginnMonat: number): KasseWahl {
  const jahr = s.jahr ?? laufendesJahr(beginnMonat);
  const art = s.zeitraum ?? "jahr";
  return { jahr, art, zeitraum: tageZuArt(jahr, art, { beginnMonat }) };
}

/** Adresse des Downloads für den gezeigten Zeitraum */
export function kasseDateiAdresse(format: "csv" | "pdf", { jahr, art }: KasseWahl): string {
  return `/api/kasse/${format}?${new URLSearchParams({ jahr: String(jahr), zeitraum: art })}`;
}

/** Der Zeitraum aus der Abfrage einer Adresse von `kasseDateiAdresse`; null, wenn sie nicht passt */
export function kasseWahlAusAbfrage(abfrage: URLSearchParams, beginnMonat: number): KasseWahl | null {
  const jahr = abfrage.get("jahr");
  const s = suche.safeParse({ jahr: jahr === null ? undefined : Number(jahr), zeitraum: abfrage.get("zeitraum") ?? undefined });
  return s.success ? kasseWahl(s.data, beginnMonat) : null;
}
